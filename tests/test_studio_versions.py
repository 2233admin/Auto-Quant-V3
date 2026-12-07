from __future__ import annotations

import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

import autoquant.studio_versions as versions
from autoquant.sessions import evaluate_experiment, load_session, start_session
from autoquant.studies import create_study
from autoquant.studio import create_studio_server
from autoquant.studio_versions import experiment_sources_payload
from autoquant.workspace import AutoQuantValidationError
from tests.study_helpers import make_project, study_definition


def _query(project, session, experiment) -> dict[str, list[str]]:
    return {"project": [project], "session": [session], "experiment": [experiment]}


class ExperimentSourcesTests(unittest.TestCase):
    def setUp(self) -> None:
        self._directory = tempfile.TemporaryDirectory()
        self.addCleanup(self._directory.cleanup)
        self.workspace, self.project = make_project(self._directory.name)
        # Exact bytes: a text-mode write would turn the newline into CRLF on Windows.
        (self.project.root_dir / "factors/candidate.py").write_bytes(b"SCORE = 1.25\n")
        create_study(self.project, study_definition())
        self.session = start_session(self.project, "factor-quality")
        self.sid = self.session.manifest["id"]
        self.candidate = self.session.worktree_project.root_dir / "factors/candidate.py"

    def _evaluate(self, text: str, hypothesis: str):
        self.candidate.write_bytes(text.encode("utf-8"))
        return evaluate_experiment(self.project, self.sid, hypothesis)

    def _payload(self, experiment_id: str) -> dict:
        return experiment_sources_payload(
            self.workspace.root_dir,
            None,
            _query("factor-project", self.sid, experiment_id),
        )

    def test_each_experiment_pairs_its_candidate_with_the_leader_it_was_judged_against(
        self,
    ) -> None:
        keep = self._evaluate("SCORE = 2.0\n", "Increase the score.")
        revert = self._evaluate("SCORE = 1.0\n", "Try a weaker score.")
        crash = self._evaluate("this is invalid python\n", "Exercise failure.")
        baseline = load_session(self.project, self.sid).manifest["baseline"]

        first = self._payload(keep.result["id"])
        self.assertEqual(first["kind"], "autoquant-experiment-sources")
        self.assertEqual((first["sequence"], first["verdict"]), (1, "KEEP"))
        self.assertEqual(first["base"]["runId"], baseline["runId"])
        self.assertEqual(first["base"]["role"], "baseline")
        self.assertEqual(first["candidate"]["runId"], keep.result["candidate"]["runId"])
        self.assertEqual(
            first["files"],
            [
                {
                    "path": "factors/candidate.py",
                    "kind": "modified",
                    "before": "SCORE = 1.25\n",
                    "after": "SCORE = 2.0\n",
                    "beforeBytes": 13,
                    "afterBytes": 12,
                    "withheld": None,
                }
            ],
        )

        # A REVERT and a CRASH are judged against the KEEP before them, not the baseline.
        for experiment, after in (
            (revert, "SCORE = 1.0\n"),
            (crash, "this is invalid python\n"),
        ):
            payload = self._payload(experiment.result["id"])
            self.assertEqual(payload["verdict"], experiment.result["verdict"])
            self.assertEqual(
                payload["base"]["runId"], keep.result["candidate"]["runId"]
            )
            self.assertEqual(payload["base"]["role"], "kept")
            self.assertEqual(payload["files"][0]["before"], "SCORE = 2.0\n")
            self.assertEqual(payload["files"][0]["after"], after)

    def test_texts_stay_exact_where_the_published_patch_is_ambiguous(self) -> None:
        first = self._evaluate("SCORE = 2.0", "Raise and drop the final newline.")
        second = self._evaluate("SCORE = 3.0", "Raise again without a newline.")
        self.assertEqual(
            [first.result["verdict"], second.result["verdict"]], ["KEEP"] * 2
        )
        patch = (second.root_dir / "diff.patch").read_bytes().decode("utf-8")
        # Core's diff.patch glues a removed and an added line when neither ends in a newline.
        self.assertIn("-SCORE = 2.0+SCORE = 3.0", patch)
        payload = self._payload(second.result["id"])
        self.assertEqual(payload["base"]["runId"], first.result["candidate"]["runId"])
        self.assertEqual(payload["files"][0]["before"], "SCORE = 2.0")
        self.assertEqual(payload["files"][0]["after"], "SCORE = 3.0")

    def test_large_sources_are_withheld_not_truncated(self) -> None:
        keep = self._evaluate("SCORE = 2.0\n", "Increase the score.")
        with mock.patch.object(versions, "MAX_SIDE_BYTES", 12):
            payload = self._payload(keep.result["id"])
        self.assertEqual(payload["files"][0]["withheld"], "too-large")
        self.assertIsNone(payload["files"][0]["before"])
        self.assertIsNone(payload["files"][0]["after"])
        self.assertEqual(payload["files"][0]["beforeBytes"], 13)
        with mock.patch.object(versions, "MAX_TOTAL_BYTES", 20):
            payload = self._payload(keep.result["id"])
        self.assertEqual(payload["files"][0]["withheld"], "over-budget")
        self.assertIsNone(payload["files"][0]["before"])

    def test_added_files_have_no_before_text(self) -> None:
        extra = self.session.worktree_project.root_dir / "factors/helper.py"
        extra.write_bytes(b"WINDOW = 20\n")
        keep = self._evaluate("SCORE = 2.0\n", "Add a helper and raise the score.")
        files = {
            item["path"]: item for item in self._payload(keep.result["id"])["files"]
        }
        self.assertEqual(sorted(files), ["factors/candidate.py", "factors/helper.py"])
        self.assertEqual(files["factors/helper.py"]["kind"], "added")
        self.assertIsNone(files["factors/helper.py"]["before"])
        self.assertEqual(files["factors/helper.py"]["after"], "WINDOW = 20\n")

    def test_unknown_or_unconfined_identifiers_and_tampered_sources_are_refused(
        self,
    ) -> None:
        keep = self._evaluate("SCORE = 2.0\n", "Increase the score.")
        eid = keep.result["id"]
        for query in (
            _query("factor-project", self.sid, "exp-0009-000000000000"),
            _query("factor-project", self.sid, "../../runs"),
            _query("factor-project", "..", eid),
            _query("other-project", self.sid, eid),
            {"project": ["factor-project"], "session": [self.sid]},
        ):
            with self.assertRaises(AutoQuantValidationError, msg=str(query)):
                experiment_sources_payload(self.workspace.root_dir, None, query)
        with self.assertRaisesRegex(AutoQuantValidationError, "restricted"):
            experiment_sources_payload(
                self.workspace.root_dir,
                "another-project",
                _query("factor-project", self.sid, eid),
            )
        source = (
            self.project.root_dir
            / "runs"
            / keep.result["candidate"]["runId"]
            / "sources/factors/candidate.py"
        )
        source.write_text("SCORE = 9.0\n", encoding="utf-8")
        with self.assertRaises(AutoQuantValidationError):
            self._payload(eid)

    def test_studio_route_serves_the_same_payload_read_only(self) -> None:
        keep = self._evaluate("SCORE = 2.0\n", "Increase the score.")
        direct = json.loads(json.dumps(self._payload(keep.result["id"])))
        server = create_studio_server(self.workspace.root_dir, port=0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base = f"http://127.0.0.1:{server.server_port}/api/v1/experiment-sources"
            query = urlencode(
                {
                    "project": "factor-project",
                    "session": self.sid,
                    "experiment": keep.result["id"],
                }
            )
            with urlopen(f"{base}?{query}", timeout=30) as response:
                self.assertEqual(json.loads(response.read()), direct)
            bad = urlencode(
                {"project": "factor-project", "session": self.sid, "experiment": "x"}
            )
            with self.assertRaises(HTTPError) as caught:
                urlopen(f"{base}?{bad}", timeout=30)
            self.assertEqual(caught.exception.code, 422)
            caught.exception.close()
        finally:
            server.shutdown()
            server.server_close()
        self.assertTrue(Path(self.candidate).is_file())


if __name__ == "__main__":
    unittest.main()
