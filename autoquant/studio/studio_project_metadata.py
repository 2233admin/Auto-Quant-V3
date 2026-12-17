"""Workspace-owned presentation state; never part of a research identity."""

import json
import re
from datetime import datetime
from types import SimpleNamespace

from autoquant.evidence.run_compare import LANES
from autoquant.studio.studio_actions import ActionError, _now, _params_object, _sha256
from autoquant.studio.studio_ideas import safe_path, text_param
from autoquant.core.studies import list_studies

ARCHIVE = "project.archive"
RESTORE = "project.restore"
EDIT = "project.describe"
ACTIONS = {ARCHIVE, RESTORE, EDIT}
DIRECTORY = ".autoquant/studio-projects"
_UTC_TIMESTAMP = re.compile(
    r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)", re.ASCII
)


def metadata_path(root, project):
    # An override can redirect discovery to another directory with the same ids.
    namespace = _sha256(str(project.root_dir.parent.resolve()).encode())[:24]
    return safe_path(
        SimpleNamespace(root=root),
        f"{DIRECTORY}/{namespace}/{project.manifest.id}.json",
    )


def metadata(root, project):
    """Read optional presentation state; never let it hide a verified Project."""
    try:
        path = metadata_path(root, project)
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or data.keys() - {
            "archived",
            "archivedAt",
            "name",
            "description",
        }:
            raise ValueError
        if "archived" in data and type(data["archived"]) is not bool:
            raise ValueError
        if "archivedAt" in data:
            stamp = data["archivedAt"]
            if (
                data.get("archived") is not True
                or not isinstance(stamp, str)
                or not _UTC_TIMESTAMP.fullmatch(stamp)
            ):
                raise ValueError
            datetime.fromisoformat(stamp)  # Reject impossible dates and times.
        for key, minimum, maximum in (("name", 1, 120), ("description", 0, 500)):
            if key in data:
                text_param(data[key], key, minimum, maximum).encode("utf-8")
        return data, None
    except FileNotFoundError:
        return {}, None
    except (OSError, ValueError, RecursionError, ActionError):
        pid = project.manifest.id
        return {}, {
            "category": f"project-metadata:{pid}",
            "code": "studio.invalid-project-metadata",
            "path": pid,
            "message": "Invalid Project display metadata",
        }


def archived_summary(project, display):
    """List an archive from its Project manifest and Workspace display state."""
    return {
        "id": project.manifest.id,
        "name": display.get("name", project.manifest.name),
        "kind": project.manifest.kind,
        "archivedAt": display.get("archivedAt"),
    }


def _factor_project(project):
    # A Portfolio Lab edits Factor source but evaluates a Portfolio objective.
    return any(
        LANES.get(s.primary_metric, (s.subject_kind, None))[0] == "factor"
        for s in list_studies(project)
    )


def catalog(service, projects):
    if service.scope != "workspace":
        return []
    result = []
    states = {pid: metadata(service.root, p) for pid, p in projects.items()}
    for action in sorted(ACTIONS):
        targets = [
            {"project": pid, "available": not service.runner.active_job(pid)}
            for pid, p in projects.items()
            if (
                action == EDIT
                or (
                    (
                        bool(states[pid][0].get("archived")) == (action == RESTORE)
                        or (action == RESTORE and states[pid][1] is not None)
                    )
                    and _factor_project(p)
                )
            )
        ]
        result.append(
            {
                "id": action,
                "label": action,
                "command": None,
                "classification": "writes-working-file",
                "writes": DIRECTORY,
                "requiresSecondConfirm": action != EDIT,
                "params": {
                    "name": {"type": "string"},
                    "description": {"type": "string"},
                }
                if action == EDIT
                else {},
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
    before, diagnostic = metadata(service.root, project)
    if action == EDIT:
        params = _params_object(body.get("params"), {"name", "description"})
        after = {
            **before,
            "name": text_param(params.get("name"), "name", maximum=120),
            "description": text_param(
                params.get("description"), "description", minimum=0
            ),
        }
    else:
        if not _factor_project(project):
            raise ActionError(409, "studio.blocked", "A Factor Project is required")
        params = _params_object(body.get("params"), set())
        archived = action == ARCHIVE
        if diagnostic is None and archived == bool(before.get("archived")):
            raise ActionError(
                409, "studio.stale-preview", "Inputs changed; preview again"
            )
        after = {**before, "archived": archived}
        if action == RESTORE:
            after.pop("archivedAt", None)
    path = metadata_path(service.root, project)
    digest = service.command_hash(
        action,
        pid,
        [],
        json.dumps(
            [str(path), before, diagnostic, after, service._fingerprint(project)],
            sort_keys=True,
        ),
    )
    preview = {
        "actionId": action,
        "project": pid,
        "params": params,
        "commandHash": digest,
        "argv": None,
        "display": action + " " + pid,
        "writes": str(path.relative_to(service.root)),
        "trial": None,
        "requiresSecondConfirm": action != EDIT,
    }
    if action != EDIT:
        preview["confirmation"] = {"kind": "typed", "expected": pid}
        preview["confirmationText"] = pid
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
        if preview["requiresSecondConfirm"] and (
            body.get("secondConfirm") is not True or body.get("confirmationText") != pid
        ):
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
        if body["actionId"] == ARCHIVE:
            # The commit time is a fact about this write, not a preview input.
            after["archivedAt"] = _now()
        service._atomic_write(
            path, (json.dumps(after, ensure_ascii=False) + "\n").encode()
        )
        return {"actionId": body["actionId"], "project": pid, **after}
