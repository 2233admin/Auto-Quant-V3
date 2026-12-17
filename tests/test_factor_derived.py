from __future__ import annotations

import math
from pathlib import Path
import tempfile
import unittest

import jsonschema
import numpy as np
import pandas as pd

from autoquant.factor.factor_derived import (
    IC_MAXIMUM_LAG,
    MIN_SAMPLE_BARS,
    autocorrelation,
    group_statistics,
    hac_t_statistic,
    histogram,
    ic_distribution,
)
from autoquant.factor.factor_explorer import (
    FACTOR_DIAGNOSTICS_JSON_SCHEMA,
    load_factor_diagnostics,
)
from autoquant.factor.factor_tearsheet_reader import load_tearsheet
from autoquant.project_templates.ohlcv_factor_lab.factor_diagnostics import (
    hac_inference,
)
from autoquant.core.runs import load_run
from tests.test_factor_explorer import make_lab

ROLES = {"train": "training", "validation": "selection", "test": "visible-audit"}


def path_rows(returns, sizes, turnover=None, net=True):
    """Tear-sheet path rows from per-bar group returns, compounding as the Judge does."""

    count = len(returns[0])
    levels = [1.0] * count
    gross_level = net_level = 1.0
    rows = []
    for index, values in enumerate(returns):
        levels = [level * (1.0 + value) for level, value in zip(levels, values)]
        gross = values[-1] - values[0]
        cost = 0.001 if net else None
        gross_level *= 1.0 + gross
        net_level *= 1.0 + gross - (cost or 0.0)
        rows.append(
            {
                "timestamp": f"2024-{1 + index // 3:02d}-{1 + index % 3:02d}",
                "groupReturns": list(values),
                "groupSizes": list(sizes),
                "turnover": (
                    [None] * count if index == 0 else list(turnover or [0.5] * count)
                ),
                "gross": gross,
                "net": gross - cost if net else None,
                "groupCumulative": list(levels),
                "grossCumulative": gross_level,
                "netCumulative": net_level if net else None,
            }
        )
    return rows


class IcDistributionTests(unittest.TestCase):
    def test_histogram_is_symmetric_and_counts_every_value(self):
        result = histogram([-0.031, -0.02, 0.0, 0.019, 0.04], bins=4)
        self.assertEqual(result["binEdges"], [-0.04, -0.02, 0.0, 0.02, 0.04])
        # -0.02 and 0.0 sit on an edge and belong to the bin that starts there.
        self.assertEqual(result["counts"], [1, 1, 2, 1])
        self.assertEqual(sum(histogram([])["counts"]), 0)
        self.assertEqual(histogram([])["binEdges"][0], -1.0)

    def test_histogram_keeps_a_range_for_values_below_the_rounding_step(self):
        # Correlations this small are valid published values; the range must
        # not round down to zero width.
        result = histogram([1e-17, -1e-17, 3e-12], bins=4)
        self.assertEqual(result["binEdges"], [-0.01, -0.005, 0.0, 0.005, 0.01])
        self.assertEqual(sum(result["counts"]), 3)
        self.assertEqual(histogram([0.0, 0.0])["binEdges"][-1], 1.0)

    def test_autocorrelation_matches_numpy_and_skips_missing_pairs(self):
        series = [0.1, -0.2, 0.3, None, 0.05, 0.2, -0.1, 0.15]
        result = autocorrelation(series, 1)
        pairs = [
            (series[i], series[i - 1])
            for i in range(1, len(series))
            if series[i] is not None and series[i - 1] is not None
        ]
        expected = float(np.corrcoef(*zip(*pairs))[0, 1])
        self.assertEqual(result["observations"], 5)
        self.assertTrue(result["shortSample"])
        self.assertAlmostEqual(result["value"], expected, places=12)
        self.assertIsNone(autocorrelation([0.1, 0.1, 0.1], 1)["value"])

    def test_tail_shares_deviation_and_split_isolation(self):
        train = [0.05, 0.03, -0.03, 0.0, 0.02, None]
        rows = [
            {"split": "train", "rankIcH5": value, "pearsonIcH5": None}
            for value in train
        ] + [
            {"split": "test", "rankIcH5": 0.5, "pearsonIcH5": -0.5},
            {"split": "embargo", "rankIcH5": 9.0, "pearsonIcH5": 9.0},
        ]
        result = ic_distribution(rows, 5, ("train", "validation", "test"), ROLES)
        self.assertEqual(result["authority"], "diagnostic-only")
        self.assertEqual([s["split"] for s in result["splits"]], list(ROLES))
        rank = result["splits"][0]["rank"]
        self.assertEqual(rank["observations"], 5)
        # 0.02 is not above the 0.02 threshold; the missing bar leaves the base.
        self.assertAlmostEqual(rank["shareAbove"], 2 / 5)
        self.assertAlmostEqual(rank["shareBelow"], 1 / 5)
        self.assertAlmostEqual(rank["mean"], 0.014)
        self.assertAlmostEqual(
            rank["standardDeviation"], float(np.std([0.05, 0.03, -0.03, 0.0, 0.02]))
        )
        self.assertEqual(sum(rank["histogram"]["counts"]), 5)
        self.assertEqual(len(rank["autocorrelation"]), IC_MAXIMUM_LAG)
        pearson = result["splits"][0]["pearson"]
        self.assertEqual(pearson["observations"], 0)
        self.assertIsNone(pearson["mean"])
        self.assertIsNone(pearson["shareAbove"])
        empty = result["splits"][1]["rank"]
        self.assertEqual(empty["observations"], 0)
        self.assertEqual(result["splits"][2]["pearson"]["mean"], -0.5)


class GroupStatisticsTests(unittest.TestCase):
    def test_hac_t_matches_the_judge_formula(self):
        generator = np.random.default_rng(7)
        values = (generator.normal(0.001, 0.01, 80)).tolist()
        for lag in (5, 9, 200):
            expected = hac_inference(pd.Series(values), maximum_lag=lag)["t_statistic"]
            self.assertAlmostEqual(hac_t_statistic(values, lag), expected, places=9)
        self.assertIsNone(hac_t_statistic([0.01], 5))
        self.assertIsNone(hac_t_statistic([0.01, 0.01, 0.01], 5))

    def test_universe_is_the_size_weighted_mean_and_relative_curve_follows(self):
        returns = [[-0.01, 0.0, 0.02], [0.03, 0.01, -0.02], [0.0, 0.02, 0.04]]
        sizes = [2, 1, 2]
        rows = path_rows(returns, sizes)
        result = group_statistics(rows, 3, 1)
        level = 1.0
        for row, values in zip(rows, returns):
            mean = (2 * values[0] + values[1] + 2 * values[2]) / 5
            level *= 1.0 + mean
            self.assertAlmostEqual(row["universeReturn"], mean)
            self.assertAlmostEqual(row["universeCumulative"], level)
            for group in range(3):
                self.assertAlmostEqual(
                    row["relativeCumulative"][group],
                    row["groupCumulative"][group] / level,
                )
        self.assertAlmostEqual(result["universe"]["totalReturn"], level - 1.0)
        top = result["groups"][2]
        self.assertEqual(top["group"], 3)
        self.assertAlmostEqual(top["meanPerBar"], (0.02 - 0.02 + 0.04) / 3)
        self.assertAlmostEqual(
            top["volatilityPerBar"], float(np.std([0.02, -0.02, 0.04], ddof=1))
        )
        self.assertAlmostEqual(
            top["meanExcessPerBar"],
            top["meanPerBar"] - result["universe"]["meanPerBar"],
        )
        self.assertAlmostEqual(top["meanTurnover"], 0.5)
        self.assertAlmostEqual(top["totalReturn"], rows[-1]["groupCumulative"][2] - 1.0)
        self.assertAlmostEqual(
            result["spread"]["gross"]["totalReturn"], rows[-1]["grossCumulative"] - 1.0
        )
        self.assertAlmostEqual(
            result["spread"]["net"]["totalReturn"], rows[-1]["netCumulative"] - 1.0
        )
        self.assertEqual(result["hacLag"], 5)
        self.assertEqual(
            group_statistics(path_rows(returns, sizes), 3, 10)["hacLag"], 9
        )

    def test_relative_curve_divides_the_group_index_by_the_universe_index(self):
        rows = path_rows([[0.0, 0.10], [0.0, 0.10]], [1, 1])
        group_statistics(rows, 2, 1)
        self.assertAlmostEqual(rows[0]["universeReturn"], 0.05)
        self.assertAlmostEqual(rows[1]["relativeCumulative"][1], 1.21 / 1.1025)
        self.assertAlmostEqual(rows[1]["relativeCumulative"][0], 1.0 / 1.1025)

    def test_excess_block_is_the_group_minus_universe_and_the_relative_drawdown(self):
        returns = [[0.00, 0.04], [0.03, -0.01], [0.00, 0.02], [0.02, -0.02]]
        rows = path_rows(returns, [1, 1])
        result = group_statistics(rows, 2, 1)
        top = result["groups"][1]["excess"]
        excess = [(b - a) / 2 for a, b in returns]
        self.assertEqual(top["observations"], 4)
        self.assertTrue(top["shortSample"])
        self.assertAlmostEqual(top["meanPerBar"], float(np.mean(excess)))
        self.assertAlmostEqual(
            result["groups"][1]["meanExcessPerBar"], top["meanPerBar"]
        )
        self.assertAlmostEqual(top["volatilityPerBar"], float(np.std(excess, ddof=1)))
        self.assertAlmostEqual(
            top["informationRatioPerBar"],
            float(np.mean(excess)) / float(np.std(excess, ddof=1)),
        )
        self.assertAlmostEqual(top["hitRate"], 0.5)
        self.assertAlmostEqual(top["hacTStatistic"], hac_t_statistic(excess, 5))
        peak, drawdown = 1.0, 0.0
        for row in rows:
            level = row["relativeCumulative"][1]
            peak = max(peak, level)
            drawdown = min(drawdown, level / peak - 1.0)
        self.assertLess(drawdown, 0.0)
        self.assertAlmostEqual(top["maximumDrawdown"], drawdown)
        # The two groups' excesses mirror each other around the universe.
        bottom = result["groups"][0]["excess"]
        self.assertAlmostEqual(bottom["meanPerBar"], -top["meanPerBar"])
        self.assertAlmostEqual(bottom["volatilityPerBar"], top["volatilityPerBar"])

        level_rows = path_rows([[5.0, 7.0]] * 3, [1, 1])
        for row in level_rows:
            row["groupCumulative"] = [None, None]
        levels = group_statistics(level_rows, 2, 1, compound=False)["groups"][1][
            "excess"
        ]
        self.assertAlmostEqual(levels["meanPerBar"], 1.0)
        self.assertIsNone(levels["informationRatioPerBar"])
        self.assertIsNone(levels["maximumDrawdown"])
        self.assertIsNone(
            group_statistics([], 2, 1)["groups"][0]["excess"]["meanPerBar"]
        )

    def test_monotonicity_uses_every_group_with_average_ranks_for_ties(self):
        rising = path_rows([[0.0, 0.01, 0.02, 0.03, 0.04]] * 3, [1] * 5)
        self.assertAlmostEqual(group_statistics(rising, 5, 1)["monotonicity"], 1.0)
        falling = path_rows([[0.04, 0.03, 0.02, 0.01, 0.0]] * 3, [1] * 5)
        self.assertAlmostEqual(group_statistics(falling, 5, 1)["monotonicity"], -1.0)
        mixed = path_rows([[0.0, 0.02, 0.01, 0.03, 0.04]] * 3, [1] * 5)
        self.assertAlmostEqual(group_statistics(mixed, 5, 1)["monotonicity"], 0.9)
        tied = path_rows([[0.01, 0.01, 0.02]] * 3, [1] * 3)
        expected = float(np.corrcoef([1.5, 1.5, 3.0], [1.0, 2.0, 3.0])[0, 1])
        self.assertAlmostEqual(group_statistics(tied, 3, 1)["monotonicity"], expected)
        flat = path_rows([[0.01, 0.01, 0.01]] * 3, [1] * 3)
        self.assertIsNone(group_statistics(flat, 3, 1)["monotonicity"])

    def test_hit_rates_months_drawdown_and_short_sample(self):
        # Three bars per month: January nets positive, February negative.
        returns = [[0.0, r] for r in (0.02, -0.01, 0.01, -0.03, 0.01, 0.01)]
        rows = path_rows(returns, [1, 1])
        gross = group_statistics(rows, 2, 1)["spread"]["gross"]
        self.assertEqual(gross["observations"], 6)
        self.assertTrue(gross["shortSample"])
        self.assertAlmostEqual(gross["hitRate"], 4 / 6)
        self.assertEqual(gross["months"], 2)
        self.assertAlmostEqual(gross["monthlyHitRate"], 0.5)
        level, peak, drawdown = 1.0, 1.0, 0.0
        for _, value in returns:
            level *= 1.0 + value
            peak = max(peak, level)
            drawdown = min(drawdown, level / peak - 1.0)
        self.assertAlmostEqual(gross["maximumDrawdown"], drawdown)
        self.assertLess(gross["maximumDrawdown"], 0.0)
        long_rows = path_rows([[0.0, 0.01]] * MIN_SAMPLE_BARS, [1, 1])
        self.assertFalse(
            group_statistics(long_rows, 2, 1)["spread"]["gross"]["shortSample"]
        )

    def test_absent_costs_non_returns_wipeouts_and_empty_paths(self):
        rows = path_rows([[0.0, 0.01]] * 3, [1, 1], net=False)
        self.assertIsNone(group_statistics(rows, 2, 1)["spread"]["net"])

        level_rows = path_rows([[5.0, 7.0]] * 3, [1, 1])
        for row in level_rows:
            row["groupCumulative"] = [None, None]
        levels = group_statistics(level_rows, 2, 1, compound=False)
        self.assertAlmostEqual(levels["groups"][1]["meanPerBar"], 7.0)
        self.assertIsNone(levels["groups"][1]["totalReturn"])
        self.assertIsNone(levels["universe"]["maximumDrawdown"])
        self.assertIsNone(level_rows[0]["universeCumulative"])
        self.assertEqual(level_rows[0]["relativeCumulative"], [None, None])

        wiped = path_rows([[-1.0, -1.0], [0.01, 0.02]], [1, 1])
        result = group_statistics(wiped, 2, 1)
        self.assertIsNone(result["universe"]["totalReturn"])
        self.assertIsNone(wiped[1]["universeCumulative"])
        self.assertTrue(math.isfinite(result["universe"]["meanPerBar"]))

        empty = group_statistics([], 3, 1)
        self.assertIsNone(empty["monotonicity"])
        self.assertEqual(empty["universe"]["observations"], 0)
        self.assertIsNone(empty["groups"][0]["meanPerBar"])
        self.assertIsNone(empty["spread"]["net"])


class DerivedRunTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        cls.workspace, cls.project, cls.run_context = make_lab(Path(cls.directory.name))
        cls.loaded = load_run(cls.project, cls.run_context.result["id"])

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def test_derived_reconciles_with_the_published_tear_sheet(self):
        full = load_tearsheet(self.loaded, point_limit=10**9)
        thin = load_tearsheet(self.loaded, point_limit=5)
        for split, data in full["splits"].items():
            derived = data["derived"]
            # Thinning the drawn path must not change a statistic.
            self.assertEqual(thin["splits"][split]["derived"], derived)
            self.assertEqual(len(derived["groups"]), full["quantiles"])
            self.assertEqual(derived["universe"]["observations"], data["totalRows"])
            for group, published in zip(derived["groups"], data["quantileMeans"]):
                self.assertAlmostEqual(group["meanPerBar"], published["value"])
            for group, published in zip(derived["groups"], data["meanTurnover"]):
                self.assertAlmostEqual(group["meanTurnover"], published["value"])
            self.assertAlmostEqual(
                derived["spread"]["gross"]["meanPerBar"],
                data["longShortGross"]["value"],
            )
            last = data["path"][-1]
            self.assertAlmostEqual(
                derived["spread"]["gross"]["totalReturn"], last["grossCumulative"] - 1.0
            )
            self.assertAlmostEqual(
                derived["universe"]["totalReturn"], last["universeCumulative"] - 1.0
            )
            for group, cumulative in zip(derived["groups"], last["groupCumulative"]):
                self.assertAlmostEqual(group["totalReturn"], cumulative - 1.0)
            self.assertEqual(len(last["relativeCumulative"]), full["quantiles"])

    def test_diagnostics_publish_the_ic_distribution_under_the_schema(self):
        diagnostics = load_factor_diagnostics(self.project, self.loaded.result["id"])
        jsonschema.validate(diagnostics, FACTOR_DIAGNOSTICS_JSON_SCHEMA)
        distribution = diagnostics["icDistribution"]
        self.assertEqual(
            distribution["horizon"], diagnostics["protocol"]["primaryHorizon"]
        )
        self.assertEqual(
            [item["split"] for item in distribution["splits"]],
            ["train", "validation", "test"],
        )
        published = {
            "validation": diagnostics["summary"]["validation"],
            "test": diagnostics["summary"]["testAudit"],
        }
        for item in distribution["splits"]:
            for kind in ("rank", "pearson"):
                block = item[kind]
                self.assertGreater(block["observations"], 0)
                self.assertEqual(
                    sum(block["histogram"]["counts"]), block["observations"]
                )
                self.assertLessEqual(block["shareAbove"] + block["shareBelow"], 1.0)
                self.assertEqual(len(block["autocorrelation"]), IC_MAXIMUM_LAG)
            if item["split"] in published:
                self.assertAlmostEqual(
                    item["rank"]["mean"],
                    published[item["split"]]["meanRankIc"],
                    places=9,
                )
                self.assertAlmostEqual(
                    item["pearson"]["mean"],
                    published[item["split"]]["meanPearsonIc"],
                    places=9,
                )


if __name__ == "__main__":
    unittest.main()
