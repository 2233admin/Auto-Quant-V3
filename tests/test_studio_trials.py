import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlencode
from urllib.request import urlopen

import autoquant.studio.studio_trials as studio_trials
from autoquant.core.sessions import evaluate_experiment, start_session
from autoquant.studio.studio import create_studio_server
from autoquant.studio.studio_actions import ActionAudit, JobRunner
from autoquant.studio.studio_trials import session_trials
from autoquant.core.studies import create_study
from autoquant.core.templates import OHLCV_STUDY_ID
from tests.study_helpers import make_project, study_definition
from tests.test_factor_explorer import make_lab, rehash_run
from tests.test_studio_actions import FakeHandle
from tests.test_studio_history_curves import retain_run_artifacts


def _hide_test_role(run):
    # Keep the audit data; only its visibility changes. The explorer requires
    # the Factor report's metrics to agree with the immutable RunResult.
    for name in ("result.json", "artifacts/factor-report.json", "judge-output.json"):
        path = run.root_dir / name
        record = json.loads(path.read_bytes())
        if not record["metrics"]["test"]:
            raise AssertionError(f"Expected test metrics before hiding {path}")
        record["metrics"]["research_integrity"]["test_role"] = "hidden"
        path.write_text(json.dumps(record), encoding="utf-8")
    rehash_run(run.root_dir)


class StudioTrialTests(unittest.TestCase):
    def _get_trials(self, server, project_id, session_id):
        query = urlencode({"project": project_id, "session": session_id})
        url = f"http://127.0.0.1:{server.server_port}/api/v1/session-trials?{query}"
        with urlopen(url, timeout=30) as response:
            self.assertEqual(response.status, 200)
            return json.load(response)

    def test_session_trials_isolates_unreadable_factor_evidence_and_hides_test_split(
        self,
    ):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        workspace, project, _ = make_lab(Path(directory))
        session = start_session(project, OHLCV_STUDY_ID)
        sid = session.manifest["id"]
        source = session.worktree_project.root_dir / "factors/candidate.py"
        with source.open("ab") as candidate:
            candidate.write(b"\n# Identical signal, distinct candidate revision.\n")
        experiment = evaluate_experiment(project, sid, "Repeat the baseline signal.")
        pointer = experiment.result["candidate"]
        candidate_root = project.root_dir / "runs" / pointer["runId"]
        _hide_test_role(session.baseline_run)

        with create_studio_server(workspace.root_dir, port=0) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                baseline, visible = self._get_trials(server, project.manifest.id, sid)[
                    "trials"
                ]
                self.assertEqual(
                    baseline["trial"],
                    {"session": sid, "run": session.baseline_run.result["id"]},
                )
                self.assertEqual(baseline["role"], "baseline")
                self.assertEqual(
                    baseline["objectiveValue"], session.manifest["baseline"]["value"]
                )
                self.assertNotIn("diagnostic", baseline)
                self.assertEqual(baseline["curveKind"], "long-short-growth")
                self.assertGreater(baseline["validationSpread"]["observations"], 0)
                self.assertEqual(
                    {point["split"] for point in baseline["points"]},
                    {"train", "validation"},
                )
                self.assertIn("test", {point["split"] for point in visible["points"]})

                original = studio_trials.frozen_parameters

                def legacy_parameters(run):
                    if run.result["id"] == pointer["runId"]:
                        raise RuntimeError("Unsupported legacy input layout")
                    return original(run)

                with patch.object(
                    studio_trials, "frozen_parameters", legacy_parameters
                ):
                    healthy, odd = self._get_trials(server, project.manifest.id, sid)[
                        "trials"
                    ]
                self.assertEqual(healthy, baseline)
                self.assertEqual(odd["trial"], visible["trial"])
                self.assertNotIn("parameters", odd)
                self.assertEqual(
                    odd["diagnostic"],
                    {
                        "code": "studio.run-evidence-unavailable",
                        "path": pointer["runId"],
                        "cause": "RuntimeError",
                    },
                )

                # The verified candidate has an old, unreadable coverage figure:
                # this valid JSON integer overflows when converted to a float.
                report_path = candidate_root / "artifacts/factor-report.json"
                report = json.loads(report_path.read_bytes())
                coverage = report["coverageByAsset"]
                asset = next(iter(coverage))
                coverage[asset] = 10**400
                for label, content, path, cause in (
                    (
                        "coverage-overflow",
                        json.dumps(report).encode("utf-8"),
                        f"factor-report/coverageByAsset/{asset}",
                        "factor.number",
                    ),
                    (
                        "malformed-json",
                        b"{not json",
                        str(report_path),
                        "factor.report-json",
                    ),
                ):
                    with self.subTest(report=label):
                        report_path.write_bytes(content)
                        rehash_run(candidate_root)
                        payload = self._get_trials(server, project.manifest.id, sid)
                        self.assertEqual(payload["kind"], "autoquant-session-trials")
                        self.assertEqual(payload["projectId"], project.manifest.id)
                        self.assertEqual(payload["studyId"], OHLCV_STUDY_ID)
                        self.assertEqual(payload["sessionId"], sid)
                        self.assertNotIn(
                            "budget", payload
                        )  # V1 Sessions have no declared maxTrials.
                        self.assertNotIn("liveTrial", payload)
                        healthy, bad = payload["trials"]
                        self.assertEqual(healthy, baseline)
                        self.assertEqual(
                            healthy["hypothesis"], "Fixed Session baseline"
                        )
                        self.assertEqual(
                            bad["hypothesis"], "Repeat the baseline signal."
                        )
                        self.assertEqual(
                            bad["diagnostic"],
                            {
                                "code": "studio.run-evidence-invalid",
                                "path": path,
                                "cause": cause,
                            },
                        )
                        for key in ("curveKind", "points", "validationSpread"):
                            self.assertNotIn(key, bad)
                        self.assertEqual(
                            bad["trial"], {"session": sid, "run": pointer["runId"]}
                        )
                        self.assertEqual(bad["sequence"], 1)
                        self.assertEqual(bad["role"], "candidate")
                        self.assertEqual(bad["experimentId"], experiment.result["id"])
                        self.assertEqual(bad["sourceHash"], pointer["sourceHash"])
                        self.assertEqual(bad["status"], "succeeded")
                        self.assertEqual(bad["verdict"], experiment.result["verdict"])
                        self.assertEqual(
                            bad["objective"], experiment.result["objective"]
                        )
                        self.assertEqual(bad["objectiveValue"], pointer["value"])
                        frozen = json.loads(
                            (candidate_root / "inputs/study.json").read_bytes()
                        )
                        self.assertEqual(
                            bad["parameters"]["window"], frozen["dataset"]["time_range"]
                        )
                        self.assertEqual(
                            bad["parameters"]["universe"], frozen["dataset"]["universe"]
                        )
                        self.assertEqual(bad["parameters"], visible["parameters"])

                retain_run_artifacts(candidate_root, set())
                payload = self._get_trials(server, project.manifest.id, sid)
                healthy, unpublished = payload["trials"]
                self.assertEqual(healthy, baseline)
                self.assertEqual(unpublished["trial"], visible["trial"])
                self.assertEqual(unpublished["objectiveValue"], pointer["value"])
                for key in ("diagnostic", "curveKind", "points", "validationSpread"):
                    self.assertNotIn(key, unpublished)
            finally:
                server.shutdown()
                thread.join()

    def test_only_the_attributable_live_evaluation_is_reported(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        workspace, project = make_project(directory)
        create_study(project, study_definition())
        session = start_session(project, "factor-quality")
        sid, pid = session.manifest["id"], project.manifest.id
        hypothesis = 'Retest the "first candidate" without changing the Study.'
        stored = session_trials(project, sid)
        self.assertEqual(len(stored["trials"]), 1)
        self.assertNotIn("liveTrial", stored)

        # Hold audit admission and child completion independently to observe real
        # queued and running states without relying on thread scheduling or sleeps.
        queued, admit = threading.Event(), threading.Event()

        class GatedAudit(ActionAudit):
            def append(self, event, **kwargs):
                if event["event"] == "started":
                    queued.set()
                    if not admit.wait(30):
                        raise TimeoutError("Timed out waiting for job admission")
                super().append(event, **kwargs)

        child = FakeHandle(block=True)
        runner = JobRunner(
            GatedAudit(workspace.root_dir, "test"), spawn=lambda *_: child
        )

        def launch(action, project_id, target):
            return runner.create(
                action_id=action,
                project=project_id,
                argv=["--session", target, "--hypothesis", hypothesis, "--json"],
                command_hash="",
                display="",
                timeout=60,
                cwd=str(workspace.root_dir),
            )

        def observe():
            return session_trials(project, sid, runner=runner)

        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(launch, "experiment.evaluate", pid, sid)
            try:
                self.assertTrue(queued.wait(30))
                job_id = runner.active_job(pid)
                self.assertIsNotNone(job_id)
                live = {"jobId": job_id, "hypothesis": hypothesis}
                self.assertEqual(
                    observe(), {**stored, "liveTrial": {**live, "status": "queued"}}
                )
                admit.set()
                pending.result(timeout=30)
                running = {**stored, "liveTrial": {**live, "status": "running"}}
                self.assertEqual(observe(), running)
                # HTTP serves operational state separately from immutable evidence.
                with create_studio_server(
                    workspace.root_dir, port=0, allow_actions=True
                ) as server:
                    server.actions.runner = runner
                    thread = threading.Thread(target=server.serve_forever, daemon=True)
                    thread.start()
                    try:
                        self.assertEqual(self._get_trials(server, pid, sid), running)
                    finally:
                        server.shutdown()
                        thread.join()
            finally:
                admit.set()
                child.release.set()
                job = pending.result(timeout=30)
                self.assertTrue(job.done.wait(30))
            self.assertEqual(observe(), stored)

        for action, job_project, target in (
            ("experiment.evaluate", pid, sid + "-other"),
            ("experiment.evaluate", "other-project", sid),
            ("session.check", pid, sid),
        ):
            with self.subTest(action=action, project=job_project, session=target):
                child = FakeHandle(block=True)
                job = launch(action, job_project, target)
                try:
                    self.assertEqual(observe(), stored)
                finally:
                    child.release.set()
                    self.assertTrue(job.done.wait(30))
