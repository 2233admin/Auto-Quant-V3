"""Read-only Studio route for the source change one Experiment judged.

``GET /api/v1/experiment-sources?project=&session=&experiment=`` reads the
verified Experiment that ``aq experiment show`` prints and returns, for every
file its change record lists, the text the leader Run and the candidate Run
froze under ``sources/``. Studio draws the line diff from the two texts; this
route judges nothing, writes nothing and reads no file outside the two Runs.
"""

from __future__ import annotations

from typing import Any
from urllib.parse import parse_qs, urlsplit

from .runs import RunContext, load_run, run_read_memo
from .sessions import _run_source_hashes, load_experiment, load_session
from .studies import hash_bytes
from .studio_charts import resolve_studio_project
from .workspace import AutoQuantValidationError, ValidationIssue, confined_path

EXPERIMENT_SOURCES_PATH = "/api/v1/experiment-sources"
EXPERIMENT_SOURCES_KIND = "autoquant-experiment-sources"
MAX_SIDE_BYTES = 256 * 1024
MAX_TOTAL_BYTES = 1024 * 1024
_SAFE = ("/", "\\", "..")


def _one(query: dict[str, list[str]], key: str) -> str:
    values = query.get(key) or []
    if len(values) != 1 or not values[0]:
        raise AutoQuantValidationError(
            [
                ValidationIssue(
                    key, "experiment-sources.query", f"Exactly one {key} is required"
                )
            ]
        )
    return values[0]


def _inconsistent(run: RunContext, relative: str) -> AutoQuantValidationError:
    return AutoQuantValidationError(
        [
            ValidationIssue(
                f"{run.root_dir}/sources/{relative}",
                "experiment.source",
                "Run source differs from the Experiment change record",
            )
        ]
    )


def _side(
    run: RunContext,
    hashes: dict[str, str],
    relative: str,
    expected: str | None,
    remaining: int,
) -> tuple[str | None, int, str | None]:
    """(text, bytes, withheld reason) of one frozen Run source, never read past the limits."""

    if expected is None:
        return None, 0, None
    if hashes.get(relative) != expected:
        raise _inconsistent(run, relative)
    # Resolved inside the Run: a junction is no symlink to Path.is_symlink() yet can point outside.
    path = confined_path(
        run.root_dir, f"sources/{relative}", f"{run.root_dir}/sources/{relative}"
    )
    size = path.stat().st_size
    if size > MAX_SIDE_BYTES:
        return None, size, "too-large"
    if size > remaining:
        return None, size, "over-budget"
    raw = path.read_bytes()
    if hash_bytes(raw) != expected:
        raise _inconsistent(run, relative)
    try:
        return raw.decode("utf-8"), len(raw), None
    except UnicodeDecodeError:
        return None, len(raw), "not-utf8"


def experiment_sources_payload(directory, project_id, query) -> dict[str, Any]:
    # One request verifies each Run it touches once (Session baseline, leader, candidate).
    with run_read_memo():
        return _experiment_sources(directory, project_id, query)


def _experiment_sources(directory, project_id, query) -> dict[str, Any]:
    project = resolve_studio_project(directory, _one(query, "project"), project_id)
    session = load_session(project, _one(query, "session"))
    experiment = load_experiment(project, session, _one(query, "experiment"))
    result = experiment.result
    pointers = (result["leader"], result["candidate"])
    leader, candidate = (load_run(project, item["runId"]) for item in pointers)
    for run, pointer in zip((leader, candidate), pointers):
        if run.result["subject"]["sourceHash"] != pointer["sourceHash"]:
            raise AutoQuantValidationError(
                [
                    ValidationIssue(
                        str(run.root_dir),
                        "experiment.run",
                        "Run source differs from the Experiment",
                    )
                ]
            )
    before_hashes = _run_source_hashes(leader)
    after_hashes = _run_source_hashes(candidate)
    remaining = MAX_TOTAL_BYTES
    files: list[dict[str, Any]] = []
    for change in experiment.changes:
        relative = change["path"]
        before, before_bytes, before_withheld = _side(
            leader, before_hashes, relative, change["beforeHash"], remaining
        )
        after, after_bytes, after_withheld = _side(
            candidate,
            after_hashes,
            relative,
            change["afterHash"],
            remaining - (before_bytes if before is not None else 0),
        )
        withheld = before_withheld or after_withheld
        if withheld is None:
            remaining -= before_bytes + after_bytes
        files.append(
            {
                "path": relative,
                "kind": change["kind"],
                "before": None if withheld else before,
                "after": None if withheld else after,
                "beforeBytes": before_bytes,
                "afterBytes": after_bytes,
                "withheld": withheld,
            }
        )
    baseline = session.manifest["baseline"]["runId"]
    return {
        "schemaVersion": 1,
        "kind": EXPERIMENT_SOURCES_KIND,
        "projectId": project.manifest.id,
        "sessionId": session.manifest["id"],
        "experimentId": result["id"],
        "sequence": result["sequence"],
        "verdict": result["verdict"],
        "base": {
            "runId": result["leader"]["runId"],
            "sourceHash": result["leader"]["sourceHash"],
            "role": "baseline" if result["leader"]["runId"] == baseline else "kept",
        },
        "candidate": {
            "runId": result["candidate"]["runId"],
            "sourceHash": result["candidate"]["sourceHash"],
        },
        "files": files,
        "limits": {"sideBytes": MAX_SIDE_BYTES, "totalBytes": MAX_TOTAL_BYTES},
    }


def serve_versions(
    handler: Any, path: str, directory, project_id: str | None, head_only: bool
) -> bool:
    if path != EXPERIMENT_SOURCES_PATH:
        return False
    query = parse_qs(urlsplit(handler.path).query)
    requested = (query.get("project") or [None])[0]
    scope = (
        requested
        if requested and not any(token in requested for token in _SAFE)
        else None
    )
    key = (path, *(_one(query, name) for name in ("project", "session", "experiment")))
    handler._cached(
        key,
        scope,
        lambda: experiment_sources_payload(directory, project_id, query),
        head_only,
    )
    return True
