"""Studio variants fork intraday evidence; they never edit the selected trial."""

import json
import tempfile
import unittest
from pathlib import Path

from autoquant.factor_tearsheet_reader import load_tearsheet
from autoquant.intake import load_project_intake, prepare_project_intake
from autoquant.runs import list_runs, load_run
from autoquant.sessions import (
    evaluate_experiment,
    list_experiments,
    list_sessions,
    load_session,
    start_session,
)
from autoquant.studies import load_study
from autoquant.studio import create_studio_server
from autoquant.studio_actions import ActionError
from autoquant.studio_ideas import idea_view
from autoquant.studio_trials import frozen_parameters
from autoquant.templates import OHLCV_STUDY_ID as STUDY
from autoquant.trial_families import family_state
from autoquant.trial_family_ledger import declare_family
from autoquant.workspace import create_project, initialize_workspace, load_project
from tests.intake_helpers import (
    write_multi_interval_inputs,
    write_session_interval_inputs,
)
from tests.test_studio_variant import CANDIDATE, TRIAL_SOURCE, variant_case


def bind(workspace, project_id, request, package):
    prepared = prepare_project_intake(request, package, "ohlcv-factor-lab", quantiles=3)
    return create_project(
        workspace.root_dir,
        project_id,
        template=prepared.template,
        template_intake=prepared,
    )


class StudioIntradayVariantTests(unittest.TestCase):
    def set_up_variant(self, writer, **options):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.ws = initialize_workspace(Path(directory) / "desk")
        staging = self.ws.root_dir / "staging"
        staging.mkdir()
        self.request, self.package = writer(
            staging,
            horizon_policy={"primaryForwardBars": 1, "diagnosticForwardBars": [5]},
            **options,
        )
        self.source = bind(self.ws, "source", self.request, self.package)
        self.session = start_session(self.source, STUDY)
        self.source_study = load_study(self.source, STUDY)
        self.study_bytes = self.source_study.manifest_path.read_bytes()
        self.target_path = self.ws.projects_dir / "variant"
        self.body = {
            "actionId": "factor.variant",
            "project": "source",
            "params": {
                "study": STUDY,
                "newProject": "variant",
                "changes": {"horizon": 4, "referenceHorizons": [7], "quantiles": 5},
            },
        }
        server = self.enterContext(
            create_studio_server(self.ws.root_dir, port=0, allow_actions=True)
        )
        self.actions = server.actions

    def submit(self, actions, body, preview):
        self.assertRegex(preview["commandHash"], r"^sha256:[0-9a-f]{64}$")
        self.assertIs(preview["requiresSecondConfirm"], True)
        accepted = actions.create(
            {
                **body,
                "commandHash": preview["commandHash"],
                "confirm": True,
                "secondConfirm": True,
            }
        )
        self.assertEqual(accepted["project"], body["params"]["newProject"])
        job = actions.runner.get(accepted["jobId"])
        self.assertTrue(job.done.wait(150), job.to_dict())
        self.assertEqual(job.status, "succeeded", job.to_dict())
        return job.created_refs

    def assert_parameter_support(self, actions, preview, *, daily=False):
        supported = {"supported": True, "reason": None}
        expected = {
            "horizonSupported": supported,
            "groupsSupported": supported,
            "windowSupported": supported
            if daily
            else {"supported": False, "reason": "intake.window-unsupported"},
            "crossSectionSupported": supported
            if daily
            else {"supported": False, "reason": "study.cross-section-daily"},
        }
        pid = preview["project"]
        variant = next(
            a for a in actions.catalog(pid)["actions"] if a["id"] == "factor.variant"
        )
        self.assertEqual(variant["parameterSupport"], expected)
        self.assertEqual(idea_view(actions, pid)["parameterSupport"], expected)
        self.assertEqual(preview["parameterSupport"], expected)

    def assert_window_refused(self, start, end, *runs):
        params = self.body["params"]
        for option, expected in (
            ({"window": {"start": start, "end": end}}, "intake.window-unsupported"),
            ({"crossSection": {"winsorizeTailBps": 250}}, "study.cross-section-daily"),
        ):
            with self.subTest(option=option), self.assertRaises(ActionError) as refusal:
                changes = {**params["changes"], **option}
                self.actions.preview(
                    {**self.body, "params": {**params, "changes": changes}}
                )
            error = refusal.exception
            self.assertEqual((error.status, error.code), (422, "validation.failed"))
            self.assertIn(expected, [issue.code for issue in error.issues])
        self.assertFalse(self.target_path.exists())
        self.assert_source_unchanged(*runs)

    def assert_changed_baseline(self, preview, refs, selected_run, *, base_interval):
        target = load_project(self.target_path)
        (session,) = list_sessions(target)
        self.assertEqual(session.id, refs["sessionId"])
        run = load_session(target, session.id).baseline_run
        self.assertEqual([item.id for item in list_runs(target)], [refs["runId"]])
        self.assertEqual(run.result["id"], refs["runId"])
        self.assertNotEqual(run.result["id"], selected_run.result["id"])
        self.assertEqual(run.result["status"], "succeeded")
        self.assertNotEqual(run.result["study"]["hash"], self.source_study.study_hash)
        self.assertEqual(
            run.result["subject"]["sourceHash"],
            selected_run.result["subject"]["sourceHash"],
        )
        self.assertEqual(
            (run.root_dir / "sources" / CANDIDATE).read_bytes(),
            (selected_run.root_dir / "sources" / CANDIDATE).read_bytes(),
        )
        request = load_project_intake(target)["request"]
        self.assertEqual(request, preview["request"])
        self.assertIn(base_interval, request["horizon"])
        self.assertNotIn("daily", request["horizon"])
        self.assertEqual(
            request["horizonPolicy"],
            {"primaryForwardBars": 4, "diagnosticForwardBars": [4, 7]},
        )
        original = frozen_parameters(selected_run)
        self.assertEqual(original["primaryForwardBars"], 1)
        self.assertEqual(original["quantiles"], 3)
        self.assertEqual(
            frozen_parameters(run),
            {
                **original,
                "primaryForwardBars": 4,
                "diagnosticForwardBars": [4, 7],
                "quantiles": 5,
            },
        )
        sheet = load_tearsheet(run)
        self.assertEqual((sheet["primaryHorizon"], sheet["quantiles"]), (4, 5))
        self.assertGreater(sheet["splits"]["validation"]["totalRows"], 0)
        before = load_project_intake(self.source)["dataset"]
        after = load_project_intake(target)["dataset"]
        for key in ("packageManifestHash", "intervalSurface", "assets", "timeRange"):
            self.assertEqual(after[key], before[key], key)
        self.assertEqual(after["intervalSurface"]["baseInterval"], base_interval)
        self.assertEqual(
            family_state(target, STUDY)["id"], preview["trial"]["familyId"]
        )
        self.assertEqual(family_state(target, STUDY)["deskTrialCount"], 1)

    def assert_source_unchanged(self, *runs):
        current = load_study(self.source, STUDY)
        self.assertEqual(current.manifest_path.read_bytes(), self.study_bytes)
        self.assertEqual(current.input_hash, self.source_study.input_hash)
        self.assertEqual(
            [item.id for item in list_sessions(self.source)],
            [self.session.manifest["id"]],
        )
        self.assertCountEqual(
            [item.id for item in list_runs(self.source)], [r.result["id"] for r in runs]
        )
        for old in runs:
            reopened = load_run(self.source, old.result["id"])
            self.assertEqual(reopened.manifest, old.manifest)
            self.assertEqual(reopened.result, old.result)
        self.assertEqual(family_state(self.source, STUDY)["deskTrialCount"], len(runs))

    def test_v2_hourly_confirm_creates_a_new_counted_baseline(self):
        self.set_up_variant(write_multi_interval_inputs)
        baseline = self.session.baseline_run
        self.assert_window_refused("2026-01-02", "2026-01-11", baseline)
        preview = self.actions.preview(self.body)
        self.assert_parameter_support(self.actions, preview)
        self.assertIs(preview["resume"], False)
        self.assertEqual(preview["trial"]["nextTrial"], 1)
        with self.assertRaises(ActionError) as refusal:
            self.actions.create(
                {**self.body, "commandHash": preview["commandHash"], "confirm": True}
            )
        self.assertEqual(refusal.exception.code, "studio.second-confirm-required")
        self.assertFalse(self.target_path.exists())
        refs = self.submit(self.actions, self.body, preview)
        self.assert_changed_baseline(preview, refs, baseline, base_interval="1h")
        self.assert_source_unchanged(baseline)

    def test_v3_session_apply_resumes_with_the_selected_experiment_not_the_draft(self):
        self.set_up_variant(
            write_session_interval_inputs, base_interval="15m", sessions=12
        )
        sid = self.session.manifest["id"]
        candidate = self.session.worktree_project.root_dir / CANDIDATE
        candidate.write_bytes(TRIAL_SOURCE)
        experiment = evaluate_experiment(
            self.source, sid, "Rank by five completed base bars."
        )
        selected = load_run(self.source, experiment.result["candidate"]["runId"])
        self.assertEqual(selected.result["status"], "succeeded")
        self.body["params"]["trial"] = {"session": sid, "run": selected.result["id"]}
        draft = b"raise RuntimeError('unsubmitted Session edit')\n"
        candidate.write_bytes(draft)
        self.assert_window_refused(
            "2026-09-29", "2026-10-09", self.session.baseline_run, selected
        )

        # A different question at the target's horizon requires declaration before
        # the baseline can start. This produces a real, resumable intake receipt.
        related_request = json.loads(self.request.read_bytes())
        related_request.update(
            question="Does a different hypothesis rank these session bars?",
            horizonPolicy={"primaryForwardBars": 4, "diagnosticForwardBars": [7]},
        )
        path = self.request.with_name("related.json")
        path.write_text(json.dumps(related_request), encoding="utf-8")
        bind(self.ws, "related", path, self.package)
        with self.assertRaises(ActionError) as refusal:
            self.actions.preview(self.body)
        self.assertEqual(
            refusal.exception.code, "trial-gate.family-declaration-required"
        )
        intake = {**self.body, "params": {**self.body["params"], "intakeOnly": True}}
        preview = self.actions.preview(intake)
        self.assertIsNone(preview["trial"])
        self.assertFalse(self.target_path.exists())
        self.submit(self.actions, intake, preview)
        target = load_project(self.target_path)
        self.assertEqual(list_sessions(target), [])
        self.assertEqual(list_runs(target), [])
        self.assertEqual(family_state(target, STUDY)["deskTrialCount"], 0)
        self.assertEqual((target.root_dir / CANDIDATE).read_bytes(), TRIAL_SOURCE)
        declare_family(target, STUDY, "new-hypothesis")

        resume = self.actions.preview(self.body)
        self.assert_parameter_support(self.actions, resume)
        self.assertIs(resume["resume"], True)
        self.assertEqual(resume["display"], "session.start variant")
        self.assertEqual(resume["trial"]["nextTrial"], 1)
        self.assertNotEqual(resume["commandHash"], preview["commandHash"])
        refs = self.submit(self.actions, self.body, resume)
        self.assert_changed_baseline(resume, refs, selected, base_interval="15m")
        self.assert_source_unchanged(self.session.baseline_run, selected)
        self.assertEqual(candidate.read_bytes(), draft)
        (original,) = list_experiments(self.source, load_session(self.source, sid))
        self.assertEqual(original.run_id, selected.result["id"])
        self.assertEqual(original.verdict, experiment.result["verdict"])

    def test_daily_variant_can_confirm_a_narrower_window(self):
        with variant_case() as (ws, session, body, actions):
            window = {"start": "2024-02-05", "end": "2024-11-15"}
            body["params"]["changes"] = {"window": window}
            body["params"]["confirmTrial"] = False
            with self.assertRaises(ActionError) as refusal:
                actions.preview(body)
            self.assertEqual(refusal.exception.code, "trial-gate.confirmation-required")
            body["params"]["confirmTrial"] = True
            preview = actions.preview(body)
            self.assert_parameter_support(actions, preview, daily=True)
            self.assertEqual(preview["requestedWindow"], window)
            self.assertEqual(preview["effectiveWindow"], window)
            self.assertEqual(preview["trial"]["nextTrial"], 2)
            refs = self.submit(actions, body, preview)
            target = load_project(ws.projects_dir / "variant")
            new = load_session(target, refs["sessionId"]).baseline_run
            self.assertEqual(frozen_parameters(new)["window"], window)
            self.assertEqual(
                load_project_intake(target)["manifest"]["requestedWindow"], window
            )
            source = load_project(ws.projects_dir / "source")
            original = load_run(source, session.baseline_run.result["id"])
            self.assertLess(
                frozen_parameters(original)["window"]["start"], window["start"]
            )
            self.assertGreater(
                frozen_parameters(original)["window"]["end"], window["end"]
            )
            self.assertEqual(len(list_runs(source)), 1)
            self.assertEqual(len(list_runs(target)), 1)
            self.assertEqual(family_state(target, STUDY)["deskTrialCount"], 2)
