"""Exercise the materialized asset loader used by the frozen Factor Judge."""

from __future__ import annotations

import json
import tempfile
import time
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from autoquant.data.intervals import (
    IntervalContractError,
    configurable_interval_surface,
    interval_surface,
    load_multi_interval_asset,
)
from tests import interval_aggregation_oracle as legacy

FEATURES = ("3h", "4h", "6h", "12h", "1d")


def snapshot(root: Path) -> Path:
    directory = root / "ohlcv"
    for interval in ("1h", *FEATURES):
        (directory / interval).mkdir(parents=True)
    (directory / "snapshot.json").write_text(
        json.dumps(
            {
                "schemaVersion": 2,
                "intervalSurface": interval_surface(FEATURES).to_dict(),
            }
        ),
        encoding="utf-8",
    )
    return directory


def materialize(root: Path) -> dict[str, pd.DataFrame]:
    directory = snapshot(root)
    times = pd.date_range("2025-01-02T14:00Z", periods=121, freq="h")
    rng = np.random.default_rng(9356)
    opens, closes = rng.uniform(2, 200, (2, len(times)))
    base = pd.DataFrame(
        {
            "timestamp": times,
            "open": opens,
            "high": np.maximum(opens, closes) + 1,
            "low": np.minimum(opens, closes) - 1,
            "close": closes,
            "volume": rng.lognormal(3, 2, len(times)),
        }
    )
    frames = {"1h": base, **{i: legacy.continuous(base, "1h", i) for i in FEATURES}}
    # Reconciliation permits a small difference. Decisions must expose the
    # materialization, never the recomputed aggregate used to verify it.
    frames["3h"]["volume"] *= 1 + 2e-10
    for i, frame in frames.items():
        path = directory / i / "A.csv"
        frame.to_csv(path, index=False, date_format="%Y-%m-%dT%H:%M:%SZ")
        # read_csv's float parser, not the original in-memory numbers, rules.
        frames[i] = pd.read_csv(path)
        frames[i]["timestamp"] = pd.to_datetime(frames[i]["timestamp"], utc=True)
    return frames


def old_alignment(frames: dict[str, pd.DataFrame]) -> pd.DataFrame:
    """Legacy backward as-of and ordinal mapping, independent of loader internals."""
    result = frames["1h"].copy()
    ordinal = pd.Series(np.arange(len(result)), index=result["timestamp"])
    for i in FEATURES:
        close = f"bar_close__{i}"
        higher = frames[i].rename(
            columns={
                c: close if c == "timestamp" else f"{c}__{i}" for c in legacy.COLUMNS
            }
        )
        result = pd.merge_asof(
            result, higher, left_on="timestamp", right_on=close, direction="backward"
        )
        visible = result[close].dropna()
        result[f"age_bars__{i}"] = (
            (result.loc[visible.index, "timestamp"].map(ordinal) - visible.map(ordinal))
            .astype("Int64")
            .reindex(result.index)
        )
    return result


class WideIntervalLoadingTests(unittest.TestCase):
    def test_materialized_values_ages_and_clipped_history_exact(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            expected = old_alignment(materialize(root))
            for start, end in [(0, 120), (19, 73), (121, 125)]:
                times = expected["timestamp"].iloc[0] + pd.to_timedelta(
                    [start, end], unit="h"
                )
                actual = load_multi_interval_asset(
                    root, "A", start=str(times[0]), end=str(times[1])
                )
                pd.testing.assert_frame_equal(
                    actual,
                    expected.iloc[start : end + 1].reset_index(drop=True),
                    check_exact=True,
                )

    def test_corrupt_materialization_rejected_on_next_call_outside_window(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            frames = materialize(root)
            when = str(frames["1h"]["timestamp"].iloc[0])
            self.assertEqual(
                len(load_multi_interval_asset(root, "A", start=when, end=when)), 1
            )
            for i in FEATURES:
                with self.subTest(interval=i):
                    path = root / "ohlcv" / i / "A.csv"
                    original = path.read_bytes()
                    altered = pd.read_csv(path)
                    altered.loc[len(altered) - 1, "volume"] *= 2
                    altered.to_csv(path, index=False)
                    with self.assertRaises(IntervalContractError) as caught:
                        load_multi_interval_asset(root, "A", start=when, end=when)
                    self.assertEqual(caught.exception.code, "interval.reconciliation")
                    path.write_bytes(original)

    def test_session_loader_checks_grid_and_uses_short_terminal_bucket(self):
        # Black Friday: three hourly bars plus a half hour to session close.
        # Serialize a non-UTC offset; the canonical public frame is in UTC.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            directory = root / "ohlcv"
            surface = configurable_interval_surface(
                "1h",
                ["3h", "1d"],
                {
                    "clock": "session",
                    "calendar": "XNYS",
                    "timezone": "America/New_York",
                },
            )
            stamps = [
                f"2024-11-29T{t}:00-05:00" for t in ("10:30", "11:30", "12:30", "13:00")
            ]
            for interval, closes, volumes in [
                ("1h", stamps, [3, 5, 7, 11]),
                ("3h", stamps[2:], [15, 11]),
                ("1d", stamps[3:], [26]),
            ]:
                (directory / interval).mkdir(parents=True)
                frame = pd.DataFrame(
                    {
                        "timestamp": closes,
                        "open": 2,
                        "high": 4,
                        "low": 1,
                        "close": 3,
                        "volume": volumes,
                    }
                )
                frame.to_csv(directory / interval / "A.csv", index=False)
            (directory / "snapshot.json").write_text(
                json.dumps({"schemaVersion": 3, "intervalSurface": surface.to_dict()}),
                encoding="utf-8",
            )
            actual = load_multi_interval_asset(
                root, "A", start=stamps[2], end=stamps[3]
            )
            pd.testing.assert_series_equal(
                actual["timestamp"],
                pd.Series(pd.to_datetime(stamps[2:], utc=True), name="timestamp"),
            )
            self.assertEqual(actual["volume__3h"].tolist(), [15, 11])
            self.assertTrue(pd.isna(actual["volume__1d"].iloc[0]))
            self.assertEqual(actual["volume__1d"].iloc[1], 26)
            path = directory / "1h" / "A.csv"
            pd.read_csv(path).iloc[1:].to_csv(path, index=False)
            with self.assertRaises(IntervalContractError) as caught:
                load_multi_interval_asset(root, "A", start=stamps[2], end=stamps[3])
            self.assertEqual(caught.exception.code, "interval.session-panel")

    def test_30_assets_32000_hours_materialized_load_budget(self):
        # Construct each clock independently on an exact UTC grid. Integer
        # volumes occur in the real snapshot; they must not cost a pandas
        # Series slice per bucket. Fixture construction is not timed.
        hours = 32_000
        timestamps = pd.date_range(
            "2020-01-01T01:00Z", periods=hours, freq="h"
        ).strftime("%Y-%m-%dT%H:%M:%SZ")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            directory = snapshot(root)
            for interval in ("1h", *FEATURES):
                width = legacy.MINUTES[interval] // 60
                for a in range(30):
                    frame = pd.DataFrame(
                        {
                            "timestamp": timestamps[width - 1 :: width],
                            "open": 10 + a,
                            "high": 13 + a,
                            "low": 9 + a,
                            "close": 12 + a,
                            "volume": (a + 1) * width,
                        }
                    )
                    frame.to_csv(directory / interval / f"A{a}.csv", index=False)
            before = time.perf_counter()
            results = [
                load_multi_interval_asset(
                    root, f"A{a}", start=timestamps[0], end=timestamps[-1]
                )
                for a in range(30)
            ]
            elapsed = time.perf_counter() - before
            for a, frame in enumerate(results):
                self.assertEqual(frame.shape, (hours, 41))
                self.assertEqual(frame["volume__1d"].iloc[-1], 24 * (a + 1))
                self.assertEqual(frame["age_bars__1d"].iloc[-1], hours % 24)
            self.assertLess(elapsed, 20.0)
