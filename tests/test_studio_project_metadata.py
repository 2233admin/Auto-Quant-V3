import json
import threading
import unittest
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

from autoquant.studio.studio import build_workspace_summary, create_studio_server
from autoquant.studio.studio_actions import ActionError
from autoquant.studio.studio_project_metadata import metadata, metadata_path
from autoquant.core.workspace import (
    PROJECT_MANIFEST,
    AutoQuantValidationError,
    create_project,
    initialize_workspace,
    load_project,
)
from tests import test_studio_actions as http_tests


def _project_files(project):
    return {
        f.relative_to(project.root_dir): f.read_bytes()
        for f in project.root_dir.rglob("*")
        if f.is_file()
    }


@contextmanager
def _factor_workspace():
    with TemporaryDirectory() as directory:
        root = initialize_workspace(Path(directory) / "desk").root_dir
        project = create_project(
            root,
            "factor",
            name="Canonical factor",
            description="From the manifest.",
            template="ohlcv-factor-lab",
        )
        sidecar = metadata_path(root, project)
        sidecar.parent.mkdir(parents=True, exist_ok=True)
        with create_studio_server(root, port=0, allow_actions=True) as server:
            yield root, sidecar, server.actions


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
                    if field == "confirmationText":
                        self.assertIn("Type the Project id", str(error.exception))
                    self.assertEqual(
                        sidecar.read_bytes() if sidecar.exists() else None, before
                    )

    def test_archiving_requires_typed_id_and_preserves_default_project(self):
        directory = self.enterContext(TemporaryDirectory())
        root = initialize_workspace(Path(directory) / "desk").root_dir
        project = create_project(root, "factor", template="ohlcv-factor-lab")
        actions = self.enterContext(
            create_studio_server(root, port=0, allow_actions=True)
        ).actions
        before = _project_files(project)
        sidecar = metadata_path(root, project)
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
        self.assertEqual(build_workspace_summary(root)["projects"], [])

        restore = self._confirmed(actions, "project.restore")
        self.assertEqual(json.loads(sidecar.read_bytes()), archived)
        self._assert_confirmations_required(actions, restore, sidecar)
        actions.create(restore)
        self.assertEqual(json.loads(sidecar.read_bytes()), {"archived": False})
        projects = build_workspace_summary(root)["projects"]
        self.assertEqual([p["id"] for p in projects], ["factor"])
        self.assertEqual(_project_files(project), before)

    def test_description_is_display_only(self):
        directory = self.enterContext(TemporaryDirectory())
        ws = initialize_workspace(Path(directory) / "desk")
        p = create_project(ws.root_dir, "factor", template="ohlcv-factor-lab")
        before = _project_files(p)
        with create_studio_server(ws.root_dir, port=0, allow_actions=True) as server:
            actions = server.actions
            body = {
                "actionId": "project.describe",
                "project": "factor",
                "params": {
                    "name": "Display name",
                    "description": "A short display note.",
                },
            }
            preview = actions.preview(body)
            actions.create(
                {**body, "commandHash": preview["commandHash"], "confirm": True}
            )
            row = build_workspace_summary(ws.root_dir)["projects"][0]
            self.assertEqual(
                (row["id"], row["name"], row["description"]),
                ("factor", "Display name", "A short display note."),
            )
            self.assertEqual(_project_files(p), before)

    def test_invalid_metadata_lists_canonical_project_and_allows_restore(self):
        cases = [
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
        ]
        for case_id, content in cases:
            with (
                self.subTest(id=case_id),
                _factor_workspace() as (root, sidecar, actions),
            ):
                sidecar.write_bytes(content)
                summary = build_workspace_summary(root)
                canonical = ("factor", "Canonical factor", "From the manifest.")
                self.assertEqual(_project_display(summary), canonical)
                self.assertEqual(
                    summary["source"]["workspace"]["defaultProject"], "factor"
                )
                (diagnostic,) = summary["diagnostics"]
                self.assertEqual(diagnostic["category"], "project-metadata:factor")
                self.assertEqual(diagnostic["code"], "studio.invalid-project-metadata")

                body = {
                    "actionId": "project.restore",
                    "project": "factor",
                    "params": {},
                }
                preview = actions.preview(body)
                self.assertEqual(sidecar.read_bytes(), content)
                actions.create(
                    {
                        **body,
                        "commandHash": preview["commandHash"],
                        "confirm": True,
                        "secondConfirm": True,
                        "confirmationText": "factor",
                    }
                )
                self.assertIs(json.loads(sidecar.read_bytes())["archived"], False)
                repaired = build_workspace_summary(root)
                self.assertEqual(_project_display(repaired), canonical)
                self.assertEqual(repaired["diagnostics"], [])

    def test_catalog_offers_repair_and_describe_replaces_invalid_metadata(self):
        with _factor_workspace() as (root, sidecar, actions):
            sidecar.write_bytes(b"{not json")
            available = _available_metadata_actions(actions)
            self.assertLessEqual({"project.restore", "project.describe"}, available)

            body = {
                "actionId": "project.describe",
                "project": "factor",
                "params": {"name": "New display name", "description": "Repaired note."},
            }
            preview = actions.preview(body)
            actions.create(
                {**body, "confirm": True, "commandHash": preview["commandHash"]}
            )

            repaired = build_workspace_summary(root)
            self.assertEqual(
                _project_display(repaired),
                ("factor", "New display name", "Repaired note."),
            )
            self.assertEqual(repaired["diagnostics"], [])
            self.assertEqual(
                _available_metadata_actions(actions),
                {"project.archive", "project.describe"},
            )

    def test_archive_timestamp_is_optional_but_strict_when_present(self):
        directory = self.enterContext(TemporaryDirectory())
        root = initialize_workspace(Path(directory) / "desk").root_dir
        project = create_project(root, "factor", template="ohlcv-factor-lab")
        path = metadata_path(root, project)
        path.parent.mkdir(parents=True, exist_ok=True)

        stamp = "2026-02-01T10:00:00Z"
        for state in ({"archived": True}, {"archived": True, "archivedAt": stamp}):
            with self.subTest(state=state):
                path.write_text(json.dumps(state), encoding="utf-8")
                self.assertEqual(metadata(root, project), (state, None))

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
                display, diagnostic = metadata(root, project)
                self.assertEqual(display, {})
                self.assertEqual(diagnostic["code"], "studio.invalid-project-metadata")

    def test_project_manifest_kind_is_optional_but_not_an_empty_declaration(self):
        directory = self.enterContext(TemporaryDirectory())
        root = initialize_workspace(Path(directory) / "desk").root_dir
        project = create_project(root, "empty-lab")
        path = project.root_dir / PROJECT_MANIFEST
        raw = json.loads(path.read_bytes())
        self.assertEqual(raw.pop("kind"), "blank")
        path.write_text(json.dumps(raw), encoding="utf-8")
        historical = load_project(project.root_dir).manifest
        self.assertIsNone(historical.kind)
        self.assertEqual(historical.to_dict(), raw)

        for invalid in (None, "", "   ", 1):
            with self.subTest(kind=invalid):
                path.write_text(json.dumps({**raw, "kind": invalid}), encoding="utf-8")
                with self.assertRaises(AutoQuantValidationError) as caught:
                    load_project(project.root_dir)
                self.assertEqual(caught.exception.issues[0].path, f"{path}/kind")

    def test_workspace_get_lists_archives_and_restores_legacy_project(self):
        directory = self.enterContext(TemporaryDirectory())
        root = initialize_workspace(Path(directory) / "desk").root_dir
        legacy = create_project(
            root, "old", name="Manifest name", template="ohlcv-factor-lab"
        )
        current = create_project(
            root, "new", name="New factor", template="ohlcv-factor-lab"
        )
        # Both have Factor Studies; only the explicit Project declaration counts.
        for project, declared_kind in ((legacy, None), (current, "custom-lane")):
            manifest = project.root_dir / PROJECT_MANIFEST
            fields = json.loads(manifest.read_bytes())
            self.assertEqual(fields.pop("kind"), "factor")
            if declared_kind is not None:
                fields["kind"] = declared_kind
            manifest.write_text(json.dumps(fields), encoding="utf-8")
        path = metadata_path(root, legacy)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'{"archived":true}')
        legacy_row = {
            "id": "old",
            "name": "Manifest name",
            "kind": None,
            "archivedAt": None,
        }

        server = self.enterContext(
            create_studio_server(root, port=0, allow_actions=True)
        )
        actions = server.actions
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, timeout=3)
        self.addCleanup(server.shutdown)

        def get(route):
            with urlopen(
                f"http://127.0.0.1:{server.server_port}/api/v1/{route}", timeout=10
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

        initial = get("workspace")
        self.assertEqual(initial["archivedProjects"], [legacy_row])
        self.assertEqual([p["id"] for p in initial["projects"]], ["new"])
        self.assertIsNone(initial["source"]["workspace"]["defaultProject"])
        self.assertEqual(path.read_bytes(), b'{"archived":true}')
        self.assertEqual(get("project?id=new")["archivedProjects"], [])

        actions.create(
            self._confirmed(
                actions,
                "project.describe",
                "new",
                {"name": "Display name", "description": "Note"},
            )
        )
        archived = typed("project.archive", "new")
        summary = get("workspace")
        self.assertEqual(summary["projects"], [])
        current_row = {
            "id": "new",
            "name": "Display name",
            "kind": "custom-lane",
            "archivedAt": archived["archivedAt"],
        }
        self.assertCountEqual(summary["archivedProjects"], [current_row, legacy_row])
        for row in (current_row, legacy_row):
            with self.subTest(project=row["id"]):
                snapshot = get(f"project?id={row['id']}")
                self.assertEqual(snapshot["archivedProjects"], [row])
                self.assertEqual([p["id"] for p in snapshot["projects"]], [row["id"]])

        typed("project.restore", "old")
        typed("project.restore", "new")
        restored = get("workspace")
        self.assertEqual(restored["archivedProjects"], [])
        self.assertEqual(restored["source"]["workspace"]["defaultProject"], "old")
        self.assertEqual(
            {p["id"]: p["name"] for p in restored["projects"]},
            {"new": "Display name", "old": "Manifest name"},
        )
