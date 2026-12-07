import json
import unittest
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

from autoquant.studio import build_workspace_summary, create_studio_server
from autoquant.studio_actions import ActionError
from autoquant.studio_project_metadata import metadata_path
from autoquant.workspace import initialize_workspace, create_project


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
    def test_archiving_requires_typed_id_and_preserves_default_project(self):
        directory = self.enterContext(TemporaryDirectory())
        ws = initialize_workspace(Path(directory) / "desk")
        p = create_project(ws.root_dir, "factor", template="ohlcv-factor-lab")
        with create_studio_server(ws.root_dir, port=0, allow_actions=True) as server:
            service = server.actions
            before = _project_files(p)

            def command(action):
                body = {"actionId": action, "project": "factor", "params": {}}
                preview = service.preview(body)
                return {
                    **body,
                    "confirm": True,
                    "secondConfirm": True,
                    "commandHash": preview["commandHash"],
                }

            confirm = command("project.archive")
            with self.assertRaisesRegex(ActionError, "Type the Project id"):
                service.create(confirm)
            with service.runner.hold("factor"), self.assertRaises(ActionError) as busy:
                service.create({**confirm, "confirmationText": "factor"})
            self.assertEqual(busy.exception.code, "studio.busy")
            service.create({**confirm, "confirmationText": "factor"})
            self.assertEqual(build_workspace_summary(ws.root_dir)["projects"], [])
            service.create({**command("project.restore"), "confirmationText": "factor"})
            self.assertEqual(
                [x["id"] for x in build_workspace_summary(ws.root_dir)["projects"]],
                ["factor"],
            )
            self.assertEqual(_project_files(p), before)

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
