import json
import math
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

from autoquant.runs import execute_study, load_run
from autoquant.sessions import evaluate_experiment, start_session
from autoquant.studio_compare import comparison_payload
from autoquant.studio import (
    build_project_snapshot,
    build_run_diagnostics,
    create_studio_server,
)
from autoquant.studies import create_study
from autoquant.templates import OHLCV_STUDY_ID
from tests.study_helpers import make_project, study_definition
from tests.test_factor_explorer import make_lab, rehash_run
from tests.test_studio_trials import _hide_test_role


class StudioSnapshotVisibilityTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def _project(self, workspace, project):
        snapshot = build_project_snapshot(workspace.root_dir, project.manifest.id)
        self.assertTrue(snapshot["valid"], snapshot["projects"][0]["diagnostics"])
        return snapshot["projects"][0]

    def _run_url(self, workspace, project, run_id):
        server = self.enterContext(create_studio_server(workspace.root_dir, port=0))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        return (
            f"http://127.0.0.1:{server.server_port}/api/v1/run"
            f"?project={project.manifest.id}&id={run_id}"
        )

    def test_project_hides_only_the_matching_factor_audit(self):
        workspace, project, _ = make_lab(self.root)
        session = start_session(project, OHLCV_STUDY_ID)
        source = session.worktree_project.root_dir / "factors/candidate.py"
        with source.open("ab") as candidate_file:
            candidate_file.write(b"\n# Same signal, distinct candidate.\n")
        experiment = evaluate_experiment(
            project, session.manifest["id"], "Repeat signal."
        )
        candidate = load_run(project, experiment.result["candidate"]["runId"])
        test_ic = candidate.result["metrics"]["test"]["mean_ic"]
        validation_ic = candidate.result["metrics"]["validation"]["mean_ic"]
        _hide_test_role(session.baseline_run)
        mixed = self._project(workspace, project)
        baseline, visible = mixed["sessions"][0]["decisionMatrix"]["trials"]
        self.assertIsNone(baseline["metrics"]["testMeanIc"])
        self.assertIsNone(baseline["metrics"]["meanRankTurnover"])
        self.assertEqual(baseline["metrics"]["validationMeanIc"], validation_ic)
        self.assertEqual(visible["metrics"]["testMeanIc"], test_ic)
        # Even a visible candidate's comparison can reveal a hidden baseline.
        self.assertEqual(visible["vsBaseline"]["testMeanIc"], "unavailable")
        self.assertEqual(
            mixed["factorExplorer"]["summary"]["testAudit"]["meanRankIc"], test_ic
        )
        self.assertIsNone(mixed.get("factorExplorerWithheld"))

        _hide_test_role(candidate)
        hidden = self._project(workspace, project)
        self.assertIsNone(hidden["factorExplorer"])
        reason = hidden["factorExplorerWithheld"]
        self.assertEqual(
            reason, {"code": "studio.audit-withheld", "runId": candidate.result["id"]}
        )
        rows = {row["id"]: row for row in hidden["runs"]}
        for run_id in (baseline["runId"], visible["runId"]):
            layers = rows[run_id]["metricLayers"]
            self.assertEqual(layers["validationMeanIc"], validation_ic)
            for key in ("testMeanIc", "testIcir", "meanRankTurnover", "meanCoverage"):
                self.assertNotIn(key, layers, run_id)
        self.assertEqual(
            rows[visible["runId"]]["history"]["validationDiagnosis"],
            mixed["factorExplorer"]["factorQualification"]["diagnosis"],
        )
        trial = hidden["sessions"][0]["decisionMatrix"]["trials"][1]
        self.assertEqual(trial["verdict"], experiment.result["verdict"])
        self.assertIsNone(trial["metrics"]["testMeanIc"])
        card = hidden["library"]["factors"][0]
        self.assertEqual(card["verdict"], mixed["library"]["factors"][0]["verdict"])
        self.assertEqual(card["validation"]["meanRankIc"], validation_ic)
        self.assertIs(card["testAudit"], False)
        self.assertEqual({p["split"] for p in card["points"]}, {"train", "validation"})
        self.assertGreater(card["validationSpread"]["observations"], 0)
        detail_payload = build_run_diagnostics(
            workspace.root_dir, project.manifest.id, visible["runId"]
        )
        self.assertIsNone(detail_payload["factorExplorer"])
        url = self._run_url(workspace, project, candidate.result["id"])
        with self.assertRaises(HTTPError) as withheld:
            urlopen(url, timeout=30)
        with withheld.exception as response:
            self.assertEqual(response.status, 409)
            self.assertEqual(json.load(response)["error"]["code"], reason["code"])
        detail = detail_payload["developmentEvidence"]
        compared = comparison_payload(
            {"projects": [hidden]},
            {
                "project": [project.manifest.id],
                "a": [baseline["runId"]],
                "b": [visible["runId"]],
            },
            workspace.root_dir,
            None,
        )
        for factor in compared["factors"]:
            self.assertEqual(factor["summary"]["validation"], card["validation"])
            self.assertIsNone(factor["summary"]["testAudit"])
        self.assertEqual(
            detail["summary"], {"validation": card["validation"], "testAudit": None}
        )
        self.assertEqual(
            {p["split"] for p in detail["quantilePath"]["cumulative"]["points"]},
            {"train", "validation"},
        )
        for row in detail["horizonProfile"]:
            self.assertNotIn("test", row)

    def test_verified_factor_run_without_research_integrity_keeps_its_page(self):
        workspace, project, run = make_lab(self.root)
        run_id = run.result["id"]
        # Keep the report's verified split evidence; only the later Run metric
        # is absent. All three records must describe the same legacy output.
        for name in (
            "result.json",
            "artifacts/factor-report.json",
            "judge-output.json",
        ):
            path = run.root_dir / name
            record = json.loads(path.read_bytes())
            del record["metrics"]["research_integrity"]
            path.write_text(json.dumps(record), encoding="utf-8")
        rehash_run(run.root_dir)
        metrics = load_run(project, run_id).result["metrics"]
        self.assertNotIn("research_integrity", metrics)

        snapshot = self._project(workspace, project)
        self.assertIsNone(snapshot.get("factorExplorerWithheld"))
        url = self._run_url(workspace, project, run_id)
        with urlopen(url, timeout=30) as response:
            self.assertEqual(response.status, 200)
            detail = json.load(response)
        for surface, payload in (("project", snapshot), ("run", detail)):
            with self.subTest(surface=surface):
                explorer = payload["factorExplorer"]
                self.assertIsNotNone(explorer)
                self.assertEqual(explorer["run"]["id"], run_id)
                self.assertEqual(
                    explorer["summary"]["testAudit"]["meanRankIc"],
                    metrics["test"]["mean_ic"],
                )

    def test_hidden_run_without_metric_layers_redacts_its_summary(self):
        workspace, project = make_project(self.root)
        study = study_definition()
        create_study(project, study)
        run = execute_study(project, study.id)
        self.assertEqual(run.result["status"], "succeeded")
        # A custom Judge can mention its test score in free text even though
        # Studio does not know how to turn its metrics into layers.
        audit_score = 91.75
        for name in ("result.json", "judge-output.json"):
            path = run.root_dir / name
            record = json.loads(path.read_bytes())
            record["metrics"]["test"] = {"custom_score": audit_score}
            record["metrics"]["research_integrity"] = {"test_role": "hidden"}
            record["summary"] = f"Held-out custom score: {audit_score}"
            path.write_text(json.dumps(record), encoding="utf-8")
        rehash_run(run.root_dir)

        (row,) = self._project(workspace, project)["runs"]
        self.assertEqual(row["id"], run.result["id"])
        self.assertIs(row["history"]["testAuditVisible"], False)
        self.assertNotIn("metricLayers", row)
        self.assertNotIn(str(audit_score), row["summary"])

    def test_failed_run_keeps_its_failure_reason(self):
        workspace, project, _run = make_lab(self.root)
        candidate = project.root_dir / "factors" / "candidate.py"
        candidate.write_text(
            "def compute_factor(panel):\n    raise RuntimeError('boom deliberately')\n",
            encoding="utf-8",
        )
        failed = execute_study(project, OHLCV_STUDY_ID)
        self.assertEqual(failed.result["status"], "failed")

        snapshot = build_project_snapshot(workspace.root_dir, project.manifest.id)
        rows = {row["id"]: row for row in snapshot["projects"][0]["runs"]}
        row = rows[failed.result["id"]]
        self.assertIs(row["history"]["testAuditVisible"], False)
        self.assertEqual(row["summary"], failed.result["summary"])
        self.assertIn("boom deliberately", row["summary"])

    def test_project_retains_portfolio_validation_diagnosis_without_raw_test_path(self):
        workspace, project, run = make_lab(self.root, template="ohlcv-portfolio-lab")
        visible = self._project(workspace, project)
        viability = visible["portfolioExplorer"]["strategyViability"]
        self.assertTrue(
            math.isclose(
                viability["test"]["net"]["sharpe"],
                run.result["metrics"]["portfolio"]["test"]["net"]["sharpe"],
                abs_tol=1e-9,
            )
        )
        for name in (
            "result.json",
            "artifacts/portfolio-report.json",
            "judge-output.json",
        ):
            path = run.root_dir / name
            record = json.loads(path.read_bytes())
            record["metrics"]["research_integrity"]["test_role"] = "hidden"
            path.write_text(json.dumps(record), encoding="utf-8")
        rehash_run(run.root_dir)

        hidden = self._project(workspace, project)
        self.assertIsNone(hidden["portfolioExplorer"])
        row = hidden["runs"][0]
        self.assertEqual(row["history"]["validationDiagnosis"], viability["diagnosis"])
        layers = row["metricLayers"]
        for group in ("factor", "portfolio", "implementation", "robustness"):
            for key in layers[group]:
                self.assertFalse(key.startswith("test"), (group, key))
        self.assertTrue(
            math.isclose(
                layers["portfolio"]["validationNetSharpe"],
                viability["validation"]["net"]["sharpe"],
                abs_tol=1e-9,
            )
        )
        strategy = hidden["library"]["strategies"][0]
        self.assertEqual(strategy["net"], viability["validation"]["net"])
        self.assertEqual(
            strategy["state"], visible["library"]["strategies"][0]["state"]
        )
