import json
import threading
from urllib.parse import urlencode
from urllib.request import urlopen

from autoquant.sessions import evaluate_experiment, start_session
from autoquant.studio import create_studio_server
from autoquant.templates import OHLCV_STUDY_ID
from tests.test_factor_explorer import make_lab, rehash_run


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

            # A malformed report with a matching manifest is still a verified
            # Run. Only its explorer figures should become unreadable.
            (candidate_root / "artifacts/factor-report.json").write_bytes(b"{not json")
            rehash_run(candidate_root)
            payload = _get_trials(url)
        finally:
            server.shutdown()
            thread.join()

    assert payload["kind"] == "autoquant-session-trials"
    assert payload["projectId"] == project.manifest.id
    assert payload["studyId"] == OHLCV_STUDY_ID
    assert payload["sessionId"] == sid
    healthy, bad = payload["trials"]
    assert healthy == baseline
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
