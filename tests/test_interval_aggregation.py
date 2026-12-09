"""Observable legacy OHLCV aggregation: clock labels, schema and reduction bits."""

from __future__ import annotations

import unittest
from collections.abc import Iterator

import exchange_calendars
import numpy as np
import pandas as pd

from autoquant.data.intervals import (
    IntervalContractError,
    aggregate_continuous_ohlcv,
    aggregate_xnys_session_ohlcv,
    validate_xnys_session_ohlcv,
)
from tests import interval_aggregation_oracle as legacy


HISTORY_ROWS = 30_001
SESSION_BASES = ("1m", "5m", "15m", "30m", "1h")


def feature_intervals(base: str, *, session: bool = False) -> Iterator[str]:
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
            times, schedule = legacy.session_history(
                calendar.schedule, base, HISTORY_ROWS
            )
            bars = market_bars(times.as_unit(("ns", "us")[i % 2]), seed=813 + i)
            self.assertGreaterEqual(len(bars), HISTORY_ROWS)
            for feature in feature_intervals(base, session=True):
                with self.subTest(base=base, feature=feature):
                    expected = legacy.xnys(bars, schedule, feature)
                    self.assertFalse(expected.empty)
                    actual = aggregate_xnys_session_ohlcv(bars, base, feature)
                    self.assert_exact_bars(actual, expected)

    def test_sum_in_source_dtype_before_casting_to_float(self) -> None:
        # Black Friday has three hourly rows plus one short terminal row.
        # Give continuous the same volumes: its fourth row is *not* a bar.
        schedule = exchange_calendars.get_calendar(
            "XNYS", start="2024-11-29", end="2024-12-02"
        ).schedule.iloc[:1]
        session, _ = legacy.session_history(schedule, "1h", min_rows=4)
        utc = pd.date_range("2024-11-29T01:00Z", periods=4, freq="h")
        cases = (
            ("float64", [2**53, 1, 1, 7], 2**53),
            ("float32", [2**24, 1, 1, 7], 2**24),
            ("uint64", [2**63, 2**63, 1, 7], 1),  # wraps modulo 2**64
            ("int64", [2**53 + 1, 1, 1, 7], 2**53 + 4),
            ("Int64", [2**53 + 1, 1, 1, 7], 2**53 + 4),
            ("Float32", [2**24, 1, 1, 7], 2**24),
        )
        for i, (dtype, volumes, first_sum) in enumerate(cases):
            unit = ("us", "ns", "s", "ms")[i % 4]
            for clock, times in (("continuous", utc), ("xnys", session)):
                with self.subTest(clock=clock, dtype=dtype, unit=unit):
                    bars = market_bars(times.as_unit(unit), seed=119)
                    for col in ("open", "high", "low", "close"):
                        bars[col] = bars[col].round().astype(dtype)
                    bars["volume"] = pd.Series(volumes, dtype=dtype)
                    if clock == "continuous":
                        expected = legacy.continuous(bars, "1h", "3h")
                        actual = aggregate_continuous_ohlcv(bars, "1h", "3h")
                    else:
                        expected = legacy.xnys(bars, schedule, "3h")
                        actual = aggregate_xnys_session_ohlcv(bars, "1h", "3h")
                    self.assertEqual(expected["volume"].iloc[0], float(first_sum))
                    self.assert_exact_bars(actual, expected)

    def test_continuous_datetime_limits_match_grouper(self) -> None:
        early = market_bars(
            pd.date_range("1677-09-21 04:00", periods=3, freq="h", tz="UTC", unit="ns"),
            seed=7,
        )
        self.assert_exact_bars(
            aggregate_continuous_ohlcv(early, "1h", "3h"),
            legacy.continuous(early, "1h", "3h"),
        )
        late = market_bars(
            pd.date_range("2262-04-11 23:00", periods=1, freq="h", tz="UTC", unit="ns"),
            seed=7,
        )
        for aggregate in (legacy.continuous, aggregate_continuous_ohlcv):
            with self.assertRaises(pd.errors.OutOfBoundsDatetime):
                aggregate(late, "1h", "1d")

    def test_sparse_session_volume_preserves_boolean_selection_dtype(self) -> None:
        schedule = exchange_calendars.get_calendar(
            "XNYS", start="2024-11-29", end="2024-12-02"
        ).schedule
        times, schedule = legacy.session_history(schedule, "1h", min_rows=11)
        bars = market_bars(times, seed=7)
        bars["volume"] = pd.arrays.SparseArray(
            np.resize(np.array([2**63, 2**63, 1, 1], dtype="uint64"), len(bars)),
            fill_value=1,
        )
        for length in (4, 11):
            frame = bars.iloc[:length]
            for feature in ("3h", "1d"):
                with self.subTest(length=length, feature=feature):
                    self.assert_exact_bars(
                        aggregate_xnys_session_ohlcv(frame, "1h", feature),
                        legacy.xnys(
                            frame,
                            schedule.iloc[:1] if length == 4 else schedule,
                            feature,
                        ),
                    )

    def test_continuous_no_complete_bucket_has_object_columns(self) -> None:
        times = pd.date_range("2024-11-29T02:00Z", periods=3, freq="h")
        bars = market_bars(times, seed=32)
        # Even three consecutive rows cannot produce a 3h bar across the
        # 03:00 boundary. Do not leak typed empty arrays into the result.
        expected = pd.DataFrame([], columns=legacy.COLUMNS, dtype=object)
        for length in (0, 1, 3):
            with self.subTest(length=length):
                actual = aggregate_continuous_ohlcv(bars.iloc[:length], "1h", "3h")
                self.assert_exact_bars(actual, expected)

    def test_continuous_rejects_gaps_duplicates_and_shifted_grid(self) -> None:
        times = pd.date_range("2024-11-29T01:00Z", periods=8, freq="h", unit="ns")
        bars = market_bars(times, seed=711)
        for label, code, bad in (
            ("bucket start", "interval.gap", bars.drop(index=3)),
            ("bucket middle", "interval.gap", bars.drop(index=4)),
            ("bucket end", "interval.gap", bars.drop(index=5)),
            ("duplicate", "interval.order", bars.iloc[[0, 1, 1, 2]]),
            (
                "off grid",
                "interval.boundary",
                bars.assign(timestamp=times + pd.Timedelta("1ns")),
            ),
        ):
            with self.subTest(case=label):
                with self.assertRaises(IntervalContractError) as caught:
                    aggregate_continuous_ohlcv(bad, "1h", "3h")
                self.assertEqual(caught.exception.code, code)

    def test_xnys_accepts_only_exact_complete_sessions(self) -> None:
        schedule = exchange_calendars.get_calendar(
            "XNYS", start="2024-11-27", end="2024-12-02"
        ).schedule
        # Normal Wednesday, Friday early close, normal Monday. Thursday
        # (Thanksgiving) and the weekend require no rows.
        times, _ = legacy.session_history(schedule, "1h", min_rows=7 + 4 + 7)
        for unit in ("us", "ns"):
            with self.subTest(unit=unit):
                bars = market_bars(times.as_unit(unit), seed=88)
                valid = validate_xnys_session_ohlcv(bars, "1h")
                self.assert_exact_bars(valid, bars)

        bars = market_bars(times.as_unit("ns"), seed=88)
        shifted = bars.copy()
        shifted.loc[2, "timestamp"] += pd.Timedelta("1ns")
        at_open = bars.copy()
        at_open.loc[0, "timestamp"] = schedule["open"].iloc[0]
        after_hours = bars.copy()
        after_hours.loc[10, "timestamp"] += pd.Timedelta("1ns")
        cases = (
            ("no sessions", bars.iloc[:0], "interval.empty-data"),
            ("first truncated", bars.iloc[1:], "interval.session-panel"),
            ("last truncated", bars.iloc[:-1], "interval.session-panel"),
            ("gap", bars.drop(index=2), "interval.session-panel"),
            (
                "whole session absent",
                bars.drop(index=range(7, 11)),
                "interval.session-panel",
            ),
            ("duplicate", bars.iloc[[0, 0, *range(1, len(bars))]], "interval.order"),
            ("in session off grid", shifted, "interval.session-panel"),
            ("at open", at_open, "interval.off-session"),
            ("after early close", after_hours, "interval.off-session"),
        )
        for label, bad, code in cases:
            with self.subTest(case=label):
                with self.assertRaises(IntervalContractError) as caught:
                    validate_xnys_session_ohlcv(bad, "1h")
                self.assertEqual(caught.exception.code, code)
                with self.assertRaises(IntervalContractError) as caught:
                    aggregate_xnys_session_ohlcv(bad, "1h", "3h")
                self.assertEqual(caught.exception.code, code)

    def test_unsupported_pairs_are_not_aggregated(self) -> None:
        times = pd.date_range("2024-11-29T01:00Z", periods=6, freq="h")
        bars = market_bars(times, seed=81)
        for aggregate, base, feature, code in (
            (aggregate_continuous_ohlcv, "1h", "1h", "interval.order"),
            (aggregate_continuous_ohlcv, "3h", "4h", "interval.non-divisible"),
            (aggregate_xnys_session_ohlcv, "1h", "12h", "interval.session-feature"),
            (aggregate_xnys_session_ohlcv, "3h", "6h", "interval.session-base"),
        ):
            with self.subTest(aggregate=aggregate.__name__, base=base, feature=feature):
                with self.assertRaises(IntervalContractError) as caught:
                    aggregate(bars, base, feature)
                self.assertEqual(caught.exception.code, code)
