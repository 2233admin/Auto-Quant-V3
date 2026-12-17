"""Lorentzian KNN example candidate: upstream parity, causality and placebo."""

from __future__ import annotations

import csv
import importlib.util
import itertools
import types
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from autoquant.factor.factor_runtime import FactorRuntimeError, evaluate_factor


ROOT = Path(__file__).resolve().parents[1]
CANDIDATE = ROOT / "examples" / "lorentzian_knn" / "candidate.py"
GOLDEN = ROOT / "tests" / "fixtures" / "lorentzian_knn_upstream_golden.csv"
_LOADS = itertools.count()


def load_candidate(variant: str | None = None) -> types.ModuleType:
    """Load an isolated module instance so VARIANT edits never leak."""

    spec = importlib.util.spec_from_file_location(
        f"lorentzian_candidate_{next(_LOADS)}", CANDIDATE
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if variant is not None:
        module.VARIANT = variant
    return module


LC = load_candidate()


def walk(bars: int, seed: int, persistence: float = 0.0) -> tuple[np.ndarray, ...]:
    """Fat-tailed walk; ``persistence`` loads each return on the last four."""

    state = np.random.RandomState(seed)
    shocks = state.standard_t(5, bars) * 0.008
    returns = np.zeros(bars)
    for i in range(bars):
        returns[i] = persistence * returns[max(0, i - 4) : i].sum() + shocks[i]
    close = 100.0 * np.exp(np.cumsum(returns))
    open_ = np.concatenate(([100.0], close[:-1]))
    span = np.abs(state.normal(0, 1, bars)) * 0.004 * close
    return (
        open_,
        np.maximum(open_, close) + span,
        np.minimum(open_, close) - span,
        close,
    )


def panel_from(frames: dict[str, tuple[np.ndarray, ...]]) -> pd.DataFrame:
    parts = []
    for asset, (open_, high, low, close) in frames.items():
        parts.append(
            pd.DataFrame(
                {
                    "asset": asset,
                    # Shorter histories start later and every asset ends together.
                    "timestamp": pd.date_range(
                        pd.Timestamp("2024-01-01", tz="UTC")
                        + pd.Timedelta(hours=5000 - len(close)),
                        periods=len(close),
                        freq="h",
                    ),
                    "open": open_,
                    "high": high,
                    "low": low,
                    "close": close,
                    "volume": 1.0,
                }
            )
        )
    panel = pd.concat(parts, ignore_index=True)
    return panel.sort_values(["timestamp", "asset"], kind="stable").reset_index(
        drop=True
    )


def score(ohlc: tuple[np.ndarray, ...], **options) -> np.ndarray:
    model = LC.lorentzian_frame(*ohlc, **options)
    return np.where(model["ready"], model["prediction"], np.nan)


def rank_ic(values: np.ndarray, close: np.ndarray, horizon: int) -> float:
    forward = pd.Series(close).shift(-horizon) / pd.Series(close) - 1.0
    frame = pd.DataFrame({"score": values, "forward": forward}).dropna()
    return float(frame["score"].rank().corr(frame["forward"].rank()))


def prefix_leaks(ohlc: tuple[np.ndarray, ...], cuts: range, **options) -> int:
    """Count decision bars whose value changes when later bars are withheld."""

    full = score(ohlc, **options)
    flagged = 0
    for cut in cuts:
        prefix = score(tuple(values[: cut + 1] for values in ohlc), **options)
        if not np.array_equal(prefix, full[: cut + 1], equal_nan=True):
            flagged += 1
    return flagged


class UpstreamParityTest(unittest.TestCase):
    """Golden outputs of the MIT upstream Python port (see make_upstream_golden.py)."""

    @classmethod
    def setUpClass(cls) -> None:
        with GOLDEN.open(newline="", encoding="utf-8") as handle:
            rows = list(csv.DictReader(handle))
        cls.golden = {
            key: np.array([float(row[key]) if row[key] else np.nan for row in rows])
            for key in rows[0]
        }
        cls.ohlc = tuple(cls.golden[key] for key in ("open", "high", "low", "close"))

    def assert_matches_golden(self, model: dict[str, np.ndarray]) -> None:
        expected_features = np.column_stack(
            [self.golden[f"f{column}"] for column in range(1, 6)]
        )
        for name, expected, actual in (
            ("features", expected_features, model["features"]),
            ("yhat1", self.golden["yhat1"], model["yhat1"]),
            ("yhat2", self.golden["yhat2"], model["yhat2"]),
        ):
            np.testing.assert_array_equal(np.isnan(actual), np.isnan(expected), name)
            difference = np.abs(np.nan_to_num(actual) - np.nan_to_num(expected))
            self.assertLessEqual(float(difference.max()), 1e-9, name)
        for name in ("prediction", "direction"):
            np.testing.assert_array_equal(model[name], self.golden[name], name)
        for name in ("buy", "sell", "volatility", "regime"):
            np.testing.assert_array_equal(
                model[name].astype(bool), self.golden[name].astype(bool), name
            )

    def test_upstream_window_mode_reproduces_upstream_port(self) -> None:
        self.assert_matches_golden(
            LC.lorentzian_frame(*self.ohlc, upstream_window=True)
        )

    def test_causal_mode_equals_upstream_within_max_bars_back(self) -> None:
        self.assertLess(len(self.ohlc[0]), LC.MAX_BARS_BACK)
        self.assert_matches_golden(LC.lorentzian_frame(*self.ohlc))

    def test_upstream_window_fails_the_prefix_audit(self) -> None:
        """Upstream starts predicting at ``last_bar_index - maxBarsBack``."""

        def compute(panel: pd.DataFrame, upstream_window: bool) -> pd.Series:
            features = LC.feature_matrix(
                panel["high"].to_numpy(),
                panel["low"].to_numpy(),
                panel["close"].to_numpy(),
            )
            labels = LC.upstream_labels(panel["close"].to_numpy())
            votes, _ = LC.approximate_votes(
                features, labels, max_bars_back=100, upstream_window=upstream_window
            )
            return pd.Series(votes, index=panel.index)

        panel = panel_from({"SYN": self.ohlc})
        for upstream_window, expected in ((True, "factor.lookahead"), (False, None)):
            module = types.ModuleType("upstream_window_probe")
            module.compute_factor = lambda frame, flag=upstream_window: compute(
                frame, flag
            )
            if expected is None:
                evaluate_factor(module, panel)
                continue
            with self.assertRaises(FactorRuntimeError) as raised:
                evaluate_factor(module, panel)
            self.assertEqual(raised.exception.code, expected)


class CausalityTest(unittest.TestCase):
    def test_window_never_reads_an_unknown_label(self) -> None:
        for delay in (0, LC.LABEL_HORIZON):
            for t, window in enumerate(LC._windows(300, 50, delay, False)):
                indices = range(300)[window]
                self.assertLessEqual(len(indices), 50)
                if indices:
                    self.assertLessEqual(max(indices), t - delay)

    def test_candidate_passes_prefix_audit_beyond_max_bars_back(self) -> None:
        panel = panel_from({"AAA": walk(2200, 1), "BBB": walk(2100, 2)})
        evaluation = evaluate_factor(load_candidate(), panel)
        self.assertEqual(len(evaluation.causality_cuts), 3)
        self.assertEqual(
            list(evaluation.components.values.columns), list(LC.FACTOR_COMPONENTS)
        )
        self.assertGreater(float(evaluation.values.notna().mean()), 0.95)
        self.assertTrue(
            set(evaluation.values.dropna().unique()) <= {k / 8 for k in range(-8, 9)}
        )

    def test_every_variant_satisfies_the_runtime_contract(self) -> None:
        panel = panel_from({"AAA": walk(420, 3)})
        for variant in LC.VARIANTS:
            with self.subTest(variant=variant):
                evaluation = evaluate_factor(load_candidate(variant), panel)
                self.assertGreater(int(evaluation.values.notna().sum()), 300)


class LabelAlignmentCanaryTest(unittest.TestCase):
    def test_labels_follow_the_pine_expression(self) -> None:
        close = np.array([5.0, 4.0, 3.0, 2.0, 6.0, 4.0, 3.0, 2.0, 2.0])
        upstream = LC.upstream_labels(close)
        # src[4] < src[0] -> short: label j compares close[j - 4] with close[j].
        np.testing.assert_array_equal(upstream, [0, 0, 0, 0, -1, 0, 0, 0, 1])
        forward = LC.forward_labels(close)
        np.testing.assert_array_equal(forward[:5], [1, 0, 0, 0, -1])
        self.assertTrue(np.isnan(forward[5:]).all())

    def test_one_bar_label_leak_is_flagged(self) -> None:
        leaks = {0: 0, 1: 0}
        for seed in (1, 2, 3):
            ohlc = walk(800, seed)
            for shift in leaks:
                leaks[shift] += prefix_leaks(
                    ohlc,
                    range(760, 799),
                    label_mode="forward",
                    search="exact",
                    label_shift=shift,
                )
        self.assertEqual(leaks[0], 0)
        self.assertGreater(leaks[1], 0)

    def test_future_labels_inflate_in_sample_ic(self) -> None:
        inflation = []
        for seed in (1, 2, 3):
            ohlc = walk(800, seed)
            honest, leaked = (
                rank_ic(
                    score(
                        ohlc, label_mode="forward", search="exact", label_shift=shift
                    ),
                    ohlc[3],
                    4,
                )
                for shift in (0, LC.LABEL_HORIZON)
            )
            inflation.append(leaked - honest)
        self.assertGreater(float(np.mean(inflation)), 0.1)


class PlaceboTest(unittest.TestCase):
    def test_causal_shuffle_reads_only_past_labels(self) -> None:
        labels = np.arange(500, dtype=float)
        shuffled = LC.causal_shuffle(labels)
        self.assertTrue((shuffled <= labels).all())
        np.testing.assert_array_equal(LC.causal_shuffle(labels[:300]), shuffled[:300])
        self.assertGreater(len(np.unique(shuffled)), 250)

    def test_shuffled_labels_remove_feature_label_information(self) -> None:
        real, placebo = [], []
        for seed in (1, 2, 3):
            ohlc = walk(1500, seed, persistence=-0.15)
            real.append(rank_ic(score(ohlc, search="exact"), ohlc[3], 4))
            placebo.append(
                rank_ic(score(ohlc, search="exact", placebo=True), ohlc[3], 4)
            )
        self.assertGreater(min(real), 0.15)
        self.assertLess(max(abs(value) for value in placebo), 0.1)


if __name__ == "__main__":
    unittest.main()
