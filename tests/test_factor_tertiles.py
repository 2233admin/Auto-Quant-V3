"""Oracle comparisons for the Factor Lab's original per-date pandas calculation."""

import unittest

import numpy as np
import pandas as pd

from autoquant.factor.factor_tertiles import daily_quantile_outcomes


def _legacy(factors, returns, *, minimum_assets=4):
    # Keep this independent of the template: it imports the optimized helper.
    rows = []
    for timestamp in factors.index.intersection(returns.index):
        pair = pd.DataFrame(
            {"factor": factors.loc[timestamp], "outcome": returns.loc[timestamp]}
        ).dropna()
        if len(pair) < minimum_assets or pair["factor"].nunique() < 3:
            continue
        ordered = pair.sort_values(["factor"], kind="mergesort")
        groups = np.array_split(np.arange(len(ordered)), 3)
        low, middle, high = (float(ordered.iloc[g]["outcome"].mean()) for g in groups)
        rows.append(
            {
                "timestamp": timestamp,
                "low": low,
                "middle": middle,
                "high": high,
                "high_minus_low": high - low,
            }
        )
    if not rows:
        return pd.DataFrame(
            columns=("low", "middle", "high", "high_minus_low"),
            index=pd.DatetimeIndex([], name="timestamp"),
        )
    return pd.DataFrame(rows).set_index("timestamp").sort_index()


def _assert_oracle(factors, returns, **kwargs):
    expected = _legacy(factors, returns, **kwargs)
    actual = daily_quantile_outcomes(factors, returns, **kwargs)
    pd.testing.assert_frame_equal(
        actual,
        expected,
        check_exact=True,
        check_index_type=True,
        check_column_type=True,
    )
    if not expected.empty:
        np.testing.assert_array_equal(
            actual.to_numpy().view(np.uint64), expected.to_numpy().view(np.uint64)
        )
    return actual


class DailyQuantileOutcomesTests(unittest.TestCase):
    def test_ties_follow_pair_alignment_and_split_remainders(self):
        cols = list("gedcabf")
        factors = pd.DataFrame([[0, 1, 1, 1, 1, 2, 2]], columns=cols, dtype=float)
        returns = pd.DataFrame([[1, 2, 4, 8, 16, 32, 64]], columns=cols, dtype=float)
        for labels in (cols, sorted(cols), [*reversed(cols[1:]), "x"]):
            with self.subTest(labels=labels):
                _assert_oracle(factors, returns.reindex(columns=labels))

    def test_seeded_variable_breadth_missingness_and_date_alignment(self):
        rng = np.random.default_rng(5721)
        dates = pd.date_range("2020-01-01", periods=83, tz="America/New_York")
        assets = rng.permutation(31)
        scores = rng.integers(-4, 5, (80, 31)).astype(float)
        outcomes = rng.normal(size=scores.shape) * 10.0 ** rng.integers(
            -15, 15, scores.shape
        )
        scores[rng.random(scores.shape) < 0.2] = np.nan
        outcomes[rng.random(scores.shape) < 0.3] = np.nan
        scores[5:8] = 0.0
        scores[8, :10] = np.inf
        factors = pd.DataFrame(scores, dates[:80], assets).iloc[::-1]
        returns = pd.DataFrame(outcomes, dates[3:], assets).iloc[:, ::-1]
        for minimum in (2, 4, 19):
            with self.subTest(minimum=minimum):
                result = _assert_oracle(factors, returns, minimum_assets=minimum)
                self.assertFalse(result.empty)

    def test_rejected_rows_return_legacy_untyped_empty_frame(self):
        dates = pd.date_range("2024-01-01", periods=3, tz="UTC")
        factors = pd.DataFrame(
            [[0, 1, 2, np.nan], [1, 0, 0, 0], [0, 1, 2, 3]], index=dates, dtype=float
        )
        returns = pd.DataFrame(np.ones(factors.shape), index=dates)
        returns.iloc[-1, 0] = np.nan
        for panel in (
            returns,
            returns.iloc[:0],
            returns.rename(columns=lambda c: c + 9),
        ):
            self.assertTrue(_assert_oracle(factors, panel).empty)

    def test_nonfinite_values_signed_zero_and_nonstandard_dtypes(self):
        rng = np.random.default_rng(773)
        f = pd.DataFrame(rng.normal(size=(5, 35)))
        r = pd.DataFrame(rng.normal(size=f.shape))
        f.iloc[0] = np.arange(35)
        r.iloc[0, :2] = [-np.inf, np.inf]
        r.iloc[1] = -0.0
        f.iloc[2, :3] = [np.inf, -np.inf, np.nan]
        for dtype in ("float64", "float32", "object"):
            with self.subTest(dtype=dtype), np.errstate(invalid="ignore"):
                _assert_oracle(f.astype(dtype), r.astype(dtype))
        # A nullable dtype returns pd.NA, not float nan, for +inf plus -inf.
        # Preserve the oracle's behavior even where float(pd.NA) raises.
        nullable_f, nullable_r = f.astype("Float64"), r.astype("Float64")
        with np.errstate(invalid="ignore"):
            try:
                _legacy(nullable_f, nullable_r)
            except TypeError:
                with self.assertRaises(TypeError):
                    daily_quantile_outcomes(nullable_f, nullable_r)
            else:
                _assert_oracle(nullable_f, nullable_r)
        _assert_oracle(nullable_f.iloc[1:], nullable_r.iloc[1:])

    def test_duplicate_asset_labels_and_tuple_timestamps(self):
        rng = np.random.default_rng(6)
        dates = pd.MultiIndex.from_tuples([("b", 3), ("a", 2), ("a", 1)])
        f = pd.DataFrame(rng.normal(size=(3, 7)), index=dates)
        r = pd.DataFrame(rng.normal(size=f.shape), index=dates)
        _assert_oracle(f, r)
        f.columns = r.columns = list("acbcaef")
        _assert_oracle(f, r)

    def test_32000_dates_by_30_assets_matches_repeated_oracle_rows(self):
        # Tiling keeps the oracle bounded without sampling the optimized output.
        rng = np.random.default_rng(14594)
        f = rng.integers(-8, 9, (160, 30)).astype(float)
        r = rng.normal(size=f.shape)
        f[rng.random(f.shape) < 0.15] = np.nan
        r[rng.random(r.shape) < 0.2] = np.nan
        f[::13] = 1.0
        expected = _legacy(pd.DataFrame(f), pd.DataFrame(r))
        tiled = pd.concat(
            [expected.set_axis(expected.index + i * len(f)) for i in range(200)]
        )
        actual = daily_quantile_outcomes(
            pd.DataFrame(np.tile(f, (200, 1))), pd.DataFrame(np.tile(r, (200, 1)))
        )
        pd.testing.assert_frame_equal(actual, tiled, check_exact=True)
        np.testing.assert_array_equal(
            actual.to_numpy().view(np.uint64), tiled.to_numpy().view(np.uint64)
        )

    def test_seeded_wide_panel_keeps_exact_long_reductions(self):
        rng = np.random.default_rng(5760)
        f = rng.integers(-8, 8, (30, 32_000)).astype(float)
        r = rng.normal(size=f.shape)
        f[::3, ::7] = np.nan
        r[1::3, ::11] = np.nan
        _assert_oracle(pd.DataFrame(f), pd.DataFrame(r))


if __name__ == "__main__":
    unittest.main()
