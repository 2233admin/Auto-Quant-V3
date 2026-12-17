"""WaveTrend 3D candidate: Pine parity, Factor contract, and causality."""

from __future__ import annotations

import importlib.util
import math
import unittest
from pathlib import Path
from types import ModuleType, SimpleNamespace

import numpy as np
import pandas as pd

from autoquant.factor.factor_components import validate_factor_component_metadata
from autoquant.factor.factor_runtime import (
    FactorRuntimeError,
    build_factor_panel,
    evaluate_factor,
)


ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "examples" / "wavetrend_3d"
TOLERANCE = 1e-9


def load_module(name: str, *, variant: str | None = None) -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        f"wavetrend_3d_{name}_{variant or 'default'}".replace("-", "_"),
        EXAMPLE / f"{name}.py",
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if variant is not None:
        module.VARIANT = variant
    return module


CANDIDATE = load_module("candidate")
REFERENCE = load_module("pine_reference")


def random_walk(seed: int, bars: int, start: float = 100.0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return start * np.exp(np.cumsum(rng.normal(0.0, 0.01, bars)))


def regime_fixture() -> np.ndarray:
    """Trend, chop, a 60-bar flat stretch (zero quadratic mean), then a crash."""

    rng = np.random.default_rng(59)
    trend = 100.0 * np.exp(np.cumsum(0.004 + rng.normal(0.0, 0.006, 300)))
    chop = trend[-1] * np.exp(np.cumsum(rng.normal(0.0, 0.012, 250)))
    flat = np.full(60, chop[-1])
    crash = flat[-1] * np.exp(np.cumsum(-0.006 + rng.normal(0.0, 0.015, 240)))
    return np.concatenate([trend, chop, flat, crash])


def reference_arrays(close: np.ndarray) -> dict[str, np.ndarray]:
    raw = REFERENCE.reference_wavetrend_3d(close.tolist())
    return {
        name: np.array([math.nan if value is None else value for value in values])
        for name, values in raw.items()
    }


def frames_for(closes: dict[str, np.ndarray]) -> dict[str, pd.DataFrame]:
    frames = {}
    for asset, close in closes.items():
        timestamps = pd.date_range(
            "2026-01-01T01:00:00Z", periods=len(close), freq="1h"
        )
        frames[asset] = pd.DataFrame(
            {
                "timestamp": timestamps,
                "open": close * 0.999,
                "high": close * 1.004,
                "low": close * 0.995,
                "close": close,
                "volume": 1_000.0 + np.arange(len(close)),
            }
        )
    return frames


class PineParityTests(unittest.TestCase):
    def assert_parity(self, close: np.ndarray) -> dict[str, np.ndarray]:
        vectorised = CANDIDATE.wavetrend_3d(close)
        reference = reference_arrays(close)
        self.assertEqual(list(vectorised), list(CANDIDATE.FACTOR_COMPONENTS))
        self.assertEqual(set(vectorised), set(reference))
        for name, expected in reference.items():
            actual = vectorised[name]
            with self.subTest(component=name):
                np.testing.assert_array_equal(np.isnan(actual), np.isnan(expected))
                finite = ~np.isnan(expected)
                self.assertTrue(finite.any())
                self.assertLessEqual(
                    float(np.max(np.abs(actual[finite] - expected[finite]))),
                    TOLERANCE,
                )
        return reference

    def test_random_walk_matches_bar_by_bar_reference(self) -> None:
        reference = self.assert_parity(random_walk(7, 1500))
        self.assertEqual(
            int(np.flatnonzero(~np.isnan(reference["wt3d_normal"]))[0]), 51
        )
        for name in ("wt3d_cross", "wt3d_trigger_wave", "wt3d_zone"):
            self.assertTrue((np.nan_to_num(reference[name]) != 0).any(), name)

    def test_flat_stretch_restarts_filters_like_pine(self) -> None:
        close = regime_fixture()
        reference = self.assert_parity(close)
        normal = reference["wt3d_normal"]
        # A zero quadratic mean makes derivative / 0 missing inside the flat
        # stretch; the dual-pole filter then restarts from zero state.
        self.assertTrue(np.isnan(normal[601:610]).all())
        self.assertTrue(np.isfinite(normal[610]))
        self.assertTrue(np.isfinite(normal[-1]))
        self.assertTrue((reference["wt3d_trigger_wave"] == 1.0).any())

    def test_filter_has_unit_dc_gain_and_kernel_windows(self) -> None:
        constant = np.full(400, 0.3)
        filtered = CANDIDATE.dual_pole_filter(constant, 50.0)
        self.assertAlmostEqual(float(filtered[-1]), 0.3, places=12)
        series = np.arange(20, dtype=float)
        trend = CANDIDATE.gaussian_kernel(series, 6, 6)
        signal = CANDIDATE.gaussian_kernel(series, 3, 2)
        self.assertEqual(int(np.isnan(trend).sum()), 7)
        self.assertEqual(int(np.isnan(signal).sum()), 3)
        weights = [math.exp(-(i**2) / 72.0) for i in range(8)]
        expected = sum((19 - i) * w for i, w in enumerate(weights)) / sum(weights)
        self.assertAlmostEqual(float(trend[-1]), expected, places=12)
        bounded = CANDIDATE.pine_tanh(np.array([-50.0, 0.0, 50.0]))
        np.testing.assert_allclose(bounded, [-1.0, 0.0, 1.0])


class FactorContractTests(unittest.TestCase):
    def panel(self) -> pd.DataFrame:
        return build_factor_panel(
            frames_for(
                {
                    "BTC": random_walk(11, 420, 60_000.0),
                    "ETH": random_walk(12, 420, 3_000.0),
                }
            )
        )

    def test_component_metadata_is_bounded_and_cross_sectional(self) -> None:
        metadata = validate_factor_component_metadata(CANDIDATE)
        assert metadata is not None
        self.assertEqual(len(metadata), 12)
        self.assertEqual(
            {value["role"] for value in metadata.values()},
            {"cross-sectional-score"},
        )

    def test_every_variant_passes_prefix_and_determinism_audit(self) -> None:
        panel = self.panel()
        for variant in CANDIDATE.VARIANTS:
            with self.subTest(variant=variant):
                evaluation = evaluate_factor(
                    load_module("candidate", variant=variant), panel
                )
                self.assertEqual(len(evaluation.causality_cuts), 3)
                assert evaluation.components is not None
                self.assertEqual(
                    list(evaluation.components.values.columns),
                    list(CANDIDATE.FACTOR_COMPONENTS),
                )
                self.assertTrue(np.isfinite(evaluation.values.to_numpy()).any())

    def test_panel_components_match_reference_per_asset(self) -> None:
        panel = self.panel()
        components = CANDIDATE.compute_factor_components(panel)
        factor = CANDIDATE.compute_factor(panel)
        for _asset, rows in panel.groupby("asset", sort=False):
            reference = reference_arrays(rows["close"].to_numpy(dtype=float))
            for name, expected in reference.items():
                actual = components.loc[rows.index, name].to_numpy(dtype=float)
                np.testing.assert_array_equal(np.isnan(actual), np.isnan(expected))
                np.testing.assert_allclose(actual, expected, rtol=0, atol=TOLERANCE)
            np.testing.assert_allclose(
                factor.loc[rows.index].to_numpy(dtype=float),
                reference["wt3d_normal"],
                rtol=0,
                atol=TOLERANCE,
            )

    def test_centred_kernel_variant_is_rejected_as_lookahead(self) -> None:
        def centred(panel: pd.DataFrame) -> pd.Series:
            slow = CANDIDATE.compute_factor_components(panel)["wt3d_slow"]
            return slow.groupby(panel["asset"], sort=False).transform(
                lambda values: values.rolling(9, center=True).mean()
            )

        with self.assertRaises(FactorRuntimeError) as raised:
            evaluate_factor(SimpleNamespace(compute_factor=centred), self.panel())
        self.assertEqual(raised.exception.code, "factor.lookahead")

    def test_baselines_follow_declared_definitions(self) -> None:
        close = random_walk(5, 300)
        momentum = CANDIDATE._variant_score("momentum-sign-4", close)
        np.testing.assert_array_equal(momentum[4:], np.sign(close[4:] - close[:-4]))
        self.assertTrue(np.isnan(momentum[:4]).all())
        thresholds = CANDIDATE._variant_score("rsi-threshold", close)
        self.assertTrue(np.isnan(thresholds[:14]).all())
        self.assertTrue(set(np.unique(thresholds[14:])) <= {-1.0, 0.0, 1.0})


if __name__ == "__main__":
    unittest.main()
