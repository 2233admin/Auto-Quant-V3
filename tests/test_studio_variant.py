import json
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

import autoquant.studio.studio_variant_worker as worker
from autoquant.cli.cli import main
from autoquant.factor.factor_tearsheet_reader import load_tearsheet
from autoquant.data.intake import prepare_project_intake
from autoquant.core.mandates import DEFAULT_PORTFOLIO_POLICY
from autoquant.core.sessions import list_sessions, load_session, start_session
from autoquant.studio.studio import create_studio_server
from autoquant.studio.studio_actions import ActionError
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.desk.trial_families import family_state
from autoquant.desk.trial_family_ledger import declare_family
from autoquant.desk.trial_gate import gate_state
from autoquant.core.workspace import create_project, initialize_workspace, load_project
from tests.intake_helpers import write_intake_inputs
from tests.test_studio_actions import FakeHandle, FakeSpawn, alter_normalized_volume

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

    def _intake_variant_with_related_family(self, *, declare_source_first=False):
        ws, session, body, actions = self.enterContext(variant_case())
        source = load_project(ws.projects_dir / "source")
        if declare_source_first:
            declare_family(source, OHLCV_STUDY_ID, "new-hypothesis")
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
                other_request,
                staging / "external-data/dataset.json",
                "ohlcv-factor-lab",
            ),
        )
        other_family = family_state(other, OHLCV_STUDY_ID)["id"]
        if not declare_source_first:
            # Reproduce the original refusal: the source already answered about B.
            declare_family(source, OHLCV_STUDY_ID, "new-hypothesis")
        declared = family_state(source, OHLCV_STUDY_ID)
        self.assertEqual(declared["deskTrialCount"], 1)
        self.assertNotEqual(other_family, declared["id"])
        (session.worktree_project.root_dir / CANDIDATE).write_bytes(b"draft, not trial")
        with self.assertRaises(ActionError) as refusal:
            actions.preview(body)
        self.assertEqual(refusal.exception.status, 409)
        self.assertEqual(
            refusal.exception.code, "trial-gate.family-declaration-required"
        )
        self.assertFalse((ws.projects_dir / "variant").exists())
        self.assertIn(other_family, str(refusal.exception))
        self.assertIn("intake", str(refusal.exception).lower())
        self.assertIn("params.intakeOnly:true", refusal.exception.message)
        self.assertIn(
            "aq family declare . --project variant", refusal.exception.message
        )
        self.assertIn("session.start", refusal.exception.message)

        intake_only = {**body, "params": {**body["params"], "intakeOnly": True}}
        preview = actions.preview(intake_only)
        self.assertIsNone(preview["trial"])
        self.assertEqual(preview["display"], "project.intake variant")
        job = self.run_job(actions, confirmed(actions, intake_only))
        self.assertEqual(job.status, "succeeded", job.to_dict())
        target = load_project(ws.projects_dir / "variant")
        self._assert_unstarted_target(target)
        with self.assertRaises(ActionError) as pending:
            actions.preview(body)
        self.assertEqual(
            pending.exception.code, "trial-gate.family-declaration-required"
        )
        self.assertIn("already exists", str(pending.exception))
        return ws, body, actions, source, other, target

    def _assert_unstarted_target(self, target):
        self.assertEqual((target.root_dir / CANDIDATE).read_bytes(), TRIAL_SOURCE)
        self.assertEqual(list_sessions(target), [])
        self.assertEqual(
            list((target.root_dir / target.manifest.directories["runs"]).iterdir()), []
        )

    def _declare_target(self, ws, target, *choice):
        exit_code = main(
            [
                "family",
                "declare",
                str(ws.root_dir),
                "--project",
                target.manifest.id,
                "--study",
                OHLCV_STUDY_ID,
                *choice,
                "--json",
            ]
        )
        self.assertEqual(exit_code, 0)
        return family_state(target, OHLCV_STUDY_ID)

    def _assert_acknowledged_resume(self, actions, body, target, family_id):
        del body["params"]["confirmTrial"]
        with self.assertRaises(ActionError) as unconfirmed:
            actions.preview(body)
        self.assertEqual(unconfirmed.exception.code, "trial-gate.confirmation-required")
        body["params"]["confirmTrial"] = True
        preview = actions.preview(body)
        self.assertIs(preview["resume"], True)
        self.assertEqual(preview["trial"]["familyId"], family_id)
        self.assertEqual(preview["trial"]["otherProjects"], ["source"])
        self.assertEqual(preview["trial"]["nextTrial"], 2)
        self.assertIs(preview["trial"]["confirmTrial"], True)
        started = self.run_job(actions, confirmed(actions, body))
        self.assertEqual(started.status, "succeeded", started.to_dict())
        run = load_session(target, started.created_refs["sessionId"]).baseline_run
        self.assertEqual(
            (run.root_dir / "sources" / CANDIDATE).read_bytes(), TRIAL_SOURCE
        )
        self.assertEqual(load_tearsheet(run)["costModel"]["baseCostBps"], 4)
        self.assertEqual(family_state(target, OHLCV_STUDY_ID)["deskTrialCount"], 2)

    def test_related_declaration_gives_working_manual_route(self):
        ws, body, actions, source, _, target = (
            self._intake_variant_with_related_family()
        )
        declared = self._declare_target(ws, target, "--new-hypothesis")
        self.assertEqual(declared["declaration"], "new-hypothesis")
        a_id = family_state(source, OHLCV_STUDY_ID)["id"]
        self._assert_acknowledged_resume(actions, body, target, a_id)

    def test_same_family_as_source_resumes_after_trial_acknowledgement(self):
        ws, body, actions, source, other, target = (
            self._intake_variant_with_related_family()
        )
        a_id = family_state(source, OHLCV_STUDY_ID)["id"]
        declared = self._declare_target(ws, target, "--same-family", a_id)
        self.assertEqual(declared["id"], a_id)
        self.assertEqual(declared["declaration"], "same-family")
        self.assertFalse(declared["declarationRequired"])
        self._assert_acknowledged_resume(actions, body, target, a_id)
        self.assertEqual(gate_state(other, OHLCV_STUDY_ID)["budget"]["usedInWindow"], 0)

    def test_same_family_as_related_project_still_requires_source_family_resolution(
        self,
    ):
        ws, body, actions, source, other, target = (
            self._intake_variant_with_related_family(declare_source_first=True)
        )
        a_id = family_state(source, OHLCV_STUDY_ID)["id"]
        # B's operator explicitly distinguishes A and spends a real, gated trial.
        b = declare_family(other, OHLCV_STUDY_ID, "new-hypothesis")
        (other.root_dir / CANDIDATE).write_bytes(TRIAL_SOURCE)
        exit_code = main(
            [
                "run",
                "execute",
                str(ws.root_dir),
                "--project",
                other.manifest.id,
                "--study",
                OHLCV_STUDY_ID,
            ]
        )
        self.assertEqual(exit_code, 0)
        self.assertEqual(family_state(other, OHLCV_STUDY_ID)["deskTrialCount"], 1)

        declared = self._declare_target(ws, target, "--same-family", b["id"])
        self.assertEqual(declared["declaration"], "same-family")
        self.assertEqual(declared["id"], b["id"])
        self.assertEqual(declared["otherProjects"], [other.manifest.id])
        for confirm_trial in (False, True):
            with self.subTest(confirmTrial=confirm_trial):
                body["params"]["confirmTrial"] = confirm_trial
                with self.assertRaises(ActionError) as refusal:
                    actions.preview(body)
                self.assertEqual(refusal.exception.status, 409)
                self.assertEqual(
                    refusal.exception.code, "trial-gate.family-declaration-required"
                )
                gate = refusal.exception.context["trialGate"]
                self.assertEqual(gate["familyId"], b["id"])
                self.assertEqual(gate["otherProjectTrials"], 1)
                self.assertEqual(
                    [r["familyId"] for r in gate["possibleRelatedFamilies"]], [a_id]
                )
                message = refusal.exception.message
                self.assertIn("already declared", message.lower())
                self.assertIn("aq family show", message)
                self.assertNotIn("aq family declare", message)

        self.assertEqual(load_project(target.root_dir).manifest, target.manifest)
        self._assert_unstarted_target(target)
        for project in (source, other):
            budget = gate_state(project, OHLCV_STUDY_ID)["budget"]
            self.assertEqual(budget["usedInWindow"], 1, project.manifest.id)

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

    def test_variant_refuses_changed_normalized_bytes_at_preview_and_confirm(self):
        spawn = FakeSpawn()
        with variant_case(spawn=spawn) as (ws, _, body, actions):
            command = confirmed(actions, body)
            asset = ws.projects_dir / "source/data/ohlcv/S0.csv"
            alter_normalized_volume(asset)

            for submit, payload in ((actions.preview, body), (actions.create, command)):
                with self.subTest(stage=submit.__name__):
                    with self.assertRaises(ActionError) as refusal:
                        submit(payload)
                    self.assertIn(
                        ("intake.data-hash", asset),
                        {(i.code, Path(i.path)) for i in refusal.exception.issues},
                    )
            self.assertEqual(spawn.calls, [])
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
        drift = None

        def spawn(argv, env, cwd):
            if drift:
                drift()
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

            # The runner calls spawn after confirmation. Change the target at that
            # boundary to prove the child rechecks it, not just the server preview.
            candidate = target / CANDIDATE
            extra = target / "factors" / "unexpected.txt"
            for mutate, restore, reason in (
                (
                    lambda: candidate.write_bytes(TRIAL_SOURCE.replace(b"(5,", b"(4,")),
                    lambda: candidate.write_bytes(TRIAL_SOURCE),
                    "bytes changed",
                ),
                (
                    candidate.unlink,
                    lambda: candidate.write_bytes(TRIAL_SOURCE),
                    "missing",
                ),
                (lambda: extra.write_bytes(b"extra"), extra.unlink, "unexpected"),
            ):
                with self.subTest(seed=reason):
                    command = confirmed(actions, body)
                    drift = mutate
                    try:
                        refused = self.run_job(actions, command)
                        self.assertEqual(refused.status, "failed", refused.to_dict())
                        self.assertIn(
                            reason, refused.stderr.decode(), refused.to_dict()
                        )
                        self.assertEqual(list_sessions(load_project(target)), [])
                        with self.assertRaisesRegex(ActionError, reason) as changed:
                            actions.preview(body)
                        self.assertEqual(changed.exception.code, "studio.blocked")
                    finally:
                        drift = None
                        restore()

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
