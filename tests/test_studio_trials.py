import json
import threading
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode
from urllib.request import urlopen

from autoquant.sessions import evaluate_experiment, start_session
from autoquant.studio import create_studio_server
from autoquant.studio_actions import ActionAudit, JobRunner
from autoquant.studio_trials import session_trials
from autoquant.studies import create_study
from autoquant.templates import OHLCV_STUDY_ID
from tests.study_helpers import make_project, study_definition
from tests.test_factor_explorer import make_lab, rehash_run
from tests.test_studio_actions import FakeHandle


def _hide_test_role(run):
    # Keep the audit data; only its visibility changes. The explorer requires
    # the Factor report's metrics to agree with the immutable RunResult.
    for name in ("result.json", "artifacts/factor-report.json", "judge-output.json"):
        path = run.root_dir / name
        record = json.loads(path.read_bytes())
        assert record["metrics"]["test"]
        record["metrics"]["research_integrity"]["test_role"] = "hidden"
        path.write_text(json.dumps(record), encoding="utf-8")
    rehash_run(run.root_dir)


def _get_trials(url):
    with urlopen(url, timeout=30) as response:
        assert response.status == 200
        return json.load(response)


def test_session_trials_isolates_unreadable_factor_evidence_and_hides_test_split(
    tmp_path,
):
    workspace, project, _ = make_lab(tmp_path)
    session = start_session(project, OHLCV_STUDY_ID)
    sid = session.manifest["id"]
    source = session.worktree_project.root_dir / "factors/candidate.py"
    with source.open("ab") as candidate:
        candidate.write(b"\n# Identical signal, distinct candidate revision.\n")
    experiment = evaluate_experiment(project, sid, "Repeat the baseline signal.")
    pointer = experiment.result["candidate"]
    candidate_root = project.root_dir / "runs" / pointer["runId"]
    _hide_test_role(session.baseline_run)

    query = urlencode({"project": project.manifest.id, "session": sid})
    with create_studio_server(workspace.root_dir, port=0) as server:
        url = f"http://127.0.0.1:{server.server_port}/api/v1/session-trials?{query}"
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            baseline, visible = _get_trials(url)["trials"]
            assert baseline["trial"] == {
                "session": sid,
                "run": session.baseline_run.result["id"],
            }
            assert baseline["role"] == "baseline"
            assert baseline["objectiveValue"] == session.manifest["baseline"]["value"]
            assert not baseline.get("diagnostic")
            assert baseline["curveKind"] == "long-short-growth"
            assert baseline["validationSpread"]["observations"] > 0
            assert {point["split"] for point in baseline["points"]} == {
                "train",
                "validation",
            }
            assert any(point["split"] == "test" for point in visible["points"])

            # The verified candidate has an old, unreadable coverage figure:
            # this valid JSON integer overflows when converted to a float.
            report_path = candidate_root / "artifacts/factor-report.json"
            report = json.loads(report_path.read_bytes())
            coverage = report["coverageByAsset"]
            coverage[next(iter(coverage))] = 10**400
            report_path.write_text(json.dumps(report), encoding="utf-8")
            rehash_run(candidate_root)
            payload = _get_trials(url)
        finally:
            server.shutdown()
            thread.join()

    assert payload["kind"] == "autoquant-session-trials"
    assert payload["projectId"] == project.manifest.id
    assert payload["studyId"] == OHLCV_STUDY_ID
    assert payload["sessionId"] == sid
    assert "budget" not in payload  # V1 Sessions have no declared maxTrials.
    assert "liveTrial" not in payload
    healthy, bad = payload["trials"]
    assert healthy == baseline
    assert healthy["hypothesis"] == "Fixed Session baseline"
    assert bad["hypothesis"] == "Repeat the baseline signal."
    assert bad["diagnostic"]["code"] == "studio.trial-evidence-unavailable"
    assert not {"curveKind", "points", "validationSpread"}.intersection(bad)
    assert bad["trial"] == {"session": sid, "run": pointer["runId"]}
    assert bad["sequence"] == 1
    assert bad["role"] == "candidate"
    assert bad["experimentId"] == experiment.result["id"]
    assert bad["sourceHash"] == pointer["sourceHash"]
    assert bad["status"] == "succeeded"
    assert bad["verdict"] == experiment.result["verdict"]
    assert bad["objective"] == experiment.result["objective"]
    assert bad["objectiveValue"] == pointer["value"]
    frozen = json.loads((candidate_root / "inputs/study.json").read_bytes())
    assert bad["parameters"]["window"] == frozen["dataset"]["time_range"]
    assert bad["parameters"]["universe"] == frozen["dataset"]["universe"]
    assert bad["parameters"] == visible["parameters"]


def test_only_the_attributable_live_evaluation_is_reported(tmp_path):
    workspace, project = make_project(str(tmp_path))
    create_study(project, study_definition())
    session = start_session(project, "factor-quality")
    sid, pid = session.manifest["id"], project.manifest.id
    hypothesis = 'Retest the "first candidate" without changing the Study.'
    stored = session_trials(project, sid)
    assert len(stored["trials"]) == 1
    assert "liveTrial" not in stored

    # Hold audit admission and child completion independently to observe real
    # queued and running states without relying on thread scheduling or sleeps.
    queued, admit = threading.Event(), threading.Event()

    class GatedAudit(ActionAudit):
        def append(self, event, **kwargs):
            if event["event"] == "started":
                queued.set()
                assert admit.wait(30)
            super().append(event, **kwargs)

    child = FakeHandle(block=True)
    runner = JobRunner(GatedAudit(workspace.root_dir, "test"), spawn=lambda *_: child)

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
            assert queued.wait(30)
            job_id = runner.active_job(pid)
            assert job_id is not None
            live = {"jobId": job_id, "hypothesis": hypothesis}
            assert observe() == {**stored, "liveTrial": {**live, "status": "queued"}}
            admit.set()
            job = pending.result(timeout=30)
            assert observe() == {**stored, "liveTrial": {**live, "status": "running"}}
        finally:
            admit.set()
            child.release.set()
        assert job.done.wait(30)
        assert observe() == stored

    for action, job_project, target in (
        ("experiment.evaluate", pid, sid + "-other"),
        ("experiment.evaluate", "other-project", sid),
        ("session.check", pid, sid),
    ):
        child = FakeHandle(block=True)
        job = launch(action, job_project, target)
        try:
            assert observe() == stored
        finally:
            child.release.set()
            assert job.done.wait(30)
