"""The candle field's indicators: the plain moving average, Wilder's ATR and the stochastic."""

import numpy as np
import pytest

import market_senses

ATR = market_senses.ATR_LENGTH
FLAT_CLOSE = 10.0
HALF_RANGE = 1.0
GAP_BAR = ATR + 1
GAP_HIGH = 12.5
GAP_LOW = 11.5


def test_moving_average_waits_for_a_full_window():
    averaged = market_senses.moving_average(np.array([1.0, 2.0, 3.0, 4.0, 5.0]), 3)

    assert np.isnan(averaged[:2]).all()
    assert averaged[2:].tolist() == pytest.approx([2.0, 3.0, 4.0])


def flat_bars(count: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    close = np.full(count, FLAT_CLOSE)
    return close + HALF_RANGE, close - HALF_RANGE, close


def test_atr_starts_from_the_plain_average_of_the_first_true_ranges():
    high, low, close = flat_bars(ATR + 2)

    atr = market_senses.true_range_average(high, low, close)

    assert np.isnan(atr[: ATR - 1]).all()
    assert atr[ATR - 1] == pytest.approx(2 * HALF_RANGE)


def test_atr_counts_a_gap_from_the_previous_close_and_smooths_it_in():
    high, low, close = flat_bars(GAP_BAR + 1)
    high[GAP_BAR], low[GAP_BAR], close[GAP_BAR] = GAP_HIGH, GAP_LOW, GAP_LOW

    atr = market_senses.true_range_average(high, low, close)

    gap_range = GAP_HIGH - FLAT_CLOSE
    before = 2 * HALF_RANGE
    assert atr[GAP_BAR] == pytest.approx(before + (gap_range - before) / ATR)


def test_stochastic_of_a_window_with_no_range_reads_the_middle():
    bars = {
        "low": np.full(5, FLAT_CLOSE),
        "high": np.full(5, FLAT_CLOSE),
        "close": np.full(5, FLAT_CLOSE),
    }

    line = market_senses.stochastic(bars, 3, 1)

    assert np.isnan(line[:2]).all()
    assert line[2:].tolist() == [market_senses.MIDDLE] * 3


def test_stochastic_of_a_close_at_the_window_high_reads_100():
    high = np.array([1.0, 2.0, 3.0, 4.0])
    bars = {"low": high - 1, "high": high, "close": high}

    line = market_senses.stochastic(bars, 3, 1)

    assert line[2:].tolist() == pytest.approx([100.0, 100.0])


@pytest.mark.parametrize(
    ("name", "camel"),
    [("open_long_part", "openLongPart"), ("commission", "commission")],
)
def test_camel(name, camel):
    assert market_senses.camel(name) == camel
