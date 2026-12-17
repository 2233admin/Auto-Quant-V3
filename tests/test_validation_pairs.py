import json
import unittest

import numpy as np
import pandas as pd

from autoquant.factor.factor_redundancy import validation_pairs


def scalar_pairs(factors, outcomes, mask, horizon):
    """Reference: select in factor order, then look up each pair by label."""
    rows = []
    for ts in factors.index[mask.reindex(factors.index, fill_value=False)]:
        for asset in factors.columns:
            x, y = factors.at[ts, asset], outcomes.at[ts, asset]
            if pd.notna(x) and pd.notna(y):
                rows.append(
                    dict(
                        timestamp=ts.isoformat(),
                        asset=asset,
                        factor=float(x),
                        outcome=float(y),
                    )
                )
    return dict(schemaVersion=1, split="validation", horizon=horizon, rows=rows)


class ValidationPairsTests(unittest.TestCase):
    def assert_matches_scalar(self, factors, outcomes, mask):
        args = factors, outcomes, mask, 4
        # Unsorted JSON also distinguishes field order, -0.0, and ints vs floats.
        self.assertEqual(
            json.dumps(validation_pairs(*args)), json.dumps(scalar_pairs(*args))
        )

    def test_seeded_aligned_and_reordered_panels(self):
        rng = np.random.default_rng(937)
        index = pd.date_range("2024-11-03", periods=81, freq="h", tz="US/Eastern")
        index = index[rng.permutation(len(index))]
        cols = ["Z", "A", "C", "B"]
        x, y = rng.normal(size=(2, len(index), len(cols)))
        x[rng.random(x.shape) < 0.2] = np.nan
        y[rng.random(y.shape) < 0.3] = np.nan
        x[0] = [-0.0, np.inf, -np.inf, np.nan]
        y[0] = [1, 2, 3, 4]
        factors = pd.DataFrame(x, index=index, columns=cols)
        outcomes = pd.DataFrame(y.astype(np.float32), index=index, columns=cols)
        # Reversed, partial mask: missing timestamps default to false.
        mask = pd.Series(True, index=index[::2][::-1])
        for panel in (
            outcomes,
            outcomes.iloc[::-1],
            outcomes.iloc[:, ::-1],
            outcomes.loc[mask.index, cols[::-1]],
        ):
            with self.subTest(index=panel.index[0], columns=tuple(panel.columns)):
                self.assert_matches_scalar(factors, panel, mask)
        self.assert_matches_scalar(factors, outcomes, ~mask)

    def test_missing_selected_label_is_not_silently_dropped(self):
        index = pd.date_range("2024-01-01", periods=2)
        # Even when the factor is null, the outcome lookup must still happen.
        factors = pd.DataFrame({"A": [np.nan, 1.0]}, index=index)
        mask = pd.Series([True, False], index=index)
        for outcomes in (factors.rename(columns={"A": "B"}), factors.iloc[1:]):
            with self.assertRaises(KeyError) as ref:
                scalar_pairs(factors, outcomes, mask, 4)
            with self.assertRaises(KeyError) as actual:
                validation_pairs(factors, outcomes, mask, 4)
            self.assertEqual(actual.exception.args, ref.exception.args)

    def test_nonstandard_dtypes_and_duplicate_axes(self):
        index = pd.date_range("2024-01-01", periods=2)
        factors = pd.DataFrame(
            {"Z": pd.array([2**60 + 513, None], dtype="Int64"), "A": ["3.5", None]},
            index=index,
        )
        mask = pd.Series(True, index=index)
        self.assert_matches_scalar(factors, factors, mask)
        numeric = pd.DataFrame({"Z": [1.0, 2.0]}, index=index)
        for panel in (numeric.iloc[:, [0, 0]], numeric.iloc[[0, 0]]):
            for serialize in (scalar_pairs, validation_pairs):
                with self.assertRaises(ValueError):
                    serialize(panel, panel, mask, 4)
