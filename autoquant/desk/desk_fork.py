"""Transactional desk creation from a verified Portfolio Session leader."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import replace
from datetime import datetime, timezone

from autoquant.desk.desk_fork_leader import read_fork_leader
from autoquant.factor.factor_conversion import (
    CALLER_FIELDS,
    FactorSeed,
    TARGET_TEMPLATE,
    load_strategy_mandate,
    prepare_desk_intake,
    refusal,
)
from autoquant.factor.factor_lineage import FORK_COUNT, load_factor_lineage
from autoquant.evidence.holdouts import HOLDOUT_DIRECTORY
from autoquant.data.intake import load_project_intake
from autoquant.data.market_data_identity import snapshot_market_identity
from autoquant.core.runs import list_runs, load_run, run_read_memo
from autoquant.core.studies import hash_bytes, hash_json
from autoquant.desk.trial_families import load_ledger
from autoquant.core.workspace import (
    PROJECT_ID,
    AutoQuantValidationError,
    ValidationIssue,
    confined_path,
    create_project,
    load_project,
    load_workspace,
)


def _refuse(code, message):
    return AutoQuantValidationError([ValidationIssue("fork", code, message)])


def _project_path(workspace, project_id):
    if not isinstance(project_id, str) or not PROJECT_ID.fullmatch(project_id):
        raise _refuse("fork.parent", "Expected a Project id")
    return confined_path(workspace.projects_dir, project_id, "fork/project")


def _ancestry_ledger(workspace, parent, prior):
    # Keep the original cutoff, not today's source Factor or its latest Run.
    source = prior["source"]
    keys = {
        (source["projectId"], r["studyId"], r["sourceHash"])
        for r in source["factorRuns"]
    }
    if prior["schemaVersion"] == 2:
        keys.update(map(tuple, prior["trials"]["ledger"]))
    pid = parent.manifest.id
    # Durable registrations survive removal of an old Study/Run. Include live
    # trials as well: a standalone Python caller need not have run CLI registration.
    for family in load_ledger(workspace.root_dir).values():
        keys.update(
            (pid, t["studyId"], t["sourceHash"])
            for t in family["trials"]
            if t["projectId"] == pid
        )
    for summary in list_runs(parent):
        run = load_run(parent, summary.id)
        if run.result["subject"]["sourcePaths"]:
            keys.add((pid, summary.study_id, run.result["subject"]["sourceHash"]))
    return sorted(map(list, keys))


def _parent_intake(workspace, parent_id):
    parent = load_project(_project_path(workspace, parent_id), expected_id=parent_id)
    holdout = parent.root_dir / HOLDOUT_DIRECTORY
    if holdout.exists() or holdout.is_symlink():
        raise _refuse(
            "fork.parent", "Frozen holdout Projects cannot seed an editable desk"
        )
    intake = load_project_intake(parent)
    if intake is None or intake["manifest"]["template"] != TARGET_TEMPLATE:
        raise _refuse("fork.parent", "A request-bound research desk is required")
    return parent, intake


@run_read_memo()
def plan_desk_fork(
    workspace_dir, parent_id, new_id, session_id, mandate, mandate_sha256
):
    """Read and bind both ancestries; do not create a Project, job or trial."""
    workspace = load_workspace(workspace_dir)
    parent, intake = _parent_intake(workspace, parent_id)
    return _plan(workspace, parent, intake, new_id, session_id, mandate, mandate_sha256)


def _plan(workspace, parent, intake, new_id, session_id, mandate, mandate_sha256):
    parent_id = parent.manifest.id
    if _project_path(workspace, new_id).exists():
        raise refusal("conversion.target-exists")
    _, leader, files = read_fork_leader(parent, session_id)
    loaded = load_factor_lineage(parent)
    if not loaded:
        raise _refuse(
            "fork.parent", "The parent desk has no recorded source Factor ancestry"
        )
    prior, lineage_hash = loaded
    snapshot = intake["dataset"]
    identity = snapshot_market_identity(snapshot)
    if (
        leader.result["dataset"]["hash"] != intake["manifest"]["datasetHash"]
        or prior["marketData"].get("targetMarketIdentity") != identity
        or prior["marketData"].get("targetSnapshotHash")
        != intake["manifest"]["datasetSnapshotHash"]
    ):
        raise refusal(
            "conversion.data-mismatch",
            "Parent leader must bind the parent's exact intake snapshot.",
        )
    try:
        source = prior["source"]
        origin = load_project(
            _project_path(workspace, source["projectId"]),
            expected_id=source["projectId"],
        )
        anchor = source["anchorRun"]
        source_run = load_run(origin, anchor["id"])
        if (
            source_run.manifest["resultHash"] != anchor["resultHash"]
            or source_run.result["study"]["id"] != anchor["studyId"]
        ):
            raise _refuse("fork.parent", "Original Factor anchor no longer verifies")
        ledger = _ancestry_ledger(workspace, parent, prior)
    except (KeyError, TypeError) as error:
        raise _refuse("fork.parent", "Parent has incomplete Factor ancestry") from error
    prepared = prepare_desk_intake(
        workspace.root_dir, parent, intake["request"], snapshot, mandate
    )
    source_hash = leader.result["subject"]["sourceHash"]
    parent_ref = {
        "projectId": parent_id,
        "studyId": leader.result["study"]["id"],
        "sessionId": session_id,
        "leaderRunId": leader.result["id"],
        "sourceHash": source_hash,
        "resultHash": leader.manifest["resultHash"],
        "lineageHash": lineage_hash,
    }
    lineage = deepcopy(prior)
    lineage.update(
        {
            "schemaVersion": 2,
            "parentDesk": parent_ref,
            "candidate": {
                "paths": sorted(files),
                "fileHashes": {k: hash_bytes(v) for k, v in files.items()},
                "sourceHash": source_hash,
            },
            "mandate": {
                "sha256": mandate_sha256,
                "callerProvidedFields": list(CALLER_FIELDS),
                "defaultsApplied": [],
            },
        }
    )
    lineage["marketData"].update(
        {
            "packagePath": str(prepared.package_path),
            "sourceSnapshotHash": intake["manifest"]["datasetSnapshotHash"],
        }
    )
    lineage["trials"].update(
        {
            "ledger": ledger,
            "countAssumption": FORK_COUNT,
            "inheritedSourceTrials": len(ledger),
        }
    )
    fingerprint = hash_json(
        {
            "target": new_id,
            "parentDesk": parent_ref,
            "anchor": anchor,
            "request": prepared.request,
            "market": identity,
            "mandate": mandate_sha256,
            "ledger": ledger,
        }
    )
    lineage["createdAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    brief = (
        f"## Desk fork provenance\n\nSource Factor: `{source['projectId']}`, Run `{anchor['id']}`. "
        f"Seed: `{parent_id}`, Portfolio Session `{session_id}`, leader `{leader.result['id']}` "
        f"(`{source_hash}`). The new mandate inherits {len(ledger)} distinct ancestry trials; "
        "no prior verdict or admission transfers.\n"
    )
    seed = FactorSeed(
        files,
        source_hash,
        identity,
        intake["manifest"]["datasetSnapshotHash"],
        lineage,
        brief,
    )
    return replace(prepared, factor_seed=seed), fingerprint


@run_read_memo()
def plan_desk_fork_file(workspace_dir, parent_id, new_id, session_id, mandate_path):
    """Bind the actual mandate file bytes for both CLI preview and execution."""
    workspace = load_workspace(workspace_dir)
    parent, intake = _parent_intake(workspace, parent_id)
    mandate, digest = load_strategy_mandate(mandate_path, intake["request"])
    return _plan(workspace, parent, intake, new_id, session_id, mandate, digest)


def fork_desk(
    workspace_dir, parent_id, new_id, session_id, mandate_path, expected_fingerprint
):
    """Rebuild the exact preview in the worker before atomic Project creation."""
    prepared, current = plan_desk_fork_file(
        workspace_dir, parent_id, new_id, session_id, mandate_path
    )
    if current != expected_fingerprint:
        raise _refuse(
            "fork.stale-preview",
            "Confirmed parent, mandate, market data or ancestry changed; preview again",
        )
    project = create_project(
        workspace_dir,
        new_id,
        name=prepared.request["title"],
        description=prepared.request["question"],
        template=TARGET_TEMPLATE,
        template_intake=prepared,
    )
    return project, load_factor_lineage(project)[0]
