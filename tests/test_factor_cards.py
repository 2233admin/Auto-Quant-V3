import unittest

from autoquant.factor.factor_cards import compact_evidence, factor_points
from autoquant.evidence.run_set_compare import gated_factor


class FactorCardTests(unittest.TestCase):
    def test_temporal_compare_keeps_the_horizon_axis_and_drops_hidden_audit(self):
        explorer = {
            "protocol": {"testRole": "hidden"},
            "summary": {"validation": {}, "testAudit": {"meanRankIc": 0.99}},
            "predictionUniverse": {"evaluationMode": "single-asset-temporal"},
            "horizonProfile": [
                {
                    "horizon": 5,
                    "train": {"meanRankIc": 0.04},
                    "validation": {"meanRankIc": -0.17},
                    "test": {"meanRankIc": 0.99},
                }
            ],
        }
        projected = gated_factor(explorer, run_audit=True)
        self.assertEqual(projected["curveKind"], "rank-ic-by-horizon")
        self.assertEqual(
            projected["points"],
            [
                {"split": "train", "horizon": 5, "meanRankIc": 0.04},
                {"split": "validation", "horizon": 5, "meanRankIc": -0.17},
            ],
        )
        explorer["protocol"]["testRole"] = "visible-diagnostic"
        withheld = gated_factor(explorer, run_audit=False)
        self.assertEqual(withheld["points"], projected["points"])
        self.assertIsNone(withheld["summary"]["testAudit"])

    def test_compact_growth_and_compare_identify_the_partition_they_show(self):
        # The quintiles gain while the tertiles lose on the same validation bar.
        legacy = {"timestamp": "v", "split": "validation", "spread": 0.94}
        explorer = {
            "protocol": {"testRole": "visible-diagnostic"},
            "summary": {"validation": {}, "testAudit": {"meanRankIc": 0.9}},
            "tearSheet": {
                "status": "available",
                "quantiles": 5,
                "outcome": "forward-return",
                "splits": {
                    "train": {"path": []},
                    "validation": {
                        "path": [{"timestamp": "v", "grossCumulative": 1.42}]
                    },
                    "test": {"path": [{"timestamp": "t", "grossCumulative": 1.99}]},
                },
            },
            "quantilePath": {"cumulative": {"points": [legacy]}},
        }
        expected = {"timestamp": "v", "split": "validation", "value": 1.42}
        for role, audit, include_test in (
            ("hidden", True, False),
            ("visible-diagnostic", False, False),
            ("visible-diagnostic", True, True),
        ):
            with self.subTest(role=role, audit=audit):
                explorer["protocol"]["testRole"] = role
                card = compact_evidence(explorer, run_audit=audit)
                self.assertEqual(card["curveKind"], "long-short-growth")
                self.assertEqual(card["compounding"], "split-local")
                self.assertEqual(
                    (card["groups"], card["long"], card["short"]), (5, "Q5", "Q1")
                )
                points = [expected]
                if include_test:
                    points.append({"timestamp": "t", "split": "test", "value": 1.99})
                self.assertEqual(card["points"], points)

        compare = gated_factor(explorer)
        self.assertEqual(
            (compare["groups"], compare["long"], compare["short"]), (3, "Q3", "Q1")
        )
        self.assertEqual(compare["points"], [legacy])

    def test_legacy_three_group_curve_says_it_compounds_across_splits(self):
        point = {"timestamp": "v", "split": "validation", "spread": 0.94}
        explorer = {
            "protocol": {"testRole": "visible-diagnostic"},
            "summary": {"validation": {}, "testAudit": {"meanRankIc": 0.9}},
            "quantilePath": {"cumulative": {"points": [point]}},
        }
        card = compact_evidence(explorer, run_audit=True)
        self.assertEqual((card["groups"], card["long"], card["short"]), (3, "Q3", "Q1"))
        self.assertEqual(card["compounding"], "continuous")

    def test_empty_declared_paths_do_not_borrow_a_legacy_curve(self):
        explorer = {
            "tearSheet": {
                "status": "available",
                "quantiles": 5,
                "outcome": "forward-return",
                "splits": {s: {"path": []} for s in ("train", "validation", "test")},
            },
            "quantilePath": {
                "cumulative": {
                    "points": [
                        {"timestamp": "v", "split": "validation", "spread": 0.94}
                    ]
                }
            },
        }
        curve = factor_points(explorer, visible=False, compact=True)
        self.assertEqual(curve["points"], [])

        # Only an unpublished sheet may fall back to the legacy series.
        explorer["tearSheet"] = {"status": "not-published"}
        legacy = factor_points(explorer, visible=False, compact=True)
        self.assertEqual(
            (legacy["groups"], legacy["long"], legacy["short"]), (3, "Q3", "Q1")
        )
        self.assertEqual(
            legacy["points"], [{"timestamp": "v", "split": "validation", "value": 0.94}]
        )
