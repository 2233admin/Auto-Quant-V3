import json
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from autoquant import studio_variant_worker as worker
from autoquant.factor_tearsheet_reader import load_tearsheet
from autoquant.intake import prepare_project_intake
from autoquant.mandates import DEFAULT_PORTFOLIO_POLICY
from autoquant.sessions import list_sessions, load_session, start_session
from autoquant.studio import create_studio_server
from autoquant.studio_actions import ActionError
from autoquant.templates import OHLCV_STUDY_ID
from autoquant.workspace import create_project, initialize_workspace, load_project
from tests.intake_helpers import write_intake_inputs
from tests.test_studio_actions import FakeHandle, FakeSpawn

CANDIDATE = "factors/candidate.py"
TRIAL_SOURCE = (
    b"import pandas as pd\n\n"
    b"def compute_factor(panel: pd.DataFrame) -> pd.Series:\n"
    b'    return panel.groupby("asset")["close"].pct_change(5, fill_method=None).rename("signal")\n'
)


def make_variant_case(tmp_path):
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


@contextmanager
def variant_case(*, spawn=None):
    with tempfile.TemporaryDirectory() as tmp:
        ws, session, body = make_variant_case(Path(tmp))
        with create_studio_server(
            ws.root_dir,
            port=0,
            allow_actions=True,
            action_options={"spawn": spawn} if spawn is not None else None,
        ) as server:
            yield ws, session, body, server.actions


def confirmed(actions, body):
    preview = actions.preview(body)
    return {
        **body,
        "commandHash": preview["commandHash"],
        "confirm": True,
        "secondConfirm": True,
    }


class StudioVariantTests(unittest.TestCase):
    def run_job(self, actions, command):
        accepted = actions.create(command)
        self.assertEqual(accepted["project"], command["params"]["newProject"])
        job = actions.runner.get(accepted["jobId"])
        self.assertTrue(job.done.wait(150), job.to_dict())
        return job

    def test_variant_preview_requires_trial_confirmation(self):
        with variant_case() as (ws, _, body, actions):
            del body["params"]["confirmTrial"]
            with self.assertRaises(ActionError) as refusal:
                actions.preview(body)
            self.assertEqual(
                (refusal.exception.status, refusal.exception.code),
                (409, "trial-gate.confirmation-required"),
            )
            self.assertFalse((ws.projects_dir / "variant").exists())

    def test_variant_refuses_trial_and_session_together(self):
        with variant_case() as (ws, session, body, actions):
            body["params"]["session"] = session.manifest["id"]
            with self.assertRaises(ActionError) as refusal:
                actions.preview(body)
            self.assertEqual(
                (refusal.exception.status, refusal.exception.code),
                (409, "studio.blocked"),
            )
            self.assertFalse((ws.projects_dir / "variant").exists())

    def test_variant_confirm_refuses_changed_candidate_source(self):
        with variant_case() as (ws, session, body, actions):
            del body["params"]["trial"]
            body["params"]["session"] = session.manifest["id"]
            command = confirmed(actions, body)
            (session.worktree_project.root_dir / CANDIDATE).write_bytes(
                TRIAL_SOURCE + b"# edit after preview\n"
            )
            with self.assertRaises(ActionError) as refusal:
                actions.create(command)
            self.assertEqual(
                (refusal.exception.status, refusal.exception.code),
                (409, "studio.stale-preview"),
            )
            self.assertFalse((ws.projects_dir / "variant").exists())

    def test_variant_confirm_refuses_active_job(self):
        for busy_project in ("source", "variant"):
            with (
                self.subTest(busy_project=busy_project),
                variant_case(spawn=FakeSpawn(block=True)) as (ws, _, body, actions),
            ):
                command = confirmed(actions, body)
                busy = actions.runner.create(
                    action_id="session.start"
                    if busy_project == "source"
                    else "factor.variant",
                    project=busy_project,
                    argv=["occupied"],
                    display="Occupied job slot",
                    command_hash="occupied",
                    timeout=150,
                    cwd=str(ws.root_dir),
                )
                try:
                    with self.assertRaises(ActionError) as preview_refusal:
                        actions.preview(body)
                    self.assertEqual(preview_refusal.exception.code, "studio.busy")
                    with self.assertRaises(ActionError) as refusal:
                        actions.create(command)
                    self.assertEqual(
                        (refusal.exception.status, refusal.exception.code),
                        (409, "studio.busy"),
                    )
                    self.assertFalse((ws.projects_dir / "variant").exists())
                finally:
                    actions.runner.cancel(busy.id)

    def test_variant_runs_selected_trial_not_current_draft(self):
        with variant_case() as (ws, session, body, actions):
            (session.worktree_project.root_dir / CANDIDATE).write_bytes(
                b"not the trial"
            )
            body["params"]["title"] = "Momentum over additional horizons"
            command = confirmed(actions, body)
            self.assertFalse((ws.projects_dir / "variant").exists())
            job = self.run_job(actions, command)
            self.assertEqual(job.status, "succeeded", job.to_dict())
            variant = load_project(ws.projects_dir / "variant")
            self.assertEqual(variant.manifest.name, "Momentum over additional horizons")
            self.assertEqual(
                list((ws.root_dir / ".autoquant/variant-inputs").glob("*.json")), []
            )
            new = load_session(variant, job.created_refs["sessionId"])
            run = new.baseline_run
            self.assertEqual(
                (run.root_dir / "sources" / CANDIDATE).read_bytes(), TRIAL_SOURCE
            )
            self.assertEqual(
                run.result["metrics"]["research_horizon"]["diagnosticForwardBars"],
                [1, 3, 7],
            )
            self.assertEqual(load_tearsheet(run)["costModel"]["baseCostBps"], 4)
            self.assertEqual(
                (ws.projects_dir / "source" / CANDIDATE).read_bytes(), TRIAL_SOURCE
            )

    def test_variant_retry_does_not_adopt_unrelated_empty_project(self):
        with variant_case() as (ws, _, body, actions):
            unrelated = create_project(
                ws.root_dir, "variant", template="ohlcv-factor-lab"
            )
            with self.assertRaises(ActionError) as refusal:
                actions.preview(body)
            self.assertEqual(refusal.exception.status, 409)
            self.assertEqual(
                load_project(unrelated.root_dir).manifest, unrelated.manifest
            )
            self.assertEqual(list_sessions(unrelated), [])

    def test_variant_retries_owned_intake_after_failed_start(self):
        # Exercise the confirmed worker plan in-process so only Core's session start
        # can be made to fail, not the intake or the Studio job's completion path.
        def spawn(argv, env, cwd):
            return FakeHandle(exit_code=worker.execute(*argv[3:]))

        with variant_case(spawn=spawn) as (ws, _, body, actions):
            target = ws.projects_dir / "variant"

            def refuse_start(argv):
                self.assertEqual(argv[:2], ["session", "start"])
                self.assertEqual(list_sessions(load_project(target)), [])
                return 1

            with patch.object(worker, "main", side_effect=refuse_start) as start:
                failed = self.run_job(actions, confirmed(actions, body))
            start.assert_called_once()
            self.assertEqual(
                (failed.status, failed.exit_code), ("failed", 1), failed.to_dict()
            )
            self.assertEqual(list_sessions(load_project(target)), [])
            self.assertEqual(
                list((ws.root_dir / ".autoquant/variant-inputs").glob("*.json")), []
            )

            params = body["params"]
            different = {**params["changes"], "referenceHorizons": [2, 6]}
            with self.assertRaises(ActionError) as refusal:
                actions.preview({**body, "params": {**params, "changes": different}})
            self.assertEqual(refusal.exception.status, 409)

            with patch.object(
                worker, "create_project", side_effect=AssertionError("second intake")
            ):
                retried = self.run_job(actions, confirmed(actions, body))
            self.assertEqual(retried.status, "succeeded", retried.to_dict())
            variant = load_project(target)
            (session,) = list_sessions(variant)
            run = load_session(variant, session.id).baseline_run
            self.assertEqual(run.result["status"], "succeeded")
            self.assertEqual(
                (run.root_dir / "sources" / CANDIDATE).read_bytes(), TRIAL_SOURCE
            )
