"""market_format.py reads a market directory and refuses a broken one with the file and the fault."""

import copy
import json
from pathlib import Path

import pandas as pd
import pytest

import market_format

BAR_TIMES = (1_700_000_000, 1_700_003_600, 1_700_007_200)
ISO_TIMES = ("2023-11-14T22:13:20Z", "2023-11-14T23:13:20Z", "2023-11-15T00:13:20Z")
VALID_TERMS = {
    "name": "test market",
    "account": {
        "currency": "USD",
        "balance": 10000,
        "leverage": 100,
        "stop_out": {"kind": "margin_percent", "level": 50},
    },
    "instrument": {
        "symbol": "EURUSD",
        "contract_size": 100000,
        "profit_currency": "USD",
        "margin_currency": "USD",
        "digits": 5,
        "lots": {"min": 0.01, "step": 0.01, "max": 100},
        "margin": {
            "rates": {
                "long": {"open": 1.0, "hold": 1.0},
                "short": {"open": 1.0, "hold": 1.0},
            },
            "uses_price": True,
            "uses_leverage": True,
        },
    },
}
EUR_RATES = {"rate_EUR_bid": (1.10, 1.11, 1.12), "rate_EUR_ask": (1.11, 1.12, 1.13)}
EUR_RATE_FAULT = "rate_EUR_bid must be above 0 and at most rate_EUR_ask on every bar"


def bars_frame(**columns) -> pd.DataFrame:
    frame = pd.DataFrame(
        {
            "time": BAR_TIMES,
            "open": (1.1000, 1.1010, 1.1020),
            "high": (1.1015, 1.1025, 1.1035),
            "low": (1.0995, 1.1005, 1.1015),
            "close": (1.1010, 1.1020, 1.1030),
        }
    )
    return frame.assign(**columns)


def write_market(directory: Path, terms: dict, bars: pd.DataFrame) -> Path:
    (directory / market_format.TERMS_FILE).write_text(json.dumps(terms))
    bars.to_csv(directory / market_format.BARS_FILE, index=False)
    return directory


def terms_with(change) -> dict:
    terms = copy.deepcopy(VALID_TERMS)
    change(terms)
    return terms


def refusal(directory: Path) -> str:
    with pytest.raises(SystemExit) as raised:
        market_format.read_market(directory)
    return str(raised.value.code)


def test_valid_directory_reads_bars_and_terms(tmp_path):
    bars, terms = market_format.read_market(write_market(tmp_path, VALID_TERMS, bars_frame()))

    assert bars["time"].tolist() == list(BAR_TIMES)
    assert terms["account"] == {
        "currency": "USD",
        "balance": 10000.0,
        "leverage": 100.0,
        "digits": market_format.DEFAULT_MONEY_DIGITS,
        "stopOut": {"kind": "margin_percent", "level": 50.0},
    }
    assert terms["instrument"]["lots"] == {"min": 0.01, "step": 0.01, "max": 100.0, "limit": None}
    assert terms["instrument"]["margin"]["usesPrice"] is True
    assert terms["instrument"]["digits"] == 5
    assert terms["name"] == "test market"


def test_missing_optional_columns_become_zero(tmp_path):
    bars, _ = market_format.read_market(write_market(tmp_path, VALID_TERMS, bars_frame()))

    for name in ("volume", "spread", *market_format.COST_COLUMNS):
        assert bars[name].tolist() == [0.0, 0.0, 0.0]


def test_iso_times_read_as_the_same_seconds(tmp_path):
    directory = write_market(tmp_path, VALID_TERMS, bars_frame(time=ISO_TIMES))

    bars, _ = market_format.read_market(directory)

    assert bars["time"].tolist() == list(BAR_TIMES)


def test_no_stop_out_reads_as_none(tmp_path):
    terms = terms_with(lambda raw: raw["account"].update(stop_out=None))

    _, read = market_format.read_market(write_market(tmp_path, terms, bars_frame()))

    assert read["account"]["stopOut"] is None


def test_foreign_margin_currency_with_rates_is_accepted(tmp_path):
    terms = terms_with(lambda raw: raw["instrument"].update(margin_currency="EUR"))

    bars, read = market_format.read_market(write_market(tmp_path, terms, bars_frame(**EUR_RATES)))

    assert market_format.foreign_currencies(read) == ["EUR"]
    assert bars["rate_EUR_ask"].tolist() == list(EUR_RATES["rate_EUR_ask"])


def test_main_prints_what_the_directory_holds(tmp_path, monkeypatch, capsys):
    directory = write_market(tmp_path, VALID_TERMS, bars_frame())
    monkeypatch.setattr("sys.argv", ["market_format.py", str(directory)])

    market_format.main()

    lines = capsys.readouterr().out.splitlines()
    assert lines[0] == "3 bars of EURUSD from 2023-11-14 22:13:20 to 2023-11-15 00:13:20 UTC"
    assert lines[1].startswith("account of 10000.0 USD at leverage 100.0")
    assert lines[1].endswith("cross rates none")


@pytest.mark.parametrize(
    ("bars", "message"),
    [
        pytest.param(
            bars_frame().drop(columns="close"), "missing the columns close", id="missing column"
        ),
        pytest.param(bars_frame().iloc[0:0], "has no bars", id="no bars"),
        pytest.param(
            bars_frame(time=(3, 2, 1)), "times must rise from bar to bar", id="falling times"
        ),
        pytest.param(
            bars_frame(time=(1, 1, 2)), "times must rise from bar to bar", id="repeated time"
        ),
        pytest.param(
            bars_frame(high=(1.1015, None, 1.1035)), "has empty prices or costs", id="empty price"
        ),
        pytest.param(
            bars_frame(spread=(0.0001, -0.0001, 0.0001)), "a spread is below 0", id="spread"
        ),
    ],
)
def test_broken_bars_are_refused(tmp_path, bars, message):
    directory = write_market(tmp_path, VALID_TERMS, bars)

    assert refusal(directory) == f"{directory / market_format.BARS_FILE}: {message}"


@pytest.mark.parametrize(
    ("rates", "message"),
    [
        pytest.param(
            {},
            "the account does not count in EUR: it needs rate_EUR_bid and rate_EUR_ask",
            id="no rate columns",
        ),
        pytest.param(
            {**EUR_RATES, "rate_EUR_bid": (1.10, 1.13, 1.12)}, EUR_RATE_FAULT, id="bid above ask"
        ),
        pytest.param(
            {**EUR_RATES, "rate_EUR_bid": (0.0, 1.11, 1.12)}, EUR_RATE_FAULT, id="bid of 0"
        ),
    ],
)
def test_broken_cross_rates_are_refused(tmp_path, rates, message):
    terms = terms_with(lambda raw: raw["instrument"].update(profit_currency="EUR"))
    directory = write_market(tmp_path, terms, bars_frame(**rates))

    assert refusal(directory) == f"{directory / market_format.BARS_FILE}: {message}"


def lots_min_above_max(terms: dict) -> None:
    terms["instrument"]["lots"].update(min=2, max=1)


@pytest.mark.parametrize(
    ("change", "message"),
    [
        pytest.param(
            lambda raw: raw["account"].update(balance=True),
            "account.balance must be a number",
            id="bool balance",
        ),
        pytest.param(
            lambda raw: raw["account"].update(balance=0),
            "account.balance must be above 0",
            id="zero balance",
        ),
        pytest.param(
            lambda raw: raw["account"].update(currency=""),
            "account.currency must be a non-empty string",
            id="empty currency",
        ),
        pytest.param(
            lambda raw: raw.update(account=[]), "account must be an object", id="account list"
        ),
        pytest.param(
            lambda raw: raw["account"]["stop_out"].update(kind="percent"),
            "account.stop_out.kind must be one of margin_percent, money",
            id="stop out kind",
        ),
        pytest.param(
            lots_min_above_max,
            "instrument.lots.min is above instrument.lots.max",
            id="lots min above max",
        ),
        pytest.param(
            lambda raw: raw["instrument"]["margin"].update(uses_price="yes"),
            "instrument.margin.uses_price must be true or false",
            id="margin flag",
        ),
    ],
)
def test_broken_terms_are_refused(tmp_path, change, message):
    directory = write_market(tmp_path, terms_with(change), bars_frame())

    assert refusal(directory) == f"{directory / market_format.TERMS_FILE}: {message}"
