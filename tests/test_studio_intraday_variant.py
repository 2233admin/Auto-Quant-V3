"""Studio variants fork intraday evidence; they never edit the selected trial."""

import json
import tempfile
import unittest
from pathlib import Path

from autoquant.factor.factor_tearsheet_reader import load_tearsheet
from autoquant.data.intake import load_project_intake, prepare_project_intake
from autoquant.core.runs import list_runs, load_run
from autoquant.core.sessions import (
    evaluate_experiment,
    list_experiments,
    list_sessions,
    load_session,
    start_session,
)
from autoquant.core.studies import load_study
from autoquant.studio.studio import create_studio_server
from autoquant.studio.studio_actions import ActionError
from autoquant.studio.studio_ideas import idea_view
from autoquant.studio.studio_trials import frozen_parameters
from autoquant.core.templates import OHLCV_STUDY_ID as STUDY
from autoquant.desk.trial_families import family_state
from autoquant.desk.trial_family_ledger import declare_family
from autoquant.core.workspace import create_project, initialize_workspace, load_project
from tests.intake_helpers import (
    write_multi_interval_inputs,
    write_session_interval_inputs,
)
from tests.test_intake_window import dates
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
    def set_up_variant(self, writer, *, source=None, **options):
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
        if source is not None:
            (self.source.root_dir / CANDIDATE).write_bytes(source)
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
            "groupsSupported": {
                **supported,
                "choices": [3, 5, 10] if daily else [3, 5],
            },
            "windowSupported": supported,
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

    def assert_refused_changes(self, cases, *runs):
        params = self.body["params"]
        for label, changes, expected in cases:
            with self.subTest(case=label):
                with self.assertRaises(ActionError) as refusal:
                    self.actions.preview(
                        {**self.body, "params": {**params, "changes": changes}}
                    )
                error = refusal.exception
                self.assertEqual((error.status, error.code), (422, "validation.failed"))
                self.assertIn(expected, [issue.code for issue in error.issues])
                self.assertFalse(self.target_path.exists())
                self.assertEqual(self.actions.runner.recent(), [])
        self.assert_source_unchanged(*runs)

    def assert_clipped_study(self, target, run, requested, effective):
        bound = load_project_intake(target)
        snapshot = bound["dataset"]
        study = load_study(target, STUDY)
        self.assertEqual(study.study_hash, run.result["study"]["hash"])
        self.assertNotEqual(study.study_hash, self.source_study.study_hash)
        self.assertEqual(study.definition.to_dict()["dataset"]["time_range"], effective)
        self.assertEqual(snapshot["timeRange"], effective)
        self.assertEqual(bound["manifest"]["requestedWindow"], requested)
        self.assertEqual(frozen_parameters(run)["window"], effective)
        before = load_project_intake(self.source)["dataset"]
        for key in ("intervalSurface", "packageManifestHash", "universe"):
            self.assertEqual(snapshot[key], before[key], key)
        self.assertLess(before["timeRange"]["start"], effective["start"])
        self.assertGreater(before["timeRange"]["end"], effective["end"])
        base = snapshot["intervalSurface"]["baseInterval"]
        for asset in snapshot["assets"]:
            with self.subTest(symbol=asset["symbol"]):
                source = self.package.parent / asset["sourcePath"]
                closes = [
                    t
                    for t in dates(source, "timestamp")
                    if requested["start"] <= t <= requested["end"]
                ]
                self.assertEqual(
                    (closes[0], closes[-1]), (effective["start"], effective["end"])
                )
                csv_path = target.root_dir / f"data/ohlcv/{base}/{asset['symbol']}.csv"
                self.assertEqual(dates(csv_path, "timestamp"), closes)

        protocol = run.result["metrics"]["split_protocol"]
        self.assertEqual(protocol["method"], "dataset-fixed-chronological-60-20-20")
        self.assertIs(protocol["targetCrossesBoundary"], False)
        n = len(closes)
        for name, bars in (
            ("train", closes[: n * 3 // 5]),
            ("validation", closes[n * 3 // 5 : n * 4 // 5]),
            ("test", closes[n * 4 // 5 :]),
        ):
            split = protocol["splits"][name]
            self.assertEqual(
                (split["start"], split["end"], split["rows"]),
                (bars[0], bars[-1], len(bars)),
            )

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
                "window": preview.get("effectiveWindow", original["window"]),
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
        if "requestedWindow" in preview:
            self.assert_clipped_study(
                target, run, preview["requestedWindow"], preview["effectiveWindow"]
            )
        else:
            for key in (
                "packageManifestHash",
                "intervalSurface",
                "assets",
                "timeRange",
            ):
                self.assertEqual(after[key], before[key], key)
        self.assertEqual(after["intervalSurface"]["baseInterval"], base_interval)
        self.assertEqual(
            family_state(target, STUDY)["id"], preview["trial"]["familyId"]
        )
        self.assertEqual(family_state(target, STUDY)["deskTrialCount"], 1)

    def assert_source_unchanged(self, *runs, family_trials=None):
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
        self.assertEqual(
            family_state(self.source, STUDY)["deskTrialCount"],
            len(runs) if family_trials is None else family_trials,
        )

    def test_v2_hourly_confirm_creates_a_new_counted_baseline(self):
        self.set_up_variant(write_multi_interval_inputs)
        baseline = self.session.baseline_run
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

    def test_hourly_window_only_requires_acknowledging_the_existing_family(self):
        # The window deliberately drops the first daily bucket. Use a
        # five-base-bar candidate that fits the unchanged preflight prefix.
        self.set_up_variant(write_multi_interval_inputs, source=TRIAL_SOURCE)
        baseline = self.session.baseline_run
        requested = {"start": "2026-01-02T03:15:00Z", "end": "2026-01-11T07:00:00Z"}
        effective = {**requested, "start": "2026-01-02T04:00:00Z"}
        self.body["params"]["changes"] = {"window": requested}
        with self.assertRaises(ActionError) as refusal:
            self.actions.preview(self.body)
        self.assertEqual(refusal.exception.code, "trial-gate.confirmation-required")
        self.assertFalse(self.target_path.exists())
        self.assertEqual(self.actions.runner.recent(), [])
        self.body["params"]["confirmTrial"] = True
        preview = self.actions.preview(self.body)
        self.assert_parameter_support(self.actions, preview)
        self.assertEqual(preview["requestedWindow"], requested)
        self.assertEqual(preview["effectiveWindow"], effective)
        family = family_state(self.source, STUDY)
        self.assertEqual(preview["trial"]["familyId"], family["id"])
        self.assertEqual(preview["trial"]["nextTrial"], 2)
        for missing in ("confirm", "secondConfirm"):
            with self.subTest(missing=missing):
                command = {
                    **self.body,
                    "commandHash": preview["commandHash"],
                    "confirm": True,
                    "secondConfirm": True,
                }
                del command[missing]
                with self.assertRaises(ActionError) as refusal:
                    self.actions.create(command)
                self.assertEqual(refusal.exception.status, 400)
                self.assertFalse(self.target_path.exists())
                self.assertEqual(self.actions.runner.recent(), [])
        self.assert_source_unchanged(baseline)
        refs = self.submit(self.actions, self.body, preview)
        target = load_project(self.target_path)
        (session,) = list_sessions(target)
        self.assertEqual(session.id, refs["sessionId"])
        new = load_session(target, session.id).baseline_run
        self.assertEqual(new.result["id"], refs["runId"])
        self.assertNotEqual(new.result["id"], baseline.result["id"])
        self.assertEqual(
            new.result["subject"]["sourceHash"],
            baseline.result["subject"]["sourceHash"],
        )
        self.assertEqual([r.id for r in list_runs(target)], [refs["runId"]])
        self.assertEqual(new.result["status"], "succeeded")
        self.assertEqual(
            frozen_parameters(new), {**frozen_parameters(baseline), "window": effective}
        )
        self.assert_clipped_study(target, new, requested, effective)
        # Jan 2 starts partway through a UTC day: its partial 1d bucket cannot
        # consume pre-window bars. The first complete UTC day closes Jan 4.
        daily_bars = dates(target.root_dir / "data/ohlcv/1d/BTC.csv", "timestamp")
        self.assertEqual(daily_bars[0], "2026-01-04T00:00:00Z")
        counted = family_state(target, STUDY)
        self.assertEqual((counted["id"], counted["deskTrialCount"]), (family["id"], 2))
        self.assert_source_unchanged(baseline, family_trials=2)

    def test_hourly_window_refusals_do_not_spend_a_trial(self):
        self.set_up_variant(write_multi_interval_inputs)
        # The Studio date picker, unlike the Core CLI, may send just dates.
        self.body["params"]["changes"]["window"] = {
            "start": "2026-01-02",
            "end": "2026-01-11",
        }
        picker = self.actions.preview(self.body)
        self.assertEqual(
            picker["requestedWindow"],
            {
                "start": "2026-01-02T00:00:00Z",
                "end": "2026-01-11T23:59:59.999999999Z",
            },
        )
        self.assertEqual(
            picker["effectiveWindow"],
            {"start": "2026-01-02T00:00:00Z", "end": "2026-01-11T23:00:00Z"},
        )
        start = "2026-01-01T01:00:00Z"
        end = "2026-01-11T00:00:00Z"
        self.assert_refused_changes(
            [
                (
                    "naive",
                    {"window": {"start": "2026-01-02T01:00:00"}},
                    "intake.window-timestamp",
                ),
                (
                    "invalid day",
                    {"window": {"end": "2026-02-30T00:00:00Z"}},
                    "intake.window-timestamp",
                ),
                (
                    "reversed",
                    {"window": {"start": end, "end": start}},
                    "intake.window-order",
                ),
                (
                    "one close, not reversed",
                    {"window": {"start": end, "end": end}},
                    "dataset.observations",
                ),
                (
                    "179 closes",
                    {"window": {"start": start, "end": "2026-01-08T11:00:00Z"}},
                    "dataset.observations",
                ),
                (
                    "empty",
                    {"window": {"start": "2026-02-01T00:00:00Z"}},
                    "dataset.observations",
                ),
                (
                    "not daily",
                    {"crossSection": {"winsorizeTailBps": 250}},
                    "study.cross-section-daily",
                ),
            ],
            self.session.baseline_run,
        )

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
        window = {"start": "2026-09-29T13:45:00Z", "end": "2026-10-09T20:00:00Z"}
        self.assert_refused_changes(
            [
                (
                    "partial session",
                    {"window": {**window, "start": "2026-09-29T14:00:00Z"}},
                    "interval.session-panel",
                ),
                (
                    "six whole sessions",
                    {"window": {**window, "end": "2026-10-06T20:00:00Z"}},
                    "dataset.observations",
                ),
                (
                    "empty",
                    {"window": {"end": "2026-09-25T20:00:00Z"}},
                    "dataset.observations",
                ),
                (
                    "not daily",
                    {"crossSection": {"winsorizeTailBps": 250}},
                    "study.cross-section-daily",
                ),
            ],
            self.session.baseline_run,
            selected,
        )
        self.body["params"]["changes"]["window"] = window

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
        self.assertEqual(preview["requestedWindow"], window)
        self.assertEqual(preview["effectiveWindow"], window)
        self.assertEqual(self.actions.runner.recent(), [])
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
        self.assertEqual(resume["requestedWindow"], window)
        self.assertEqual(resume["effectiveWindow"], window)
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
