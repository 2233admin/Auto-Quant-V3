"""Prepared horizon ranks must still use the pairwise population for each row."""

import unittest

import numpy as np
import pandas as pd

from autoquant.factor.factor_rank_targets import RankTargets
from tests.test_factor_daily_ic import original


class RankTargetTests(unittest.TestCase):
    def test_exact_zero_and_perfect_associations(self):
        left = pd.DataFrame([[1.0, 2.0, 3.0, 4.0]])
        targets = {0: pd.DataFrame([[2.0, 4.0, 1.0, 3.0]]), 1: left, 2: -left}
        with pd.option_context("mode.copy_on_write", True):
            actual = RankTargets(targets).correlations(left, minimum_assets=4)
        for h, right in targets.items():
            expected = original(left, right, rank=True)
            self.assertEqual(
                actual[h].to_numpy().tobytes(), expected.to_numpy().tobytes()
            )

    def test_same_rank_bits_for_full_partial_tied_and_reordered_axes(self):
        rng = np.random.default_rng(234)
        for n in (4, 17, 30, 256, 257):
            dates = pd.date_range("2020", periods=45, freq="h", tz="UTC")
            a = pd.DataFrame(
                rng.integers(-8, 8, (len(dates), n)).astype(float), index=dates
            )
            b = pd.DataFrame(rng.normal(size=a.shape), index=dates)
            a.iloc[3, :2] = np.nan
            a.iloc[6] = 1
            a.iloc[8] = np.inf
            b.iloc[3, 3:] = np.nan
            b.iloc[7] = 1
            b.iloc[8, 0] = -np.inf
            # Include mismatched axes and the entirely missing target tail.
            targets = {1: b, 4: b.shift(-4), 12: b.iloc[1::2, ::-1]}
            prepared = RankTargets(targets)
            for constant in (0.0, None):
                actual = prepared.correlations(
                    a, minimum_assets=4, constant_left_value=constant
                )
                for h, target in targets.items():
                    with self.subTest(width=n, horizon=h, constant=constant):
                        expected = original(
                            a, target, rank=True, constant_left_value=constant
                        )
                        pd.testing.assert_series_equal(
                            expected, actual[h], check_exact=True
                        )
                        self.assertEqual(
                            expected.to_numpy().tobytes(),
                            actual[h].to_numpy().tobytes(),
                        )
