"""Bounded Studio read endpoints; the Core owns protocol decisions."""

from urllib.parse import parse_qs, urlsplit

from autoquant.core.protocol_diff import protocol_differences
from autoquant.evidence.run_compare import check_set_size, compare_protocols
from autoquant.evidence.run_history import history_page
from autoquant.evidence.run_set_compare import gated_factor as _gated_factor
from autoquant.evidence.run_set_compare import run_set_comparison
from autoquant.studio.studio_run_evidence import (
    declares_explorer,
    evidence_diagnostics,
    row_diagnostic,
)
from autoquant.core.workspace import AutoQuantValidationError, ValidationIssue


def _one(query, key):
    values = query.get(key, [])
    if len(values) != 1 or not values[0]:
        raise ValueError(f"Exactly one {key} is required")
    return values[0]


def _find(snapshot, project, run):
    for p in snapshot["projects"]:
        if p["id"] == project:
            for r in p["runs"]:
                if r["id"] == run:
                    return r["history"]
    raise ValueError(f"Unknown verified Run: {project}/{run}")


def _factor_for_comparison(row, directory, project_id):
    from autoquant.studio.studio import build_run_diagnostics

    payload = build_run_diagnostics(
        directory, row["project"]["id"], row["id"], project_id=project_id
    )
    return payload["factorExplorer"] or payload["developmentEvidence"]


def comparison_payload(snapshot, query, directory, project_id):
    a = _find(snapshot, _one(query, "project"), _one(query, "a"))
    b = _find(
        snapshot, query.get("projectB", [a["project"]["id"]])[0], _one(query, "b")
    )
    decision = compare_protocols(a["protocol"], b["protocol"])
    if a["id"] == b["id"] and a["project"]["id"] == b["project"]["id"]:
        decision = {
            "status": "not-comparable",
            "differences": [
                {"field": "runId", "reason": "same-run", "a": a["id"], "b": b["id"]}
            ],
        }
    payload = {"kind": "autoquant-run-comparison", **decision, "a": a, "b": b}
    payload["protocolDifferences"] = protocol_differences(
        a["declaredProtocol"], b["declaredProtocol"]
    )
    if decision["status"] == "comparable" and a["lane"] == "Factor":
        payload["factors"] = [
            _gated_factor(
                _factor_for_comparison(r, directory, project_id),
                run_audit=r.get("testAuditVisible", False),
            )
            for r in (a, b)
        ]
    return payload


def set_comparison_payload(snapshot, query, directory, project_id):
    """``run`` repeated two to four times; ``project`` once or once per Run."""
    runs = query.get("run", [])
    check_set_size(len(runs))
    projects = query.get("project", [])
    if len(projects) == 1:
        projects = projects * len(runs)
    if len(projects) != len(runs) or not all(projects) or not all(runs):
        raise ValueError("Give one project for every Run, or one shared project")
    rows = [_find(snapshot, p, r) for p, r in zip(projects, runs)]
    from autoquant.studio.studio import _resolve_source
    from autoquant.desk.trial_families import family_state

    contexts = {p.manifest.id: p for p in _resolve_source(directory, None)[3]}
    families = {}

    def family_of(row):
        key = (row["project"]["id"], row["studyId"])
        if key not in families:
            project = contexts.get(key[0])
            families[key] = family_state(project, key[1]) if project else None
        return families[key]

    return run_set_comparison(
        rows,
        factor_loader=lambda r: _factor_for_comparison(r, directory, project_id),
        family_of=family_of,
    )


def _history_curves(rows, directory, project_id):
    from autoquant.factor.factor_cards import compact_factor
    from autoquant.portfolio.portfolio_cards import compact_portfolio
    from autoquant.portfolio.portfolio_explorer import load_portfolio_diagnostics
    from autoquant.core.runs import load_run, run_read_memo
    from autoquant.studio.studio_charts import resolve_studio_project

    projects = {}
    with run_read_memo():
        for row in rows:
            metric = row.get("primaryMetric")
            if row.get("status") != "succeeded" or metric not in (
                "validation_mean_ic",
                "validation_net_sharpe",
            ):
                continue
            if "diagnostic" in row or (row.get("curveKind") and row.get("points")):
                continue  # Already projected from the selected Run in this snapshot.
            try:
                pid = row["project"]["id"]
                if pid not in projects:
                    projects[pid] = resolve_studio_project(directory, pid, project_id)
                project = projects[pid]
                if metric == "validation_mean_ic":
                    row.update(compact_factor(load_run(project, row["id"])))
                elif declares_explorer(load_run(project, row["id"]), "portfolio"):
                    explorer = load_portfolio_diagnostics(project, row["id"])
                    row.update(compact_portfolio(explorer))
            except Exception as error:
                row["diagnostic"] = row_diagnostic(
                    evidence_diagnostics(row["id"], error)[0]
                )


def serve_history(
    handler, path, directory, project_id, snapshot, head_only, *, runner=None
):
    if path not in {
        "/api/v1/runs",
        "/api/v1/run-compare",
        "/api/v1/factor-values",
        "/api/v1/session-trials",
    }:
        return False
    try:
        query = parse_qs(urlsplit(handler.path).query)
        if path == "/api/v1/factor-values":
            from autoquant.factor.factor_values import latest_values
            from autoquant.studio.studio_charts import resolve_studio_project, _int

            project = resolve_studio_project(
                directory, _one(query, "project"), project_id
            )
            payload = latest_values(
                project,
                _one(query, "run"),
                _int(query, "offset", 0),
                _int(query, "limit", 20),
            )
        elif path == "/api/v1/session-trials":
            from autoquant.studio.studio_charts import resolve_studio_project
            from autoquant.studio.studio_trials import session_trials

            project = resolve_studio_project(
                directory, _one(query, "project"), project_id
            )
            payload = session_trials(project, _one(query, "session"), runner=runner)
        elif path == "/api/v1/runs":
            payload = history_page(
                snapshot(),
                int(query.get("offset", ["0"])[0]),
                int(query.get("limit", ["200"])[0]),
            )
            _history_curves(payload["rows"], directory, project_id)
        elif "run" in query:
            payload = set_comparison_payload(snapshot(), query, directory, project_id)
        else:
            payload = comparison_payload(snapshot(), query, directory, project_id)
        handler._json(200, payload, head_only=head_only)
    except AutoQuantValidationError:
        raise
    except (ValueError, IndexError) as error:
        raise AutoQuantValidationError(
            [ValidationIssue(path, "run-history.query", str(error))]
        ) from error
    return True
