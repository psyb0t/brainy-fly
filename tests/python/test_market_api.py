"""The market data API's cost rules: which record is in force, commission per side, swap nights and
swap per mode. None of these touch the network."""

from datetime import UTC, datetime

import pytest

import market_api

# MT5 weekday numbers, 0 being Sunday, as the API's triple swap day uses them.
WEDNESDAY = 3
CONTRACT_SIZE = 100000
POINT = 0.00001
BID = 1.1
SPREAD = 0.0002
SWAP_LONG = -3.0
SWAP_SHORT = 2.0
PER_LOT = 7.0
TERMS = {"profitCurrency": "USD", "baseCurrency": "EUR"}
RECORDS = [
    {"from": "2026-01-01", "to": "2026-01-31"},
    {"from": "2026-03-01", "to": None},
]
COMMISSIONS = [{"day": "2026-01-01"}, {"day": "2026-02-01"}]


def utc(moment: str) -> int:
    return int(datetime.fromisoformat(moment).replace(tzinfo=UTC).timestamp())


def swap_terms(mode: int, swap_long: float = SWAP_LONG, swap_short: float = SWAP_SHORT) -> dict:
    return {
        "swapMode": mode,
        "contractSize": CONTRACT_SIZE,
        "swapLong": swap_long,
        "swapShort": swap_short,
    }


@pytest.mark.parametrize(
    ("day", "expected", "is_in_force"),
    [
        pytest.param("2026-01-15", RECORDS[0], True, id="covered"),
        pytest.param("2026-05-01", RECORDS[1], True, id="open ended"),
        pytest.param("2026-02-10", RECORDS[0], False, id="gap takes last earlier"),
        pytest.param("2025-12-01", RECORDS[0], False, id="before all takes first"),
    ],
)
def test_nearest_record(day, expected, is_in_force):
    assert market_api.nearest(RECORDS, day, "from", "to") == (expected, is_in_force)


def test_nearest_of_no_records_is_none():
    assert market_api.nearest([], "2026-01-15", "from", "to") == (None, True)


@pytest.mark.parametrize(
    ("day", "expected", "is_exact"),
    [
        pytest.param("2026-02-01", COMMISSIONS[1], True, id="exact day"),
        pytest.param("2026-01-15", COMMISSIONS[0], False, id="last earlier"),
        pytest.param("2025-12-31", COMMISSIONS[0], False, id="before all takes first"),
    ],
)
def test_commission_on(day, expected, is_exact):
    assert market_api.commission_on(COMMISSIONS, day) == (expected, is_exact)


def test_commission_on_no_commissions_is_none():
    assert market_api.commission_on([], "2026-01-15") == (None, True)


@pytest.mark.parametrize(
    ("currency", "terms", "expected"),
    [
        pytest.param("USD", TERMS, PER_LOT / 2, id="profit currency"),
        pytest.param("EUR", TERMS, PER_LOT / 2 * BID, id="base currency"),
        pytest.param("GBP", None, PER_LOT / 2, id="no terms"),
    ],
)
def test_per_side_is_half_the_lot_commission(currency, terms, expected):
    entry = {"perLot": PER_LOT, "currency": currency}

    assert market_api.per_side(entry, terms, BID) == pytest.approx(expected)


def test_per_side_of_no_commission_is_zero_in_any_currency():
    assert market_api.per_side({"perLot": 0.0, "currency": "GBP"}, TERMS, BID) == 0


def test_per_side_refuses_a_currency_it_cannot_convert():
    with pytest.raises(SystemExit) as raised:
        market_api.per_side({"perLot": PER_LOT, "currency": "GBP"}, TERMS, BID)

    assert raised.value.code == "commission in GBP cannot be turned into the profit currency"


@pytest.mark.parametrize(
    ("before", "now", "nights"),
    [
        pytest.param("2026-12-28T08:00", "2026-12-28T20:00", 0, id="same broker day"),
        pytest.param("2026-12-28T12:00", "2026-12-29T12:00", 1, id="monday night"),
        pytest.param("2026-12-28T21:00", "2026-12-28T23:00", 1, id="broker midnight 22 UTC"),
        pytest.param("2026-12-28T23:00", "2026-12-29T21:00", 0, id="inside one broker day"),
        pytest.param("2026-12-30T12:00", "2026-12-31T12:00", 3, id="triple day"),
        pytest.param("2027-01-01T12:00", "2027-01-02T12:00", 1, id="friday night"),
        pytest.param("2027-01-02T12:00", "2027-01-03T12:00", 0, id="saturday night"),
        pytest.param("2027-01-03T12:00", "2027-01-04T12:00", 0, id="sunday night"),
        pytest.param("2026-12-28T12:00", "2027-01-04T12:00", 7, id="whole week"),
    ],
)
def test_nights_between(before, now, nights):
    assert market_api.nights_between(utc(before), utc(now), WEDNESDAY) == nights


def test_swap_disabled_costs_nothing():
    assert market_api.swap_costs(swap_terms(market_api.SWAP_DISABLED), POINT, BID, SPREAD) == {}


def test_swap_in_points_is_per_lot_money():
    costs = market_api.swap_costs(swap_terms(market_api.SWAP_POINTS), POINT, BID, SPREAD)

    assert costs == pytest.approx(
        {
            "swap_long": -SWAP_LONG * POINT * CONTRACT_SIZE,
            "swap_short": -SWAP_SHORT * POINT * CONTRACT_SIZE,
        }
    )


def test_swap_in_money_is_the_rate_with_its_sign_turned():
    costs = market_api.swap_costs(swap_terms(market_api.SWAP_MONEY_PROFIT), POINT, BID, SPREAD)

    assert costs == pytest.approx({"swap_long": -SWAP_LONG, "swap_short": -SWAP_SHORT})


def test_swap_as_interest_on_the_current_price_uses_bid_for_long_and_ask_for_short():
    terms = swap_terms(market_api.SWAP_INTEREST_CURRENT)

    costs = market_api.swap_costs(terms, POINT, BID, SPREAD)

    year = market_api.PERCENT_YEAR_DAYS
    assert costs == pytest.approx(
        {
            "swap_long": -BID * CONTRACT_SIZE * SWAP_LONG / year,
            "swap_short": -(BID + SPREAD) * CONTRACT_SIZE * SWAP_SHORT / year,
        }
    )


def test_swap_as_interest_on_the_opening_price_is_a_share_of_the_value():
    costs = market_api.swap_costs(swap_terms(market_api.SWAP_INTEREST_OPEN), POINT, BID, SPREAD)

    year = market_api.PERCENT_YEAR_DAYS
    assert costs == pytest.approx(
        {"hold_long_part": -SWAP_LONG / year, "hold_short_part": -SWAP_SHORT / year}
    )


def test_unknown_swap_mode_with_a_rate_is_refused():
    unknown_mode = 2

    with pytest.raises(SystemExit) as raised:
        market_api.swap_costs(swap_terms(unknown_mode), POINT, BID, SPREAD)

    assert raised.value.code == "swap mode 2 is not one the API's costs can be charged in"


def test_unknown_swap_mode_with_no_rate_costs_nothing():
    unknown_mode = 2

    costs = market_api.swap_costs(swap_terms(unknown_mode, 0.0, 0.0), POINT, BID, SPREAD)

    assert costs == {}
