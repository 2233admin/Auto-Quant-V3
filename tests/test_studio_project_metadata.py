import pytest

from autoquant.studio import build_workspace_summary, create_studio_server
from autoquant.studio_actions import ActionError
from autoquant.workspace import initialize_workspace, create_project


def test_archiving_requires_typed_id_and_preserves_default_project(tmp_path):
    ws = initialize_workspace(tmp_path / "desk")
    p = create_project(ws.root_dir, "factor", template="ohlcv-factor-lab")
    server = create_studio_server(ws.root_dir, port=0, allow_actions=True)
    try:
        service = server.actions
        before = {
            f.relative_to(p.root_dir): f.read_bytes()
            for f in p.root_dir.rglob("*")
            if f.is_file()
        }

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
        with pytest.raises(ActionError, match="Type the Project id"):
            service.create(confirm)
        with service.runner.hold("factor"), pytest.raises(ActionError) as busy:
            service.create({**confirm, "confirmationText": "factor"})
        assert busy.value.code == "studio.busy"
        service.create({**confirm, "confirmationText": "factor"})
        assert build_workspace_summary(ws.root_dir)["projects"] == []
        service.create({**command("project.restore"), "confirmationText": "factor"})
        assert [x["id"] for x in build_workspace_summary(ws.root_dir)["projects"]] == [
            "factor"
        ]
        assert {
            f.relative_to(p.root_dir): f.read_bytes()
            for f in p.root_dir.rglob("*")
            if f.is_file()
        } == before
    finally:
        server.server_close()


def test_description_is_display_only(tmp_path):
    ws = initialize_workspace(tmp_path / "desk")
    p = create_project(ws.root_dir, "factor", template="ohlcv-factor-lab")
    before = {
        f.relative_to(p.root_dir): f.read_bytes()
        for f in p.root_dir.rglob("*")
        if f.is_file()
    }
    with create_studio_server(ws.root_dir, port=0, allow_actions=True) as server:
        a = server.actions
        body = {
            "actionId": "project.describe",
            "project": "factor",
            "params": {"name": "Display name", "description": "A short display note."},
        }
        preview = a.preview(body)
        a.create({**body, "commandHash": preview["commandHash"], "confirm": True})
        row = build_workspace_summary(ws.root_dir)["projects"][0]
        assert (row["id"], row["name"], row["description"]) == (
            "factor",
            "Display name",
            "A short display note.",
        )
        assert {
            f.relative_to(p.root_dir): f.read_bytes()
            for f in p.root_dir.rglob("*")
            if f.is_file()
        } == before
