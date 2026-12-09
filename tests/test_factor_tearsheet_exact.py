"""Serialized (not tolerance-based) parity against the pre-optimization code."""

import json
import unittest

from time import perf_counter

import numpy as np
import pandas as pd

from autoquant import factor_tearsheet as tear
from tests import factor_tearsheet_oracle as oracle
from tests.bench_factor_tearsheet import seeded


class ExactTearSheetTests(unittest.TestCase):
    def test_group_path_order_and_state(self):
        # Unequal sizes and rotating names expose set-order-sensitive sums.
        # A missing/refused bar resets turnover/weights but not growth.
        f, c = seeded(89, 37)
        f = f.round(1)
        y = c.pct_change(fill_method=None)
        f.iloc[18] = 0
        y.iloc[9] = -1.5
        for count in (3, 5, 10):
            for target in (y, y.iloc[::-1, ::-1], y.iloc[:, 2:]):
                args = (f, target, count, {"baseCostBps": 4.75})
                self.assertEqual(
                    json.dumps(tear.group_path(*args)),
                    json.dumps(oracle.group_path(*args)),
                )

    def test_paired_ranks(self):
        rng = np.random.default_rng(347)
        for width in (3, 4, 30, 71, 300):
            f, c = seeded(197, width)
            f = f.round(1)
            f[rng.random(f.shape) < 0.03] = np.nan
            c[rng.random(c.shape) < 0.06] = np.nan
            f.iloc[2, 0] = np.inf
            c.iloc[4] = 3
            for right in (c, c.iloc[:-2, ::-1]):
                pd.testing.assert_series_equal(
                    tear.rank_correlation(f, right),
                    oracle.rank_correlation(f, right),
                    check_exact=True,
                )

    def test_non_float64_coercions(self):
        f, c = seeded(27, 14)
        ret = c.pct_change(fill_method=None)
        for dtype in ("float16", "float32", "Float32", "Float64"):
            args = f.astype(dtype), ret.astype(dtype), 3
            self.assertEqual(
                json.dumps(tear.group_path(*args)), json.dumps(oracle.group_path(*args))
            )
        # An integer rank need not survive the old mask's cast to float64.
        big = pd.DataFrame(
            np.tile(np.arange(14, dtype=np.int64) + 2**53, (27, 1)),
            index=f.index,
            columns=f.columns,
        )
        pd.testing.assert_series_equal(
            tear.rank_correlation(big, ret),
            oracle.rank_correlation(big, ret),
            check_exact=True,
        )

    def test_wide_hourly_budget(self):
        f, c = seeded()
        t = perf_counter()
        result = tear.compute_tearsheet(
            {"judge": {"quantiles": 5}},
            f,
            c,
            {"diagnosticForwardBars": [1, 4, 12, 24, 48], "primaryForwardBars": 4},
            "forward-return",
            "cross-sectional",
        )
        elapsed = perf_counter() - t
        self.assertLess(elapsed, 20, "wide hourly tear-sheet regression")
        for split in tear.SPLITS:
            data = result["splits"][split]
            self.assertGreater(len(data["path"]), 6000)
            self.assertEqual(len(data["icDecay"]), 48)
            self.assertEqual(len(data["autocorrelation"]), 48)
            self.assertEqual(len(data["signalDelay"]), 49)

    def test_full_evidence(self):
        rng = np.random.default_rng(71)
        for width in (7, 30, 135):
            f, c = seeded(199, width)
            f = f.round(1)
            f[rng.random(f.shape) < 0.12] = np.nan
            c[rng.random(c.shape) < 0.07] = np.nan
            for outcome in ("forward-return", "forward-realized-volatility"):
                args = (
                    {"judge": {"quantiles": 5}},
                    f,
                    c,
                    {"diagnosticForwardBars": [1, 2, 6], "primaryForwardBars": 2},
                    outcome,
                    "cross-sectional",
                    {"baseCostBps": 4.5},
                )
                new, old = (
                    tear.compute_tearsheet(*args),
                    oracle.compute_tearsheet(*args),
                )
                for split in tear.SPLITS:
                    for key, value in old["splits"][split].items():
                        with self.subTest(
                            width=width, outcome=outcome, split=split, key=key
                        ):
                            self.assertEqual(
                                json.dumps(new["splits"][split][key]), json.dumps(value)
                            )
                # The oracle predates the half-life inference; everything
                # else must stay byte-identical.
                for split in tear.SPLITS:
                    self.assertIn("delayHalfLife", new["splits"][split])
                    new["splits"][split].pop("delayHalfLife")
                self.assertEqual(json.dumps(new), json.dumps(old))
