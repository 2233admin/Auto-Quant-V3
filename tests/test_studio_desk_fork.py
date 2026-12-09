"""Desk forks use archived Session evidence, not the Factor or an untested draft."""

from __future__ import annotations

import hashlib
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from autoquant.desk.desk_fork import fork_desk, plan_desk_fork
from autoquant.factor.factor_conversion import convert_factor_project
from autoquant.factor.factor_lineage import load_factor_lineage
from autoquant.core.runs import execute_study, list_runs, load_run
from autoquant.core.selection import build_research_family
from autoquant.core.sessions import evaluate_experiment, list_sessions, start_session
from autoquant.core.studies import load_study
from autoquant.studio.studio import build_studio_snapshot, create_studio_server
from autoquant.studio.studio_actions import ActionError
from autoquant.desk.trial_family_ledger import register_project
from autoquant.core.workspace import AutoQuantValidationError, load_project
from tests.test_factor_conversion import CANDIDATE, SOURCE, build_source, mandate

PARENT = "first-desk"
CHILD = "forked-desk"
FACTOR = "ohlcv-factor-quality"
PORTFOLIO = "ohlcv-portfolio-quality"
SCORE = "factors/parameters/score.txt"

# Only the test Project's Portfolio Judge is synthetic. Install it before any
# baseline; the real harness still freezes the Study, sources, result and KEEP
# chain. No Portfolio backtests or favorable market outcomes are needed here.
SCORE_JUDGE = f"""\
import json
import os
from pathlib import Path

score = Path({SCORE!r})
value = float(score.read_text()) if score.exists() else 0.0
Path(os.environ['AUTOQUANT_RUN_OUTPUT']).write_text(json.dumps({{
    'schema_version': 1, 'status': 'succeeded', 'summary': 'Synthetic score',
    'metrics': {{'validation_net_sharpe': value}}, 'artifacts': [], 'errors': [],
}}))
"""


def inventory(root):
    """Include file bytes and empty directories (e.g. an abandoned job slot)."""
    return {
        p.relative_to(root).as_posix(): (
            hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else None
        )
        for p in root.rglob("*")
    }


def confirmation(body, preview):
    return {
        **body,
        "confirm": True,
        "secondConfirm": True,
        "commandHash": preview["commandHash"],
    }


class StudioDeskForkTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(cls.enterClassContext(tempfile.TemporaryDirectory()))
        # The only Factor Judge run is shared; each test converts its own copy,
        # so every Project's recorded package path is inside its own Workspace.
        cls.template = build_source(root, runs=1)

    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.workspace = shutil.copytree(self.template, root / "workspace")
        self.projects = self.workspace / "projects"
        self.source = load_project(self.projects / SOURCE)
        self.mandate_path = self.workspace / "staging/mandate.json"
        self.mandate_path.write_text(json.dumps(mandate()), encoding="utf-8")
        self.parent, _, _ = convert_factor_project(
            self.workspace, SOURCE, PARENT, self.mandate_path
        )
        (self.parent.root_dir / "judges/ohlcv_portfolio.py").write_text(
            SCORE_JUDGE, encoding="utf-8"
        )
        server = self.enterContext(
            create_studio_server(self.workspace, port=0, allow_actions=True)
        )
        self.actions = server.actions

    def body(self, session_id):
        # Same research question, different caller-owned cost assumption.
        new_mandate = mandate()
        new_mandate["portfolioPolicy"]["baseCostBps"] = 23.0
        return {
            "actionId": "strategy.fork",
            "project": PARENT,
            "params": {
                "session": session_id,
                "newProject": CHILD,
                "mandate": new_mandate,
            },
        }

    def attempt(self, session, score, expected_verdict):
        path = session.worktree_project.root_dir / SCORE
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(score)
        attempt = evaluate_experiment(
            self.parent,
            session.manifest["id"],
            "Evaluate a synthetic parameter change.",
        )
        self.assertEqual(attempt.result["verdict"], expected_verdict, attempt.result)
        return load_run(self.parent, attempt.result["candidate"]["runId"])

    def kept_leader(self):
        session = start_session(self.parent, PORTFOLIO)
        (session.worktree_project.root_dir / "factors/candidate.py").write_bytes(
            CANDIDATE.format(n=17).encode()
        )
        leader = self.attempt(session, b"2.5\r\n", "KEEP")
        return session, leader

    def launch(self, body, preview):
        accepted = self.actions.create(confirmation(body, preview))
        job = self.actions.runner.get(accepted["jobId"])
        self.assertTrue(job.done.wait(120), job.to_dict())
        self.assertEqual(job.status, "succeeded", job.to_dict())
        return load_project(self.projects / CHILD)

    def test_confirmed_fork_creates_only_the_kept_closure_and_both_ancestries(self):
        session, leader = self.kept_leader()
        rejected = self.attempt(session, b"1\n", "REVERT")
        crashed = self.attempt(session, b"not-a-number\n", "CRASH")
        # A duplicate baseline execution spends no new distinct-source trial.
        duplicate = execute_study(self.parent, PORTFOLIO)
        baseline = session.baseline_run
        self.assertNotEqual(duplicate.result["id"], baseline.result["id"])
        self.assertEqual(duplicate.result["subject"], baseline.result["subject"])

        draft = session.worktree_project.root_dir / "factors"
        (draft / "candidate.py").write_bytes(CANDIDATE.format(n=21).encode())
        (draft / "parameters/score.txt").unlink()
        (draft / "draft_only.py").write_bytes(b"# not tested\n")
        before_source = inventory(self.source.root_dir)
        before_parent = inventory(self.parent.root_dir)
        v1, parent_digest = load_factor_lineage(self.parent)
        (anchor_summary,) = list_runs(self.source, FACTOR)
        anchor = load_run(self.source, anchor_summary.id)
        seed_hash = leader.result["subject"]["sourceHash"]
        self.assertNotEqual(anchor.result["subject"]["sourceHash"], seed_hash)
        parent_ref = {
            "projectId": PARENT,
            "studyId": PORTFOLIO,
            "sessionId": session.manifest["id"],
            "leaderRunId": leader.result["id"],
            "resultHash": leader.manifest["resultHash"],
            "sourceHash": seed_hash,
            "lineageHash": parent_digest,
        }
        ledger = sorted(
            [[SOURCE, FACTOR, anchor.result["subject"]["sourceHash"]]]
            + [
                [PARENT, PORTFOLIO, run.result["subject"]["sourceHash"]]
                for run in (baseline, leader, rejected, crashed)
            ]
        )
        body = self.body(session.manifest["id"])
        before_preview = inventory(self.workspace)
        preview = self.actions.preview(body)
        self.assertTrue(preview["requiresSecondConfirm"])
        self.assertEqual(preview["fork"]["newProject"], CHILD)
        self.assertEqual(preview["parentDesk"], parent_ref)
        self.assertEqual(preview["trial"]["inheritedSourceTrials"], len(ledger))
        argv = preview["argv"]
        self.assertEqual(
            argv[3:8], ["project", "fork-desk", str(self.workspace), PARENT, CHILD]
        )
        self.assertEqual(argv[argv.index("--session") + 1], session.manifest["id"])
        self.assertIn("--expected-fingerprint", argv)
        self.assertIn("--mandate", argv)
        self.assertEqual(inventory(self.workspace), before_preview)
        for missing, code in (
            ("confirm", "studio.confirm-required"),
            ("secondConfirm", "studio.second-confirm-required"),
        ):
            with self.subTest(missing=missing):
                launch = confirmation(body, preview)
                del launch[missing]
                with self.assertRaises(ActionError) as refused:
                    self.actions.create(launch)
                self.assertEqual(
                    (refused.exception.status, refused.exception.code), (400, code)
                )
                self.assertEqual(self.actions.runner.recent(), [])
                self.assertEqual(inventory(self.workspace), before_preview)

        child = self.launch(body, preview)
        self.assertEqual(inventory(self.source.root_dir), before_source)
        self.assertEqual(inventory(self.parent.root_dir), before_parent)
        self.assertEqual(list_runs(child), [])
        self.assertEqual(list_sessions(child), [])
        archived = {
            p: (leader.root_dir / "sources" / p).read_bytes()
            for p in leader.result["subject"]["sourcePaths"]
        }
        self.assertEqual(archived[SCORE], b"2.5\r\n")
        self.assertEqual(
            archived["factors/candidate.py"], CANDIDATE.format(n=17).encode()
        )
        self.assertEqual(
            {
                p.relative_to(child.root_dir).as_posix(): p.read_bytes()
                for p in (child.root_dir / "factors").rglob("*")
                if p.is_file()
            },
            archived,
        )
        for study in (FACTOR, PORTFOLIO):
            self.assertEqual(load_study(child, study).source_hash, seed_hash)
        lineage, _ = load_factor_lineage(child)
        self.assertEqual(lineage["schemaVersion"], 2)
        self.assertEqual(lineage["source"], v1["source"])
        self.assertEqual(lineage["source"]["anchorRun"]["id"], anchor_summary.id)
        self.assertEqual(
            lineage["source"]["anchorRun"]["resultHash"], anchor.manifest["resultHash"]
        )
        self.assertEqual(lineage["parentDesk"], parent_ref)
        self.assertEqual(lineage["trials"]["ledger"], ledger)
        self.assertEqual(lineage["trials"]["inheritedSourceTrials"], len(ledger))
        self.assertEqual(lineage["candidate"]["sourceHash"], seed_hash)
        self.assertEqual(lineage["candidate"]["targetSourceHash"], seed_hash)
        self.assertEqual(
            lineage["marketData"]["targetMarketIdentity"],
            v1["marketData"]["targetMarketIdentity"],
        )
        self.assertEqual(lineage["authority"], "evidence-by-reference")
        self.assertEqual(lineage["tradingAuthority"], "none")
        self.assertFalse(Path(argv[argv.index("--mandate") + 1]).exists())
        mandate_bytes = (
            json.dumps(body["params"]["mandate"], sort_keys=True, indent=2) + "\n"
        ).encode()
        self.assertEqual(
            lineage["mandate"]["sha256"], hashlib.sha256(mandate_bytes).hexdigest()
        )

        (page,) = build_studio_snapshot(self.workspace, project_id=CHILD)["projects"]
        strategy = page["library"]["strategy"]
        self.assertEqual(strategy["state"], "Defined")
        self.assertIsNone(strategy["evidence"])
        published = strategy["lineage"]
        self.assertEqual(published["sourceProjectId"], SOURCE)
        self.assertEqual(published["sourceRunId"], anchor_summary.id)
        self.assertEqual(published["parentDesk"], parent_ref)
        self.assertEqual(published["factorGate"]["status"], "waiting-current-evidence")
        self.assertEqual(
            published["mandate"]["portfolioPolicy"],
            body["params"]["mandate"]["portfolioPolicy"],
        )

        # Fork creation is not a first baseline or authorization to spend one.
        start = {
            "actionId": "session.start",
            "project": CHILD,
            "params": {"study": PORTFOLIO},
        }
        next_trial = self.actions.preview(start)
        self.assertTrue(next_trial["requiresSecondConfirm"])
        self.assertIn("--confirm-trial", next_trial["argv"])
        self.assertEqual(next_trial["trial"]["n"], len(ledger) + 1)
        self.assertEqual(list_runs(child), [])

        # With the family budget used up, even replaying that confirmed baseline
        # command cannot spend a trial. The fork itself spent none.
        policy = {
            "schemaVersion": 1,
            "kind": "autoquant-research-policy",
            "trialBudget": {"maxCountedTrialsPerFamily": 1, "windowDays": 30},
        }
        (self.workspace / "autoquant-research-policy.json").write_text(
            json.dumps(policy), encoding="utf-8"
        )
        before = inventory(self.workspace)
        with self.assertRaises(ActionError) as refused:
            self.actions.create(confirmation(start, next_trial))
        self.assertEqual(refused.exception.code, "trial-gate.budget-exhausted")
        self.assertEqual(inventory(self.workspace), before)

    def assert_no_leader(self, session_id):
        before = inventory(self.workspace)
        body = self.body(session_id)
        # Neither the read-only preview nor a direct, doubly confirmed POST may
        # fall back to the latest Run, start a Session, or stage a mandate.
        for command, payload in (
            (self.actions.preview, body),
            (self.actions.create, confirmation(body, {"commandHash": "not-previewed"})),
        ):
            with self.subTest(command=command.__name__):
                with self.assertRaises(ActionError) as refused:
                    command(payload)
                self.assertEqual(refused.exception.status, 409)
                self.assertEqual(refused.exception.code, "studio.blocked")
                self.assertIn(
                    "fork.no-leader", [i.code for i in refused.exception.issues]
                )
                self.assertEqual(self.actions.runner.recent(), [])
                self.assertEqual(inventory(self.workspace), before)

    def test_desk_with_portfolio_run_but_no_session_cannot_fork(self):
        run = execute_study(self.parent, PORTFOLIO)
        self.assertEqual(run.result["status"], "succeeded")
        self.assertEqual(list_sessions(self.parent), [])
        self.assert_no_leader("session-20260101T000000000000Z-000000000000")

    def test_session_baseline_and_an_untested_draft_are_not_a_leader_candidate(self):
        session = start_session(self.parent, PORTFOLIO)
        self.assertEqual(session.manifest["leader"], session.manifest["baseline"])
        (session.worktree_project.root_dir / "factors/candidate.py").write_bytes(
            CANDIDATE.format(n=8).encode()
        )
        self.assert_no_leader(session.manifest["id"])

    def test_rejected_attempt_stales_both_launch_and_core_worker(self):
        session, leader = self.kept_leader()
        sid = session.manifest["id"]
        body = self.body(sid)
        preview = self.actions.preview(body)
        caller_mandate = body["params"]["mandate"]
        raw = json.dumps(caller_mandate).encode()
        self.mandate_path.write_bytes(raw)
        _, fingerprint = plan_desk_fork(
            self.workspace,
            PARENT,
            CHILD,
            sid,
            caller_mandate,
            hashlib.sha256(raw).hexdigest(),
        )
        # Unchanged leader, mandate, market data and target. Only the parent
        # trial cutoff changed: accepting the old preview would undercount it.
        self.attempt(session, b"0.25\n", "REVERT")
        refreshed = self.actions.preview(body)
        self.assertEqual(refreshed["parentDesk"]["leaderRunId"], leader.result["id"])
        self.assertEqual(
            refreshed["trial"]["inheritedSourceTrials"],
            preview["trial"]["inheritedSourceTrials"] + 1,
        )
        self.assertNotEqual(preview["commandHash"], refreshed["commandHash"])
        before = inventory(self.workspace)
        with self.assertRaises(ActionError) as refused:
            self.actions.create(confirmation(body, preview))
        self.assertEqual(
            (refused.exception.status, refused.exception.code),
            (409, "studio.stale-preview"),
        )
        self.assertEqual(self.actions.runner.recent(), [])
        self.assertEqual(inventory(self.workspace), before)
        with self.assertRaises(AutoQuantValidationError) as stale:
            fork_desk(
                self.workspace, PARENT, CHILD, sid, self.mandate_path, fingerprint
            )
        self.assertIn("fork.stale-preview", [i.code for i in stale.exception.issues])
        self.assertEqual(inventory(self.workspace), before)

    def test_family_projection_counts_only_new_parent_sources_after_the_fork(self):
        session, _ = self.kept_leader()
        register_project(self.parent)
        body = self.body(session.manifest["id"])
        child = self.launch(body, self.actions.preview(body))
        frozen = load_factor_lineage(child)
        # Factor anchor + parent baseline + parent KEEP. Two Projects can test
        # the same source bytes: their (Project, Study, source) keys differ.
        self.assertEqual(frozen[0]["trials"]["inheritedSourceTrials"], 3)
        (child.root_dir / "judges/ohlcv_portfolio.py").write_text(
            SCORE_JUDGE, encoding="utf-8"
        )
        own = execute_study(child, PORTFOLIO)
        self.assertEqual(own.result["status"], "succeeded")
        cutoff = own.result["completedAt"]

        def family(cutoff=None):
            return build_research_family(child, own, cutoff=cutoff).projection

        historical = family(cutoff)
        self.assertEqual(historical["effectiveSourceTrials"], 4)
        self.assertEqual(family()["effectiveSourceTrials"], 4)

        self.attempt(session, b"-0.5\n", "REVERT")
        register_project(self.parent)
        current = family()
        self.assertEqual(current["uniqueSourceTrials"], 1)
        self.assertEqual(current["inheritedSourceTrials"], 3)
        self.assertEqual(current["deskInheritedTrials"], 1)
        self.assertEqual(current["effectiveSourceTrials"], 5)
        self.assertEqual(family(cutoff), historical)
        self.assertEqual(load_factor_lineage(child), frozen)
