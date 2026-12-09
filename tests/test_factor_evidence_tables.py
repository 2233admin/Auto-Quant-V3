"""Fixed Factor tables retain exactly the scientific rows and their order."""

import unittest

import numpy as np
import pandas as pd

from autoquant.factor.factor_evidence_tables import coverage_by_asset, quantile_artifact
from autoquant.project_templates.ohlcv_factor_lab.factor_diagnostics import (
    causal_regime_labels,
)


class FactorTableTests(unittest.TestCase):
    def test_ragged_observation_denominators(self):
        assets = pd.Series(["Z", "A", "Z", "A", "Z"])
        values = pd.DataFrame(
            {
                "score": [0.0, np.nan, np.nan, np.nan, 3.0],
                "other": [0.0, 1, 2, np.nan, 4],
            }
        )
        expected = {
            c: {
                a: float(values.loc[assets == a, c].notna().mean())
                for a in assets.unique()
            }
            for c in values
        }
        universe = list(assets.unique())
        self.assertEqual(coverage_by_asset(values, assets, universe), expected)
        self.assertEqual(
            coverage_by_asset(values.score, assets, universe), expected["score"]
        )

    def test_coverage_keys_follow_the_universe_not_first_appearance(self):
        # A late-listed first asset appears last in a timestamp-sorted panel.
        # The Judge sums these values, so key order is part of mean_coverage.
        universe = ["A00", "B01", "C02", "D03"]
        rng = np.random.default_rng(0)
        rows = [(t, a) for t in range(40) for a in universe if a != "A00" or t >= 5]
        assets = pd.Series([a for _, a in rows])
        score = pd.Series(rng.normal(size=len(rows)))
        score[rng.random(len(rows)) < 0.3] = np.nan
        frame = pd.DataFrame({"score": score, "other": score.shift(1)})
        reference = {a: float(score.loc[assets == a].notna().mean()) for a in universe}
        result = coverage_by_asset(score, assets, universe)
        self.assertEqual(list(result), universe)
        self.assertEqual(result, reference)
        self.assertEqual(
            (sum(result.values()) / len(result)).hex(),
            (sum(reference.values()) / len(reference)).hex(),
        )
        by_column = coverage_by_asset(frame, assets, universe)
        self.assertEqual([list(v) for v in by_column.values()], [universe, universe])
        missing = coverage_by_asset(score, assets, [*universe, "E04"])
        self.assertTrue(np.isnan(missing["E04"]))

    def test_artifact_keeps_split_horizon_and_timestamp_order(self):
        index = pd.date_range("2021", periods=90, freq="h", tz="UTC")
        rng = np.random.default_rng(5)
        fields = ["low", "middle", "high", "high_minus_low"]
        columns = ["timestamp", "split", "horizon", *fields]
        daily = {
            h: pd.DataFrame(
                rng.normal(size=(len(index), 4)), index=index, columns=fields
            )
            for h in (4, 12)
        }
        masks = {
            h: {
                s: pd.Series(np.arange(len(index)) // 30 == n, index=index)
                for n, s in enumerate(("train", "validation", "test"))
            }
            for h in daily
        }
        for frame in daily.values():
            frame.iloc[::4, 1] = np.nan
        rows = []
        for h in daily:
            for split, mask in masks[h].items():
                for timestamp, row in (
                    daily[h].reindex(mask.index[mask]).dropna().iterrows()
                ):
                    rows.append(
                        {
                            "timestamp": timestamp,
                            "horizon": h,
                            "split": split,
                            **{f: float(row[f]) for f in fields},
                        }
                    )
        pd.testing.assert_frame_equal(
            pd.DataFrame(rows, columns=columns),
            quantile_artifact(daily, masks),
            check_exact=True,
        )
        pd.testing.assert_frame_equal(
            pd.DataFrame(columns=columns),
            quantile_artifact({h: f.iloc[:0] for h, f in daily.items()}, masks),
        )

    def test_regime_assignments_match_scalar_labels(self):
        rng = np.random.default_rng(234)
        closes = pd.DataFrame(np.exp(rng.normal(0, 0.04, (500, 8)).cumsum(axis=0)))
        closes.iloc[105:109] = np.nan
        returns = closes.pct_change(fill_method=None).mean(axis=1)
        trend = (1.0 + returns).rolling(20, min_periods=20).apply(
            np.prod, raw=True
        ) - 1.0
        vol = returns.rolling(20, min_periods=20).std(ddof=0)
        threshold = vol.shift(1).rolling(60, min_periods=20).median()
        expected = pd.Series(pd.NA, index=closes.index, dtype=object)
        for t in closes.index[trend.notna() & vol.notna() & threshold.notna()]:
            direction = "up" if trend.loc[t] >= 0 else "down"
            volatility = "stressed" if vol.loc[t] > threshold.loc[t] else "calm"
            expected.loc[t] = f"{direction}-{volatility}"
        pd.testing.assert_series_equal(expected, causal_regime_labels(closes))
