"""Read-only comparison of published selection and test ranges across Studies."""

from datetime import datetime, time, timezone
from heapq import nlargest
import json
from pathlib import Path
from autoquant.core.observation_inputs import observe_runs


SCAN_LIMIT = 200


def _instant(value, *, end=False):
    instant = datetime.fromisoformat(value)
    if len(value) == 10 and end:
        instant = datetime.combine(instant.date(), time.max)
    return instant if instant.tzinfo else instant.replace(tzinfo=timezone.utc)


def _split_ranges(result):
    protocol = result["metrics"].get("split_protocol")
    if not isinstance(protocol, dict) or not isinstance(protocol.get("splits"), dict):
        return None
    try:
        splits = protocol["splits"]
        ranges = {
            name: (
                _instant(splits[name]["start"]),
                _instant(splits[name]["end"], end=True),
            )
            for name in ("train", "validation", "test")
        }
    except (KeyError, TypeError, ValueError):
        return None
    return ranges if all(start <= end for start, end in ranges.values()) else None


def _selection_intersects(selection, test):
    start, end = test["test"]
    return any(
        selection[name][0] <= end and start <= selection[name][1]
        for name in ("train", "validation")
    )


def _earlier_manifests(projects, before, manifest_name):
    # list_runs verifies the entire artifact tree of every Run. Rank terminal
    # manifest headers first; only shortlisted results may supply evidence.
    for project_id, project in projects.items():
        observe_runs(project)
        runs_dir = project.root_dir / project.manifest.directories["runs"]
        for entry in runs_dir.iterdir():
            if (
                not entry.name.startswith("run-")
                or entry.is_symlink()
                or not entry.is_dir()
            ):
                continue
            manifest = entry / manifest_name
            if manifest.is_symlink() or not manifest.is_file():
                continue
            started = _instant(
                json.loads(manifest.read_text(encoding="utf-8"))["startedAt"]
            )
            if started < before:
                yield started, project_id, entry.name


def _record_peer(groups, peer, current, assets):
    other = _split_ranges(peer)
    if other is None:
        return
    peer_assets = set(peer["dataset"]["universe"])
    shared = len(assets & peer_assets)
    if not shared:
        return
    key = peer["project"]["id"], peer["study"]["id"]
    if key not in groups:
        groups[key] = {
            "projectId": key[0],
            "studyId": key[1],
            "window": peer["dataset"]["time_range"],
            "sharedAssetCount": shared,
            "totalAssetCount": len(peer_assets),
            "selectionOverlapsEarlierTest": False,
            "testOverlapsEarlierSelection": False,
        }
    entry = groups[key]
    entry["selectionOverlapsEarlierTest"] |= _selection_intersects(current, other)
    entry["testOverlapsEarlierSelection"] |= _selection_intersects(other, current)


def _family_labels(groups, key, projects, root):
    from autoquant.desk.trial_families import _declared, load_ledger, study_fingerprint

    ledger = load_ledger(root)

    def family_id(project_id, study_id):
        declared = _declared(ledger, project_id, study_id)
        if declared and declared["declaration"] == "same-family":
            return declared["familyId"]
        fingerprint = study_fingerprint(projects[project_id], study_id)
        return fingerprint["familyId"] if fingerprint else None

    current_family = family_id(*key)
    for peer_key, entry in groups.items():
        family = family_id(*peer_key)
        entry["familyId"] = family
        entry["sameFamily"] = (
            current_family == family if current_family and family else None
        )


def split_overlap(run, workspace_root):
    """Inspect at most the newest 200 earlier Run results in this Workspace."""
    from autoquant.evidence.run_compare import run_lane
    from autoquant.core.runs import RUN_MANIFEST, load_run
    from autoquant.desk.trial_families import WORKSPACE_MANIFEST
    from autoquant.core.workspace import (
        AutoQuantValidationError,
        list_workspace_projects,
        load_project,
    )

    unavailable = {"status": "unavailable"}
    if (
        workspace_root is None
        or not (Path(workspace_root) / WORKSPACE_MANIFEST).is_file()
    ):
        return unavailable
    result = run.result
    current = _split_ranges(result)
    if run_lane(result)[0] != "factor" or current is None:
        return unavailable
    root = Path(workspace_root)
    key = result["project"]["id"], result["study"]["id"]
    before = _instant(result["startedAt"])
    assets = set(result["dataset"]["universe"])
    try:
        projects = {p.id: load_project(p.path) for p in list_workspace_projects(root)}
        owner = projects.get(key[0])
        if (
            owner is None
            or run.root_dir
            != owner.root_dir / owner.manifest.directories["runs"] / result["id"]
        ):
            return unavailable
        newest = nlargest(
            SCAN_LIMIT + 1, _earlier_manifests(projects, before, RUN_MANIFEST)
        )
        groups = {}
        for started, project_id, run_id in newest[:SCAN_LIMIT]:
            peer = load_run(projects[project_id], run_id).result
            if (
                started != _instant(peer["startedAt"])
                or project_id != peer["project"]["id"]
            ):
                return unavailable
            peer_key = project_id, peer["study"]["id"]
            if peer_key == key or run_lane(peer)[0] != "factor":
                continue
            _record_peer(groups, peer, current, assets)
        if groups:
            _family_labels(groups, key, projects, root)
    except (AutoQuantValidationError, OSError, ValueError, KeyError, TypeError):
        # An unreadable inventory cannot establish an empty overlap report.
        return unavailable
    return {
        "status": "available",
        "entries": list(groups.values()),
        "scanLimit": SCAN_LIMIT,
        "scannedRuns": min(SCAN_LIMIT, len(newest)),
        "truncated": len(newest) > SCAN_LIMIT,
        "assetMatching": "exact-symbol-string",
        "scope": "this-workspace-only",
        "authority": "diagnostic-only",
    }
