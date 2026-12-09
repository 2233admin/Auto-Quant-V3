"""Bit-for-bit contract for the cross-sectional style residual (no judge fixture)."""

import unittest

import numpy as np
import pandas as pd

from autoquant.factor.factor_rank_residual import cross_sectional_rank_residual


def _oracle(candidate, style, *, minimum_assets=4):
    """Frozen pandas row algorithm; don't import the template (it uses production)."""
    index = candidate.index.intersection(style.index)
    columns = candidate.columns.intersection(style.columns)
    output = pd.DataFrame(np.nan, index=index, columns=columns, dtype=float)
    for timestamp in index:
        pair = pd.DataFrame(
            {
                "candidate": candidate.loc[timestamp, columns],
                "style": style.loc[timestamp, columns],
            }
        ).dropna()
        if (
            len(pair) < minimum_assets
            or pair["candidate"].nunique() < 2
            or pair["style"].nunique() < 2
        ):
            continue
        y = pair["candidate"].rank(method="average", pct=True)
        x = pair["style"].rank(method="average", pct=True)
        y = y - float(y.mean())
        x = x - float(x.mean())
        denominator = float(np.dot(x, x))
        if denominator <= 1e-15:
            continue
        beta = float(np.dot(x, y) / denominator)
        output.loc[timestamp, pair.index] = y - beta * x
    return output


class RankResidualTests(unittest.TestCase):
    def assert_matches_oracle(self, candidate, style, **kwargs):
        expected = _oracle(candidate, style, **kwargs)
        actual = cross_sectional_rank_residual(candidate, style, **kwargs)
        pd.testing.assert_frame_equal(actual, expected, check_exact=True)
        # Includes canonical NaNs and signed zero (both ignored by pandas equality).
        np.testing.assert_array_equal(
            actual.to_numpy().view(np.uint64), expected.to_numpy().view(np.uint64)
        )

    def test_pairwise_filter_before_rank_and_minimum(self):
        a = pd.DataFrame(
            [
                [np.inf, np.inf, np.nan, -np.inf, -0.0, 0.0, 2],
                [0, 0, 0, 0, 8, 6, 7],
                [0, 1, 2, 3, 4, 5, 6],
                [1, 2, 3, np.nan, np.nan, np.nan, np.nan],
                [np.nan] * 7,
            ]
        )
        b = pd.DataFrame(
            [
                [2, 3, 5, -np.inf, np.inf, 2, np.nan],
                [0, 1, 2, 3, np.nan, np.nan, np.nan],
                [1] * 7,
                [1, 4, 2, 5, 3, 2, 9],
                [1, 2, 3, 4, 5, 6, 7],
            ]
        )
        for minimum in (-1, 3, 4, 5, 6, 8):
            with self.subTest(minimum=minimum):
                self.assert_matches_oracle(a, b, minimum_assets=minimum)

    def test_intersection_order_and_empty_axes(self):
        dates = pd.date_range("2024-01-01", periods=6, tz="UTC", name="time")
        cols = pd.Index(list("qcgzphea"), name="asset")
        rng = np.random.default_rng(51)
        a = pd.DataFrame(rng.normal(size=(6, 8)), dates, cols)
        b = pd.DataFrame(rng.normal(size=(6, 8)), dates, cols)
        self.assert_matches_oracle(
            a.iloc[[2, 1, 3, 0, 4]], b.iloc[::-2, [5, 1, 3, 0, 6]]
        )
        self.assert_matches_oracle(a.iloc[:0], b)
        self.assert_matches_oracle(a, b.iloc[:, :0])
        self.assert_matches_oracle(a.iloc[:3], b.iloc[3:])

    def test_order_sensitive_wide_rows(self):
        # Keep compact ranks in candidate column order, not style/sorted label order.
        # Exercise both all-present and discontiguous dot products across BLAS widths.
        for width in (5, 17, 30, 128, 257, 1025):
            rng = np.random.default_rng(98)
            style = np.array([rng.permutation(width) for _ in range(9)], dtype=float)
            candidate = rng.integers(0, width, size=style.shape).astype(float)
            candidate[1:, ::7] = np.nan
            style[1:, 1::13] = np.nan
            cols = rng.permutation(width)
            a = pd.DataFrame(candidate, columns=cols)
            b = pd.DataFrame(style, columns=cols).iloc[:, ::-1]
            with self.subTest(width=width):
                self.assert_matches_oracle(a, b)

    def test_self_projection_and_non_float_panels(self):
        a = pd.DataFrame([[6, 2, 8, 5, 3], [2, 1, 3, 1, 5]])
        self.assert_matches_oracle(a.astype(float), a.astype(float))
        for panel in (a + 2**53, a.astype("Float64"), a.astype(str)):
            with self.subTest(dtype=panel.dtypes.iloc[0]):
                self.assert_matches_oracle(panel, a)

    def test_duplicate_index_not_silently_deduplicated(self):
        a = pd.DataFrame(np.ones((2, 5)), index=["repeated", "repeated"])
        with self.assertRaises(ValueError):
            cross_sectional_rank_residual(a, a)
