"""Read-only Studio views of frozen candidate sources for one Run or Experiment."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any
from urllib.parse import parse_qs, urlsplit

from autoquant.core.runs import RunContext, load_run, run_read_memo
from autoquant.core.sessions import _run_source_hashes, load_experiment, load_session
from autoquant.core.studies import RUN_ID, hash_bytes, hash_json
from autoquant.studio.studio_charts import resolve_studio_project
from autoquant.core.workspace import (
    PROJECT_ID,
    AutoQuantValidationError,
    ValidationIssue,
    confined_path,
)

EXPERIMENT_SOURCES_PATH = "/api/v1/experiment-sources"
EXPERIMENT_SOURCES_KIND = "autoquant-experiment-sources"
RUN_SOURCES_PATH = "/api/v1/run-sources"
MAX_SIDE_BYTES = 256 * 1024
MAX_TOTAL_BYTES = 1024 * 1024
_SAFE = ("/", "\\", "..")


def _one(
    query: dict[str, list[str]], key: str, code: str = "experiment-sources.query"
) -> str:
    values = query.get(key) or []
    if len(values) != 1 or not values[0]:
        raise AutoQuantValidationError(
            [ValidationIssue(key, code, f"Exactly one {key} is required")]
        )
    return values[0]


def _inconsistent(
    run: RunContext, relative: str, code: str
) -> AutoQuantValidationError:
    return AutoQuantValidationError(
        [
            ValidationIssue(
                f"{run.root_dir}/sources/{relative}",
                code,
                "Frozen Run source differs from its recorded hash",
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
        raise _inconsistent(run, relative, "experiment.source")
    return _source_text(run, relative, expected, remaining, "experiment.source")


def _source_text(
    run: RunContext, relative: str, expected: str, remaining: int, mismatch_code: str
) -> tuple[str | None, int, str | None]:
    # Resolved inside the Run: a junction is no symlink to Path.is_symlink() yet can point outside.
    path = confined_path(
        run.root_dir, f"sources/{relative}", f"{run.root_dir}/sources/{relative}"
    )
    if path != run.root_dir / "sources" / relative:
        raise AutoQuantValidationError(
            [ValidationIssue(relative, "path.symlink", "Run source traverses a link")]
        )
    size = path.stat().st_size
    if size > MAX_SIDE_BYTES:
        return None, size, "too-large"
    if size > remaining:
        return None, size, "over-budget"
    with path.open("rb") as stream:
        raw = stream.read(size + 1)
    if len(raw) != size or hash_bytes(raw) != expected:
        raise _inconsistent(run, relative, mismatch_code)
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


def run_sources_payload(directory, project_id, query) -> dict[str, Any]:
    requested = _one(query, "project", "run-sources.query")
    run_id = _one(query, "run", "run-sources.query")
    if (
        not PROJECT_ID.fullmatch(requested)
        or not RUN_ID.fullmatch(run_id)
        or ".." in run_id
    ):
        raise AutoQuantValidationError(
            [ValidationIssue("query", "run-sources.query", "Invalid Project or Run id")]
        )
    project = resolve_studio_project(directory, requested, project_id)
    with run_read_memo():
        run = load_run(project, run_id)
    if run.result["project"]["id"] != requested:
        raise AutoQuantValidationError(
            [
                ValidationIssue(
                    run_id, "run.project", "Run belongs to a different Project"
                )
            ]
        )
    # load_run verified every file (even those too large to present). Bind just
    # the candidate inventory to RunResult; never walk the live Project or inputs/.
    hashes = {
        path.removeprefix("sources/"): digest
        for path, digest in run.manifest["files"].items()
        if path.startswith("sources/")
    }
    paths = sorted(hashes)
    subject = run.result["subject"]
    if paths != subject["sourcePaths"] or hash_json(hashes) != subject["sourceHash"]:
        raise AutoQuantValidationError(
            [
                ValidationIssue(
                    run_id, "run.source-hash", "Run source inventory is inconsistent"
                )
            ]
        )
    remaining = MAX_TOTAL_BYTES
    files = []
    for path in paths:
        digest = hashes[path]
        text, size, reason = _source_text(
            run, path, digest, remaining, "run.source-hash"
        )
        row = {"path": path, "sha256": digest, "size": size, "text": text}
        if reason:
            row["withheld"] = reason
        else:
            remaining -= size
        files.append(row)
    return {
        "schemaVersion": 1,
        "kind": "autoquant-run-sources",
        "project": project.manifest.id,
        "run": run.result["id"],
        "files": files,
    }


def _serve_run_sources(handler, directory, project_id, head_only):
    from autoquant.studio.studio_actions import ActionError, failure

    query = parse_qs(urlsplit(handler.path).query, keep_blank_values=True)
    try:
        payload = run_sources_payload(directory, project_id, query)
        status = HTTPStatus.OK
    except (AutoQuantValidationError, OSError, UnicodeError) as error:
        codes = (
            {issue.code for issue in error.issues}
            if isinstance(error, AutoQuantValidationError)
            else set()
        )
        if "run-sources.query" in codes:
            raise  # Standard Studio 422 validation envelope.
        if codes & {"project.unknown", "workspace.project-missing", "run.missing"}:
            status = HTTPStatus.NOT_FOUND
            code, message = "run-sources.not-found", "Unknown Project or Run"
        else:
            status = HTTPStatus.CONFLICT
            code, message = "run-sources.tampered", "Frozen Run evidence did not verify"
        payload = failure(ActionError(status, code, message))
    handler._json(status, payload, head_only=head_only)


def serve_versions(
    handler: Any, path: str, directory, project_id: str | None, head_only: bool
) -> bool:
    if path == RUN_SOURCES_PATH:
        _serve_run_sources(handler, directory, project_id, head_only)
        return True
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
