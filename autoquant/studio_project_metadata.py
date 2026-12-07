"""Workspace-owned presentation state; never part of a research identity."""

import json
from pathlib import Path
from types import SimpleNamespace

from .studio_actions import ActionError, _params_object, _sha256
from .studio_ideas import safe_path
from .studies import list_studies

ARCHIVE = "project.archive"
RESTORE = "project.restore"
ACTIONS = {ARCHIVE, RESTORE}
DIRECTORY = ".autoquant/studio-projects"


def metadata_path(root, project):
    # An override can redirect discovery to another directory with the same ids.
    namespace = _sha256(str(project.root_dir.parent.resolve()).encode())[:24]
    return safe_path(
        SimpleNamespace(root=root),
        f"{DIRECTORY}/{namespace}/{project.manifest.id}.json",
    )


def metadata(root, project):
    path = metadata_path(root, project)
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def catalog(service, projects):
    if service.scope != "workspace":
        return []
    result = []
    for action in sorted(ACTIONS):
        targets = [
            {"project": pid, "available": not service.runner.active_job(pid)}
            for pid, p in projects.items()
            if bool(metadata(service.root, p).get("archived")) == (action == RESTORE)
            and any(s.subject_kind == "factor" for s in list_studies(p))
        ]
        result.append(
            {
                "id": action,
                "label": action,
                "command": None,
                "classification": "writes-working-file",
                "writes": DIRECTORY,
                "requiresSecondConfirm": True,
                "params": {},
                "targets": targets,
            }
        )
    return result


def prepare(service, body, *, held=False):
    if service.scope != "workspace":
        raise ActionError(
            409, "studio.blocked", "Idea creation requires serving a Workspace"
        )
    project = service._project(body.get("project"))
    pid = project.manifest.id
    action = body["actionId"]
    if not held and service.runner.active_job(pid):
        raise ActionError(409, "studio.busy", "This Project already has a running job")
    before = metadata(service.root, project)
    if not any(s.subject_kind == "factor" for s in list_studies(project)):
        raise ActionError(409, "studio.blocked", "A Factor Project is required")
    _params_object(body.get("params"), set())
    archived = action == ARCHIVE
    if archived == bool(before.get("archived")):
        raise ActionError(409, "studio.stale-preview", "Inputs changed; preview again")
    after = {**before, "archived": archived}
    path = metadata_path(service.root, project)
    digest = service.command_hash(
        action,
        pid,
        [],
        json.dumps(
            [str(path), before, after, service._fingerprint(project)], sort_keys=True
        ),
    )
    preview = {
        "actionId": action,
        "project": pid,
        "params": {},
        "commandHash": digest,
        "argv": None,
        "display": action + " " + pid,
        "writes": str(path.relative_to(service.root)),
        "trial": None,
        "requiresSecondConfirm": True,
        "confirmationText": pid,
    }
    return preview, path, after


def launch(service, body):
    pid = service._project(body.get("project")).manifest.id
    with service.runner.hold(pid):
        preview, path, after = prepare(service, body, held=True)
        if body.get("confirm") is not True:
            raise ActionError(400, "studio.confirm-required", "confirm must be true")
        if body.get("commandHash") != preview["commandHash"]:
            raise ActionError(
                409, "studio.stale-preview", "Inputs changed; preview again"
            )
        if body.get("secondConfirm") is not True or body.get("confirmationText") != pid:
            raise ActionError(
                400, "studio.second-confirm-required", "Type the Project id to confirm"
            )
        path.parent.mkdir(exist_ok=True, parents=True)
        service.audit.append(
            {
                "event": "project-metadata-write",
                "project": pid,
                "actionId": body["actionId"],
                "commandHash": preview["commandHash"],
            },
            fsync=True,
        )
        service._atomic_write(
            path, (json.dumps(after, ensure_ascii=False) + "\n").encode()
        )
        return {"actionId": body["actionId"], "project": pid, **after}
