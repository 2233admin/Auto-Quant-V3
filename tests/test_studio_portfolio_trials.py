"""Portfolio trial rows against the sample desk's immutable Run evidence."""

import csv
import json
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from autoquant import studio_trials
from autoquant.runs import load_run, run_read_memo
from autoquant.workspace import load_project

SAMPLE = Path(__file__).resolve().parents[1] / "projects" / "sample-research-desk"
RUN_ID = "run-20260802T024637192531Z-c704a397cdb5"


class StudioPortfolioTrialTests(unittest.TestCase):
    def setUp(self):
        self.project = load_project(SAMPLE)
        self.enterContext(run_read_memo())
        self.baseline_run = load_run(self.project, RUN_ID)
        result = self.baseline_run.result
        # The desk publishes Runs but no Sessions. Supply only a baseline pointer;
        # the trial row, Portfolio explorer and their artifact reads are real.
        session = SimpleNamespace(
            baseline_run=self.baseline_run,
            manifest={
                "studyId": result["study"]["id"],
                "baseline": {"value": result["metrics"]["validation_net_sharpe"]},
            },
        )
        self.enterContext(
            patch.object(studio_trials, "load_session", return_value=session)
        )
        self.enterContext(
            patch.object(studio_trials, "list_experiments", return_value=[])
        )

    def assert_portfolio_row(self):
        (row,) = studio_trials.session_trials(self.project, "sample-session")["trials"]
        self.assertEqual(row["trial"]["run"], RUN_ID)
        self.assertEqual(row["curveKind"], "portfolio-net-growth")

        artifacts = self.baseline_run.root_dir / "artifacts"
        report = json.loads((artifacts / "portfolio-report.json").read_bytes())
        net = report["metrics"]["portfolio"]["validation"]["net"]
        expected = {
            "totalReturn": net["total_return"],
            "sharpe": net["sharpe"],
            "maximumDrawdown": net["maximum_drawdown"],
            "sortino": net["sortino"],
        }
        self.assertEqual(row["validationNet"].keys(), expected.keys())
        for metric, value in expected.items():
            self.assertAlmostEqual(
                row["validationNet"][metric], value, delta=1e-9, msg=metric
            )

        splits = report["splitProtocol"]["splits"]
        growth = 1.0
        growth_by_date = {}
        daily = artifacts / "daily-portfolio.csv"
        with daily.open(encoding="utf-8", newline="") as f:
            for bar in csv.DictReader(f):
                growth *= 1 + float(bar["net_return"])
                growth_by_date[bar["timestamp"]] = growth
        # Test points exist in the artifact but must not be shown in the trial row.
        self.assertIn(splits["test"]["start"], growth_by_date)
        self.assertEqual({p["split"] for p in row["points"]}, {"train", "validation"})
        for point in row["points"]:
            window = splits[point["split"]]
            date = point["timestamp"]
            self.assertLessEqual(window["start"], date)
            self.assertLessEqual(date, window["end"])
            value = growth_by_date[date]
            self.assertAlmostEqual(
                point["value"], value, delta=max(1e-12, abs(value) * 1e-12), msg=date
            )

    def test_portfolio_trial_matches_validation_net_and_withholds_hidden_test(self):
        integrity = self.baseline_run.result["metrics"]["research_integrity"]
        with patch.dict(integrity, test_role="hidden"):
            self.assert_portfolio_row()

    def test_portfolio_trial_withholds_test_even_with_visible_run_audit(self):
        metrics = self.baseline_run.result["metrics"]
        self.assertEqual(
            metrics["research_integrity"]["test_role"], "visible-diagnostic"
        )
        self.assertTrue(metrics["portfolio"]["test"]["net"])
        self.assert_portfolio_row()
