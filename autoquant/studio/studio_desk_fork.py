"""Studio transport for a read-only desk-fork plan and its confirmed worker."""

from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
from shlex import join
import sys

from autoquant.factor.factor_lineage import load_factor_lineage
from autoquant.evidence.holdouts import has_holdout_binding
from autoquant.desk.research_program import RESEARCH_PROGRAM_MANIFEST
from autoquant.studio.studio_actions import (
    FORK_ID,
    SESSION_ID,
    ActionError,
    _params_object,
    validate_session_param,
)
from autoquant.studio.studio_ideas import safe_path
from autoquant.studio.studio_strategy import (
    CONVERT_STAGES,
    CONVERT_TIMEOUT_SECONDS,
    MANDATE_DIR,
    NEW_ID,
    public_parent_desk,
)
from autoquant.core.templates import PORTFOLIO_STUDY_ID
from autoquant.core.workspace import AutoQuantValidationError

WRITES = (
    "Creates a new desk from the verified Portfolio Session leader, the original "
    "Factor ancestry and the caller's mandate. Creates no Session or Run. The "
    "first baseline is a separate, family-gated action."
)


def catalog_target(project, sessions, active):
    """Discover candidate Sessions; only action preview verifies the complete plan."""
    if not (project.root_dir / RESEARCH_PROGRAM_MANIFEST).is_file():
        return None
    reason = None
    if active:
        reason = "The parent desk has an active job"
    elif has_holdout_binding(project):
        reason = "A frozen holdout desk cannot be forked"
    else:
        try:
            if load_factor_lineage(project) is None:
                reason = "The parent desk has no recorded Factor ancestry"
        except AutoQuantValidationError:
            reason = "The parent desk's Factor lineage is invalid"
    entries = []
    for session in sessions:
        if session.study_id == PORTFOLIO_STUDY_ID:
            blocked = reason
            if session.leader_run_id == session.baseline_run_id:
                blocked = blocked or "The Portfolio Session has no kept candidate"
            entries.append(
                {"session": session.id, "available": not blocked, "blockedBy": blocked}
            )
    available = any(entry["available"] for entry in entries)
    return {
        "project": project.manifest.id,
        "activeJob": active,
        "sessions": entries,
        "available": available,
        "blockedBy": None
        if available
        else (reason or "No Portfolio Session with a kept candidate"),
    }


def catalog_entry(targets):
    return {
        "id": FORK_ID,
        "label": "Fork strategy from Portfolio leader",
        "command": "aq project fork-desk",
        "classification": "writes-working-file",
        "writes": WRITES,
        "requiresSecondConfirm": True,
        "timeoutSeconds": CONVERT_TIMEOUT_SECONDS,
        "params": {
            "session": {"type": "string", "pattern": SESSION_ID.pattern},
            "newProject": {"type": "string", "pattern": NEW_ID.pattern},
            "mandate": {"type": "object", "kind": "autoquant-strategy-mandate"},
        },
        "targets": targets,
    }


def prepare(service, body):
    from autoquant.desk.desk_fork import plan_desk_fork

    if service.scope != "workspace":
        raise ActionError(409, "studio.blocked", "Forking a desk requires a Workspace")
    parent_id = service._project(body.get("project")).manifest.id
    params = _params_object(body.get("params"), {"session", "newProject", "mandate"})
    session = validate_session_param(params)
    new_id = params.get("newProject")
    if not isinstance(new_id, str) or not NEW_ID.fullmatch(new_id):
        raise ActionError(422, "validation.failed", "Invalid newProject id")
    if service.runner.active_job(parent_id) or service.runner.active_job(new_id):
        raise ActionError(409, "studio.busy", "The parent or target has an active job")
    mandate = params.get("mandate")
    if not isinstance(mandate, dict):
        raise ActionError(422, "validation.failed", "mandate must be an object")
    raw = (json.dumps(mandate, sort_keys=True, indent=2) + "\n").encode("utf-8")
    digest = hashlib.sha256(raw).hexdigest()
    relative = f"{MANDATE_DIR}/forks/{new_id}.json"
    path = safe_path(service, relative)
    if path.exists():
        raise ActionError(409, "studio.blocked", "The fork mandate path is occupied")
    try:
        prepared, fingerprint = plan_desk_fork(
            service.root, parent_id, new_id, session, mandate, digest
        )
    except AutoQuantValidationError as error:
        raise ActionError(409, "studio.blocked", str(error), error.issues) from error
    argv = [
        sys.executable,
        "-m",
        "autoquant",
        "project",
        "fork-desk",
        str(service.root),
        parent_id,
        new_id,
        "--session",
        session,
        "--mandate",
        str(path),
        "--expected-fingerprint",
        fingerprint,
        "--json",
    ]
    lineage = prepared.factor_seed.lineage
    inherited = lineage["trials"]["inheritedSourceTrials"]
    preview = {
        "actionId": FORK_ID,
        "project": parent_id,
        "params": params,
        "argv": argv,
        "display": join(argv),
        "commandHash": service.command_hash(FORK_ID, parent_id, argv, fingerprint),
        "writes": WRITES,
        "requiresSecondConfirm": True,
        "timeoutSeconds": CONVERT_TIMEOUT_SECONDS,
        "trial": {
            "inheritedSourceTrials": inherited,
            "notice": f"The child continues {inherited} counted trials. Forking runs no trial.",
        },
        "mandate": mandate,
        "mandateSha256": digest,
        "request": prepared.request,
        "parentDesk": public_parent_desk(lineage),
        "fork": {
            "newProject": new_id,
            "sourceProjectId": lineage["source"]["projectId"],
            "sourceRunId": lineage["source"]["anchorRun"]["id"],
            "fingerprint": fingerprint,
        },
    }
    return preview, relative, raw


@contextmanager
def _mandate_input(service, relative, raw):
    # Entered only after job admission, under the child's lease. Do not replace
    # an existing file, even if another writer appeared since the last preview.
    path = safe_path(service, relative)
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = path.open("xb")
    try:
        with handle:
            handle.write(raw)
        yield
    finally:
        path.unlink(missing_ok=True)


def launch(service, body):
    preview, relative, raw = prepare(service, body)
    if body.get("confirm") is not True:
        raise ActionError(400, "studio.confirm-required", "confirm must be true")
    if body.get("commandHash") != preview["commandHash"]:
        raise ActionError(
            409, "studio.stale-preview", "Fork inputs changed; preview again"
        )
    if body.get("secondConfirm") is not True:
        raise ActionError(
            400, "studio.second-confirm-required", "Confirm creating the child desk"
        )
    new_id = preview["fork"]["newProject"]
    job = service.runner.create(
        action_id=FORK_ID,
        project=new_id,
        argv=preview["argv"],
        display=preview["display"],
        command_hash=preview["commandHash"],
        timeout=preview["timeoutSeconds"],
        cwd=str(service.root),
        stages=CONVERT_STAGES,
        audit_fields={
            "fork": {
                **preview["fork"],
                "parentDesk": preview["parentDesk"],
                "mandateSha256": preview["mandateSha256"],
                "inheritedSourceTrials": preview["trial"]["inheritedSourceTrials"],
            },
        },
        inputs=_mandate_input(service, relative, raw),
    )
    return {
        "jobId": job.id,
        "status": job.status,
        "commandHash": preview["commandHash"],
        "project": new_id,
    }
