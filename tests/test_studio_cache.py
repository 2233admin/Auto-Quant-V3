from __future__ import annotations

import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from unittest import mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import autoquant.studio.studio as studio_module
from autoquant.core.runs import execute_study
from autoquant.core.sessions import evaluate_experiment, start_session
from autoquant.core.studies import create_study
from autoquant.studio.studio import create_studio_server
from autoquant.core.workspace import create_project
from tests.study_helpers import make_project, study_definition


class StudioSnapshotCacheTests(unittest.TestCase):
    def setUp(self) -> None:
        self._directory = tempfile.TemporaryDirectory()
        self.addCleanup(self._directory.cleanup)
        workspace, self.project = make_project(self._directory.name)
        self.workspace = workspace
        create_study(self.project, study_definition())
        session = start_session(self.project, "factor-quality")
        (session.worktree_project.root_dir / "factors/candidate.py").write_text(
            "SCORE = 2.0\n"
        )
        evaluate_experiment(self.project, session.manifest["id"], "Improve")
        self.server = create_studio_server(workspace.root_dir, port=0)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        self.builds = mock.patch.object(
            studio_module,
            "build_studio_snapshot",
            wraps=studio_module.build_studio_snapshot,
        ).start()
        self.addCleanup(mock.patch.stopall)

    def _get(self, path: str, etag: str | None = None):
        request = Request(self.base + path)
        if etag:
            request.add_header("If-None-Match", etag)
        return urlopen(request, timeout=30)

    def test_second_request_is_served_from_cache_with_same_etag(self) -> None:
        with self._get("/api/v1/snapshot") as first:
            body = first.read()
            etag = first.headers["ETag"]
        with self._get("/api/v1/snapshot") as second:
            self.assertEqual(second.read(), body)
            self.assertEqual(second.headers["ETag"], etag)
        self.assertEqual(self.builds.call_count, 1)

    def test_if_none_match_returns_304_without_a_body(self) -> None:
        with self._get("/api/v1/snapshot") as first:
            etag = first.headers["ETag"]
        with self.assertRaises(HTTPError) as caught:
            self._get("/api/v1/snapshot", etag)
        self.assertEqual(caught.exception.code, 304)
        self.assertEqual(caught.exception.read(), b"")
        self.assertEqual(caught.exception.headers["ETag"], etag)
        with self._get("/api/v1/snapshot", '"other"') as response:
            self.assertEqual(response.status, 200)

    def test_changed_file_invalidates_the_cache(self) -> None:
        with self._get("/api/v1/snapshot") as first:
            etag = first.headers["ETag"]
        (self.project.root_dir / "scratch-note.txt").write_text("changed\n")
        with self._get("/api/v1/snapshot", etag) as second:
            self.assertEqual(second.status, 200)
            self.assertNotEqual(second.headers["ETag"], etag)
        self.assertEqual(self.builds.call_count, 2)

    def test_concurrent_requests_share_one_rebuild(self) -> None:
        def fetch(_: int) -> str:
            with self._get("/api/v1/snapshot") as response:
                response.read()
                return response.headers["ETag"]

        with ThreadPoolExecutor(max_workers=8) as pool:
            etags = list(pool.map(fetch, range(8)))
        self.assertEqual(len(set(etags)), 1)
        self.assertEqual(self.builds.call_count, 1)

    def test_unrelated_run_keeps_independent_project_observation(self):
        sibling = create_project(self.workspace.root_dir, "unrelated")
        with self._get("/api/v1/workspace") as page:
            before = json.load(page)
        run = execute_study(self.project, "factor-quality")
        self.assertEqual(run.result["status"], "succeeded")
        with mock.patch.object(
            studio_module, "_project_snapshot", wraps=studio_module._project_snapshot
        ) as build:
            with self._get("/api/v1/workspace") as page:
                after = json.load(page)
        self.assertEqual(
            [c.args[0].manifest.id for c in build.call_args_list],
            [self.project.manifest.id],
        )

        def other(payload):
            return next(
                p for p in payload["projects"] if p["id"] == sibling.manifest.id
            )

        self.assertEqual(other(before), other(after))

    def test_warm_project_observes_rolling_trial_budget_expiry(self):
        path = f"/api/v1/project?id={self.project.manifest.id}"
        with self._get(path) as page:
            before = json.load(page)
        future = datetime.now(timezone.utc) + timedelta(days=31)
        with (
            mock.patch("autoquant.desk.trial_gate.datetime", wraps=datetime) as clock,
            mock.patch(
                "autoquant.studio.studio_snapshot_cache.time.time",
                return_value=future.timestamp(),
            ),
        ):
            clock.now.return_value = future
            with self._get(path) as page:
                after = json.load(page)

        def used(payload):
            brief = payload["projects"][0]["agentWorkBrief"]
            return brief["deskResearch"]["trialFamilies"][0]["budget"]["usedInWindow"]

        self.assertGreater(used(before), 0)
        self.assertEqual(used(after), 0)

    def test_retry_joins_workspace_build_while_another_project_finishes(self):
        create_project(self.workspace.root_dir, "zzz-other")
        entered, release = threading.Event(), threading.Event()
        observe = studio_module._project_snapshot

        def hold_first(project, root):
            if project.manifest.id == self.project.manifest.id:
                entered.set()
                self.assertTrue(release.wait(15))
            return observe(project, root)

        def fetch(path):
            with self._get(path) as page:
                return page.read()

        with (
            mock.patch.object(
                studio_module, "_project_snapshot", side_effect=hold_first
            ) as build,
            ThreadPoolExecutor(3) as pool,
        ):
            first = pool.submit(fetch, "/api/v1/workspace")
            try:
                self.assertTrue(entered.wait(10))
                retry = pool.submit(fetch, "/api/v1/workspace")
                detail = pool.submit(fetch, "/api/v1/project?id=zzz-other").result(
                    timeout=10
                )
                self.assertEqual(json.loads(detail)["projects"][0]["id"], "zzz-other")
            finally:
                release.set()
            self.assertEqual(first.result(), retry.result())
            self.assertCountEqual(
                [c.args[0].manifest.id for c in build.call_args_list],
                [self.project.manifest.id, "zzz-other"],
            )

    def test_workspace_summary_reuses_the_cached_snapshot(self) -> None:
        with self._get("/api/v1/snapshot") as response:
            response.read()
        with self._get("/api/v1/workspace") as response:
            summary = json.loads(response.read())
        self.assertEqual(summary["kind"], "autoquant-studio-workspace-summary")
        self.assertEqual(self.builds.call_count, 1)

    def test_project_route_builds_one_project_and_never_caches_errors(self) -> None:
        project_id = self.project.manifest.id
        with self._get(f"/api/v1/project?id={project_id}") as response:
            body = json.loads(response.read())
        self.assertEqual([item["id"] for item in body["projects"]], [project_id])
        self.builds.assert_not_called()  # A Project read never builds the desk.
        for _ in range(2):
            with self.assertRaises(HTTPError) as caught:
                self._get("/api/v1/project?id=nope")
            self.assertEqual(caught.exception.code, 422)


if __name__ == "__main__":
    unittest.main()
