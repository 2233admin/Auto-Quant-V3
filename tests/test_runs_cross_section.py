"""Run-level echo, protocol freeze and runtime binding (Package P cases 25/25b)."""

import hashlib
import json
import tempfile
import unittest
from dataclasses import replace
from datetime import date, timedelta

from autoquant.data.cross_section_contract import (
    METHOD,
    TABLE_PATH,
    canonical_table_bytes,
)
from autoquant.core.runs import execute_study
from autoquant.core.studies import create_study, load_study
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import AutoQuantValidationError
from tests.study_helpers import FAILURE_JUDGE
from tests.test_factor_lab import make_factor_lab


class RunCrossSectionTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        _, self.project = make_factor_lab(directory)
        study = load_study(self.project, OHLCV_STUDY_ID)
        self.manifest = study.manifest_path
        self.original = self.manifest.read_bytes()
        self.judge = self.project.root_dir / study.definition.judge.entrypoint
        self.runs = self.project.root_dir / self.project.manifest.directories["runs"]

    def execute(self):
        return execute_study(self.project, OHLCV_STUDY_ID)

    def write_study(self, raw):
        self.manifest.write_text(json.dumps(raw), encoding="utf-8")

    def declare_static_table(self, membership):
        raw = json.loads(self.original)
        dataset = raw["dataset"]
        window = dataset["time_range"]
        members = [
            {"asset": asset, "from": window["start"], "to": window["end"]}
            for asset in sorted(dataset["universe"])
        ]
        payload = canonical_table_bytes(
            {
                "schemaVersion": 1,
                "kind": "autoquant-factor-cross-section-table",
                "name": "Full-window membership",
                "source": {
                    "name": "test fixture",
                    "retrievedAt": window["end"],
                    "sourceUri": "urn:test:full-window",
                    "terms": "synthetic",
                },
                "coverage": window,
                "universes": {"fixture": {"members": members}},
            }
        )
        path = self.project.root_dir / TABLE_PATH
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(payload)
        raw["dependencies"]["paths"].append(TABLE_PATH)
        raw["judge"]["cross_section"] = {
            "method": METHOD,
            "table": {
                "path": TABLE_PATH,
                "sha256": hashlib.sha256(payload).hexdigest(),
            },
            "universe": {
                "name": "fixture",
                "coverage": "complete",
                "membership": membership,
            },
        }
        self.write_study(raw)

    def write_successful_judge(self, *, metric=None, artifact=False):
        # The subprocess reports success. Only the harness can turn it into an
        # echo failure; listed files and the primary metric pass normal parsing.
        metrics = {"validation_mean_ic": 0.25}
        if metric is not None:
            metrics["factor_cross_section"] = metric
        artifacts = []
        if artifact:
            artifacts.append(
                {
                    "kind": "factor-cross-section",
                    "path": "factor-cross-section.json",
                    "description": "Accounting fixture",
                }
            )
        output = {
            "schema_version": 1,
            "status": "succeeded",
            "summary": "Fixture completed",
            "metrics": metrics,
            "artifacts": artifacts,
            "errors": [],
        }
        self.judge.write_text(
            "import json, os\n"
            "from pathlib import Path\n"
            f"output = {output!r}\n"
            "for artifact in output['artifacts']:\n"
            "    path = Path(os.environ['AUTOQUANT_ARTIFACTS_DIR']) / artifact['path']\n"
            "    path.write_text('{}', encoding='utf-8')\n"
            "Path(os.environ['AUTOQUANT_RUN_OUTPUT']).write_text(json.dumps(output))\n",
            encoding="utf-8",
        )

    def assert_failed_run(self, run, code):
        self.assertEqual(run.result["status"], "failed", run.result["errors"])
        self.assertEqual([error["code"] for error in run.result["errors"]], [code])
        return run.result["errors"][0]["message"]

    def assert_protocol_refused(self, code="run.study-protocol-changed"):
        # list_runs ignores incomplete directories; check even hidden staging entries.
        before = set(self.runs.iterdir())
        with self.assertRaises(AutoQuantValidationError) as caught:
            self.execute()
        self.assertEqual(
            [issue.code for issue in caught.exception.issues],
            [code],
        )
        self.assertEqual(set(self.runs.iterdir()), before)

    def test_declared_study_requires_matching_metric_and_declared_artifact(self):
        raw = json.loads(self.original)
        declared = {"method": METHOD, "winsorize_tail_bps": 250}
        raw["judge"]["cross_section"] = declared
        self.write_study(raw)
        for name, metric, artifact in (
            ("silent judge", None, False),
            ("artifact without metric", None, True),
            ("missing declaration", {}, True),
            (
                "wrong declaration",
                {"declared": {**declared, "winsorize_tail_bps": 100}},
                True,
            ),
            ("missing artifact", {"declared": declared}, False),
        ):
            with self.subTest(name=name):
                self.write_successful_judge(metric=metric, artifact=artifact)
                self.assert_failed_run(
                    self.execute(), "judge.cross-section-not-applied"
                )

    def test_undeclared_study_refuses_either_metric_or_artifact(self):
        metric = {"declared": {"method": METHOD, "winsorize_tail_bps": 250}}
        for name, echo, artifact in (
            ("metric alone", metric, False),
            ("artifact alone", None, True),
            ("metric and artifact", metric, True),
        ):
            with self.subTest(name=name):
                self.write_successful_judge(metric=echo, artifact=artifact)
                self.assert_failed_run(self.execute(), "judge.cross-section-unexpected")

    def test_first_run_freezes_absent_declaration_and_window_but_allows_repeat(self):
        self.write_successful_judge()
        first = self.execute()
        self.assertEqual(first.result["status"], "succeeded", first.result["errors"])

        self.declare_static_table("constant-in-window")
        self.assert_protocol_refused()

        for field, days in (("start", 1), ("end", -1)):
            with self.subTest(field=field):
                raw = json.loads(self.original)
                window = raw["dataset"]["time_range"]
                window[field] = (
                    date.fromisoformat(window[field]) + timedelta(days=days)
                ).isoformat()
                self.write_study(raw)
                self.assert_protocol_refused()

        self.manifest.write_bytes(self.original)
        repeat = self.execute()
        self.assertEqual(repeat.result["status"], "succeeded", repeat.result["errors"])
        self.assertNotEqual(repeat.result["id"], first.result["id"])
        self.assertEqual(repeat.result["inputHash"], first.result["inputHash"])

    def test_failed_first_run_also_freezes_the_protocol(self):
        self.judge.write_text(FAILURE_JUDGE, encoding="utf-8")
        self.assert_failed_run(self.execute(), "judge.exit")
        self.write_successful_judge()
        self.declare_static_table("constant-in-window")
        self.assert_protocol_refused()

    def test_stray_file_does_not_prevent_first_run(self):
        (self.runs / "desktop.ini").touch()
        self.write_successful_judge()
        self.assertEqual(self.execute().result["status"], "succeeded")

    def test_unrelated_damaged_run_does_not_freeze_this_study(self):
        self.write_successful_judge()
        other = replace(load_study(self.project, OHLCV_STUDY_ID).definition, id="other")
        create_study(self.project, other)
        prior = execute_study(self.project, other.id)
        (prior.root_dir / "inputs/study.json").write_bytes(self.original)
        (prior.root_dir / "manifest.json").write_text("broken", encoding="utf-8")

        self.assertEqual(self.execute().result["status"], "succeeded")
        self.declare_static_table("constant-in-window")
        self.assert_protocol_refused()

    def test_first_frozen_study_still_applies_when_result_is_damaged(self):
        self.write_successful_judge()
        first = self.execute()
        self.declare_static_table("constant-in-window")
        for contents in (b"broken", b'{"study":{"id":"other"}}'):
            with self.subTest(contents=contents):
                (first.root_dir / "result.json").write_bytes(contents)
                self.assert_protocol_refused()

    def test_tampering_first_frozen_study_cannot_bypass_freeze(self):
        self.write_successful_judge()
        first = self.execute()
        self.execute()  # A later intact Run must not replace the baseline.
        self.declare_static_table("constant-in-window")
        frozen = first.root_dir / "inputs/study.json"
        changed = json.loads(self.manifest.read_bytes())
        for frozen_id in (OHLCV_STUDY_ID, "other"):
            with self.subTest(frozen_id=frozen_id):
                changed["id"] = frozen_id
                frozen.write_text(json.dumps(changed), encoding="utf-8")
                self.assert_protocol_refused("run.tampered")

    def test_pinned_judge_rejects_hand_written_membership_despite_matching_hash(self):
        self.declare_static_table("changes-in-window")
        message = self.assert_failed_run(self.execute(), "factor.cross-section-binding")
        self.assertIn("intake.cross-section-membership", message)
