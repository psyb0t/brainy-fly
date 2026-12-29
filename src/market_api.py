"""Turn a symbol's bars and costs from the market data API into a market directory.

Usage: market_api.py <broker> <symbol> <timeframe> <from YYYY-MM-DD> <to YYYY-MM-DD> <deposit>
<leverage> <lot min> <lot step> <lot max> <stop out margin percent, 0 for none> <market directory>

The API is the one described in docs/candle-field.md, at the address in MARKET_DATA_URL. It keeps
each symbol's spreads, swaps, commissions and exchange fees by day; this script charges them per
bar in the format market_format.py reads. A day the API has no record for takes the nearest
record, and the script prints how many bars did. A bar without a spread takes the API's estimate
for its month.

The API has no account and no margin terms, so they come from the arguments: the account counts in
the symbol's profit currency, and a trade holds its value divided by the leverage as margin.
"""

import json
import os
import sys
import urllib.parse
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd

from market_format import BARS_FILE, COST_COLUMNS, PRICES, TERMS_FILE

URL_VARIABLE = "MARKET_DATA_URL"
PAGE_LIMIT = 10000
TIMEOUT_SECONDS = 60
DAY_SECONDS = 86400
HOUR_SECONDS = 3600
# MT5 brokers charge swaps at their own midnight. The API does not say which clock the broker
# keeps, so this takes GMT+2, midnight at 22:00 UTC as for brokers on New York close time in winter.
BROKER_OFFSET_SECONDS = 2 * HOUR_SECONDS
# 1 January 1970, day 0 of the bar times, was a Thursday; 0 is Sunday as in MT5.
FIRST_WEEKDAY = 4
WEEKDAYS = 7
WEEKEND = (0, 6)
TRIPLE_NIGHTS = 3
# The API's swap modes, MT5's SYMBOL_SWAP_MODE values: off, points per lot, a yearly percentage of
# the current price or of the opening price, and money per lot in the profit currency. A yearly
# percentage is spread over 360 days, as MT5 does.
SWAP_DISABLED = 0
SWAP_POINTS = 1
SWAP_INTEREST_CURRENT = 5
SWAP_INTEREST_OPEN = 6
SWAP_MONEY_PROFIT = 9
PERCENT_YEAR_DAYS = 36000
# Exchanges charge margin rollover for every 4 hours a margin position stays open.
ROLLOVER_SECONDS = 4 * HOUR_SECONDS
PERCENT = 100.0
SIDES_PER_TRADE = 2
# A trade's margin is its value over the leverage, at the full rate on both sides.
FULL_MARGIN = {"open": 1.0, "hold": 1.0}


def seconds(day: str) -> int:
    return int(datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=UTC).timestamp())


def day_of(time: int) -> str:
    return datetime.fromtimestamp(time, UTC).strftime("%Y-%m-%d")


def ask(base: str, path: str, query: dict | None = None) -> dict:
    url = f"{base.rstrip('/')}{path}"
    if query:
        url = f"{url}?{urllib.parse.urlencode(query)}"
    with urllib.request.urlopen(url, timeout=TIMEOUT_SECONDS) as answer:
        return json.load(answer)


def from_api(
    broker: str,
    symbol: str,
    timeframe: str,
    start: str,
    end: str,
) -> tuple[pd.DataFrame, dict]:
    base = os.environ.get(URL_VARIABLE)
    if not base:
        raise SystemExit(f"{URL_VARIABLE} is not set: put the market data API's address in .env")
    symbol_path = f"/v1/brokers/{urllib.parse.quote(broker)}/symbols/{urllib.parse.quote(symbol)}"
    query = {
        "timeframe": timeframe,
        "from": seconds(start),
        "to": seconds(end),
        "limit": PAGE_LIMIT,
    }
    rows = []
    while True:
        page = ask(base, f"{symbol_path}/bars", query)
        rows.extend(page["bars"])
        if page["nextCursor"] is None:
            break
        query["cursor"] = page["nextCursor"]
    if not rows:
        raise SystemExit(f"no {timeframe} bars for {broker} {symbol} from {start} to {end}")
    costs = ask(base, f"{symbol_path}/costs")
    bars = pd.DataFrame(rows).sort_values("time").drop_duplicates("time", ignore_index=True)
    # The API gives the spread in points, the last decimal the broker quotes.
    point = 10.0 ** -costs["digits"]
    return bars.assign(volume=bars["tickVolume"], spread=bars["spread"] * point), costs


def covers(record: dict, day: str, first: str, last: str) -> bool:
    return record[first] <= day and (record.get(last) is None or day <= record[last])


def nearest(records: list, day: str, first: str, last: str) -> tuple[dict | None, bool]:
    """The record in force on day, else the last one before it, else the first one after it."""
    if not records:
        return None, True
    for record in records:
        if covers(record, day, first, last):
            return record, True
    earlier = [record for record in records if record[first] <= day]
    return (earlier[-1] if earlier else records[0]), False


def commission_on(commissions: list, day: str) -> tuple[dict | None, bool]:
    if not commissions:
        return None, True
    earlier = [entry for entry in commissions if entry["day"] <= day]
    if earlier:
        return earlier[-1], earlier[-1]["day"] == day
    return commissions[0], False


def per_side(entry: dict, terms: dict | None, price: float) -> float:
    """Commission per lot and side, in the profit currency the account counts in."""
    money = entry["perLot"] / SIDES_PER_TRADE
    if money == 0 or terms is None or entry["currency"] == terms["profitCurrency"]:
        return money
    if entry["currency"] == terms["baseCurrency"]:
        return money * price
    raise SystemExit(f"commission in {entry['currency']} cannot be turned into the profit currency")


def nights_between(before: int, now: int, triple_day: int) -> int:
    """Nights the broker charges for its midnights between two bars: a midnight takes the weekday
    of the broker day it ends, none at the weekend and three on the triple day."""
    first, last = ((time + BROKER_OFFSET_SECONDS) // DAY_SECONDS for time in (before, now))
    nights = 0
    for day in range(first, last):
        weekday = (day + FIRST_WEEKDAY) % WEEKDAYS
        if weekday in WEEKEND:
            continue
        nights += TRIPLE_NIGHTS if weekday == triple_day else 1
    return nights


def swap_costs(terms: dict, point: float, bid: float, spread: float) -> dict:
    """One night's cost per lot (swap) or per unit of opening value (hold) of each side, positive
    when the trader pays. The current price is the one a trade would close at before the night:
    the previous bar's closing bid for a long and its ask for a short."""
    mode, size = terms["swapMode"], terms["contractSize"]
    rates = {"long": terms["swapLong"], "short": terms["swapShort"]}
    costs = {}
    if mode == SWAP_DISABLED:
        return costs
    for side, rate in rates.items():
        if mode == SWAP_POINTS:
            costs[f"swap_{side}"] = -rate * point * size
        elif mode == SWAP_MONEY_PROFIT:
            costs[f"swap_{side}"] = -rate
        elif mode == SWAP_INTEREST_CURRENT:
            price = bid if side == "long" else bid + spread
            costs[f"swap_{side}"] = -price * size * rate / PERCENT_YEAR_DAYS
        elif mode == SWAP_INTEREST_OPEN:
            costs[f"hold_{side}_part"] = -rate / PERCENT_YEAR_DAYS
        elif rate:
            raise SystemExit(f"swap mode {mode} is not one the API's costs can be charged in")
    return costs


def cost_columns(bars: pd.DataFrame, costs: dict) -> tuple[pd.DataFrame, dict, dict]:
    """Every bar's costs in the account's money, the swap terms each bar used, and how many bars
    took a nearby record because their day had none."""
    count = len(bars)
    out = {name: np.zeros(count) for name in COST_COLUMNS}
    borrowed = {"terms": 0, "commission": 0, "fees": 0}
    point = 10.0 ** -costs["digits"]
    times, close, spread = (bars[name].to_numpy() for name in ("time", "close", "spread"))
    used = None
    for bar in range(count):
        day = day_of(int(times[bar]))
        terms, exact = nearest(costs["terms"], day, "firstDay", "lastDay")
        borrowed["terms"] += not exact
        used = terms or used
        if terms is not None and bar > 0:
            nights = nights_between(int(times[bar - 1]), int(times[bar]), terms["tripleSwapDay"])
            night = swap_costs(terms, point, close[bar - 1], spread[bar - 1])
            for name, money in night.items():
                out[name][bar] = money * nights
        entry, exact = commission_on(costs["commissions"], day)
        if entry is not None:
            out["commission"][bar] = per_side(entry, terms, close[bar])
            borrowed["commission"] += not exact
        fees, exact = nearest(costs["fees"], day, "firstDay", "lastDay")
        if fees is not None:
            # A newcomer pays the lowest tier, the one for no trading volume yet.
            out["commission_part"][bar] = fees["tiers"][0]["takerPercent"] / PERCENT
            out["open_short_part"][bar] = fees["marginOpenPercent"] / PERCENT
            if bar > 0:
                periods = times[bar] // ROLLOVER_SECONDS - times[bar - 1] // ROLLOVER_SECONDS
                out["hold_short_part"][bar] += periods * fees["marginRolloverPercent"] / PERCENT
            borrowed["fees"] += not exact
    if used is None:
        raise SystemExit("the API has no contract terms for the symbol")
    return pd.DataFrame(out), used, borrowed


def estimated_spread(costs: dict, bars: pd.DataFrame) -> np.ndarray:
    """The bars' own spread, or the month's estimate where a bar has none."""
    months = {entry["month"]: entry["spread"] for entry in costs["spreadEstimates"]}
    spread = bars["spread"].to_numpy(float).copy()
    for bar, time in enumerate(bars["time"]):
        estimate = months.get(day_of(int(time))[:7])
        if spread[bar] == 0 and estimate is not None:
            spread[bar] = estimate
    return spread


def market_terms(
    symbol: str,
    timeframe: str,
    used: dict,
    digits: int,
    account: dict,
    lots: dict,
) -> dict:
    """The terms of the market directory: the account counts in the profit currency, so nothing
    converts, and the margin is the trade's value over the leverage."""
    currency = used["profitCurrency"]
    return {
        "name": f"{symbol} {timeframe}",
        "account": {**account, "currency": currency},
        "instrument": {
            "symbol": symbol,
            "digits": digits,
            "contract_size": used["contractSize"],
            "profit_currency": currency,
            "margin_currency": currency,
            "lots": lots,
            "margin": {
                "uses_price": True,
                "uses_leverage": True,
                "rates": {"long": FULL_MARGIN, "short": FULL_MARGIN},
            },
        },
    }


def main() -> None:
    broker, symbol, timeframe, start, end, *numbers, target = sys.argv[1:]
    deposit, leverage, lot_min, lot_step, lot_max, stop_out = map(float, numbers)
    bars, costs = from_api(broker, symbol, timeframe, start, end)
    bars["spread"] = estimated_spread(costs, bars)
    charged, used, borrowed = cost_columns(bars, costs)
    account = {
        "balance": deposit,
        "leverage": leverage,
        "stop_out": {"kind": "margin_percent", "level": stop_out} if stop_out > 0 else None,
    }
    lots = {"min": lot_min, "step": lot_step, "max": lot_max, "limit": None}
    terms = market_terms(symbol, timeframe, used, costs["digits"], account, lots)
    directory = Path(target)
    directory.mkdir(parents=True, exist_ok=True)
    columns = bars[["time", *PRICES, "volume", "spread"]].reset_index(drop=True)
    pd.concat([columns, charged], axis=1).to_csv(directory / BARS_FILE, index=False)
    (directory / TERMS_FILE).write_text(json.dumps(terms, indent=2) + "\n")
    first, last = (datetime.fromtimestamp(int(bars["time"].iloc[at]), UTC) for at in (0, -1))
    print(f"{len(bars)} bars from {first:%Y-%m-%d %H:%M} to {last:%Y-%m-%d %H:%M}")
    print(f"costs from the nearest record: {borrowed}")


if __name__ == "__main__":
    main()
