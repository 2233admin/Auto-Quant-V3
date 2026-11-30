"""Read-only Studio routes for the Run price chart and the feature-space cloud.

Both routes return the exact Core payloads that ``aq run chart`` and
``aq run feature-space`` print; Studio draws them and computes nothing.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

from .workspace import AutoQuantValidationError, ProjectContext, ValidationIssue

RUN_CHART_PATH = "/api/v1/run-chart"
FEATURE_SPACE_PATH = "/api/v1/run-feature-space"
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

    from .studio import PROJECT_MANIFEST, _resolve_source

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
    from .run_chart import DEFAULT_CHART_BARS, build_run_chart, build_run_chart_pair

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
    from .feature_space import load_run_feature_space

    project = resolve_studio_project(directory, _one(query, "project"), project_id)
    return load_run_feature_space(
        project,
        _one(query, "id"),
        asset=_one(query, "asset", required=False),
        bar=_int(query, "bar", None),
    )


def serve_charts(
    handler: Any, path: str, directory: Path, project_id: str | None, head_only: bool
) -> bool:
    if path not in {RUN_CHART_PATH, FEATURE_SPACE_PATH}:
        return False
    query = parse_qs(urlsplit(handler.path).query)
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
    build = run_chart_payload if path == RUN_CHART_PATH else feature_space_payload
    handler._cached(key, scope, lambda: build(directory, project_id, query), head_only)
    return True
