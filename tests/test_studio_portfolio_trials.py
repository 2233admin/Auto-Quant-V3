"""Portfolio trial rows against the sample desk's immutable Run evidence."""

import csv
import json
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import autoquant.studio.studio_trials as studio_trials
from autoquant.core.runs import load_run, run_read_memo
from autoquant.core.workspace import load_project

SAMPLE = Path(__file__).resolve().parents[1] / "projects" / "sample-research-desk"
RUN_ID = "run-20260802T024637192531Z-c704a397cdb5"


class StudioPortfolioTrialsTests(unittest.TestCase):
    def setUp(self):
        project = load_project(SAMPLE)
        self.enterContext(run_read_memo())
        run = load_run(project, RUN_ID)
        # The desk publishes Runs but no Sessions. Supply only a baseline pointer;
        # the trial row, Portfolio explorer and their artifact reads are real.
        session = SimpleNamespace(
            baseline_run=run,
            manifest={
                "studyId": run.result["study"]["id"],
                "baseline": {"value": run.result["metrics"]["validation_net_sharpe"]},
            },
        )
        self.enterContext(
            patch.object(studio_trials, "load_session", lambda *_: session)
        )
        self.enterContext(
            patch.object(studio_trials, "list_experiments", lambda *_: [])
        )
        self.portfolio_baseline = project, run

    def assert_portfolio_row(self, project, run):
        (row,) = studio_trials.session_trials(project, "sample-session")["trials"]
        self.assertEqual(row["trial"]["run"], RUN_ID)
        self.assertEqual(row["curveKind"], "portfolio-net-growth")

        artifacts = run.root_dir / "artifacts"
        report = json.loads((artifacts / "portfolio-report.json").read_bytes())
        net = report["metrics"]["portfolio"]["validation"]["net"]
        expected_net = {
            "totalReturn": net["total_return"],
            "sharpe": net["sharpe"],
            "maximumDrawdown": net["maximum_drawdown"],
            "sortino": net["sortino"],
        }
        actual_net = row["validationNet"]
        self.assertEqual(actual_net.keys(), expected_net.keys())
        for key, expected in expected_net.items():
            self.assertAlmostEqual(actual_net[key], expected, delta=1e-9, msg=key)

        splits = report["splitProtocol"]["splits"]
        growth = 1.0
        growth_by_date = {}
        with (artifacts / "daily-portfolio.csv").open(
            encoding="utf-8", newline=""
        ) as f:
            for bar in csv.DictReader(f):
                growth *= 1 + float(bar["net_return"])
                growth_by_date[bar["timestamp"]] = growth
        # Test points exist to withhold.
        self.assertIn(splits["test"]["start"], growth_by_date)
        self.assertEqual({p["split"] for p in row["points"]}, {"train", "validation"})
        for point in row["points"]:
            window = splits[point["split"]]
            date = point["timestamp"]
            self.assertLessEqual(window["start"], date)
            self.assertLessEqual(date, window["end"])
            expected = growth_by_date[date]
            self.assertAlmostEqual(
                point["value"],
                expected,
                delta=max(abs(expected) * 1e-12, 1e-12),
                msg=date,
            )

    def test_portfolio_trial_matches_validation_net_and_withholds_hidden_test(self):
        project, run = self.portfolio_baseline
        with patch.dict(
            run.result["metrics"]["research_integrity"], test_role="hidden"
        ):
            self.assert_portfolio_row(project, run)

    def test_portfolio_trial_withholds_test_even_with_visible_run_audit(self):
        project, run = self.portfolio_baseline
        metrics = run.result["metrics"]
        self.assertEqual(
            metrics["research_integrity"]["test_role"], "visible-diagnostic"
        )
        self.assertTrue(metrics["portfolio"]["test"]["net"])
        self.assert_portfolio_row(project, run)
