"""Turn a market directory into what the fly smells in the candle field, for every bar.

Usage: market_senses.py <market directory> <first trading day YYYY-MM-DD, or terms> <warm-up bars>
<name, or terms> <market.json>

The market directory is the format market_format.py reads: bars.csv and terms.json. "terms" as
the first trading day starts trading at the terms' trading_from, and "terms" as the name takes the
terms' name, or the symbol when there is none.

Everything is measured in ATRs or on the stochastics' 0 to 100 scale, so the same numbers mean the
same thing on any symbol and timeframe. Each value of a bar is known once that bar has closed. The
output starts <warm-up bars> before the first trading day; the fly watches those without trading
to learn how loud its own brain cells get.

The output also carries the account and the instrument from the terms, every bar's costs and the
cross rates, for book.js to trade with.
"""

import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd

from market_format import COST_COLUMNS, foreign_currencies, rate_columns, read_market, seconds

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
# A first trading day or a name of "terms" takes it from terms.json.
FROM_TERMS = "terms"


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


def camel(name: str) -> str:
    head, *rest = name.split("_")
    return head + "".join(word.title() for word in rest)


def first_trading_time(first_day: str, terms: dict) -> int:
    if first_day != FROM_TERMS:
        return int(datetime.strptime(first_day, "%Y-%m-%d").replace(tzinfo=UTC).timestamp())
    if "trading_from" not in terms:
        raise SystemExit(f'"{FROM_TERMS}" as the first trading day needs trading_from in terms')
    return int(seconds(pd.Series([terms["trading_from"]])).iloc[0])


def market_costs(frame: pd.DataFrame, terms: dict, start: int) -> dict:
    """The account, the instrument, every bar's costs and the cross rates, from bar start on."""

    def kept(name: str) -> list:
        return np.round(frame[name].to_numpy(float)[start:], COST_DECIMALS).tolist()

    costs = {"account": terms["account"], "instrument": terms["instrument"]}
    if "digits" in terms["instrument"]:
        costs["point"] = 10.0 ** -terms["instrument"]["digits"]
    costs.update({camel(name): kept(name) for name in COST_COLUMNS})
    costs["rates"] = {}
    for currency in foreign_currencies(terms):
        bid, ask = rate_columns(currency)
        costs["rates"][currency] = {"bid": kept(bid), "ask": kept(ask)}
    return costs


def main() -> None:
    source, first_day, warm_up, name, target = sys.argv[1:]
    frame, terms = read_market(Path(source))
    bars = {key: frame[key].to_numpy(float) for key in ["open", "high", "low", "close", "volume"]}
    bars["spread"] = frame["spread"].to_numpy(float)
    bars["time"] = frame["time"].to_numpy(np.int64)
    found = senses(bars)
    if name == FROM_TERMS:
        name = terms.get("name", terms["instrument"]["symbol"])
    trading = int(np.searchsorted(bars["time"], first_trading_time(first_day, terms)))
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
        "costs": market_costs(frame, terms, start),
    }
    with open(target, "w") as file:
        json.dump(market, file)
    shown = slice(trading, None)
    print(
        f"{len(market['time'])} bars, trading from bar {market['firstTrading']}, "
        f"buy smell over 0.5 on {(found['buy'][shown] > 0.5).sum()} bars, "
        f"sell smell over 0.5 on {(found['sell'][shown] > 0.5).sum()}"
    )


if __name__ == "__main__":
    main()
