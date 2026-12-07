import json

import pytest

from autoquant.studio import create_studio_server
from autoquant.studio_actions import ActionError
from autoquant.studio_project_metadata import metadata_path
from autoquant.workspace import create_project, initialize_workspace


def test_describe_refused_while_project_slot_is_held(tmp_path):
    ws = initialize_workspace(tmp_path / "desk")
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
            with pytest.raises(ActionError) as busy:
                actions.preview(body)
            assert (busy.value.status, busy.value.code) == (409, "studio.busy")
            with pytest.raises(ActionError) as busy:
                actions.create(confirm)
            assert (busy.value.status, busy.value.code) == (409, "studio.busy")
        assert not (ws.root_dir / preview["writes"]).exists()


@pytest.mark.parametrize("has_sidecar", [False, True], ids=["new", "archived-false"])
def test_restore_refused_for_healthy_unarchived_factor(tmp_path, has_sidecar):
    ws = initialize_workspace(tmp_path / "desk")
    project = create_project(ws.root_dir, "factor", template="ohlcv-factor-lab")
    if has_sidecar:
        path = metadata_path(ws.root_dir, project)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('{"archived": false}', encoding="utf-8")
    body = {"actionId": "project.restore", "project": "factor", "params": {}}
    with create_studio_server(ws.root_dir, port=0, allow_actions=True) as server:
        with pytest.raises(ActionError) as refused:
            server.actions.preview(body)
        assert (refused.value.status, refused.value.code) == (
            409,
            "studio.stale-preview",
        )


@pytest.mark.parametrize(
    ("action", "archived"), [("project.archive", False), ("project.restore", True)]
)
def test_archive_and_restore_require_a_factor_project(tmp_path, action, archived):
    ws = initialize_workspace(tmp_path / "desk")
    project = create_project(ws.root_dir, "portfolio", template="ohlcv-portfolio-lab")
    # Give each action an eligible archive state so only the Project kind blocks it.
    path = metadata_path(ws.root_dir, project)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"archived": archived}), encoding="utf-8")
    with create_studio_server(ws.root_dir, port=0, allow_actions=True) as server:
        with pytest.raises(ActionError, match="Factor Project") as refused:
            server.actions.preview(
                {"actionId": action, "project": project.manifest.id, "params": {}}
            )
        assert (refused.value.status, refused.value.code) == (409, "studio.blocked")
        assert json.loads(path.read_text(encoding="utf-8")) == {"archived": archived}
