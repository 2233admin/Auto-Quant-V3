import json
import math
import tempfile
import unittest
from pathlib import Path

from autoquant.portfolio.rl_explorer import load_rl_diagnostics
from autoquant.core.sessions import start_session
from autoquant.studio.studio import build_project_snapshot
from autoquant.core.templates import RL_STUDY_ID
from tests.test_rl_explorer import make_lab, rehash_run


def _set_test_role(run, role, *, summary=None):
    # The Run, judge output and RL report must continue to agree. Keep the
    # actual test observations and frozen learning contract intact.
    for name in ("result.json", "judge-output.json", "artifacts/rl-report.json"):
        path = run.root_dir / name
        record = json.loads(path.read_bytes())
        integrity = record["metrics"]["research_integrity"]
        if role is None:
            integrity.pop("test_role", None)
        else:
            integrity["test_role"] = role
        if summary is not None and name != "artifacts/rl-report.json":
            record["summary"] = summary
        path.write_text(json.dumps(record), encoding="utf-8")
    rehash_run(run.root_dir)


def _score_locations(value, score, path="snapshot"):
    if isinstance(value, dict):
        for key, child in value.items():
            yield from _score_locations(child, score, f"{path}.{key}")
    elif isinstance(value, list):
        for index, child in enumerate(value):
            yield from _score_locations(child, score, f"{path}[{index}]")
    elif isinstance(value, str):
        if str(score) in value or f"{score:.6f}" in value:
            yield path
    elif isinstance(value, (int, float)) and math.isclose(value, score, rel_tol=1e-12):
        yield path


class StudioRlVisibilityTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.workspace, self.project, self.run = make_lab(root)
        metrics = self.run.result["metrics"]
        self.validation = metrics["validation_mean_net_sharpe"]
        self.audit = metrics["rl"]["aggregate"]["test_net_sharpe"]["mean"]

    def _snapshot(self):
        snapshot = build_project_snapshot(
            self.workspace.root_dir, self.project.manifest.id
        )
        self.assertTrue(snapshot["valid"], snapshot["projects"][0]["diagnostics"])
        return snapshot

    def test_hidden_role_withholds_audit_without_losing_validation(self):
        session = start_session(self.project, RL_STUDY_ID)
        self.assertEqual(session.baseline_run.result["id"], self.run.result["id"])
        visible = self._snapshot()["projects"][0]
        self.assertAlmostEqual(
            visible["rlExplorer"]["summary"]["testAudit"]["mean"], self.audit
        )
        self.assertEqual(
            visible["runs"][0]["metricLayers"]["testMeanNetSharpe"], self.audit
        )
        matrix = visible["sessions"][0]["decisionMatrix"]
        self.assertEqual(
            matrix["trials"][0]["metrics"]["testMeanNetSharpe"], self.audit
        )

        # A judge's unrestricted summary, unlike the validation objective, may
        # contain a formatted audit score. Exercise that copy as well.
        summary = f"{self.run.result['summary']}; test mean net Sharpe={self.audit:.6f}"
        _set_test_role(self.run, "hidden", summary=summary)
        snapshot = self._snapshot()
        hidden = snapshot["projects"][0]
        row = hidden["runs"][0]
        trial = hidden["sessions"][0]["decisionMatrix"]["trials"][0]
        self.assertEqual(row["id"], self.run.result["id"])
        self.assertEqual(trial["runId"], row["id"])
        self.assertIs(row["history"]["testAuditVisible"], False)
        self.assertEqual(row["primaryValue"], self.validation)
        self.assertEqual(
            row["metricLayers"]["validationMeanNetSharpe"], self.validation
        )
        self.assertEqual(trial["metrics"]["validationMeanNetSharpe"], self.validation)
        for key in ("testMeanNetSharpe", "testSeedFoldStd"):
            with self.subTest(metric=key):
                self.assertIsNone(row["metricLayers"].get(key))
                self.assertIsNone(trial["metrics"][key])
                self.assertEqual(trial["vsBaseline"][key], "unavailable")
        with self.subTest(surface="rlExplorer"):
            self.assertTrue(
                hidden["rlExplorer"] is None, "Hidden RL explorer published"
            )
        with self.subTest(surface="entire snapshot, including the Run summary"):
            self.assertEqual(list(_score_locations(snapshot, self.audit)), [])

    def test_missing_top_level_role_preserves_recorded_rl_evidence(self):
        _set_test_role(self.run, None)
        # Inspect the verified evidence reader, not a Studio default. The
        # missing top-level field is not itself permission to display a score.
        evidence = load_rl_diagnostics(self.project, self.run.result["id"])
        protocol = evidence["protocol"]
        contract = protocol["configuration"]["learningContract"]
        self.assertEqual(contract["test_role"], "visible-diagnostic")
        self.assertEqual(protocol["testRole"], contract["test_role"])
        self.assertEqual(protocol["selectionSplit"], "validation")
        self.assertIs(protocol["testEntersSelection"], False)
        self.assertAlmostEqual(
            evidence["summary"]["validation"]["mean"], self.validation
        )
        self.assertAlmostEqual(evidence["summary"]["testAudit"]["mean"], self.audit)
