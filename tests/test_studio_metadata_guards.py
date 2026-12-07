import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from autoquant.studio import create_studio_server
from autoquant.studio_actions import ActionError
from autoquant.studio_project_metadata import metadata_path
from autoquant.workspace import create_project, initialize_workspace


class StudioMetadataGuardTests(unittest.TestCase):
    def new_workspace(self):
        directory = self.enterContext(TemporaryDirectory())
        return initialize_workspace(Path(directory) / "desk")

    def test_describe_refused_while_project_slot_is_held(self):
        ws = self.new_workspace()
        project = create_project(ws.root_dir, "factor", template="ohlcv-factor-lab")
        body = {
            "actionId": "project.describe",
            "project": project.manifest.id,
            "params": {"name": "New name", "description": "New description"},
        }
        with create_studio_server(ws.root_dir, port=0, allow_actions=True) as server:
            actions = server.actions
            preview = actions.preview(body)
            confirm = {**body, "confirm": True, "commandHash": preview["commandHash"]}
            with actions.runner.hold(project.manifest.id):
                for operation, request in (
                    (actions.preview, body),
                    (actions.create, confirm),
                ):
                    with self.subTest(operation=operation.__name__):
                        with self.assertRaises(ActionError) as busy:
                            operation(request)
                        self.assertEqual(
                            (busy.exception.status, busy.exception.code),
                            (409, "studio.busy"),
                        )
            self.assertFalse((ws.root_dir / preview["writes"]).exists())

    def test_restore_refused_for_healthy_unarchived_factor(self):
        for has_sidecar in (False, True):
            with self.subTest(has_sidecar=has_sidecar):
                ws = self.new_workspace()
                project = create_project(
                    ws.root_dir, "factor", template="ohlcv-factor-lab"
                )
                if has_sidecar:
                    path = metadata_path(ws.root_dir, project)
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text('{"archived": false}', encoding="utf-8")
                body = {
                    "actionId": "project.restore",
                    "project": "factor",
                    "params": {},
                }
                with create_studio_server(
                    ws.root_dir, port=0, allow_actions=True
                ) as server:
                    with self.assertRaises(ActionError) as refused:
                        server.actions.preview(body)
                    self.assertEqual(
                        (refused.exception.status, refused.exception.code),
                        (409, "studio.stale-preview"),
                    )

    def test_archive_and_restore_require_a_factor_project(self):
        for action, archived in (("project.archive", False), ("project.restore", True)):
            with self.subTest(action=action, archived=archived):
                ws = self.new_workspace()
                project = create_project(
                    ws.root_dir, "portfolio", template="ohlcv-portfolio-lab"
                )
                # The archive state is eligible so only the Project kind blocks it.
                path = metadata_path(ws.root_dir, project)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({"archived": archived}), encoding="utf-8")
                body = {
                    "actionId": action,
                    "project": project.manifest.id,
                    "params": {},
                }
                with create_studio_server(
                    ws.root_dir, port=0, allow_actions=True
                ) as server:
                    with self.assertRaisesRegex(
                        ActionError, "Factor Project"
                    ) as refused:
                        server.actions.preview(body)
                    self.assertEqual(
                        (refused.exception.status, refused.exception.code),
                        (409, "studio.blocked"),
                    )
                    self.assertEqual(
                        json.loads(path.read_text(encoding="utf-8")),
                        {"archived": archived},
                    )
