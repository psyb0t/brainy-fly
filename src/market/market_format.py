"""Read and check a market directory, the one format the candle field trades.

Usage: market_format.py <market directory>

A market directory holds two files, described in docs/candle-field.md#the-market-format:

- bars.csv, one row per bar, oldest first: time (UTC seconds or an ISO 8601 time), open, high, low
  and close as bid prices, and optionally volume, spread in price units, the costs of each bar in
  the account's money, and the cross rates of the currencies the account does not count in.
- terms.json: the account (currency, balance, leverage, stop out) and the instrument (contract
  size, lots, margin, the currencies of its profit and margin).

Nothing in it belongs to one trading platform. Whatever writes the directory works out every cost
per bar; the book only charges them. Run on its own, the script checks a directory and prints what
it holds.
"""

import json
import sys
from pathlib import Path
from typing import NoReturn

import pandas as pd

BARS_FILE = "bars.csv"
TERMS_FILE = "terms.json"
PRICES = ("open", "high", "low", "close")
# Per-bar costs in the account's money, 0 when a column is missing. A positive value is a cost and
# a negative one is paid to the trader.
#   commission: per lot, on every fill.
#   commission_part: a share of each fill's value, on every fill.
#   open_long_part, open_short_part: a share of the trade's value when it opens.
#   swap_long, swap_short: per lot, on each bar a trade is held into.
#   hold_long_part, hold_short_part: a share of the trade's opening value, on each bar it is held
#   into.
COST_COLUMNS = (
    "commission",
    "commission_part",
    "open_long_part",
    "open_short_part",
    "swap_long",
    "swap_short",
    "hold_long_part",
    "hold_short_part",
)
# The account's money for one unit of a currency it does not count in: rate_<currency>_bid and
# rate_<currency>_ask, the bid at most the ask.
RATE_PREFIX = "rate_"
RATE_SIDES = ("bid", "ask")
STOP_OUT_KINDS = ("margin_percent", "money")
SIDES = ("long", "short")
MARGIN_STAGES = ("open", "hold")
MARGIN_FLAGS = {"uses_price": "usesPrice", "uses_leverage": "usesLeverage"}
DEFAULT_MONEY_DIGITS = 2
EPOCH = pd.Timestamp(0, tz="UTC")


def fail(path: Path, message: str) -> NoReturn:
    raise SystemExit(f"{path}: {message}")


def number(path: Path, where: str, value, *, positive: bool = False) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float):
        fail(path, f"{where} must be a number")
    if positive and value <= 0:
        fail(path, f"{where} must be above 0")
    return float(value)


def text(path: Path, where: str, value) -> str:
    if not isinstance(value, str) or not value:
        fail(path, f"{where} must be a non-empty string")
    return value


def section(path: Path, where: str, value) -> dict:
    if not isinstance(value, dict):
        fail(path, f"{where} must be an object")
    return value


def read_stop_out(path: Path, value) -> dict | None:
    if value is None:
        return None
    stop_out = section(path, "account.stop_out", value)
    if stop_out.get("kind") not in STOP_OUT_KINDS:
        fail(path, f"account.stop_out.kind must be one of {', '.join(STOP_OUT_KINDS)}")
    level = number(path, "account.stop_out.level", stop_out.get("level"), positive=True)
    return {"kind": stop_out["kind"], "level": level}


def read_account(path: Path, raw: dict) -> dict:
    account = section(path, "account", raw.get("account"))
    return {
        "currency": text(path, "account.currency", account.get("currency")),
        "balance": number(path, "account.balance", account.get("balance"), positive=True),
        "leverage": number(path, "account.leverage", account.get("leverage"), positive=True),
        "digits": int(account.get("digits", DEFAULT_MONEY_DIGITS)),
        "stopOut": read_stop_out(path, account.get("stop_out")),
    }


def read_margin(path: Path, instrument: dict) -> dict:
    margin = section(path, "instrument.margin", instrument.get("margin"))
    rates = section(path, "instrument.margin.rates", margin.get("rates"))
    read = {"rates": {}}
    for side in SIDES:
        stages = section(path, f"instrument.margin.rates.{side}", rates.get(side))
        read["rates"][side] = {
            stage: number(path, f"instrument.margin.rates.{side}.{stage}", stages.get(stage))
            for stage in MARGIN_STAGES
        }
    for flag, name in MARGIN_FLAGS.items():
        if not isinstance(margin.get(flag), bool):
            fail(path, f"instrument.margin.{flag} must be true or false")
        read[name] = margin[flag]
    return read


def read_lots(path: Path, instrument: dict) -> dict:
    lots = section(path, "instrument.lots", instrument.get("lots"))
    limit = lots.get("limit")
    read = {
        bound: number(path, f"instrument.lots.{bound}", lots.get(bound), positive=True)
        for bound in ("min", "step", "max")
    }
    if read["min"] > read["max"]:
        fail(path, "instrument.lots.min is above instrument.lots.max")
    read["limit"] = None if limit is None else number(path, "instrument.lots.limit", limit)
    return read


def read_instrument(path: Path, raw: dict) -> dict:
    instrument = section(path, "instrument", raw.get("instrument"))
    size = instrument.get("contract_size")
    read = {
        "symbol": text(path, "instrument.symbol", instrument.get("symbol")),
        "contractSize": number(path, "instrument.contract_size", size, positive=True),
        "profitCurrency": text(
            path, "instrument.profit_currency", instrument.get("profit_currency")
        ),
        "marginCurrency": text(
            path, "instrument.margin_currency", instrument.get("margin_currency")
        ),
        "lots": read_lots(path, instrument),
        "margin": read_margin(path, instrument),
    }
    if "digits" in instrument:
        read["digits"] = int(instrument["digits"])
    return read


def read_terms(path: Path) -> dict:
    raw = section(path, "the file", json.loads(path.read_text()))
    terms = {"account": read_account(path, raw), "instrument": read_instrument(path, raw)}
    for key in ("name", "trading_from"):
        if raw.get(key) is not None:
            terms[key] = raw[key]
    return terms


def seconds(values: pd.Series) -> pd.Series:
    """UTC seconds of a column of seconds or of ISO 8601 times."""
    if pd.api.types.is_numeric_dtype(values):
        return values.astype("int64")
    # pandas may keep parsed times in seconds, micro- or nanoseconds, so count from the epoch.
    since = pd.to_datetime(values, utc=True) - EPOCH
    return since // pd.Timedelta(seconds=1)


def foreign_currencies(terms: dict) -> list[str]:
    """The instrument's currencies the account does not count in, each needing a cross rate."""
    instrument = terms["instrument"]
    found = {instrument["profitCurrency"], instrument["marginCurrency"]}
    return sorted(found - {terms["account"]["currency"]})


def rate_columns(currency: str) -> tuple[str, str]:
    bid, ask = (f"{RATE_PREFIX}{currency}_{side}" for side in RATE_SIDES)
    return bid, ask


def read_bars(path: Path, currencies: list[str]) -> pd.DataFrame:
    bars = pd.read_csv(path)
    missing = [name for name in ("time", *PRICES) if name not in bars]
    if missing:
        fail(path, f"missing the columns {', '.join(missing)}")
    if bars.empty:
        fail(path, "has no bars")
    bars["time"] = seconds(bars["time"])
    if not bars["time"].is_monotonic_increasing or bars["time"].duplicated().any():
        fail(path, "times must rise from bar to bar")
    for name in ("volume", "spread", *COST_COLUMNS):
        if name not in bars:
            bars[name] = 0.0
    numeric = [*PRICES, "volume", "spread", *COST_COLUMNS]
    if bars[numeric].isna().any().any():
        fail(path, "has empty prices or costs")
    if (bars["spread"] < 0).any():
        fail(path, "a spread is below 0")
    for currency in currencies:
        bid, ask = rate_columns(currency)
        if bid not in bars or ask not in bars:
            fail(path, f"the account does not count in {currency}: it needs {bid} and {ask}")
        if (bars[bid] <= 0).any() or (bars[bid] > bars[ask]).any():
            fail(path, f"{bid} must be above 0 and at most {ask} on every bar")
    return bars


def read_market(directory: Path) -> tuple[pd.DataFrame, dict]:
    """The bars and the terms of a market directory, checked."""
    terms = read_terms(directory / TERMS_FILE)
    bars = read_bars(directory / BARS_FILE, foreign_currencies(terms))
    return bars, terms


def main() -> None:
    bars, terms = read_market(Path(sys.argv[1]))
    account, instrument = terms["account"], terms["instrument"]
    first, last = (pd.to_datetime(bars["time"].iloc[at], unit="s") for at in (0, -1))
    print(f"{len(bars)} bars of {instrument['symbol']} from {first} to {last} UTC")
    print(
        f"account of {account['balance']} {account['currency']} at leverage "
        f"{account['leverage']}, stop out {account['stopOut']}, "
        f"cross rates {', '.join(foreign_currencies(terms)) or 'none'}"
    )


if __name__ == "__main__":
    main()
