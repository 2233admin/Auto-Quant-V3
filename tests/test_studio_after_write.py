"""Cache and integrity regressions across successive GETs on one Studio server."""

from __future__ import annotations

import json
import os
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch

import autoquant.factor.factor_explorer as factor_explorer

import autoquant.factor.factor_redundancy as factor_redundancy

import autoquant.studio.studio as studio
from autoquant.core.runs import execute_study
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import create_project, initialize_workspace


WORKSPACE = "/api/v1/workspace"
TARGET = "/api/v1/project?id=target"


class StudioAfterWriteTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.root = initialize_workspace(Path(directory) / "desk").root_dir
        self.target = create_project(self.root, "target", template="ohlcv-factor-lab")

    def publish(self, project):
        run = execute_study(project, OHLCV_STUDY_ID)
        self.assertEqual(run.result["status"], "succeeded", run.result["errors"])
        return run

    def start_server(self):
        server = self.enterContext(studio.create_studio_server(self.root, port=0))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.port = server.server_port

    def get(self, path, *, etag=None, status=200):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=60)
        try:
            headers = {"If-None-Match": etag} if etag is not None else {}
            conn.request("GET", path, headers=headers)
            with conn.getresponse() as response:
                body = response.read()
                self.assertEqual(response.status, status, (path, body[:1000]))
                return json.loads(body) if body else None, response.getheader("ETag")
        finally:
            conn.close()

    def projects(self, path):
        payload, _ = self.get(path)
        self.assertTrue(payload["valid"], payload["diagnostics"])
        return {p["id"]: p for p in payload["projects"]}

    def assert_peers(self, project, run_id, expected):
        factor = project["library"]["factor"]
        self.assertEqual(factor["runId"], run_id)
        overlap = factor["redundancy"]
        self.assertEqual(overlap["status"], "available", overlap)
        peers = overlap["peers"]
        self.assertCountEqual([p["runId"] for p in peers], list(expected))
        for p in peers:
            self.assertAlmostEqual(p["correlation"], expected[p["runId"]])

    def test_note_reuses_verified_work_but_new_run_changes_its_peers(self):
        sibling = create_project(self.root, "sibling", template="ohlcv-factor-lab")
        candidate = sibling.root_dir / "factors/candidate.py"
        original = candidate.read_text(encoding="utf-8")

        def publish_scaled(scale):
            candidate.write_text(
                original + "\n_template_factor = compute_factor\n\n"
                "def compute_factor(panel):\n"
                f"    return {scale} * _template_factor(panel)\n",
                encoding="utf-8",
            )
            return self.publish(sibling).result["id"]

        target = self.publish(self.target).result["id"]
        old = publish_scaled(-1)
        self.start_server()

        # Count real cache misses, not calls to lookup functions that can hit.
        def spy(module, name):
            return self.enterContext(
                patch.object(module, name, wraps=getattr(module, name))
            )

        pairs = spy(factor_redundancy, "pair_diagnostics")
        cores = spy(factor_explorer, "_load_factor_diagnostics_unlocked")
        snapshots = spy(studio, "_project_snapshot")

        def projected_ids():
            return [call.args[0].manifest.id for call in snapshots.call_args_list]

        desk = self.projects(WORKSPACE)
        self.assert_peers(desk["target"], target, {old: -1})
        self.assert_peers(desk["sibling"], old, {target: -1})
        self.assert_peers(self.projects(TARGET)["target"], target, {old: -1})
        self.assertGreater(pairs.call_count, 0)
        self.assertGreater(cores.call_count, 0)
        self.assertIn("target", projected_ids())

        # A measurable sibling write, but not an input to Run or peer diagnostics.
        research = sibling.root_dir / "research"
        research.mkdir(exist_ok=True)
        (research / "notebook.json").write_text(
            json.dumps({"direction": "Review the close", "hypotheses": []}),
            encoding="utf-8",
        )
        snapshots.reset_mock()
        cores.reset_mock()
        pairs.reset_mock()
        desk = self.projects(WORKSPACE)
        self.assertEqual(desk["sibling"]["research"]["direction"], "Review the close")
        self.assert_peers(desk["target"], target, {old: -1})
        self.assert_peers(self.projects(TARGET)["target"], target, {old: -1})
        with self.subTest(write="sibling note"):
            self.assertNotIn("target", projected_ids())
            self.assertEqual((pairs.call_count, cores.call_count), (0, 0))

        new = publish_scaled(2)
        pairs.reset_mock()
        cores.reset_mock()
        # Read the unchanged target *first*: the desk GET must not be needed to
        # refresh its peer list. It needs just target -> new, not target -> old.
        self.assert_peers(self.projects(TARGET)["target"], target, {old: -1, new: 1})
        self.assertEqual((pairs.call_count, cores.call_count), (1, 0))
        desk = self.projects(WORKSPACE)
        self.assert_peers(desk["target"], target, {old: -1, new: 1})
        self.assert_peers(desk["sibling"], new, {old: -1, target: 1})
        # The sibling now displays new -> old and new -> target. Neither the
        # shared desk read nor its detail view should redo a completed pair.
        detail = self.projects("/api/v1/project?id=sibling")["sibling"]
        self.assert_peers(detail, new, {old: -1, target: 1})
        self.assertEqual(pairs.call_count, 3)
        self.assertEqual([c.args[0].result["id"] for c in cores.call_args_list], [new])

    def test_conditional_get_detects_same_size_table_edit_with_restored_mtime(self):
        run = self.publish(self.target)
        self.start_server()
        before, etag = self.get(TARGET)
        (project,) = before["projects"]
        self.assertTrue(project["valid"], project["diagnostics"])
        self.assertEqual(project["library"]["factor"]["runId"], run.result["id"])
        self.assertTrue(etag)
        self.assertEqual(self.get(TARGET, etag=etag, status=304), (None, etag))

        table = run.root_dir / "artifacts/daily-factor-evidence.csv"
        stamp = table.stat()
        with table.open("r+b") as f:
            f.readline()  # Leave the header intact; change the first data row.
            offset = f.tell()
            first = f.read(1)
            self.assertTrue(first.isdigit())
            f.seek(offset)
            f.write(b"1" if first != b"1" else b"2")
        os.utime(table, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
        edited = table.stat()
        self.assertEqual(edited.st_size, stamp.st_size)
        self.assertEqual(edited.st_mtime_ns, stamp.st_mtime_ns)

        after, new_etag = self.get(TARGET, etag=etag)
        self.assertNotEqual(new_etag, etag)
        (project,) = after["projects"]
        self.assertFalse(project["valid"])
        self.assertIn("run.tampered", [i["code"] for i in project["diagnostics"]])
        self.assertEqual(project["runs"], [])
