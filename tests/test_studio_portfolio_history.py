"""Compact Portfolio history and library use the permitted path of the exact Run."""

import csv
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock

from autoquant.data.intake import prepare_project_intake
from autoquant.portfolio.portfolio_explorer import _parse_daily
from autoquant.portfolio.portfolio_performance import _path_projection
from autoquant.portfolio.portfolio_explorer import load_portfolio_diagnostics
from autoquant.evidence.run_history import history_row
from autoquant.core.runs import execute_study, load_run, run_read_memo
from autoquant.core.sessions import start_session
from autoquant.studio.studio import build_studio_snapshot
from autoquant.studio.studio_compare import serve_history
from autoquant.studio.studio_library import library_projection
from autoquant.studio.studio_trials import session_trials
from autoquant.core.templates import PORTFOLIO_STUDY_ID
from autoquant.core.workspace import create_project, initialize_workspace, load_project
from tests.intake_helpers import write_intake_inputs
from tests.test_studio_history_curves import retain_run_artifacts

SAMPLE = Path(__file__).resolve().parents[1] / "projects/sample-research-desk"
RUN_ID = "run-20260802T024637192531Z-c704a397cdb5"


class StudioPortfolioHistoryTests(unittest.TestCase):
    def test_partial_and_unpublished_portfolio_evidence_in_history_and_trials(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        workspace = initialize_workspace(root / "workspace")
        prepared = prepare_project_intake(
            *write_intake_inputs(root), "ohlcv-portfolio-lab"
        )
        project = create_project(
            workspace.root_dir,
            "decision-lab",
            template=prepared.template,
            template_intake=prepared,
        )
        execute_study(project, PORTFOLIO_STUDY_ID)
        session = start_session(project, PORTFOLIO_STUDY_ID)
        sid, run = session.manifest["id"], session.baseline_run
        rid = run.result["id"]
        intact = build_studio_snapshot(workspace.root_dir)["projects"][0]
        (observed_run,) = intact["runs"]
        published = run.result["metrics"]["position_lifecycle"]["validation"]
        for row in (intact["library"]["strategy"], observed_run["history"]):
            self.assertEqual(row["request"], prepared.request)
            self.assertEqual(row["trades"], published["complete_episodes"])
        # Never label a historical Run with another intake's market declarations.
        different_intake = {
            "manifest": {"requestHash": "0" * 64},
            "request": {"assets": [{"symbol": "BTC", "assetClass": "crypto"}]},
        }
        self.assertIsNone(history_row(run, intake=different_intake)["request"])
        # A declared Portfolio report without its daily ledger is a broken
        # bundle, not a legacy Run that never declared any Portfolio evidence.
        for kinds in ({"portfolio-report"}, set()):
            with self.subTest(declared=kinds):
                retain_run_artifacts(run.root_dir, kinds)
                snapshot = build_studio_snapshot(workspace.root_dir)
                (observed,) = snapshot["projects"]
                self.assertIsNone(observed["portfolioExplorer"])
                issues = [
                    d
                    for d in observed["diagnostics"]
                    if d["category"] == f"portfolio-explorer:{rid}"
                ]
                handler = Mock(path="/api/v1/runs")
                serve_history(
                    handler,
                    handler.path,
                    workspace.root_dir,
                    None,
                    lambda: snapshot,
                    False,
                )
                status, page = handler._json.call_args.args
                self.assertEqual(status, 200)
                history = next(r for r in page["rows"] if r["id"] == rid)
                self.assertNotIn("trades", history)
                self.assertNotIn("trades", observed["library"]["strategy"])
                (trial,) = session_trials(project, sid)["trials"]
                self.assertEqual(trial["trial"], {"session": sid, "run": rid})
                for row in (history, trial):
                    self.assertEqual(row["status"], "succeeded")
                    for key in ("curveKind", "points", "validationNet"):
                        self.assertNotIn(key, row)
                    if kinds:
                        self.assertEqual(
                            row["diagnostic"],
                            {
                                "code": "studio.run-evidence-invalid",
                                "path": str(run.root_dir),
                                "cause": "portfolio.artifacts",
                            },
                        )
                    else:
                        self.assertNotIn("diagnostic", row)
                if kinds:
                    (issue,) = issues
                    self.assertEqual(issue["cause"], "portfolio.artifacts")
                else:
                    self.assertEqual(issues, [])

    def test_portfolio_history_and_card_use_exact_permitted_net_growth(self):
        project = load_project(SAMPLE)
        with run_read_memo():
            run = load_run(project, RUN_ID)
            r = run.result
            explorer = load_portfolio_diagnostics(project, RUN_ID)
            snapshot = {
                "id": project.manifest.id,
                "diagnostics": [],
                "sessions": [],
                "studies": [
                    {"id": r["study"]["id"], "primaryMetric": r["objective"]["metric"]}
                ],
                "runs": [
                    {
                        "id": RUN_ID,
                        "history": history_row(run),
                        "studyId": r["study"]["id"],
                        "status": r["status"],
                        "startedAt": r["startedAt"],
                    }
                ],
                "portfolioExplorer": explorer,
            }
            card = library_projection(project, snapshot, SAMPLE)["strategy"]
            handler = SimpleNamespace(path="/api/v1/runs?limit=1", _json=Mock())
            serve_history(
                handler,
                "/api/v1/runs",
                SAMPLE,
                None,
                lambda: {"projects": [snapshot], "diagnostics": []},
                False,
            )
            status, page = handler._json.call_args.args
            self.assertEqual(status, 200)
            (row,) = page["rows"]

        path = explorer["path"]["points"]
        self.assertEqual(
            r["metrics"]["research_integrity"]["test_role"], "visible-diagnostic"
        )
        self.assertTrue(any(p["split"] == "test" for p in path))
        # The chart's full-history sample is anchored on drawdown/turnover extrema,
        # including test. Derive the expected development sample from the ledger.
        splits = r["metrics"]["split_protocol"]["splits"]
        growth = 1.0
        visible = []
        with (run.root_dir / "artifacts/daily-portfolio.csv").open(
            encoding="utf-8", newline=""
        ) as f:
            for bar in csv.DictReader(f):
                timestamp = bar["timestamp"]
                if timestamp >= splits["test"]["start"]:
                    break
                split = "train" if timestamp <= splits["train"]["end"] else "validation"
                growth *= 1 + float(bar["net_return"])
                visible.append(
                    {"timestamp": timestamp, "split": split, "value": growth}
                )
        self.assertGreater(len(visible), 60)
        expected = [visible[i * (len(visible) - 1) // 59] for i in range(60)]
        self.assertEqual(row["endedAt"], r["completedAt"])
        self.assertEqual(card["updatedAt"], r["completedAt"])
        sharpe = r["metrics"]["portfolio"]["validation"]["net"]["sharpe"]
        for item in (row, card):
            self.assertIsNone(item["request"])
            self.assertEqual(item["trades"], 61)  # The visible test split has 39.
            self.assertEqual(item["curveKind"], "portfolio-net-growth")
            self.assertEqual(item["points"], expected)
            self.assertAlmostEqual(
                item["sharpe"], sharpe, delta=max(1e-12, 1e-6 * abs(sharpe))
            )

    def test_strategy_without_a_run_has_no_evidence_or_completion(self):
        project = load_project(SAMPLE)
        snapshot = {
            "studies": [{"id": "portfolio", "primaryMetric": "validation_net_sharpe"}],
            "runs": [],
        }
        card = library_projection(project, snapshot, SAMPLE)["strategy"]
        self.assertEqual(
            (card["points"], card["sharpe"], card["updatedAt"]), ([], None, None)
        )
        self.assertNotIn("curveKind", card)
        self.assertIsNone(card["request"])
        self.assertNotIn("trades", card)
        request = {"assets": [{"symbol": "BTC", "assetClass": "crypto"}]}
        snapshot["intake"] = {"request": request}
        card = library_projection(project, snapshot, SAMPLE)["strategy"]
        self.assertEqual(card["request"], request)
        self.assertNotIn("trades", card)

    def test_only_published_validation_episodes_count_including_zero(self):
        project = load_project(SAMPLE)
        snapshot = {
            "studies": [{"id": "portfolio", "primaryMetric": "validation_net_sharpe"}],
            "runs": [
                {
                    "id": RUN_ID,
                    "studyId": "portfolio",
                    "startedAt": "2026-08-02",
                    "status": "succeeded",
                }
            ],
            "portfolioExplorer": {"run": {"id": RUN_ID}},
        }
        lifecycle = {"available": True, "test": {"completeEpisodes": 99}}
        snapshot["portfolioExplorer"]["positionLifecycle"] = lifecycle
        with run_read_memo():
            for validation in (None, {}, {"segments": 12}, {"completeEpisodes": 0}):
                with self.subTest(validation=validation):
                    lifecycle["validation"] = validation
                    row = library_projection(project, snapshot, SAMPLE)["strategy"]
                    if validation == {"completeEpisodes": 0}:
                        self.assertEqual(row["trades"], 0)
                    else:
                        self.assertNotIn("trades", row)

    def test_hidden_drawdown_and_turnover_do_not_select_development_dates(self):
        artifacts = SAMPLE / "runs" / RUN_ID / "artifacts"
        daily = _parse_daily(artifacts / "daily-portfolio.csv")
        splits = json.loads((artifacts / "portfolio-report.json").read_bytes())[
            "splitProtocol"
        ]["splits"]
        weights = dict.fromkeys(daily.dates, {})

        def path():
            return _path_projection(
                daily, weights, splits, ["train", "validation", "test"], 64
            )

        before = path()
        test = [r for r in daily.rows if r["timestamp"] >= splits["test"]["start"]]
        for row in test:
            row.update(net_return=0.0, one_way_turnover=0.0)
        test[2].update(net_return=-0.9999, one_way_turnover=999.0)
        after = path()
        for field in ("maximumDrawdownAt", "maximumOneWayTurnoverAt"):
            self.assertNotEqual(before["summary"][field], after["summary"][field])
            self.assertEqual(after["summary"][field], test[2]["timestamp"])
        self.assertEqual(len(before["developmentPoints"]), 60)
        self.assertEqual(after["developmentPoints"], before["developmentPoints"])
