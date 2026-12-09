"""Original per-timestamp Factor IC definitions, retained as bitwise oracles."""

import math
import time
import unittest

import numpy as np
import pandas as pd

from autoquant.factor.factor_daily_ic import (
    daily_pearson_correlation,
    daily_rank_correlation,
)


def original(left, right, *, rank, minimum_assets=4, constant_left_value=None):
    values = {}
    for timestamp in left.index.intersection(right.index):
        pair = pd.DataFrame(
            {"left": left.loc[timestamp], "right": right.loc[timestamp]}
        ).dropna()
        if len(pair) < minimum_assets or pair["right"].nunique() < 2:
            continue
        if pair["left"].nunique() < 2:
            if rank and constant_left_value is not None:
                values[timestamp] = float(constant_left_value)
            continue
        x, y = pair["left"], pair["right"]
        if rank:
            x, y = x.rank(method="average"), y.rank(method="average")
        value = x.corr(y)
        if value is not None and math.isfinite(float(value)):
            values[timestamp] = float(value)
    return pd.Series(values, dtype=float).sort_index()


class DailyICTests(unittest.TestCase):
    def test_correlation_bits_masks_and_axes(self):
        rng = np.random.default_rng(8392)
        for width in (4, 17, 30, 72):
            dates = pd.date_range(
                "2021", periods=52, freq="h", tz="UTC", name="timestamp"
            )
            left = pd.DataFrame(rng.normal(size=(len(dates), width)), index=dates)
            right = left * 0.1 + rng.normal(size=left.shape)
            left.iloc[::3, :3] = np.nan
            right.iloc[::4, 2:5] = np.nan
            left.iloc[::9] = 1.1
            right.iloc[::8] = 1.1
            right.iloc[10, 2] = np.inf
            left.iloc[:, 3:5] = 2.5
            for rhs in (
                right,
                right.iloc[1::2, ::-1],
                right.iloc[0:0],
                right.iloc[:, 0:2],
            ):
                for rank in (True, False):
                    with self.subTest(width=width, shape=rhs.shape, rank=rank):
                        a = original(left, rhs, rank=rank, constant_left_value=0.0)
                        b = (
                            daily_rank_correlation(left, rhs, constant_left_value=0.0)
                            if rank
                            else daily_pearson_correlation(left, rhs)
                        )
                        pd.testing.assert_series_equal(a, b, check_exact=True)
                        self.assertEqual(a.to_numpy().tobytes(), b.to_numpy().tobytes())

    def test_wide_hourly_rank_and_pearson(self):
        rng = np.random.default_rng(30)
        index = pd.date_range("2015", periods=32_000, freq="h")
        factors = pd.DataFrame(rng.normal(size=(len(index), 30)), index=index)
        outcomes = pd.DataFrame(rng.normal(size=factors.shape), index=index)
        start = time.perf_counter()
        rank = daily_rank_correlation(factors, outcomes)
        pearson = daily_pearson_correlation(factors, outcomes)
        self.assertLess(time.perf_counter() - start, 4.0)
        self.assertEqual(len(rank), len(index))
        for actual, ranked in ((rank, True), (pearson, False)):
            expected = original(
                factors.iloc[::1000], outcomes.iloc[::1000], rank=ranked
            )
            self.assertEqual(
                actual.loc[expected.index].to_numpy().tobytes(),
                expected.to_numpy().tobytes(),
            )
