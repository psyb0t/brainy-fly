"""Load OHLCV bars for the candle field, from a market data API or from a file.

Usage:
  market_bars.py api <broker> <symbol> <timeframe> <from YYYY-MM-DD> <to YYYY-MM-DD> <bars.npz>
  market_bars.py file <bars.csv or bars.parquet> <bars.npz>

The API is the one described in docs/candle-field.md, at the address in MARKET_DATA_URL. A file
needs the columns time (UTC seconds or a date), open, high, low and close, and may have volume (or
tick_volume) and spread (in price units). Writes time, open, high, low, close, volume and spread
(in price units) as arrays, oldest bar first. From the API it also saves the symbol's costs (swaps,
commissions, fees and spread estimates) as JSON text under costs; a file comes with no costs.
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

URL_VARIABLE = "MARKET_DATA_URL"
PAGE_LIMIT = 10000
TIMEOUT_SECONDS = 60
PRICES = ["open", "high", "low", "close"]


def seconds(day: str) -> int:
    return int(datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=UTC).timestamp())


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
    bars = pd.DataFrame(rows)
    # The API gives the spread in points, the last decimal the broker quotes.
    point = 10.0 ** -costs["digits"]
    return bars.assign(volume=bars["tickVolume"], spread=bars["spread"] * point), costs


def from_file(path: Path) -> pd.DataFrame:
    bars = pd.read_parquet(path) if path.suffix == ".parquet" else pd.read_csv(path)
    bars.columns = [name.lower() for name in bars.columns]
    if not pd.api.types.is_numeric_dtype(bars["time"]):
        bars["time"] = pd.to_datetime(bars["time"], utc=True).astype("int64") // 10**9
    if "volume" not in bars:
        bars["volume"] = bars.get("tick_volume", bars.get("tickvolume", 0))
    if "spread" not in bars:
        bars["spread"] = 0.0
    return bars


def main() -> None:
    mode, *rest = sys.argv[1:]
    bars, costs = from_api(*rest[:5]) if mode == "api" else (from_file(Path(rest[0])), None)
    bars = bars.sort_values("time").drop_duplicates("time")
    arrays = {name: bars[name].to_numpy(np.float64) for name in [*PRICES, "volume", "spread"]}
    extra = {} if costs is None else {"costs": np.array(json.dumps(costs))}
    np.savez(rest[-1], time=bars["time"].to_numpy(np.int64), **arrays, **extra)
    first, last = (datetime.fromtimestamp(int(bars["time"].iloc[at]), UTC) for at in (0, -1))
    print(f"{len(bars)} bars from {first:%Y-%m-%d %H:%M} to {last:%Y-%m-%d %H:%M}")
    if costs is None:
        print("no costs: the book charges only the spread")


if __name__ == "__main__":
    main()
