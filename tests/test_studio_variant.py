import json
from unittest.mock import patch

import pytest

from autoquant import studio_variant_worker as worker
from autoquant.cli import main
from autoquant.factor_tearsheet_reader import load_tearsheet
from autoquant.intake import prepare_project_intake
from autoquant.mandates import DEFAULT_PORTFOLIO_POLICY
from autoquant.sessions import list_sessions, load_session, start_session
from autoquant.studio import create_studio_server
from autoquant.studio_actions import ActionError
from autoquant.templates import OHLCV_STUDY_ID
from autoquant.trial_families import family_state
from autoquant.trial_family_ledger import declare_family
from autoquant.workspace import create_project, initialize_workspace, load_project
from tests.intake_helpers import write_intake_inputs
from tests.test_studio_actions import FakeHandle, FakeSpawn

CANDIDATE = "factors/candidate.py"
TRIAL_SOURCE = (
    b"import pandas as pd\n\n"
    b"def compute_factor(panel: pd.DataFrame) -> pd.Series:\n"
    b'    return panel.groupby("asset")["close"].pct_change(5, fill_method=None).rename("signal")\n'
)


@pytest.fixture
def variant_case(tmp_path):
    ws = initialize_workspace(tmp_path / "desk")
    staging = ws.root_dir / "staging"
    staging.mkdir()
    req, pkg = write_intake_inputs(
        staging,
        assets=tuple("S" + str(i) for i in range(12)),
        request_assets=("S0", "S1"),
        portfolio_policy=dict(DEFAULT_PORTFOLIO_POLICY),
        horizon_policy={"primaryForwardBars": 1, "diagnosticForwardBars": [5]},
    )
    # The deterministic fixture uses all weekdays, including XNYS holidays.
    # Its package must tell the same truth to the wizard's quality check.
    package = json.loads(pkg.read_bytes())
    package["market"]["calendar"] = "weekdays"
    pkg.write_text(json.dumps(package), encoding="utf-8")
    p = create_project(
        ws.root_dir,
        "source",
        template="ohlcv-factor-lab",
        template_intake=prepare_project_intake(req, pkg, "ohlcv-factor-lab"),
    )
    (p.root_dir / CANDIDATE).write_bytes(TRIAL_SOURCE)
    session = start_session(p, OHLCV_STUDY_ID)
    body = {
        "actionId": "factor.variant",
        "project": "source",
        "params": {
            "study": OHLCV_STUDY_ID,
            "newProject": "variant",
            "trial": {
                "session": session.manifest["id"],
                "run": session.baseline_run.result["id"],
            },
            "confirmTrial": True,
            "changes": {
                "periodsPerYear": 252,
                "referenceHorizons": [3, 7],
                "costModel": {"model": "linear-traded-notional-v1", "baseCostBps": 4},
            },
        },
    }
    return ws, session, body


@pytest.fixture
def actions(variant_case):
    ws, _, _ = variant_case
    with create_studio_server(ws.root_dir, port=0, allow_actions=True) as server:
        yield server.actions


def confirmed(actions, body):
    preview = actions.preview(body)
    return {
        **body,
        "commandHash": preview["commandHash"],
        "confirm": True,
        "secondConfirm": True,
    }


def run_job(actions, command):
    accepted = actions.create(command)
    assert accepted["project"] == command["params"]["newProject"]
    job = actions.runner.get(accepted["jobId"])
    assert job.done.wait(150), job.to_dict()
    return job


def test_variant_preview_requires_trial_confirmation(variant_case, actions):
    ws, _, body = variant_case
    del body["params"]["confirmTrial"]
    with pytest.raises(ActionError) as refusal:
        actions.preview(body)
    assert (refusal.value.status, refusal.value.code) == (
        409,
        "trial-gate.confirmation-required",
    )
    assert not (ws.projects_dir / "variant").exists()


def test_related_declaration_gives_working_manual_route(variant_case, actions):
    ws, source_session, body = variant_case
    staging = ws.root_dir / "staging"
    request = json.loads((staging / "request.json").read_bytes())
    request["question"] = "Does a different activity hypothesis rank these assets?"
    other_request = staging / "other.json"
    other_request.write_text(json.dumps(request), encoding="utf-8")
    other = create_project(
        ws.root_dir,
        "related",
        template="ohlcv-factor-lab",
        template_intake=prepare_project_intake(
            other_request, staging / "external-data/dataset.json", "ohlcv-factor-lab"
        ),
    )
    other_family = family_state(other, OHLCV_STUDY_ID)["id"]
    source = load_project(ws.projects_dir / "source")
    declared = declare_family(source, OHLCV_STUDY_ID, "new-hypothesis")
    assert declared["declaration"] == "new-hypothesis"
    (source_session.worktree_project.root_dir / CANDIDATE).write_bytes(
        b"draft, not trial"
    )
    with pytest.raises(ActionError) as refusal:
        actions.preview(body)
    assert (refusal.value.status, refusal.value.code) == (
        409,
        "trial-gate.family-declaration-required",
    )
    assert not (ws.projects_dir / "variant").exists()
    assert other_family in str(refusal.value)
    assert "intake" in str(refusal.value).lower()
    assert "params.intakeOnly:true" in refusal.value.message
    assert "aq family declare . --project variant" in refusal.value.message
    assert "session.start" in refusal.value.message
    intake_only = {**body, "params": {**body["params"], "intakeOnly": True}}
    preview = actions.preview(intake_only)
    assert preview["trial"] is None
    assert preview["display"] == "project.intake variant"
    job = run_job(actions, confirmed(actions, intake_only))
    assert job.status == "succeeded", job.to_dict()
    target = load_project(ws.projects_dir / "variant")
    assert (target.root_dir / CANDIDATE).read_bytes() == TRIAL_SOURCE
    assert not list_sessions(target)
    assert not any((target.root_dir / target.manifest.directories["runs"]).iterdir())
    with pytest.raises(ActionError) as pending:
        actions.preview(body)
    assert pending.value.code == "trial-gate.family-declaration-required"
    assert "already exists" in str(pending.value)
    assert (
        main(
            [
                "family",
                "declare",
                str(ws.root_dir),
                "--project",
                "variant",
                "--study",
                OHLCV_STUDY_ID,
                "--new-hypothesis",
                "--json",
            ]
        )
        == 0
    )
    assert family_state(target, OHLCV_STUDY_ID)["declaration"] == "new-hypothesis"
    del body["params"]["confirmTrial"]
    with pytest.raises(ActionError) as unconfirmed:
        actions.preview(body)
    assert unconfirmed.value.code == "trial-gate.confirmation-required"
    body["params"]["confirmTrial"] = True
    assert actions.preview(body)["resume"] is True
    started = run_job(actions, confirmed(actions, body))
    assert started.status == "succeeded", started.to_dict()
    run = load_session(target, started.created_refs["sessionId"]).baseline_run
    assert (run.root_dir / "sources" / CANDIDATE).read_bytes() == TRIAL_SOURCE
    assert load_tearsheet(run)["costModel"]["baseCostBps"] == 4


def test_variant_refuses_trial_and_session_together(variant_case, actions):
    ws, session, body = variant_case
    body["params"]["session"] = session.manifest["id"]
    with pytest.raises(ActionError) as refusal:
        actions.preview(body)
    assert (refusal.value.status, refusal.value.code) == (409, "studio.blocked")
    assert not (ws.projects_dir / "variant").exists()


def test_variant_confirm_refuses_changed_candidate_source(variant_case, actions):
    ws, session, body = variant_case
    del body["params"]["trial"]
    body["params"]["session"] = session.manifest["id"]
    command = confirmed(actions, body)
    (session.worktree_project.root_dir / CANDIDATE).write_bytes(
        TRIAL_SOURCE + b"# edit after preview\n"
    )
    with pytest.raises(ActionError) as refusal:
        actions.create(command)
    assert (refusal.value.status, refusal.value.code) == (409, "studio.stale-preview")
    assert not (ws.projects_dir / "variant").exists()


@pytest.mark.parametrize("busy_project", ["source", "variant"])
def test_variant_confirm_refuses_active_job(variant_case, busy_project):
    ws, _, body = variant_case
    spawn = FakeSpawn(block=True)
    with create_studio_server(
        ws.root_dir, port=0, allow_actions=True, action_options={"spawn": spawn}
    ) as server:
        actions = server.actions
        command = confirmed(actions, body)
        busy = actions.runner.create(
            action_id="session.start" if busy_project == "source" else "factor.variant",
            project=busy_project,
            argv=["occupied"],
            display="Occupied job slot",
            command_hash="occupied",
            timeout=150,
            cwd=str(ws.root_dir),
        )
        try:
            with pytest.raises(ActionError) as preview_refusal:
                actions.preview(body)
            assert preview_refusal.value.code == "studio.busy"
            with pytest.raises(ActionError) as refusal:
                actions.create(command)
            assert (refusal.value.status, refusal.value.code) == (409, "studio.busy")
            assert not (ws.projects_dir / "variant").exists()
        finally:
            actions.runner.cancel(busy.id)


def test_variant_runs_selected_trial_not_current_draft(variant_case, actions):
    ws, session, body = variant_case
    (session.worktree_project.root_dir / CANDIDATE).write_bytes(b"not the trial")
    body["params"]["title"] = "Momentum over additional horizons"
    command = confirmed(actions, body)
    assert not (ws.projects_dir / "variant").exists()
    job = run_job(actions, command)
    assert job.status == "succeeded", job.to_dict()
    variant = load_project(ws.projects_dir / "variant")
    assert variant.manifest.name == "Momentum over additional horizons"
    assert not list((ws.root_dir / ".autoquant/variant-inputs").glob("*.json"))
    new = load_session(variant, job.created_refs["sessionId"])
    run = new.baseline_run
    assert (run.root_dir / "sources" / CANDIDATE).read_bytes() == TRIAL_SOURCE
    assert run.result["metrics"]["research_horizon"]["diagnosticForwardBars"] == [
        1,
        3,
        7,
    ]
    assert load_tearsheet(run)["costModel"]["baseCostBps"] == 4
    assert (ws.projects_dir / "source" / CANDIDATE).read_bytes() == TRIAL_SOURCE


def test_variant_retry_does_not_adopt_unrelated_empty_project(variant_case, actions):
    ws, _, body = variant_case
    unrelated = create_project(ws.root_dir, "variant", template="ohlcv-factor-lab")
    with pytest.raises(ActionError) as refusal:
        actions.preview(body)
    assert refusal.value.status == 409
    assert load_project(unrelated.root_dir).manifest == unrelated.manifest
    assert list_sessions(unrelated) == []


def test_variant_retries_owned_intake_after_failed_start(variant_case):
    ws, _, body = variant_case
    target = ws.projects_dir / "variant"

    # Exercise the confirmed worker plan in-process so only Core's session start
    # can be made to fail, not the intake or the Studio job's completion path.
    drift = None

    def spawn(argv, env, cwd):
        if drift:
            drift()
        return FakeHandle(exit_code=worker.execute(*argv[3:]))

    def refuse_start(argv):
        assert argv[:2] == ["session", "start"]
        assert list_sessions(load_project(target)) == []
        return 1

    with create_studio_server(
        ws.root_dir, port=0, allow_actions=True, action_options={"spawn": spawn}
    ) as server:
        actions = server.actions
        with patch.object(worker, "main", side_effect=refuse_start) as start:
            failed = run_job(actions, confirmed(actions, body))
        start.assert_called_once()
        assert (failed.status, failed.exit_code) == ("failed", 1), failed.to_dict()
        assert list_sessions(load_project(target)) == []
        assert not list((ws.root_dir / ".autoquant/variant-inputs").glob("*.json"))

        params = body["params"]
        different = {**params["changes"], "referenceHorizons": [2, 6]}
        with pytest.raises(ActionError) as refusal:
            actions.preview({**body, "params": {**params, "changes": different}})
        assert refusal.value.status == 409

        # The runner calls spawn after confirmation. Change the target at that
        # boundary to prove the child rechecks it, not just the server preview.
        candidate = target / CANDIDATE
        extra = target / "factors" / "unexpected.pyc"
        for mutate, restore, reason in (
            (
                lambda: candidate.write_bytes(TRIAL_SOURCE.replace(b"(5,", b"(4,")),
                lambda: candidate.write_bytes(TRIAL_SOURCE),
                "bytes changed",
            ),
            (candidate.unlink, lambda: candidate.write_bytes(TRIAL_SOURCE), "missing"),
            (lambda: extra.write_bytes(b"extra"), extra.unlink, "unexpected"),
        ):
            command = confirmed(actions, body)
            drift = mutate
            refused = run_job(actions, command)
            drift = None
            assert refused.status == "failed", refused.to_dict()
            assert reason in refused.stderr.decode(), refused.to_dict()
            assert not list_sessions(load_project(target))
            with pytest.raises(ActionError, match=reason) as changed:
                actions.preview(body)
            assert changed.value.code == "studio.blocked"
            restore()

        with patch.object(
            worker, "create_project", side_effect=AssertionError("second intake")
        ):
            retried = run_job(actions, confirmed(actions, body))
        assert retried.status == "succeeded", retried.to_dict()
        variant = load_project(target)
        (session,) = list_sessions(variant)
        run = load_session(variant, session.id).baseline_run
        assert run.result["status"] == "succeeded"
        assert (run.root_dir / "sources" / CANDIDATE).read_bytes() == TRIAL_SOURCE
