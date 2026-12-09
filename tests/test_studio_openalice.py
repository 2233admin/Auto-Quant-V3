from __future__ import annotations

import json
import os
import tempfile
import threading
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

from autoquant.core.checks import execute_candidate_check
from autoquant.evidence.holdouts import HOLDOUT_DIRECTORY
from autoquant.core.runs import execute_study
from autoquant.core.sessions import evaluate_experiment, start_session
from autoquant.core.studies import create_study
from autoquant.studio.studio import create_studio_server
from autoquant.studio.studio_openalice import (
    OPENALICE_DEFAULT_WEB_PORT,
    openalice_handoff,
)
from autoquant.core.workspace import create_project
from tests.study_helpers import SUCCESS_JUDGE, make_project, study_definition


def _write(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


class OpenAliceHandoffTests(unittest.TestCase):
    def test_default_port_and_landing_page_without_settings(self) -> None:
        with tempfile.TemporaryDirectory() as home:
            link = openalice_handoff({"OPENALICE_HOME": home})
        self.assertEqual(
            link["url"], f"http://127.0.0.1:{OPENALICE_DEFAULT_WEB_PORT}/auto-quant"
        )
        self.assertEqual(link["originSource"], "default-port")
        self.assertIsNone(link["workspaceId"])
        self.assertEqual(link["kind"], "autoquant-studio-openalice-handoff")

    def test_configured_port_and_default_desk(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            home = Path(raw)
            _write(home / "data" / "config" / "ports.json", {"web": 3005})
            _write(
                home / "data" / "preferences.json",
                {"autoQuant": {"defaultWorkspaceId": "aq main"}},
            )
            link = openalice_handoff({"OPENALICE_HOME": raw})
        self.assertEqual(
            link["url"], "http://127.0.0.1:3005/auto-quant/workspaces/aq%20main"
        )
        self.assertEqual(link["originSource"], "configured-port")
        self.assertEqual(link["workspaceId"], "aq main")

    def test_explicit_loopback_origin_wins_and_others_are_refused(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            home = Path(raw)
            _write(home / "data" / "config" / "ports.json", {"web": 3005})
            link = openalice_handoff(
                {"OPENALICE_HOME": raw, "AQ_OPENALICE_URL": "http://localhost:4000/"}
            )
            self.assertEqual(link["url"], "http://localhost:4000/auto-quant")
            self.assertEqual(link["originSource"], "environment")
            for refused in (
                "https://example.com",
                "http://127.0.0.1:4000/chat",
                "file:///x",
                "http://127.0.0.1:4000/?a=1",
            ):
                fallback = openalice_handoff(
                    {"OPENALICE_HOME": raw, "AQ_OPENALICE_URL": refused}
                )
                self.assertEqual(
                    fallback["url"], "http://127.0.0.1:3005/auto-quant", refused
                )

    def test_damaged_settings_fall_back_quietly(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            home = Path(raw)
            (home / "data" / "config").mkdir(parents=True)
            (home / "data" / "config" / "ports.json").write_text(
                "not json", encoding="utf-8"
            )
            _write(
                home / "data" / "preferences.json",
                {"autoQuant": {"defaultWorkspaceId": True}},
            )
            unreadable = openalice_handoff({"OPENALICE_HOME": raw})
            _write(home / "data" / "config" / "ports.json", {"web": True})
            wrong_type = openalice_handoff({"OPENALICE_HOME": raw})
        for link in (unreadable, wrong_type):
            self.assertEqual(
                link["url"],
                f"http://127.0.0.1:{OPENALICE_DEFAULT_WEB_PORT}/auto-quant",
            )
            self.assertEqual(link["originSource"], "default-port")


class WorkspaceHandoffTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.ws, self.project = make_project(root)
        self.pid = self.project.manifest.id
        self.sid = "factor-quality"
        self.enterContext(
            patch.dict(
                os.environ,
                OPENALICE_HOME=str(root),
                AQ_OPENALICE_URL="http://localhost:4000",
            )
        )
        _write(
            root / "data/preferences.json",
            {"autoQuant": {"defaultWorkspaceId": "my desk"}},
        )
        self.legacy = {
            "schemaVersion": 1,
            "kind": "autoquant-studio-openalice-handoff",
            "url": "http://localhost:4000/auto-quant/workspaces/my%20desk",
            "originSource": "environment",
            "workspaceId": "my desk",
        }

    def _serve(self, project_id=None, *, direct=False):
        directory = self.project.root_dir if direct else self.ws.root_dir
        server = self.enterContext(
            create_studio_server(directory, project_id=project_id, port=0)
        )
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.url = f"http://127.0.0.1:{server.server_port}/api/v1/openalice"

    def _get(self, query):
        try:
            response = urlopen(self.url + ("?" + query if query else ""), timeout=30)
        except HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response)

    def _accept(self, **context):
        query = urlencode(context)
        expected = dict(self.legacy)
        if context:
            expected.update(context=context, url=expected["url"] + "?" + query)
        self.assertEqual(self._get(query), (200, expected))

    def _reject(self, query):
        message = "Invalid handoff context"
        self.assertEqual(
            self._get(query),
            (
                422,
                {
                    "schemaVersion": 1,
                    "ok": False,
                    "error": {
                        "code": "validation.failed",
                        "message": message,
                        "issues": [
                            {
                                "path": "query",
                                "code": "openalice.invalid-context",
                                "message": message,
                            }
                        ],
                    },
                },
            ),
        )

    def test_legacy_and_intent_only_need_no_object(self):
        self._serve()
        self._accept()
        for intent in ("optimise", "fix", "build"):
            self._accept(intent=intent)

    def test_invalid_queries_have_one_input_free_error(self):
        self._serve()
        for field in ("project", "study", "run", "session", "intent", "check"):
            for query in (field, field + "=", field + "=%20", field + "=private-value"):
                with self.subTest(query=query):
                    self._reject(query)
        for query in (
            "intent=fix&intent=fix",
            "intent=fix&%69ntent=build",
            "project=factor-project&project=",
            "check=judge.exit",
            "intent=ask",
            "intent=fix&note=private-text",
            "evidence=1",
            "test=1",
            "holdout=1",
            "project=..%2Fsecret",
            "unknown-key=secret",
        ):
            with self.subTest(query=query):
                self._reject(query)

    def test_objects_must_resolve_together_in_the_served_scope(self):
        create_study(self.project, study_definition())
        other = create_project(self.ws.root_dir, "other-project", name="Other")
        (other.root_dir / "judges/evaluate.py").write_text(
            SUCCESS_JUDGE, encoding="utf-8"
        )
        (other.root_dir / "factors/candidate.py").write_text(
            "SCORE = 2\n", encoding="utf-8"
        )
        create_study(other, study_definition())
        session = start_session(self.project, self.sid)
        baseline = session.baseline_run.result["id"]
        self._serve()
        self._reject("study=" + self.sid)
        self._accept(project=self.pid, study=self.sid)
        self._accept(study=self.sid, run=baseline)
        self._reject(urlencode({"project": other.manifest.id, "run": baseline}))
        self._serve(project_id=other.manifest.id)
        self._accept(study=self.sid)
        self._reject("project=" + self.pid)
        self._reject("run=" + baseline)
        self._serve(direct=True)
        self._accept(run=baseline)
        (self.project.root_dir / HOLDOUT_DIRECTORY).mkdir()
        for query in (
            {"project": self.pid},
            {"study": self.sid},
            {"run": baseline},
            {"session": session.manifest["id"]},
        ):
            self._reject(urlencode(query))

    def test_run_check_binds_to_failed_run_and_actual_session_history(self):
        create_study(self.project, study_definition())
        session = start_session(self.project, self.sid)
        sess = session.manifest["id"]
        (session.worktree_project.root_dir / "factors/candidate.py").write_text(
            "raise ValueError('private detail')\n"
        )
        experiment = evaluate_experiment(self.project, sess, "Private hypothesis")
        failed = experiment.result["candidate"]["runId"]
        create_study(self.project, study_definition(study_id="other-study"))
        standalone = execute_study(self.project, self.sid)
        self._serve()
        self._accept(
            project=self.pid,
            study=self.sid,
            run=failed,
            session=sess,
            intent="fix",
            check="judge.exit",
        )
        self._accept(run=failed, check="judge.exit")
        for query in (
            {"run": failed, "study": "other-study"},
            {"session": sess, "study": "other-study"},
            {"run": standalone.result["id"], "session": sess},
            {"run": session.baseline_run.result["id"], "check": "judge.exit"},
            {"run": failed, "check": "judge.timeout"},
        ):
            self._reject(urlencode(query))

    def test_arbitrary_recorded_judge_error_code_is_not_forwarded(self):
        judge = self.project.root_dir / "judges/evaluate.py"
        judge.write_text(
            "import json, os\nfrom pathlib import Path\n"
            'Path(os.environ["AUTOQUANT_RUN_OUTPUT"]).write_text(json.dumps({'
            '"schema_version":1,"status":"failed","summary":"private",'
            '"metrics":{},"artifacts":[],"errors":[{"code":"test.audit-below-target","message":"private"}]}))\n'
        )
        create_study(self.project, study_definition())
        run = execute_study(self.project, self.sid)
        self._serve()
        self.assertEqual(run.result["errors"][0]["code"], "test.audit-below-target")
        self._reject(
            urlencode({"run": run.result["id"], "check": "test.audit-below-target"})
        )

    def test_preflight_requires_current_candidate_and_a_failed_code(self):
        # Use different safe identifiers for the failed row and error code;
        # neither one is available when this receipt ceases to match the draft.
        from tests.test_checks import PREFLIGHT

        script = "judges/preflight.py"
        (self.project.root_dir / script).write_text(
            PREFLIGHT.replace("score-contract", "factor.numeric").replace(
                "score.non-finite", "factor.non-finite"
            ),
            encoding="utf-8",
        )
        definition = study_definition()
        study = create_study(
            self.project,
            replace(
                definition,
                judge=replace(definition.judge, paths=["judges/evaluate.py"]),
            ),
        )
        _write(
            study.root_dir / "preflight.json",
            {
                "schemaVersion": 1,
                "kind": "autoquant-candidate-preflight",
                "runner": {
                    "kind": "python",
                    "entrypoint": script,
                    "paths": [script],
                    "arguments": [],
                    "timeoutSeconds": 10,
                },
            },
        )
        session = start_session(self.project, self.sid)
        sess = session.manifest["id"]
        candidate = session.worktree_project.root_dir / "factors/candidate.py"
        candidate.write_text("SCORE = float('nan')\n")
        execute_candidate_check(self.project, sess)
        self._serve()
        self._accept(session=sess, intent="fix", check="factor.numeric")
        self._accept(session=sess, check="factor.non-finite")
        self._reject(urlencode({"session": sess, "check": "factor.api"}))
        self._reject(
            urlencode(
                {
                    "session": sess,
                    "run": session.baseline_run.result["id"],
                    "check": "factor.numeric",
                }
            )
        )
        candidate.write_text("SCORE = 3\n")
        self._reject(urlencode({"session": sess, "check": "factor.numeric"}))
        execute_candidate_check(self.project, sess)
        self._reject(urlencode({"session": sess, "check": "factor.numeric"}))


if __name__ == "__main__":
    unittest.main()
