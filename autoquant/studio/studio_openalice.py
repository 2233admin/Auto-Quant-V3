"""Where the Studio assistant hands off to OpenAlice.

The assistant is OpenAlice: AutoQuant is one of its tools, and OpenAlice owns
the conversation, approvals and Inbox. OpenAlice publishes no API for another
local app to converse through, so Studio only builds a link into OpenAlice's
own AutoQuant surface. When OpenAlice already hosts Studio the conversation
sits beside the Studio frame, and the hosted Studio shows no assistant.

Discovery is read-only and local: an explicit ``AQ_OPENALICE_URL`` origin, else
the web port in ``<OPENALICE_HOME>/data/config/ports.json``, else OpenAlice's
default port. The AutoQuant desk comes from ``autoQuant.defaultWorkspaceId`` in
``<OPENALICE_HOME>/data/preferences.json``; without it the link opens the
AutoQuant landing page. Nothing here contacts OpenAlice or reads credentials.
"""

from __future__ import annotations

import json
import os
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, quote, urlencode, urlsplit

from autoquant.core.checks import candidate_check_state, load_candidate_check
from autoquant.evidence.holdouts import HOLDOUT_DIRECTORY
from autoquant.core.runs import (
    HOLDOUT_EVALUATION_ROLE,
    RunContext,
    load_run,
    run_read_memo,
)
from autoquant.core.sessions import (
    SESSION_ID,
    SessionContext,
    list_experiments,
    load_session,
)
from autoquant.core.studies import RUN_ID, STUDY_ID, load_study
from autoquant.core.workspace import (
    PROJECT_ID,
    AutoQuantValidationError,
    ProjectContext,
    ValidationIssue,
)

OPENALICE_URL_ENV = "AQ_OPENALICE_URL"
OPENALICE_HOME_ENV = "OPENALICE_HOME"
OPENALICE_DEFAULT_WEB_PORT = 47331
OPENALICE_HANDOFF_PATH = "/api/v1/openalice"
_LOOPBACK = {"127.0.0.1", "localhost", "::1"}
_IDS = {"project": PROJECT_ID, "study": STUDY_ID, "run": RUN_ID, "session": SESSION_ID}
_FIELDS = (*_IDS, "intent", "check")

# Judge and preflight error codes can be arbitrary strings, even in verified
# receipts. Only forward known operational, candidate-contract or validation
# codes: never a message, a figure or an audit-specific failure.
_CANDIDATE_CODES = frozenset(
    "factor.api factor.execution factor.mutation factor.type factor.alignment "
    "factor.numeric factor.non-finite factor.empty factor.nondeterministic "
    "factor.lookahead factor.components-api factor.components-nondeterministic "
    "factor.components-lookahead policy.api policy.encoder policy.features "
    "policy.mutation policy.alignment policy.non-finite policy.bounds "
    "policy.nondeterministic".split()
)
_RUN_CODES = _CANDIDATE_CODES | {
    "judge.exit",
    "judge.timeout",
    "judge.spawn",
    "judge.output-missing",
    "judge.output-type",
    "factor.temporal-primary-observations",
    "factor.temporal-primary-candidate-variation",
    "factor.temporal-primary-target-variation",
}
_PREFLIGHT_CODES = _CANDIDATE_CODES | {
    "preflight.exit",
    "preflight.timeout",
    "preflight.spawn",
    "preflight.error",
    "preflight-error",
    "process",
    "output-contract",
    "data.universe",
    "data.reference-contract",
}


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _explicit_origin(value: str | None) -> str | None:
    if not value:
        return None
    parts = urlsplit(value.strip())
    if parts.scheme not in {"http", "https"} or (parts.hostname or "") not in _LOOPBACK:
        return None
    if parts.path not in {"", "/"} or parts.query or parts.fragment:
        return None
    return f"{parts.scheme}://{parts.netloc}"


def _configured_port(home: Path) -> int | None:
    ports = _read_json(home / "data" / "config" / "ports.json")
    web = ports.get("web") if isinstance(ports, dict) else None
    return (
        web
        if isinstance(web, int) and not isinstance(web, bool) and 0 < web < 65536
        else None
    )


def _desk(home: Path) -> str | None:
    preferences = _read_json(home / "data" / "preferences.json")
    auto_quant = preferences.get("autoQuant") if isinstance(preferences, dict) else None
    desk = (
        auto_quant.get("defaultWorkspaceId") if isinstance(auto_quant, dict) else None
    )
    return desk if isinstance(desk, str) and desk.strip() else None


def openalice_handoff(environ: Mapping[str, str] | None = None) -> dict[str, Any]:
    """The link the Studio assistant opens into OpenAlice's AutoQuant surface."""

    environment = os.environ if environ is None else environ
    home = Path(environment.get(OPENALICE_HOME_ENV) or Path.home() / ".openalice")
    origin = _explicit_origin(environment.get(OPENALICE_URL_ENV))
    origin_source = "environment" if origin else None
    if origin is None:
        port = _configured_port(home)
        origin = f"http://127.0.0.1:{port or OPENALICE_DEFAULT_WEB_PORT}"
        origin_source = "configured-port" if port else "default-port"
    desk = _desk(home)
    path = f"/auto-quant/workspaces/{quote(desk, safe='')}" if desk else "/auto-quant"
    return {
        "schemaVersion": 1,
        "kind": "autoquant-studio-openalice-handoff",
        "url": origin + path,
        "originSource": origin_source,
        "workspaceId": desk,
    }


def _invalid_context() -> AutoQuantValidationError:
    return AutoQuantValidationError(
        [
            ValidationIssue(
                "query", "openalice.invalid-context", "Invalid handoff context"
            )
        ]
    )


def _parse_context(raw: str) -> dict[str, str]:
    pairs = parse_qsl(
        raw, keep_blank_values=True, strict_parsing=True, max_num_fields=len(_FIELDS)
    )
    context = dict(pairs)
    if len(context) != len(pairs) or context.keys() - _FIELDS:
        raise _invalid_context()
    for key, pattern in _IDS.items():
        if key in context and not pattern.fullmatch(context[key]):
            raise _invalid_context()
    if ".." in context.get("run", ""):
        raise _invalid_context()
    if "intent" in context and context["intent"] not in {"optimise", "fix", "build"}:
        raise _invalid_context()
    if "check" in context:
        allowed = _RUN_CODES if "run" in context else _PREFLIGHT_CODES
        if not (context.keys() & {"run", "session"}) or context["check"] not in allowed:
            raise _invalid_context()
    return {key: context[key] for key in _FIELDS if key in context}


def _session_has_run(
    project: ProjectContext, session: SessionContext, run_id: str
) -> bool:
    if run_id in (session.baseline_run.result["id"], session.leader_run.result["id"]):
        return True
    return any(e.run_id == run_id for e in list_experiments(project, session))


def _match_objects(
    project: ProjectContext, context: dict[str, str]
) -> tuple[RunContext | None, SessionContext | None] | None:
    # A malformed holdout marker is not proof that this Project is unsealed.
    marker = project.root_dir / HOLDOUT_DIRECTORY
    if marker.exists() or marker.is_symlink():
        return None
    study = context.get("study")
    run = load_run(project, context["run"]) if "run" in context else None
    if run is not None:
        result = run.result
        if (
            result["project"]["id"] != project.manifest.id
            or result["execution"].get("evaluationRole") == HOLDOUT_EVALUATION_ROLE
            or (study is not None and study != result["study"]["id"])
        ):
            return None
        study = result["study"]["id"]
    session = (
        load_session(project, context["session"]) if "session" in context else None
    )
    if session is not None:
        if study is not None and session.manifest["studyId"] != study:
            return None
        if run is not None and not _session_has_run(project, session, run.result["id"]):
            return None
    if "study" in context:
        load_study(project, context["study"])
    return run, session


def _failed_check(
    project: ProjectContext,
    run: RunContext | None,
    session: SessionContext | None,
    code: str,
) -> bool:
    if run is not None:
        result = run.result
    else:
        if session is None:
            return False
        current = candidate_check_state(project, session)["current"]
        if not current or current["status"] != "failed":
            return False
        result = load_candidate_check(
            project, session.manifest["id"], current["id"]
        ).result
        if any(
            row["status"] == "failed" and row["id"] == code for row in result["checks"]
        ):
            return True
    return result["status"] == "failed" and any(
        isinstance(row, dict) and row.get("code") == code for row in result["errors"]
    )


@run_read_memo()
def _validate_objects(
    directory: Path, project_id: str | None, context: dict[str, str]
) -> None:
    from autoquant.studio.studio import _resolve_source
    from autoquant.studio.studio_charts import resolve_studio_project

    if "project" in context:
        projects = [resolve_studio_project(directory, context["project"], project_id)]
    else:
        projects = _resolve_source(directory, project_id)[3]
    match = None
    for project in projects:
        try:
            objects = _match_objects(project, context)
        except AutoQuantValidationError:
            # An id need not be present in every Project. Only Core-verified
            # objects in a single consistent Project can contribute a match.
            continue
        if objects is not None:
            if match is not None:
                raise _invalid_context()
            match = (project, *objects)
    if match is None or (
        "check" in context and not _failed_check(*match, context["check"])
    ):
        raise _invalid_context()


def workspace_handoff(
    directory: Path, project_id: str | None, raw_query: str
) -> dict[str, Any]:
    """Attach only requested, jointly verified ids, never Workspace payloads."""
    try:
        context = _parse_context(raw_query)
        if context.keys() & _IDS.keys():
            _validate_objects(directory, project_id, context)
    except (ValueError, OSError, KeyError, TypeError):
        # Core issues can include ids, paths and error messages. None may
        # cross this boundary, even for an unreadable or damaged record.
        raise _invalid_context() from None
    link = openalice_handoff()
    if context:
        link["url"] += "?" + urlencode(context)
        link["context"] = context
    return link
