"""Observable legacy OHLCV aggregation: clock labels, schema and reduction bits."""

from __future__ import annotations

import unittest

import exchange_calendars
import numpy as np
import pandas as pd

from autoquant.intervals import (
    IntervalContractError,
    aggregate_continuous_ohlcv,
    aggregate_xnys_session_ohlcv,
    validate_xnys_session_ohlcv,
)
from tests import interval_aggregation_oracle as legacy


HISTORY_ROWS = 30_001
SESSION_BASES = ("1m", "5m", "15m", "30m", "1h")


def feature_intervals(base: str, *, session: bool = False):
    for feature, minutes in legacy.MINUTES.items():
        if session and feature == "12h":
            continue
        if minutes > legacy.MINUTES[base] and minutes % legacy.MINUTES[base] == 0:
            yield feature


def market_bars(times: pd.DatetimeIndex, seed: int) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    size = len(times)
    opens = 100 * np.exp(rng.normal(0, 0.001, size=size).cumsum())
    closes = opens * np.exp(rng.normal(0, 0.002, size=size))
    volume = rng.lognormal(mean=8, sigma=1.5, size=size)
    # Leave long runs of ordinary fractional volume, then stress the very same
    # aggregation path with finite positive values hundreds of orders apart.
    tail = size // 3
    if tail:
        volume[-tail:] = 10.0 ** rng.uniform(-250, 250, size=tail)
    return pd.DataFrame(
        {
            "timestamp": times,
            "open": opens,
            "high": np.maximum(opens, closes) * (1 + rng.random(size) / 100),
            "low": np.minimum(opens, closes) * (1 - rng.random(size) / 100),
            "close": closes,
            "volume": volume,
        }
    )


class IntervalAggregationTests(unittest.TestCase):
    def assert_exact_bars(self, actual: pd.DataFrame, expected: pd.DataFrame) -> None:
        pd.testing.assert_frame_equal(
            actual,
            expected,
            check_dtype=True,
            check_index_type=True,
            check_column_type=True,
            check_exact=True,
            check_like=False,
        )
        for name in legacy.COLUMNS[1:]:
            self.assertEqual(
                actual[name].to_numpy().tobytes(),
                expected[name].to_numpy().tobytes(),
                name,
            )

    def test_hand_checked_right_closed_rounding_counterexample(self) -> None:
        # 00:00 and 04:00 are in different, incomplete buckets. Only rows
        # 01:00..03:00 count. Each +1 rounds back down in binary64; summing
        # with compensation instead would give 2**53 + 2.
        times = pd.date_range("2024-01-02", periods=5, freq="h", tz="UTC", unit="ns")
        base = pd.DataFrame(
            {
                "timestamp": times,
                "open": [70, 10, 13, 11, 80],
                "high": [90, 15, 17, 14, 95],
                "low": [60, 8, 12, 10, 64],
                "close": [75, 12, 14, 13, 86],
                "volume": [9.0, 2.0**53, 1.0, 1.0, 7.0],
            },
            index=pd.Index([20, 18, 16, 14, 12], name="source_row"),
        )
        expected = pd.DataFrame(
            [(times[3], 10.0, 17.0, 8.0, 13.0, 2.0**53)], columns=legacy.COLUMNS
        )
        self.assert_exact_bars(legacy.continuous(base, "1h", "3h"), expected)
        self.assert_exact_bars(aggregate_continuous_ohlcv(base, "1h", "3h"), expected)

    def test_full_continuous_histories(self) -> None:
        for i, (base, minutes) in enumerate(legacy.MINUTES.items()):
            if base == "1d":
                continue
            bars = market_bars(
                pd.date_range(
                    "2006-10-25",
                    periods=HISTORY_ROWS,
                    freq=f"{minutes}min",
                    tz="UTC",
                    unit=("us", "ns")[i % 2],
                ),
                seed=131 + minutes,
            )
            for feature in feature_intervals(base):
                with self.subTest(base=base, feature=feature):
                    expected = legacy.continuous(bars, base, feature)
                    self.assertFalse(expected.empty)
                    actual = aggregate_continuous_ohlcv(bars, base, feature)
                    self.assert_exact_bars(actual, expected)

    def test_full_xnys_histories(self) -> None:
        # Long enough for 30k hourly bars; even the 1m prefix crosses both a
        # DST transition and a scheduled early close. No partial last session.
        calendar = exchange_calendars.get_calendar(
            "XNYS", start="2006-10-25", end="2025-12-31"
        )
        for i, base in enumerate(SESSION_BASES):
            times, schedule = legacy.session_history(calendar.schedule, base, HISTORY_ROWS)
            bars = market_bars(times.as_unit(("ns", "us")[i % 2]), seed=813 + i)
            self.assertGreaterEqual(len(bars), HISTORY_ROWS)
            for feature in feature_intervals(base, session=True):
                with self.subTest(base=base, feature=feature):
                    expected = legacy.xnys(bars, schedule, feature)
                    self.assertFalse(expected.empty)
                    actual = aggregate_xnys_session_ohlcv(bars, base, feature)
                    self.assert_exact_bars(actual, expected)
