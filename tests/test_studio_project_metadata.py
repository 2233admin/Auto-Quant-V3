import json
import threading
import unittest
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

from autoquant.studio import build_workspace_summary, create_studio_server
from autoquant.studio_actions import ActionError
from autoquant.studio_project_metadata import metadata, metadata_path
from autoquant.workspace import initialize_workspace, create_project
from tests import test_studio_actions as http_tests


def _project_files(project):
    return {
        path.relative_to(project.root_dir): path.read_bytes()
        for path in project.root_dir.rglob("*")
        if path.is_file()
    }


def _project_display(summary):
    (project,) = summary["projects"]
    return project["id"], project["name"], project["description"]


def _available_metadata_actions(service):
    return {
        action["id"]
        for action in service.catalog()["actions"]
        if action["id"] in {"project.archive", "project.restore", "project.describe"}
        for target in action["targets"]
        if target["project"] == "factor" and target["available"]
    }


class StudioProjectMetadataTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.root = initialize_workspace(Path(directory) / "desk").root_dir

    def _server(self):
        return self.enterContext(
            create_studio_server(self.root, port=0, allow_actions=True)
        )

    def _factor_sidecar(self):
        project = create_project(
            self.root,
            "factor",
            name="Canonical factor",
            description="From the manifest.",
            template="ohlcv-factor-lab",
        )
        sidecar = metadata_path(self.root, project)
        sidecar.parent.mkdir(parents=True, exist_ok=True)
        return sidecar

    def _confirmed(self, actions, action, pid="factor", params=None):
        body = {"actionId": action, "project": pid, "params": params or {}}
        preview = actions.preview(body)
        command = {**body, "commandHash": preview["commandHash"], "confirm": True}
        if action in {"project.archive", "project.restore"}:
            self.assertEqual(
                preview["confirmation"], {"kind": "typed", "expected": pid}
            )
            self.assertEqual(preview["confirmationText"], pid)
            self.assertIs(preview["requiresSecondConfirm"], True)
            self.assertEqual(
                actions.preview(body)["commandHash"], preview["commandHash"]
            )
            command.update(secondConfirm=True, confirmationText=pid)
        return command

    def _assert_confirmations_required(self, actions, command, sidecar):
        before = sidecar.read_bytes() if sidecar.exists() else None
        for field, wrong, code in (
            ("confirm", 1, "studio.confirm-required"),
            ("secondConfirm", 1, "studio.second-confirm-required"),
            ("confirmationText", "Factor", "studio.second-confirm-required"),
            ("commandHash", "stale", "studio.stale-preview"),
        ):
            missing = {k: v for k, v in command.items() if k != field}
            for refused in (missing, {**command, field: wrong}):
                with self.subTest(
                    action=command["actionId"],
                    field=field,
                    missing=field not in refused,
                ):
                    with self.assertRaises(ActionError) as error:
                        actions.create(refused)
                    self.assertEqual(error.exception.code, code)
                    self.assertEqual(
                        sidecar.read_bytes() if sidecar.exists() else None, before
                    )

    def test_archiving_requires_typed_id_and_preserves_default_project(self):
        project = create_project(self.root, "factor", template="ohlcv-factor-lab")
        actions = self._server().actions
        before = _project_files(project)
        sidecar = metadata_path(self.root, project)
        confirm = self._confirmed(actions, "project.archive")
        self.assertFalse(sidecar.exists())
        self._assert_confirmations_required(actions, confirm, sidecar)
        with actions.runner.hold("factor"), self.assertRaises(ActionError) as busy:
            actions.create(confirm)
        self.assertEqual(busy.exception.code, "studio.busy")

        started = datetime.now(timezone.utc)
        result = actions.create(confirm)
        committed = datetime.fromisoformat(result["archivedAt"])
        self.assertLessEqual(started, committed)
        self.assertLessEqual(committed, datetime.now(timezone.utc))
        archived = json.loads(sidecar.read_bytes())
        self.assertEqual(
            archived, {"archived": True, "archivedAt": result["archivedAt"]}
        )
        self.assertEqual(build_workspace_summary(self.root)["projects"], [])

        restore = self._confirmed(actions, "project.restore")
        self.assertEqual(json.loads(sidecar.read_bytes()), archived)
        self._assert_confirmations_required(actions, restore, sidecar)
        actions.create(restore)
        self.assertEqual(json.loads(sidecar.read_bytes()), {"archived": False})
        projects = build_workspace_summary(self.root)["projects"]
        self.assertEqual([p["id"] for p in projects], ["factor"])
        self.assertEqual(_project_files(project), before)

    def test_description_is_display_only(self):
        project = create_project(self.root, "factor", template="ohlcv-factor-lab")
        before = _project_files(project)
        actions = self._server().actions
        actions.create(
            self._confirmed(
                actions,
                "project.describe",
                params={"name": "Display name", "description": "A short display note."},
            )
        )
        self.assertEqual(
            _project_display(build_workspace_summary(self.root)),
            ("factor", "Display name", "A short display note."),
        )
        self.assertEqual(_project_files(project), before)

    def test_invalid_metadata_lists_canonical_project_and_allows_restore(self):
        sidecar = self._factor_sidecar()
        actions = self._server().actions
        canonical = ("factor", "Canonical factor", "From the manifest.")
        for label, content in (
            ("malformed-json", b"{not json"),
            ("empty-file", b""),
            ("invalid-utf8", b"\xff"),
            ("non-object", b"[1]"),
            ("string-archived", b'{"archived":"no"}'),
            ("integer-archived", b'{"archived":1}'),
            ("null-timestamp", b'{"archived":true,"archivedAt":null}'),
            ("non-string-name", b'{"name":42}'),
            ("empty-name", b'{"name":""}'),
            ("long-name", json.dumps({"name": "x" * 121}).encode()),
            (
                "non-string-description-invalidates-whole-sidecar",
                b'{"archived":true,"name":"Ignore this","description":null}',
            ),
            ("long-description", json.dumps({"description": "x" * 501}).encode()),
        ):
            with self.subTest(content=label):
                sidecar.write_bytes(content)
                summary = build_workspace_summary(self.root)
                self.assertEqual(_project_display(summary), canonical)
                self.assertEqual(
                    summary["source"]["workspace"]["defaultProject"], "factor"
                )
                (diagnostic,) = summary["diagnostics"]
                self.assertEqual(diagnostic["category"], "project-metadata:factor")
                self.assertEqual(diagnostic["code"], "studio.invalid-project-metadata")

                restore = self._confirmed(actions, "project.restore")
                self.assertEqual(sidecar.read_bytes(), content)
                actions.create(restore)
                self.assertIs(json.loads(sidecar.read_bytes())["archived"], False)
                repaired = build_workspace_summary(self.root)
                self.assertEqual(_project_display(repaired), canonical)
                self.assertEqual(repaired["diagnostics"], [])

    def test_archive_timestamp_is_optional_but_strict_when_present(self):
        project = create_project(self.root, "factor", template="ohlcv-factor-lab")
        path = metadata_path(self.root, project)
        path.parent.mkdir(parents=True, exist_ok=True)

        stamp = "2026-02-01T10:00:00Z"
        for state in ({"archived": True}, {"archived": True, "archivedAt": stamp}):
            with self.subTest(state=state):
                path.write_text(json.dumps(state), encoding="utf-8")
                self.assertEqual(metadata(self.root, project), (state, None))

        for state in (
            {"archivedAt": stamp},
            {"archived": False, "archivedAt": stamp},
            {"archived": True, "archivedAt": 123},
            {"archived": True, "archivedAt": "2026-02-30T10:00:00Z"},
            {"archived": True, "archivedAt": "2026-02-01T10:00:00"},
            {"archived": True, "archivedAt": "2026-02-01X10:00:00Z"},
        ):
            with self.subTest(state=state):
                path.write_text(json.dumps(state), encoding="utf-8")
                display, diagnostic = metadata(self.root, project)
                self.assertEqual(display, {})
                self.assertEqual(diagnostic["code"], "studio.invalid-project-metadata")

    def test_catalog_offers_repair_and_describe_replaces_invalid_metadata(self):
        sidecar = self._factor_sidecar()
        actions = self._server().actions
        sidecar.write_bytes(b"{not json")
        self.assertLessEqual(
            {"project.restore", "project.describe"},
            _available_metadata_actions(actions),
        )
        actions.create(
            self._confirmed(
                actions,
                "project.describe",
                params={"name": "New display name", "description": "Repaired note."},
            )
        )
        repaired = build_workspace_summary(self.root)
        self.assertEqual(
            _project_display(repaired), ("factor", "New display name", "Repaired note.")
        )
        self.assertEqual(repaired["diagnostics"], [])
        self.assertEqual(
            _available_metadata_actions(actions),
            {"project.archive", "project.describe"},
        )

    def test_workspace_get_lists_archives_and_restores_legacy_project(self):
        legacy = create_project(
            self.root, "old", name="Manifest name", template="ohlcv-factor-lab"
        )
        create_project(self.root, "new", name="New factor", template="ohlcv-factor-lab")
        path = metadata_path(self.root, legacy)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'{"archived":true}')
        legacy_row = {
            "id": "old",
            "name": "Manifest name",
            "kind": "factor",
            "archivedAt": None,
        }

        server = self._server()
        actions = server.actions
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, timeout=3)
        self.addCleanup(server.shutdown)

        def workspace():
            with urlopen(
                f"http://127.0.0.1:{server.server_port}/api/v1/workspace", timeout=10
            ) as response:
                return json.load(response)

        def typed(action, project):
            request = http_tests.StudioActionsTests._request
            body = {"actionId": action, "project": project, "params": {}}
            status, preview = request(
                self, server, "POST", "/api/v1/actions/preview", body
            )
            self.assertEqual(status, 200, preview)
            self.assertEqual(
                preview["data"]["confirmation"], {"kind": "typed", "expected": project}
            )
            status, result = request(
                self,
                server,
                "POST",
                "/api/v1/actions",
                {
                    **body,
                    "commandHash": preview["data"]["commandHash"],
                    "confirm": True,
                    "secondConfirm": True,
                    "confirmationText": project,
                },
            )
            self.assertEqual(status, 200, result)
            return result["data"]

        initial = workspace()
        self.assertEqual(initial["archivedProjects"], [legacy_row])
        self.assertEqual([p["id"] for p in initial["projects"]], ["new"])
        self.assertIsNone(initial["source"]["workspace"]["defaultProject"])
        self.assertEqual(path.read_bytes(), b'{"archived":true}')

        actions.create(
            self._confirmed(
                actions,
                "project.describe",
                "new",
                {"name": "Display name", "description": "Note"},
            )
        )
        archived = typed("project.archive", "new")
        summary = workspace()
        self.assertEqual(summary["projects"], [])
        self.assertEqual(
            sorted(summary["archivedProjects"], key=lambda row: row["id"]),
            [
                {
                    "id": "new",
                    "name": "Display name",
                    "kind": "factor",
                    "archivedAt": archived["archivedAt"],
                },
                legacy_row,
            ],
        )

        typed("project.restore", "old")
        typed("project.restore", "new")
        restored = workspace()
        self.assertEqual(restored["archivedProjects"], [])
        self.assertEqual(restored["source"]["workspace"]["defaultProject"], "old")
        self.assertEqual(
            {p["id"]: p["name"] for p in restored["projects"]},
            {"new": "Display name", "old": "Manifest name"},
        )
