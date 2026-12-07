"""Observable legacy OHLCV aggregation: clock labels, schema and reduction bits."""

from __future__ import annotations

import unittest

import pandas as pd

from autoquant.intervals import aggregate_continuous_ohlcv
from tests import interval_aggregation_oracle as legacy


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
