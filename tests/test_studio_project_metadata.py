import json

import pytest

from autoquant.studio import build_workspace_summary, create_studio_server
from autoquant.studio_actions import ActionError
from autoquant.studio_project_metadata import metadata_path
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


@pytest.fixture
def factor_workspace(tmp_path):
    root = initialize_workspace(tmp_path / "desk").root_dir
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


@pytest.mark.parametrize(
    "content",
    [
        pytest.param(b"{not json", id="malformed-json"),
        pytest.param(b"", id="empty-file"),
        pytest.param(b"\xff", id="invalid-utf8"),
        pytest.param(b"[1]", id="non-object"),
        pytest.param(b'{"archived":"no"}', id="string-archived"),
        pytest.param(b'{"archived":1}', id="integer-archived"),
        pytest.param(b'{"name":42}', id="non-string-name"),
        pytest.param(b'{"name":""}', id="empty-name"),
        pytest.param(json.dumps({"name": "x" * 121}).encode(), id="long-name"),
        pytest.param(
            b'{"archived":true,"name":"Ignore this","description":null}',
            id="non-string-description-invalidates-whole-sidecar",
        ),
        pytest.param(
            json.dumps({"description": "x" * 501}).encode(), id="long-description"
        ),
    ],
)
def test_invalid_metadata_lists_canonical_project_and_allows_restore(
    factor_workspace, content
):
    root, sidecar, actions = factor_workspace
    sidecar.write_bytes(content)

    summary = build_workspace_summary(root)
    canonical = ("factor", "Canonical factor", "From the manifest.")
    assert _project_display(summary) == canonical
    assert summary["source"]["workspace"]["defaultProject"] == "factor"
    (diagnostic,) = summary["diagnostics"]
    assert diagnostic["category"] == "project-metadata:factor"
    assert diagnostic["code"] == "studio.invalid-project-metadata"

    body = {"actionId": "project.restore", "project": "factor", "params": {}}
    preview = actions.preview(body)
    assert sidecar.read_bytes() == content
    actions.create(
        {
            **body,
            "commandHash": preview["commandHash"],
            "confirm": True,
            "secondConfirm": True,
            "confirmationText": "factor",
        }
    )
    assert json.loads(sidecar.read_bytes())["archived"] is False
    repaired = build_workspace_summary(root)
    assert _project_display(repaired) == canonical
    assert repaired["diagnostics"] == []


def _available_metadata_actions(service):
    return {
        action["id"]
        for action in service.catalog()["actions"]
        if action["id"] in {"project.archive", "project.restore", "project.describe"}
        for target in action["targets"]
        if target["project"] == "factor" and target["available"]
    }


def test_catalog_offers_repair_and_describe_replaces_invalid_metadata(factor_workspace):
    root, sidecar, actions = factor_workspace
    sidecar.write_bytes(b"{not json")
    available = _available_metadata_actions(actions)
    assert {"project.restore", "project.describe"} <= available

    body = {
        "actionId": "project.describe",
        "project": "factor",
        "params": {"name": "New display name", "description": "Repaired note."},
    }
    preview = actions.preview(body)
    actions.create({**body, "confirm": True, "commandHash": preview["commandHash"]})

    repaired = build_workspace_summary(root)
    assert _project_display(repaired) == (
        "factor",
        "New display name",
        "Repaired note.",
    )
    assert repaired["diagnostics"] == []
    assert _available_metadata_actions(actions) == {
        "project.archive",
        "project.describe",
    }
