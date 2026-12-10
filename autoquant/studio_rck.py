"""Studio read-only route for the risk-constrained Kelly risk budget."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any
from urllib.parse import parse_qs, urlsplit

from .risk_constrained_kelly import risk_budget
from .workspace import AutoQuantValidationError, ValidationIssue

RCK_BUDGET_PATH = "/api/v1/rck-budget"


def _number(query: dict[str, list[str]], name: str) -> float:
    values = query.get(name) or []
    if len(values) != 1:
        raise AutoQuantValidationError(
            [ValidationIssue(name, "rck.query", f"Give exactly one {name}")]
        )
    try:
        return float(values[0])
    except ValueError as error:
        raise AutoQuantValidationError(
            [ValidationIssue(name, "rck.type", f"{name} must be a number")]
        ) from error


def rck_budget_payload(raw_query: str) -> dict[str, Any]:
    """The same Core payload `aq rck budget --json` returns as `data`."""

    query = parse_qs(raw_query)
    losses = query.get("loss")
    parsed: list[float] | None = None
    if losses:
        try:
            parsed = [float(value) for value in losses]
        except ValueError as error:
            raise AutoQuantValidationError(
                [ValidationIssue("loss", "rck.type", "loss must be a number")]
            ) from error
    return risk_budget(_number(query, "alpha"), _number(query, "beta"), parsed)


def serve_rck(handler: Any, path: str, head_only: bool) -> bool:
    if path != RCK_BUDGET_PATH:
        return False
    handler._json(
        HTTPStatus.OK,
        rck_budget_payload(urlsplit(handler.path).query),
        head_only=head_only,
    )
    return True
