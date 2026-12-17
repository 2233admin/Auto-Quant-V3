"""Compact verified Run projections shared by Studio history and comparison."""

from __future__ import annotations

import math

from .protocol_diff import declared_protocol
from .run_compare import cost_model_id, protocol_of
from .studies import valid_periods_per_year


def audit_visible(protocol, summary):
    """Shared two-part gate: an actual audit AND the visible-diagnostic role."""
    return (
        bool(summary.get("testAudit"))
        and protocol.get("testRole") == "visible-diagnostic"
    )


def test_audit_visible(metrics):
    integrity = metrics.get("research_integrity") or {}
    audit = metrics.get("test") or (metrics.get("portfolio") or {}).get("test")
    if not audit:
        audit = ((metrics.get("rl") or {}).get("aggregate") or {}).get(
            "test_net_sharpe"
        )
    return audit_visible({"testRole": integrity.get("test_role")}, {"testAudit": audit})


def finite(value):
    return (
        value
        if isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        else None
    )


def validation_headlines(net):
    fields = {
        "netTotalReturn": "total_return",
        "netAnnualReturn": "annual_return",
        "maxDrawdown": "maximum_drawdown",
        "annualVolatility": "annual_volatility",
    }
    return {key: finite(net.get(field)) for key, field in fields.items()}


def _published_text(value):
    return value if isinstance(value, str) and value else None


def _dataset_identity(dataset):
    """The Run's own dataset block, as recorded: never derived from names."""
    surface = dataset.get("intervalSurface")
    return {
        "assetClass": _published_text(dataset.get("asset_class")),
        "baseInterval": _published_text(
            surface.get("baseInterval") if isinstance(surface, dict) else None
        ),
    }


def _portfolio_request(metrics, intake):
    """The verified desk request, only if this Run's own mandate bound it."""
    if not intake:
        return None
    source = (metrics.get("portfolio_mandate") or {}).get("source")
    digest = source.get("requestHash") if isinstance(source, dict) else None
    if digest and digest == intake["manifest"]["requestHash"]:
        return intake["request"]
    return None


def _validation_turnover(metric, metrics, net, declared):
    """Copy the Judge's annualized figure; never scale a turnover proxy."""
    if metric == "validation_net_sharpe":
        # The Judge measured both implementation and net performance on this split.
        periods = net.get("annualization_periods")
        if type(periods) is not int or periods <= 0:
            return {}
        implementation = metrics.get("implementation")
        if not isinstance(implementation, dict):
            return {}
        split = implementation.get("validation")
    elif metric == "validation_mean_ic":
        if not valid_periods_per_year((declared or {}).get("judge.periods_per_year")):
            return {}
        # Rank turnover and tear-sheet quantile membership churn are not trades.
        split = metrics.get("validation")
    else:
        return {}
    if isinstance(split, dict):
        turnover = finite(split.get("annualized_one_way_turnover"))
        if turnover is not None and turnover >= 0:
            return {"annualizedOneWayTurnover": turnover}
    return {}


def history_row(run, *, intake=None):
    result = run.result
    metric = result["objective"]["metric"]
    protocol = protocol_of(run)
    # An arbitrary custom objective is not assumed to be validation evidence.
    value = (
        finite(result["metrics"].get(metric))
        if metric.startswith("validation_")
        else None
    )
    metrics = result["metrics"]
    net = ((metrics.get("portfolio") or {}).get("validation") or {}).get("net") or {}
    declared = declared_protocol(run)
    return {
        "id": result["id"],
        "runId": result["id"],
        "project": result["project"],
        "studyId": result["study"]["id"],
        "subject": result["subject"]["name"],
        "objectKind": protocol["objectKind"],
        "lane": protocol["lane"],
        "verdict": result["status"],
        "status": result["status"],
        "primaryMetric": metric,
        "primaryValue": value,
        "validationHeadlines": validation_headlines(net),
        **_validation_turnover(metric, metrics, net, declared),
        **(
            {
                "sharpe": finite(net.get("sharpe", value)),
                "request": _portfolio_request(metrics, intake),
            }
            if metric == "validation_net_sharpe"
            else {}
        ),
        "startedAt": result["startedAt"],
        "endedAt": _published_text(result.get("completedAt")),
        "durationMs": result["durationMs"],
        "sourceHash": result["subject"]["sourceHash"],
        "datasetId": protocol["datasetId"],
        **_dataset_identity(result["dataset"]),
        "splitWindows": protocol["splitWindows"],
        "costModelId": cost_model_id(protocol),
        "testAuditVisible": test_audit_visible(result["metrics"]),
        "protocol": protocol,
        "declaredProtocol": declared,
    }


def history_page(snapshot, offset=0, limit=200, project=None):
    """One page of every Run, newest first; `project` keeps one Project's Runs and counts `total` over them."""
    if offset < 0 or not 1 <= limit <= 200:
        raise ValueError(
            "offset must be nonnegative and limit must be between 1 and 200"
        )
    rows = []
    for entry in snapshot["projects"]:
        if project is not None and entry["id"] != project:
            continue
        verdicts = {
            e["runId"]: e["verdict"]
            for s in entry["sessions"]
            for e in s["experiments"]
        }
        for run in entry["runs"]:
            row = dict(run["history"])
            row["verdict"] = verdicts.get(row["id"], row["verdict"])
            rows.append(row)
    rows.sort(key=lambda r: (r["startedAt"], r["project"]["id"], r["id"]), reverse=True)
    return {
        "kind": "autoquant-run-history",
        "rows": rows[offset : offset + limit],
        "total": len(rows),
        "offset": offset,
        "limit": limit,
        "diagnostics": snapshot["diagnostics"]
        + [
            d
            for p in snapshot["projects"]
            if project is None or p["id"] == project
            for d in p["diagnostics"]
        ],
    }
