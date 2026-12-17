"""HTTP contract for the bounded candidate source snapshot of a historical Run."""

import hashlib
import json
import os
import stat
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

from autoquant.core.runs import execute_study
from autoquant.core.studies import create_study
from autoquant.studio.studio import create_studio_server
from autoquant.core.workspace import create_project
from tests.study_helpers import make_project, study_definition


class RunSourcesTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.workspace, self.project = make_project(self.root)
        self.candidate = self.project.root_dir / "factors/candidate.py"
        self.candidate.write_bytes(b"SCORE = 1.25\r\n")

    def _publish(self):
        create_study(self.project, study_definition())
        return execute_study(self.project, "factor-quality")

    def _serve(self, *, project_id=None):
        server = create_studio_server(
            self.workspace.root_dir, project_id=project_id, port=0
        )
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.url = f"http://127.0.0.1:{server.server_port}/api/v1/run-sources"

    def _get(self, query):
        try:
            response = urlopen(f"{self.url}?{urlencode(query, doseq=True)}", timeout=30)
        except HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response)

    def _query(self, run):
        return {"project": "factor-project", "run": run.result["id"]}

    def _assert_error(self, query, status, code):
        actual, body = self._get(query)
        self.assertEqual(actual, status, body)
        self.assertIs(body["ok"], False)
        self.assertEqual(body["error"]["code"], code)
        self.assertNotIn("files", body)

    def test_only_frozen_candidate_files_are_returned_with_exact_bytes(self):
        helper = self.candidate.parent / "helper.py"
        helper_bytes = "# α, no final newline".encode()
        helper.write_bytes(helper_bytes)
        (self.project.root_dir / "data/private.csv").write_bytes(b"data,not,source")
        original = self.candidate.read_bytes()
        run = self._publish()
        self.candidate.write_bytes(b"SCORE = 99\n")
        helper.unlink()
        self._serve()
        self.assertEqual(
            self._get(self._query(run)),
            (
                200,
                {
                    "schemaVersion": 1,
                    "kind": "autoquant-run-sources",
                    "project": "factor-project",
                    "run": run.result["id"],
                    "files": [
                        {
                            "path": f"factors/{name}",
                            "sha256": hashlib.sha256(raw).hexdigest(),
                            "size": len(raw),
                            "text": raw.decode(),
                        }
                        for name, raw in (
                            ("candidate.py", original),
                            ("helper.py", helper_bytes),
                        )
                    ],
                },
            ),
        )

    def test_limits_apply_to_presented_utf8_bytes_and_never_truncate(self):
        # Four exactly-256-KiB texts use the whole 1-MiB budget. The first
        # two withheld files spend none of it; the empty file still fits last.
        side = 256 * 1024
        sources = {
            "0.bin": (b"\xff", "not-utf8"),
            "1.txt": (b"x" * (side + 1), "too-large"),
            **{f"{n}.txt": (b"ab" * (side // 2), None) for n in range(2, 6)},
            "candidate.py": (self.candidate.read_bytes(), "over-budget"),
            "empty.txt": (b"", None),
        }
        for name, (raw, _) in sources.items():
            (self.candidate.parent / name).write_bytes(raw)
        run = self._publish()
        self._serve()
        query = self._query(run)
        status, body = self._get(query)
        self.assertEqual(status, 200)
        self.assertEqual(len(body["files"]), len(sources))
        for row, (name, (raw, reason)) in zip(body["files"], sorted(sources.items())):
            with self.subTest(name=name):
                self.assertEqual(row["path"], f"factors/{name}")
                self.assertEqual(row["sha256"], hashlib.sha256(raw).hexdigest())
                self.assertEqual(row["size"], len(raw))
                self.assertEqual(row.get("withheld"), reason)
                self.assertEqual(row["text"], None if reason else raw.decode())

        # Withholding is presentation only, not an exemption from verification.
        large = run.root_dir / "sources/factors/1.txt"
        large.chmod(stat.S_IWRITE | stat.S_IREAD)
        large.write_bytes(b"y" * (side + 1))
        self._assert_error(query, 409, "run-sources.tampered")

    def test_a_real_run_cannot_be_selected_outside_the_allowed_project(self):
        run = self._publish()
        create_project(self.workspace.root_dir, "other-project", name="Other")
        self._serve(project_id="other-project")
        self._assert_error(self._query(run), 404, "run-sources.not-found")

    def test_run_copied_into_a_different_project_is_not_its_candidate(self):
        run = self._publish()
        other = create_project(self.workspace.root_dir, "other-project", name="Other")
        run.root_dir.rename(other.root_dir / "runs" / run.result["id"])
        self._serve(project_id="other-project")
        self._assert_error(
            {"project": "other-project", "run": run.result["id"]},
            409,
            "run-sources.tampered",
        )

    def test_missing_resources_are_distinct_from_invalid_queries(self):
        self._serve()
        query = {"project": "factor-project", "run": "run-unknown"}
        for project in ("factor-project", "missing-project"):
            with self.subTest(project=project):
                self._assert_error(
                    {**query, "project": project}, 404, "run-sources.not-found"
                )
        for invalid in (
            {"project": "factor-project"},
            {"run": "run-unknown"},
            {**query, "project": ["", "factor-project"]},
            {**query, "run": ["run-unknown", "run-unknown"]},
            {**query, "run": "run-x/../run-y"},
            {**query, "run": "run-x\\..\\run-y"},
            {**query, "project": "../factor-project"},
        ):
            with self.subTest(query=invalid):
                self._assert_error(invalid, 422, "validation.failed")

    def test_removed_source_is_damaged_evidence_not_an_unknown_run(self):
        run = self._publish()
        source = run.root_dir / "sources/factors/candidate.py"
        source.parent.chmod(0o700)
        source.chmod(0o600)
        source.unlink()
        self._serve()
        self._assert_error(self._query(run), 409, "run-sources.tampered")

    def test_terminal_file_hashes_must_also_match_the_recorded_subject(self):
        run = self._publish()
        relative = "sources/factors/candidate.py"
        raw = b"SCORE = 7.00\r\n"
        source = run.root_dir / relative
        source.chmod(0o600)
        source.write_bytes(raw)
        manifest = run.root_dir / "manifest.json"
        record = json.loads(manifest.read_text(encoding="utf-8"))
        record["files"][relative] = hashlib.sha256(raw).hexdigest()
        manifest.chmod(0o600)
        manifest.write_text(json.dumps(record), encoding="utf-8")
        self._serve()
        self._assert_error(self._query(run), 409, "run-sources.tampered")

    def test_linked_source_directory_refused_even_with_matching_bytes(self):
        run = self._publish()
        factors = run.root_dir / "sources/factors"
        outside = self.root / "outside"
        factors.parent.chmod(0o700)
        factors.chmod(0o700)
        factors.rename(outside)
        if os.name == "nt":
            import _winapi

            _winapi.CreateJunction(str(outside), str(factors))
        else:
            factors.symlink_to(outside, target_is_directory=True)
        self._serve()
        self._assert_error(self._query(run), 409, "run-sources.tampered")
