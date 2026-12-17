"""Read a desk fork's seed from recorded Portfolio KEEP evidence only."""

from __future__ import annotations

from pathlib import Path, PurePosixPath

from autoquant.core.runs import HOLDOUT_EVALUATION_ROLE, RunContext
from autoquant.core.sessions import (
    SessionEvidence,
    _history_issues,
    _load_session_evidence,
    _read_json,
)
from autoquant.core.studies import hash_bytes, hash_json, parse_study_definition
from autoquant.core.templates import PORTFOLIO_STUDY_ID
from autoquant.core.workspace import (
    AutoQuantValidationError,
    ProjectContext,
    ValidationIssue,
    confined_path,
)


def _error(path: Path | str, code: str, message: str) -> AutoQuantValidationError:
    return AutoQuantValidationError([ValidationIssue(str(path), code, message)])


def _portfolio_authority(session: SessionEvidence) -> None:
    run = session.leader_run
    result = run.result
    locks = session.manifest["locks"]
    fixed = {
        "studyHash": result["study"]["hash"],
        "programHash": result["study"]["programHash"],
        "judgeHash": result["judge"]["hash"],
        "datasetHash": result["dataset"]["hash"],
        "dependencyHash": (result.get("dependencies") or {}).get("hash"),
        "upstreamEvidenceHash": (result.get("upstreamEvidence") or {}).get("hash"),
    }
    for key, value in fixed.items():
        if value != locks.get(key):
            raise _error(
                session.manifest_path,
                "session.lock-stale",
                f"Leader differs from {key}",
            )
    if locks["harness"] != session.baseline_run.result["harness"]:
        raise _error(
            session.manifest_path,
            "session.lock-stale",
            "Session Harness lock differs from its immutable baseline",
        )

    # Check the evaluated Study, not today's Study or the installed Judge.
    path = confined_path(run.root_dir, "inputs/study.json", "run/inputs/study")
    study = parse_study_definition(_read_json(path, "study"), path)
    if hash_json(study.to_dict()) != fixed["studyHash"]:
        raise _error(path, "run.study-hash", "Frozen Study differs from the leader Run")
    judge_sources = {
        name.removeprefix("inputs/judge-sources/"): digest
        for name, digest in run.manifest["files"].items()
        if name.startswith("inputs/judge-sources/")
    }
    if (
        study.judge.entrypoint not in judge_sources
        or judge_sources != result["judge"]["sourceHashes"]
        or hash_json(judge_sources) != fixed["judgeHash"]
    ):
        raise _error(path, "run.judge-hash", "Frozen Judge differs from the Run")
    objective = {
        "metric": study.objective.metric,
        "direction": study.objective.direction,
        "minimumImprovement": study.objective.minimum_improvement,
    }
    if (
        study.id != PORTFOLIO_STUDY_ID
        or study.editable["paths"] != session.manifest["editablePaths"]
        or study.editable["paths"] != ["factors/**"]
        or study.subject.kind != "factor"
        or result["subject"]["kind"] != study.subject.kind
        or study.judge.entrypoint != "judges/ohlcv_portfolio.py"
        or result["judge"]["entrypoint"] != study.judge.entrypoint
        or study.objective.metric != "validation_net_sharpe"
        or study.objective.direction != "maximize"
        or result["objective"] != objective
        or result["execution"].get("evaluationRole") == HOLDOUT_EVALUATION_ROLE
    ):
        raise _error(
            path, "portfolio.run-kind", "Leader is not a Portfolio Run over factors/**"
        )


def _source_files(run: RunContext) -> dict[str, bytes]:
    subject = run.result["subject"]
    paths = subject["sourcePaths"]
    if (
        not isinstance(paths, list)
        or not paths
        or not all(isinstance(p, str) for p in paths)
    ):
        raise _error(run.root_dir, "run.source-paths", "Run sourcePaths are invalid")
    hashes = {
        path.removeprefix("sources/"): digest
        for path, digest in run.manifest["files"].items()
        if path.startswith("sources/")
    }
    if set(paths) != hashes.keys() or len(paths) != len(hashes):
        raise _error(
            run.root_dir,
            "run.source-paths",
            "Run sourcePaths differ from its archived source inventory",
        )
    files: dict[str, bytes] = {}
    root = confined_path(run.root_dir, "sources/factors", "run/sources/factors")
    for relative, digest in hashes.items():
        parts = PurePosixPath(relative).parts
        if (
            len(parts) < 2
            or parts[0] != "factors"
            or relative != "/".join(parts)
            or ".." in parts
            or "\\" in relative
            or ":" in relative
            or "\x00" in relative
        ):
            raise _error(
                relative, "run.source-path", "Expected a confined factors/** file"
            )
        path = confined_path(root, "/".join(parts[1:]), relative)
        if not path.is_file():
            raise _error(
                path, "run.source-missing", "Archived factor source is missing"
            )
        content = path.read_bytes()
        if hash_bytes(content) != digest:
            raise _error(path, "run.tampered", "Source differs from the Run manifest")
        files[relative] = content
    if hash_json(hashes) != subject["sourceHash"]:
        raise _error(run.root_dir, "run.source-hash", "Run sourceHash is inconsistent")
    identity_path = confined_path(
        run.root_dir, "inputs/identity.json", "run/inputs/identity"
    )
    identity = _read_json(identity_path, "run-identity")
    if (
        identity.get("sourceHashes") != hashes
        or identity.get("sourceHash") != subject["sourceHash"]
    ):
        raise _error(
            identity_path,
            "run.source-hash",
            "Sources differ from frozen input identity",
        )
    return files


def read_fork_leader(
    parent: ProjectContext, session_id: str
) -> tuple[SessionEvidence, RunContext, dict[str, bytes]]:
    """Return the selected Session's KEEP leader and its exact tested source bytes."""
    try:
        session = _load_session_evidence(parent, session_id)
        if session.manifest["studyId"] != PORTFOLIO_STUDY_ID:
            raise _error(
                session.manifest_path,
                "fork.no-leader",
                "Select a Portfolio Session with a KEEP candidate",
            )
        issues = _history_issues(parent, session)
        if issues:
            raise AutoQuantValidationError(issues)
        leader = session.leader_run
        if leader.result["id"] == session.baseline_run.result["id"]:
            raise _error(
                session.manifest_path,
                "fork.no-leader",
                "Portfolio Session has no KEEP candidate beyond its baseline",
            )
        _portfolio_authority(session)
        return session, leader, _source_files(leader)
    except AutoQuantValidationError as error:
        if any(i.code == "session.missing" for i in error.issues):
            raise _error(
                "session", "fork.no-leader", "No verified Portfolio Session leader"
            ) from error
        raise
    except OSError as error:
        raise _error(
            error.filename or session_id, "fork.evidence-read", str(error)
        ) from error
    except (KeyError, TypeError, ValueError, OverflowError) as error:
        raise _error(
            session_id, "fork.evidence-invalid", f"Invalid recorded evidence: {error}"
        ) from error
