from __future__ import annotations

import json
import os
import shutil
import stat
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

import autoquant.studio.studio_versions as versions
from autoquant.core.sessions import evaluate_experiment, load_session, start_session
from autoquant.core.studies import create_study, hash_file, hash_json
from autoquant.studio.studio import create_studio_server
from autoquant.studio.studio_versions import experiment_sources_payload
from autoquant.core.workspace import AutoQuantValidationError
from tests.study_helpers import make_project, study_definition


def _query(project, session, experiment) -> dict[str, list[str]]:
    return {"project": [project], "session": [session], "experiment": [experiment]}


def _make_writable(root: Path) -> None:
    """Published Runs and Experiments are read-only on disk; a tamper test lifts that."""

    for path in [root, *root.rglob("*")]:
        os.chmod(path, stat.S_IWRITE | stat.S_IREAD | stat.S_IEXEC)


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

    def test_trial_rows_keep_reverted_and_crashed_sources(self):
        from autoquant.studio.studio_trials import resolve_trial, session_trials

        keep = self._evaluate("SCORE = 2.0\n", "Increase the score.")
        revert = self._evaluate("SCORE = 1.0\n", "Try a weaker score.")
        crash = self._evaluate("this is invalid python\n", "Exercise failure.")
        rows = session_trials(self.project, self.sid)["trials"]
        self.assertEqual(
            [r["verdict"] for r in rows], [None, "KEEP", "REVERT", "CRASH"]
        )
        # This custom Study's `score` has no validation split authority.
        self.assertEqual([r["objectiveValue"] for r in rows], [None] * 4)
        for row, experiment in zip(rows[1:], [keep, revert, crash]):
            selected = resolve_trial(self.project, "factor-quality", row["trial"])
            self.assertEqual(
                selected.result["id"], experiment.result["candidate"]["runId"]
            )
            self.assertEqual(
                row["parameters"]["window"], selected.result["dataset"]["time_range"]
            )
        self.assertNotIn("points", rows[-1])
        with self.assertRaises(AutoQuantValidationError):
            resolve_trial(self.project, "another-study", rows[2]["trial"])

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

        # The response budget spans files: what one file used is not sent again for the next.
        with mock.patch.object(versions, "MAX_TOTAL_BYTES", 30):
            files = self._payload(keep.result["id"])["files"]
        served = sum(
            len((item[side] or "").encode("utf-8"))
            for item in files
            for side in ("before", "after")
        )
        self.assertEqual([item["withheld"] for item in files], [None, "over-budget"])
        self.assertLessEqual(served, 30)

    def test_only_the_runs_recorded_sources_are_read(self) -> None:
        keep = self._evaluate("SCORE = 2.0\n", "Increase the score.")
        root = keep.root_dir
        leader = self.project.root_dir / "runs" / keep.result["leader"]["runId"]
        candidate = self.project.root_dir / "runs" / keep.result["candidate"]["runId"]
        # A change record resealed to name a Run file outside sources/, with that file's true hashes.
        changes = [
            {
                "path": "../result.json",
                "kind": "modified",
                "beforeHash": hash_file(leader / "result.json"),
                "afterHash": hash_file(candidate / "result.json"),
            }
        ]
        result = json.loads((root / "result.json").read_text(encoding="utf-8"))
        result["changesHash"] = hash_json(changes)
        _make_writable(root)
        (root / "changes.json").write_text(json.dumps(changes), encoding="utf-8")
        (root / "result.json").write_text(json.dumps(result), encoding="utf-8")
        manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
        manifest["files"] = {
            path.relative_to(root).as_posix(): hash_file(path)
            for path in sorted(root.rglob("*"))
            if path.is_file() and path.name != "manifest.json"
        }
        manifest["resultHash"] = manifest["files"]["result.json"]
        (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        # hash_bytes runs only on bytes the route has read, so it must never be reached.
        with mock.patch.object(
            versions, "hash_bytes", side_effect=AssertionError("a file was read")
        ):
            with self.assertRaises(AutoQuantValidationError) as caught:
                self._payload(keep.result["id"])
        self.assertEqual(caught.exception.issues[0].code, "experiment.source")

    def test_a_source_that_resolves_outside_its_run_is_refused(self) -> None:
        keep = self._evaluate("SCORE = 2.0\n", "Increase the score.")
        run = self.project.root_dir / "runs" / keep.result["candidate"]["runId"]
        factors = run / "sources" / "factors"
        outside = Path(self._directory.name) / "outside" / "factors"
        outside.mkdir(parents=True)
        # Same bytes outside the Workspace, so every recorded hash still matches.
        (outside / "candidate.py").write_bytes((factors / "candidate.py").read_bytes())
        _make_writable(factors)
        shutil.rmtree(factors)
        if os.name == "nt":
            # A directory junction is not a symlink to Path.is_symlink() but resolves elsewhere.
            import _winapi

            _winapi.CreateJunction(str(outside), str(factors))
        else:
            factors.symlink_to(outside, target_is_directory=True)
        self.assertNotEqual(
            (factors / "candidate.py").resolve().parent, factors.absolute()
        )
        with self.assertRaises(AutoQuantValidationError) as caught:
            self._payload(keep.result["id"])
        self.assertIn(caught.exception.issues[0].code, {"path.escape", "path.symlink"})

    def test_a_source_whose_bytes_differ_from_its_record_is_not_served(self) -> None:
        keep = self._evaluate("SCORE = 2.0\n", "Increase the score.")
        with mock.patch.object(versions, "hash_bytes", return_value="0" * 64):
            with self.assertRaises(AutoQuantValidationError) as caught:
                self._payload(keep.result["id"])
        self.assertEqual(caught.exception.issues[0].code, "experiment.source")
        self.assertNotIn("SCORE", str(caught.exception))

    def test_unknown_or_unconfined_identifiers_and_tampered_sources_are_refused(
        self,
    ) -> None:
        keep = self._evaluate("SCORE = 2.0\n", "Increase the score.")
        eid = keep.result["id"]
        for query in (
            _query("factor-project", self.sid, "exp-0009-000000000000"),
            _query("factor-project", self.sid, "../../runs"),
            _query("factor-project", self.sid, "..\\..\\runs"),
            _query("factor-project", self.sid, f"{eid}/../{eid}"),
            _query("factor-project", "..", eid),
            _query("factor-project", f"{self.sid}\\..\\{self.sid}", eid),
            _query("factor-project", f"../sessions/{self.sid}", eid),
            _query("../factor-project", self.sid, eid),
            _query("projects/factor-project", self.sid, eid),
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
            # An ignored parameter changes neither the document nor its cached identity.
            with mock.patch.object(
                versions, "experiment_sources_payload", wraps=experiment_sources_payload
            ) as build:
                with urlopen(f"{base}?{query}&theme=dark", timeout=30) as response:
                    self.assertEqual(json.loads(response.read()), direct)
                build.assert_not_called()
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
