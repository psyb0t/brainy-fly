"""Turn bars into what the fly smells in the candle field, for every bar.

Usage: market_senses.py <bars.npz> <first trading day YYYY-MM-DD> <warm-up bars> <name> <market.json>

Everything is measured in ATRs or on the stochastics' 0 to 100 scale, so the same numbers mean the
same thing on any symbol and timeframe. Each value of a bar is known once that bar has closed. The
output starts <warm-up bars> before the first trading day; the fly watches those without trading
to learn how loud its own brain cells get.

When the bars come with the market data API's costs, every bar also gets what trading costs on its
day: swaps, commission per lot and side, the exchange's taker fee and margin fees. A day the API
has no record for takes the nearest record, and the script prints how many trading bars did. A bar
without a spread takes the API's spread estimate for its month.
"""

import json
import sys
from datetime import UTC, datetime

import numpy as np

ATR_LENGTH = 14
TREND_LENGTH = 200
VOLUME_LENGTH = 20
# John Kurisko's quad stochastic: the %K of four stochastics, each smoothed by its own length,
# (%K length, smoothing), fast to slow, as pandas-ta's STOCHk_9_3_3 ... STOCHk_60_10_10.
STOCHASTICS = ((9, 3), (14, 3), (40, 4), (60, 10))
OVERSOLD = 20.0
OVERBOUGHT = 80.0
MIDDLE = 50.0
# Price this many ATRs above the 200 SMA counts as a full uptrend, as far below as a full downtrend.
TREND_ATRS = 2.0
DECIMALS = 5
COST_DECIMALS = 10
# MT5's SYMBOL_SWAP_MODE_POINTS: swaps in points per lot and night, the only mode the book charges.
SWAP_IN_POINTS = 1
# Fees and commissions come as percentages and round trips; the book charges parts per side.
PERCENT = 100.0
SIDES_PER_TRADE = 2


def moving_average(values: np.ndarray, length: int) -> np.ndarray:
    averaged = np.full(len(values), np.nan)
    sums = np.cumsum(np.insert(values, 0, 0.0))
    averaged[length - 1 :] = (sums[length:] - sums[:-length]) / length
    return averaged


def true_range_average(high: np.ndarray, low: np.ndarray, close: np.ndarray) -> np.ndarray:
    """Wilder's ATR: his smoothing of the true range, starting from its plain average."""
    previous = np.insert(close[:-1], 0, close[0])
    ranges = np.maximum(high, previous) - np.minimum(low, previous)
    atr = np.full(len(ranges), np.nan)
    atr[ATR_LENGTH - 1] = ranges[:ATR_LENGTH].mean()
    for bar in range(ATR_LENGTH, len(ranges)):
        atr[bar] = atr[bar - 1] + (ranges[bar] - atr[bar - 1]) / ATR_LENGTH
    return atr


def stochastic(bars: dict, length: int, smoothing: int) -> np.ndarray:
    """The smoothed %K. A window with no range reads 50."""
    windows = np.lib.stride_tricks.sliding_window_view
    lowest = windows(bars["low"], length).min(axis=1)
    highest = windows(bars["high"], length).max(axis=1)
    close = bars["close"][length - 1 :]
    width = highest - lowest
    fast = np.where(width > 0, 100.0 * (close - lowest) / np.where(width > 0, width, 1), MIDDLE)
    return np.concatenate([np.full(length - 1, np.nan), moving_average(fast, smoothing)])


def senses(bars: dict) -> dict:
    close = bars["close"]
    atr = true_range_average(bars["high"], bars["low"], close)
    trend = moving_average(close, TREND_LENGTH)
    lines = np.stack([stochastic(bars, *settings) for settings in STOCHASTICS])
    # 0 with any line at 50 or on the wrong side, 1 with all four past 20 (or 80).
    oversold = np.clip((MIDDLE - lines) / (MIDDLE - OVERSOLD), 0, 1).mean(axis=0)
    overbought = np.clip((lines - MIDDLE) / (OVERBOUGHT - MIDDLE), 0, 1).mean(axis=0)
    up = np.clip(0.5 + (close - trend) / (2 * TREND_ATRS * atr), 0, 1)
    volume = bars["volume"]
    usual = np.insert(moving_average(volume, VOLUME_LENGTH)[:-1], 0, np.nan)
    return {
        "atr": atr,
        "trend": trend,
        "stochastics": lines,
        "buy": oversold * up,
        "sell": overbought * (1 - up),
        "volume": np.where(usual > 0, volume / usual, 1.0),
    }


def day_of(time: int) -> str:
    return datetime.fromtimestamp(time, UTC).strftime("%Y-%m-%d")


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


def in_profit_currency(entry: dict, terms: dict | None, price: float) -> float:
    """Commission per lot and side, in the currency the symbol's profit is counted in."""
    per_side = entry["perLot"] / SIDES_PER_TRADE
    if per_side == 0 or terms is None or entry["currency"] == terms["profitCurrency"]:
        return per_side
    if entry["currency"] == terms["baseCurrency"]:
        return per_side * price
    raise SystemExit(f"commission in {entry['currency']} cannot be turned into the profit currency")


def costs_of(costs: dict, bars: dict) -> tuple[dict, dict]:
    """What trading costs on every bar's day, and how many bars had to borrow a nearby record."""
    count = len(bars["time"])
    columns = ["swapLong", "swapShort", "tripleDay", "commission", "taker", "marginOpen"]
    out = {key: np.zeros(count) for key in [*columns, "marginRollover"]}
    guessed = {"terms": np.zeros(count, bool), "commission": np.zeros(count, bool)}
    guessed["fees"] = np.zeros(count, bool)
    contract_size = 1.0
    for bar, time in enumerate(bars["time"]):
        day = day_of(int(time))
        terms, exact_terms = nearest(costs["terms"], day, "firstDay", "lastDay")
        if terms is not None:
            if terms["swapMode"] != SWAP_IN_POINTS and (terms["swapLong"] or terms["swapShort"]):
                raise SystemExit(f"swap mode {terms['swapMode']} is not in points")
            contract_size = terms["contractSize"]
            out["swapLong"][bar] = terms["swapLong"]
            out["swapShort"][bar] = terms["swapShort"]
            out["tripleDay"][bar] = terms["tripleSwapDay"]
            guessed["terms"][bar] = not exact_terms
        entry, exact_commission = commission_on(costs["commissions"], day)
        if entry is not None:
            out["commission"][bar] = in_profit_currency(entry, terms, bars["close"][bar])
            guessed["commission"][bar] = not exact_commission
        fees, exact_fees = nearest(costs["fees"], day, "firstDay", "lastDay")
        if fees is not None:
            # A newcomer pays the lowest tier, the one for no trading volume yet.
            out["taker"][bar] = fees["tiers"][0]["takerPercent"] / PERCENT
            out["marginOpen"][bar] = fees["marginOpenPercent"] / PERCENT
            out["marginRollover"][bar] = fees["marginRolloverPercent"] / PERCENT
            guessed["fees"][bar] = not exact_fees
    return {"contractSize": contract_size, "point": 10.0 ** -costs["digits"], **out}, guessed


def estimated_spread(costs: dict, bars: dict) -> np.ndarray:
    """The bars' own spread, or the month's estimate where a bar has none."""
    months = {entry["month"]: entry["spread"] for entry in costs["spreadEstimates"]}
    spread = bars["spread"].copy()
    for bar, time in enumerate(bars["time"]):
        estimate = months.get(day_of(int(time))[:7])
        if spread[bar] == 0 and estimate is not None:
            spread[bar] = estimate
    return spread


def main() -> None:
    source, first_day, warm_up, name, target = sys.argv[1:]
    saved = np.load(source)
    bars = {key: saved[key] for key in saved.files if key != "costs"}
    costs = json.loads(str(saved["costs"])) if "costs" in saved.files else None
    if costs is not None:
        bars["spread"] = estimated_spread(costs, bars)
    found = senses(bars)
    first = int(datetime.strptime(first_day, "%Y-%m-%d").replace(tzinfo=UTC).timestamp())
    trading = int(np.searchsorted(bars["time"], first))
    start = trading - int(warm_up)
    ready = ~np.isnan(found["trend"]) & ~np.isnan(found["stochastics"]).any(axis=0)
    if start < 0 or not ready[start]:
        raise SystemExit("not enough bars before the warm-up for the 200 SMA and the stochastics")

    def kept(values: np.ndarray) -> list:
        return np.round(values[..., start:], DECIMALS).tolist()

    market = {
        "name": name,
        "firstTrading": trading - start,
        "time": bars["time"][start:].tolist(),
        **{key: kept(bars[key]) for key in ["open", "high", "low", "close", "spread"]},
        **{key: kept(values) for key, values in found.items() if key != "volume"},
        "volume": kept(found["volume"]),
    }
    shown = slice(start + int(warm_up), None)
    if costs is not None:
        per_bar, guessed = costs_of(costs, bars)
        market["costs"] = {
            key: np.round(value[start:], COST_DECIMALS).tolist() if np.ndim(value) else value
            for key, value in per_bar.items()
        }
        borrowed = {part: int(flags[shown].sum()) for part, flags in guessed.items()}
        print(f"costs from the nearest record on trading bars: {borrowed}")
    with open(target, "w") as file:
        json.dump(market, file)
    print(
        f"{len(market['time'])} bars, trading from bar {market['firstTrading']}, "
        f"buy smell over 0.5 on {(found['buy'][shown] > 0.5).sum()} bars, "
        f"sell smell over 0.5 on {(found['sell'][shown] > 0.5).sum()}"
    )


if __name__ == "__main__":
    main()
