"""Read-only Studio routes for one Run's chart-like evidence.

Each JSON route returns the exact Core payload that its CLI command prints
(``aq run chart``, ``aq run feature-space``, ``aq run report`` and
``aq analogs``); Studio draws them and computes nothing. The episode CSV route
serves the same bytes that ``aq run report --episodes-csv`` writes.
"""

from __future__ import annotations

from http import HTTPStatus
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

from autoquant.core.workspace import (
    AutoQuantValidationError,
    ProjectContext,
    ValidationIssue,
)

RUN_CHART_PATH = "/api/v1/run-chart"
FEATURE_SPACE_PATH = "/api/v1/run-feature-space"
RUN_REPORT_PATH = "/api/v1/run-report"
RUN_REPORT_CSV_PATH = "/api/v1/run-report/episodes.csv"
RUN_ANALOGS_PATH = "/api/v1/run-analogs"
_SAFE = ("/", "\\", "..")


def _one(query: dict[str, list[str]], key: str, *, required: bool = True) -> str | None:
    values = query.get(key) or []
    if len(values) > 1 or (required and (not values or not values[0])):
        raise AutoQuantValidationError(
            [ValidationIssue(key, "run-chart.query", f"Exactly one {key} is required")]
        )
    return values[0] if values and values[0] else None


def _int(query: dict[str, list[str]], key: str, default: int | None) -> int | None:
    value = _one(query, key, required=False)
    if value is None:
        return default
    try:
        return int(value)
    except ValueError:
        raise AutoQuantValidationError(
            [ValidationIssue(key, "run-chart.query", f"{key} must be an integer")]
        ) from None


def resolve_studio_project(
    directory: str | Path, requested: str, project_id: str | None
) -> ProjectContext:
    """The same Project resolution and restriction as ``/api/v1/run``."""

    from autoquant.studio.studio import PROJECT_MANIFEST, _resolve_source

    if project_id is not None and requested != project_id:
        raise AutoQuantValidationError(
            [
                ValidationIssue(
                    requested,
                    "project.unknown",
                    f"Studio is restricted to Project {project_id}",
                )
            ]
        )
    root = Path(directory).expanduser().absolute()
    direct = (root / PROJECT_MANIFEST).is_file()
    _, _, _, projects, _ = _resolve_source(directory, None if direct else requested)
    for project in projects:
        if project.manifest.id == requested:
            return project
    raise AutoQuantValidationError(
        [ValidationIssue(requested, "project.unknown", f"Unknown Project: {requested}")]
    )


def run_chart_payload(directory, project_id, query) -> dict[str, Any]:
    from autoquant.evidence.run_chart import (
        DEFAULT_CHART_BARS,
        build_run_chart,
        build_run_chart_pair,
    )

    project = resolve_studio_project(directory, _one(query, "project"), project_id)
    run = _one(query, "id")
    asset = _one(query, "asset", required=False)
    max_bars = _int(query, "maxBars", DEFAULT_CHART_BARS)
    other = _one(query, "b", required=False)
    if other is None:
        return build_run_chart(project, run, asset=asset, max_bars=max_bars)
    project_b_id = _one(query, "projectB", required=False) or project.manifest.id
    project_b = resolve_studio_project(directory, project_b_id, project_id)
    return build_run_chart_pair(
        project, run, project_b, other, asset=asset, max_bars=max_bars
    )


def feature_space_payload(directory, project_id, query) -> dict[str, Any]:
    from autoquant.factor.feature_space import load_run_feature_space

    project = resolve_studio_project(directory, _one(query, "project"), project_id)
    return load_run_feature_space(
        project,
        _one(query, "id"),
        asset=_one(query, "asset", required=False),
        bar=_int(query, "bar", None),
    )


def run_report_payload(directory, project_id, query) -> dict[str, Any]:
    from autoquant.portfolio.strategy_report import (
        DEFAULT_PAGE_SIZE,
        DEFAULT_REPORT_POINTS,
        build_strategy_report,
    )

    project = resolve_studio_project(directory, _one(query, "project"), project_id)
    return build_strategy_report(
        project,
        _one(query, "id"),
        point_limit=_int(query, "points", DEFAULT_REPORT_POINTS),
        page=_int(query, "page", 1),
        page_size=_int(query, "pageSize", DEFAULT_PAGE_SIZE),
        split=_one(query, "split", required=False),
    )


def run_report_csv(directory, project_id, query) -> bytes:
    from autoquant.portfolio.strategy_report import episode_csv_bytes

    project = resolve_studio_project(directory, _one(query, "project"), project_id)
    return episode_csv_bytes(
        project, _one(query, "id"), split=_one(query, "split", required=False)
    )


def run_analogs_payload(directory, project_id, query) -> dict[str, Any]:
    from autoquant.factor.analogs import (
        DEFAULT_DISTANCE,
        DEFAULT_FORWARD_BARS,
        DEFAULT_MATCHES,
        build_analog_search,
    )

    project = resolve_studio_project(directory, _one(query, "project"), project_id)
    return build_analog_search(
        project,
        start=_one(query, "start"),
        end=_one(query, "end"),
        run_id=_one(query, "id", required=False),
        asset=_one(query, "asset", required=False),
        k=_int(query, "k", DEFAULT_MATCHES),
        forward_bars=_int(query, "forwardBars", DEFAULT_FORWARD_BARS),
        distance=_one(query, "distance", required=False) or DEFAULT_DISTANCE,
    )


_JSON_ROUTES = {
    RUN_CHART_PATH: run_chart_payload,
    FEATURE_SPACE_PATH: feature_space_payload,
    RUN_REPORT_PATH: run_report_payload,
    RUN_ANALOGS_PATH: run_analogs_payload,
}


def serve_charts(
    handler: Any, path: str, directory: Path, project_id: str | None, head_only: bool
) -> bool:
    query = parse_qs(urlsplit(handler.path).query)
    if path == RUN_REPORT_CSV_PATH:
        body = run_report_csv(directory, project_id, query)
        handler._send(
            HTTPStatus.OK, "text/csv; charset=utf-8", body, head_only=head_only
        )
        return True
    build = _JSON_ROUTES.get(path)
    if build is None:
        return False
    requested = (query.get("project") or [None])[0]
    other = (query.get("projectB") or [requested])[0]
    # A cross-Project pair watches the whole Workspace, not one Project.
    scope = (
        requested
        if requested
        and other == requested
        and not any(token in requested for token in _SAFE)
        else None
    )
    key = (path, tuple(sorted((k, tuple(v)) for k, v in query.items())))
    handler._cached(key, scope, lambda: build(directory, project_id, query), head_only)
    return True
