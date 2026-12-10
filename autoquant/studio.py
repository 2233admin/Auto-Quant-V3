"""Verified read-only snapshots and local HTTP presentation for AutoQuant."""

from __future__ import annotations

import hashlib
import ipaddress
import json
import os
import re
import shlex
import threading
import time
import webbrowser
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.resources import files
from pathlib import Path
from typing import Any, Callable, Iterator, Mapping
from urllib.parse import parse_qs, urlsplit

from .allocation_explorer import (
    DEFAULT_ALLOCATION_POINTS,
    load_allocation_diagnostics,
)
from .decision_matrix import (
    STUDIO_COMPARISON_TRIALS,
    load_session_decision_matrix,
)
from .book_risk_explorer import (
    DEFAULT_BOOK_RISK_POINTS,
    load_book_risk_diagnostics,
)
from .dossiers import list_dossiers, load_dossier_status
from .factor_explorer import (
    DEFAULT_FACTOR_POINTS,
    load_factor_diagnostics,
)
from .event_explorer import load_event_study_diagnostics
from .book_path_stress_explorer import load_book_path_stress_diagnostics
from .intake import (
    dataset_snapshot_class_context,
    load_project_intake,
    load_study_dataset_snapshot,
)
from .holdouts import load_holdout_status
from .recorded_datasets import recorded_dataset_reads
from .studio_market_data import project_data_check, recorded_market_data
from .studio_run_evidence import declares_explorer, evidence_diagnostics, row_diagnostic
from .studio_snapshot_cache import RevisionCache, snapshot_revisions
from .studio_snapshot_visibility import AUDIT_WITHHELD, factor_page_visible
from .orientation import build_agent_work_brief
from .portfolio_explorer import (
    DEFAULT_PORTFOLIO_POINTS,
    load_portfolio_diagnostics,
)
from .rl_explorer import DEFAULT_RL_POINTS, load_rl_diagnostics
from .research import list_campaign_progress, list_campaigns
from .research_program import load_research_program
from .reports import list_reports
from .run_reports import list_run_reports
from .reviews import list_reviews
from .runs import (
    harness_identity,
    list_runs,
    load_run,
    run_failure_disposition,
    run_read_memo,
)
from .sessions import (
    SESSION_STALE_CODES,
    list_sessions,
    load_session,
    session_snapshot,
)
from .studio_actions import (
    MAX_BODY_BYTES,
    TOKEN_HEADER,
    ActionError,
    ActionService,
    SAVE_ID,
    candidate_view,
    default_spawn,
    failure,
    is_loopback_host,
    success,
)
from .studio_bound_factor import bound_factor_parameters
from .studio_frontier import factor_noise_frontier
from .studies import hash_json, list_studies, load_study
from .workspace import (
    PROJECT_ID,
    PROJECT_MANIFEST,
    SCHEMA_VERSION,
    WORKSPACE_MANIFEST,
    AutoQuantValidationError,
    ProjectContext,
    ValidationIssue,
    confined_path,
    load_project,
    load_workspace,
)


STUDIO_KIND = "autoquant-studio-snapshot"
HARNESS_CAPABILITY = "HARNESS_CAPABILITY"
HARNESS_HOST = "HARNESS_HOST"
HARNESS_PORTS = "HARNESS_PORTS"
HARNESS_NO_OPEN = "HARNESS_NO_OPEN"
STUDIO_MANAGED_PORT_NAMES = frozenset({"http"})
STANDALONE_STUDIO_HOST = "127.0.0.1"
STANDALONE_STUDIO_PORT = 8765


@dataclass(frozen=True)
class StudioLaunch:
    """Resolved bind and browser authority for one Studio process."""

    host: str
    port: int
    open_browser: bool
    managed: bool


# Optional snapshot marker present only under managed launch, so the frontend
# can adapt (for example hide the in-process Assistant) without guessing from
# the request origin. Vendor-neutral: it names the generic Harness contract.
MANAGED_SNAPSHOT_HOST = {"kind": "harness", "capability": "studio"}


STUDIO_ASSETS = {
    "/legacy": ("index.html", "text/html; charset=utf-8"),
    "/legacy/": ("index.html", "text/html; charset=utf-8"),
    "/assets/studio.css": ("studio.css", "text/css; charset=utf-8"),
    "/assets/studio.js": ("studio.js", "text/javascript; charset=utf-8"),
}
STUDIO_APP_PREFIX = "/studio-app/"
STUDIO_APP_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
}
STUDIO_APP_ASSET = re.compile(r"^assets/[A-Za-z0-9._-]+$")
STUDIO_APP_MISSING = (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    "<title>AutoQuant Studio</title></head><body>"
    "<h1>Frontend not built</h1>"
    "<p>The Studio frontend bundle is missing from this checkout. "
    "Run <code>pnpm install --frozen-lockfile &amp;&amp; pnpm build</code> "
    "in <code>studio-app/</code>, or open the "
    '<a href="/legacy">legacy Studio</a>.</p></body></html>\n'
)
STANDALONE_SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; style-src 'self'; "
        "img-src 'self' data:; connect-src 'self'; font-src 'self'; "
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    ),
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": (
        "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
    ),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
}
MANAGED_SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; style-src 'self'; "
        "img-src 'self' data:; connect-src 'self'; font-src 'self'; "
        "base-uri 'none'; form-action 'none'; frame-ancestors app: "
        "http://127.0.0.1:* http://localhost:* http://*.localhost:*"
    ),
    "Permissions-Policy": (
        "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
    ),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
}


def studio_security_headers(*, managed: bool) -> Mapping[str, str]:
    """Return the explicit launch-mode response policy."""

    return MANAGED_SECURITY_HEADERS if managed else STANDALONE_SECURITY_HEADERS


def _issue(path: Path | str, code: str, message: str) -> ValidationIssue:
    return ValidationIssue(str(path), code, message)


def _managed_ports(raw: str | None) -> dict[str, Any]:
    if raw is None:
        raise AutoQuantValidationError(
            [
                _issue(
                    HARNESS_PORTS,
                    "studio.managed-ports",
                    "Managed Studio requires an injected JSON ports object",
                )
            ]
        )

    def reject_duplicates(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result: dict[str, Any] = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"duplicate port name: {key}")
            result[key] = value
        return result

    try:
        parsed = json.loads(raw, object_pairs_hook=reject_duplicates)
    except (json.JSONDecodeError, ValueError) as error:
        raise AutoQuantValidationError(
            [
                _issue(
                    HARNESS_PORTS,
                    "studio.managed-ports",
                    "Managed Studio ports must be one unambiguous JSON object",
                )
            ]
        ) from error
    if not isinstance(parsed, dict):
        raise AutoQuantValidationError(
            [
                _issue(
                    HARNESS_PORTS,
                    "studio.managed-ports",
                    "Managed Studio ports must be a JSON object",
                )
            ]
        )
    return parsed


def _managed_host(raw: str | None) -> str:
    if raw is None or not raw or raw.strip() != raw:
        raise AutoQuantValidationError(
            [
                _issue(
                    HARNESS_HOST,
                    "studio.managed-host",
                    "Managed Studio requires one non-empty injected host",
                )
            ]
        )
    if raw.casefold() == "localhost":
        return raw
    try:
        address = ipaddress.ip_address(raw)
    except ValueError:
        address = None
    if isinstance(address, ipaddress.IPv4Address) and address.is_loopback:
        return raw
    raise AutoQuantValidationError(
        [
            _issue(
                HARNESS_HOST,
                "studio.managed-host",
                "Managed Studio host must be localhost or a canonical IPv4 "
                "loopback address",
            )
        ]
    )


def resolve_studio_launch(
    *,
    host: str | None,
    port: int | None,
    no_open: bool,
    environ: Mapping[str, str] | None = None,
) -> StudioLaunch:
    """Resolve standalone defaults or strict generic Harness authority."""

    environment = os.environ if environ is None else environ
    if environment.get(HARNESS_CAPABILITY) != "studio":
        return StudioLaunch(
            host=STANDALONE_STUDIO_HOST if host is None else host,
            port=STANDALONE_STUDIO_PORT if port is None else port,
            open_browser=not no_open,
            managed=False,
        )

    injected_host = _managed_host(environment.get(HARNESS_HOST))
    ports = _managed_ports(environment.get(HARNESS_PORTS))
    if set(ports) != STUDIO_MANAGED_PORT_NAMES:
        declared = ", ".join(sorted(STUDIO_MANAGED_PORT_NAMES))
        raise AutoQuantValidationError(
            [
                _issue(
                    HARNESS_PORTS,
                    "studio.managed-port-names",
                    f"Managed Studio ports must match the manifest exactly: {declared}",
                )
            ]
        )
    injected_port = ports["http"]
    if (
        not isinstance(injected_port, int)
        or isinstance(injected_port, bool)
        or not 1 <= injected_port <= 65535
    ):
        raise AutoQuantValidationError(
            [
                _issue(
                    f"{HARNESS_PORTS}.http",
                    "studio.managed-http-port",
                    "Managed Studio http port must be an integer from 1 to 65535",
                )
            ]
        )
    issues: list[ValidationIssue] = []
    if host is not None and host != injected_host:
        issues.append(
            _issue(
                "--host",
                "studio.managed-host-conflict",
                f"Explicit Studio host {host!r} conflicts with injected host {injected_host!r}",
            )
        )
    if port is not None and port != injected_port:
        issues.append(
            _issue(
                "--port",
                "studio.managed-port-conflict",
                f"Explicit Studio port {port} conflicts with injected port {injected_port}",
            )
        )
    if issues:
        raise AutoQuantValidationError(issues)
    return StudioLaunch(
        host=injected_host,
        port=injected_port,
        open_browser=(not no_open and environment.get(HARNESS_NO_OPEN) != "1"),
        managed=True,
    )


def _diagnostics(
    category: str,
    error: AutoQuantValidationError,
) -> list[dict[str, str]]:
    return [
        {
            "category": category,
            **issue.to_dict(),
        }
        for issue in error.issues
    ]


def _explorer_issues(lane, history, error):
    issues = evidence_diagnostics(history["id"], error)
    history["diagnostic"] = row_diagnostic(issues[0])
    return [
        {"category": f"{lane}-explorer:{history['id']}", **issue} for issue in issues
    ]


def _read_category(
    category: str,
    operation: Callable[[], Any],
) -> tuple[Any, list[dict[str, str]]]:
    try:
        return operation(), []
    except AutoQuantValidationError as error:
        return [], _diagnostics(category, error)


def _workspace_projects(
    root: Path,
    selected_project: str | None,
) -> tuple[dict[str, Any], list[ProjectContext], list[dict[str, str]]]:
    workspace = load_workspace(root)
    projects: list[ProjectContext] = []
    discovered_ids: set[str] = set()
    diagnostics: list[dict[str, str]] = []
    if selected_project is None:
        entries = sorted(workspace.projects_dir.iterdir(), key=lambda item: item.name)
    else:
        entries = (
            [confined_path(workspace.projects_dir, selected_project, "project")]
            if PROJECT_ID.fullmatch(selected_project)
            else []
        )
    for entry in entries:
        if entry.name.startswith("."):
            continue
        if entry.is_symlink() or not entry.is_dir():
            diagnostics.append(
                {
                    "category": "workspace",
                    **_issue(
                        entry,
                        "workspace.project-entry",
                        "Workspace Project entries must be real directories",
                    ).to_dict(),
                }
            )
            continue
        try:
            project = load_project(entry, expected_id=entry.name)
        except AutoQuantValidationError as error:
            diagnostics.extend(_diagnostics("workspace", error))
            continue
        discovered_ids.add(project.manifest.id)
        projects.append(project)
    default_project = workspace.manifest.default_project
    if (
        selected_project is None
        and default_project is not None
        and default_project not in discovered_ids
    ):
        diagnostics.append(
            {
                "category": "workspace",
                **_issue(
                    workspace.configuration_path,
                    "workspace.default-project",
                    f"Default Project '{default_project}' does not exist",
                ).to_dict(),
            }
        )
    if selected_project is not None and not any(
        project.manifest.id == selected_project for project in projects
    ):
        raise AutoQuantValidationError(
            [
                _issue(
                    selected_project,
                    "workspace.project-missing",
                    f"Unknown Workspace Project: {selected_project}",
                )
            ]
        )
    return (
        {
            "name": workspace.manifest.name,
            "rootDir": str(workspace.root_dir),
            "projectsDir": str(workspace.projects_dir),
            "defaultProject": workspace.manifest.default_project,
            "configurationSource": workspace.configuration_source,
            "configurationPath": str(workspace.configuration_path),
        },
        projects,
        diagnostics,
    )


def _resolve_source(
    directory: str | Path,
    selected_project: str | None,
) -> tuple[
    str, Path, dict[str, Any] | None, list[ProjectContext], list[dict[str, str]]
]:
    raw = Path(directory).expanduser().absolute()
    if raw.is_symlink():
        raise AutoQuantValidationError(
            [_issue(raw, "path.symlink", "Studio input root cannot be a symlink")]
        )
    root = raw.resolve()
    is_project = (root / PROJECT_MANIFEST).is_file()
    is_workspace = (root / WORKSPACE_MANIFEST).is_file()
    if is_project and is_workspace:
        raise AutoQuantValidationError(
            [_issue(root, "path.ambiguous", "Studio root cannot be both types")]
        )
    if is_project:
        if selected_project is not None:
            raise AutoQuantValidationError(
                [
                    _issue(
                        selected_project,
                        "project.unexpected-selection",
                        "--project cannot select inside a direct Project",
                    )
                ]
            )
        return "project", root, None, [load_project(root)], []
    if is_workspace:
        workspace, projects, diagnostics = _workspace_projects(
            root,
            selected_project,
        )
        return "workspace", root, workspace, projects, diagnostics
    raise AutoQuantValidationError(
        [
            _issue(
                root,
                "path.not-autoquant",
                f"Not an AutoQuant Project or Workspace: {root}",
            )
        ]
    )


def _timeline(
    runs: list[dict[str, Any]],
    sessions: list[dict[str, Any]],
    run_reports: list[dict[str, Any]],
    reviews: list[dict[str, Any]],
    dossiers: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for run in runs:
        events.append(
            {
                "kind": "run",
                "id": run["id"],
                "at": run["startedAt"],
                "status": run["status"],
                "title": f"{run['studyId']} · {run['primaryMetric']}",
                "value": run["primaryValue"],
            }
        )
    for item in sessions:
        session = item["session"]
        events.append(
            {
                "kind": "session",
                "id": session["id"],
                "at": session["updatedAt"],
                "status": session["status"],
                "title": session["studyId"],
                "value": session["leader"]["value"],
            }
        )
        for experiment in item["experiments"]:
            events.append(
                {
                    "kind": "experiment",
                    "id": experiment["id"],
                    "at": experiment["completedAt"],
                    "status": experiment["verdict"],
                    "title": experiment["hypothesis"],
                    "value": experiment["candidateValue"],
                }
            )
        for campaign in item["campaigns"]:
            events.append(
                {
                    "kind": "campaign",
                    "id": campaign["id"],
                    "at": campaign["completedAt"],
                    "status": campaign["status"],
                    "title": campaign["reason"],
                    "value": campaign["experiments"],
                }
            )
        for report in item["reports"]:
            events.append(
                {
                    "kind": "report",
                    "id": report["id"],
                    "at": report["publishedAt"],
                    "status": "published",
                    "title": report["title"],
                    "value": report["findings"],
                }
            )
        for progress in item["progress"]:
            events.append(
                {
                    "kind": "progress",
                    "id": progress["campaignId"],
                    "at": progress["updatedAt"],
                    "status": progress["phase"],
                    "title": progress["message"],
                    "value": progress["turn"],
                    "mutable": True,
                }
            )
    for report in run_reports:
        events.append(
            {
                "kind": "report",
                "id": report["id"],
                "at": report["publishedAt"],
                "status": "published",
                "title": report["title"],
                "value": report["findings"],
            }
        )
    for review in reviews:
        events.append(
            {
                "kind": "review",
                "id": review["id"],
                "at": review["publishedAt"],
                "status": review["conclusion"],
                "title": review["title"],
                "value": review["claims"],
            }
        )
    for dossier in dossiers:
        events.append(
            {
                "kind": "dossier",
                "id": dossier["id"],
                "at": dossier["publishedAt"],
                "status": "published",
                "title": dossier["title"],
                "value": dossier["findings"],
            }
        )
    return sorted(
        events,
        key=lambda event: (event["at"], event["id"]),
        reverse=True,
    )[:100]


def _portfolio_metric_layers(result: dict[str, Any]) -> dict[str, Any] | None:
    metrics = result["metrics"]
    required = ("factor", "portfolio", "implementation", "robustness")
    if not all(isinstance(metrics.get(key), dict) for key in required):
        return None
    try:
        cost_stress = metrics["robustness"]["cost_stress"]
        adverse_cost_key = max(
            cost_stress,
            key=lambda item: float(item.removesuffix("bps")),
        )
        layers = {
            "kind": "portfolio",
            "researchHorizon": metrics.get("research_horizon"),
            "decisionCadence": (
                metrics["portfolio_mandate"]["implementationPolicy"]["decisionPolicy"]
                if isinstance(metrics.get("portfolio_mandate"), dict)
                else None
            ),
            "mandate": (
                {
                    "id": metrics["portfolio_mandate"]["id"],
                    "direction": metrics["portfolio_mandate"]["source"]["direction"],
                    "family": metrics["portfolio_mandate"]["construction"]["family"],
                    "grossLimit": metrics["portfolio_mandate"]["construction"][
                        "grossLimit"
                    ],
                    "maxAbsWeight": metrics["portfolio_mandate"]["construction"][
                        "maxAbsWeight"
                    ],
                    "assetMaxAbsWeights": metrics["portfolio_mandate"]["construction"][
                        "assetMaxAbsWeights"
                    ],
                    "assetPositionRoles": metrics["portfolio_mandate"]["construction"][
                        "assetPositionRoles"
                    ],
                    "positionRolesSource": metrics["portfolio_mandate"]["source"][
                        "assetPositionRoles"
                    ],
                    "longGrossLimit": metrics["portfolio_mandate"]["construction"][
                        "longGrossLimit"
                    ],
                    "shortGrossLimit": metrics["portfolio_mandate"]["construction"][
                        "shortGrossLimit"
                    ],
                    "benchmark": metrics["portfolio_mandate"]["construction"][
                        "benchmark"
                    ],
                    "policySource": metrics["portfolio_mandate"]["source"][
                        "portfolioPolicy"
                    ],
                    "tradableAssets": metrics["portfolio_mandate"]["tradableAssets"],
                    "contextAssets": metrics["portfolio_mandate"]["contextAssets"],
                    "riskPolicy": metrics["portfolio_mandate"]["construction"][
                        "riskPolicy"
                    ],
                    "implementationPolicy": metrics["portfolio_mandate"][
                        "implementationPolicy"
                    ],
                }
                if isinstance(metrics.get("portfolio_mandate"), dict)
                else None
            ),
            "factor": {
                "validationRankIc": metrics["factor"]["validation"]["mean_rank_ic"],
                "testRankIc": metrics["factor"]["test"]["mean_rank_ic"],
            },
            "portfolio": {
                "validationNetSharpe": metrics["portfolio"]["validation"]["net"][
                    "sharpe"
                ],
                "testNetSharpe": metrics["portfolio"]["test"]["net"]["sharpe"],
                "testAnnualReturn": metrics["portfolio"]["test"]["net"][
                    "annual_return"
                ],
                "testMaximumDrawdown": metrics["portfolio"]["test"]["net"][
                    "maximum_drawdown"
                ],
            },
            "selection": metrics.get("research_integrity"),
            "implementation": {
                "testAnnualizedTurnover": metrics["implementation"]["test"][
                    "annualized_one_way_turnover"
                ],
                "testCostDrag": metrics["implementation"]["test"]["total_cost_drag"],
                "testMaximumParticipation": metrics["implementation"]["test"][
                    "maximum_volume_participation"
                ],
            },
            "robustness": {
                "testAdverseCostSharpe": cost_stress[adverse_cost_key]["test"][
                    "sharpe"
                ],
                "adverseCostBps": float(adverse_cost_key.removesuffix("bps")),
                "testExtraDelaySharpe": metrics["robustness"]["extra_delay"]["test"][
                    "sharpe"
                ],
            },
            "constraintsPassed": metrics["constraint_audit"]["passed"],
        }
        signal_policy = metrics.get("signal_policy")
        attribution = metrics.get("attribution")
        layers["signalPolicy"] = None
        layers["attribution"] = None
        layers["liquidityCapacity"] = None
        layers["executedBookRisk"] = None
        layers["positionLifecycle"] = None
        layers["parameterNeighborhood"] = None
        layers["translationRobustness"] = None
        if isinstance(signal_policy, dict):
            validation_policy = signal_policy.get("validation", {})
            comparison = signal_policy.get(
                "hysteresis_comparison",
                {},
            ).get("validation", {})
            if isinstance(validation_policy, dict) and isinstance(
                comparison,
                dict,
            ):
                layers["signalPolicy"] = {
                    "validationStateChangeRate": validation_policy.get(
                        "state_change_rate"
                    ),
                    "validationEntries": validation_policy.get("entries"),
                    "validationExits": validation_policy.get("exits"),
                    "validationReversals": validation_policy.get("reversals"),
                    "validationTransitionReductionRate": comparison.get(
                        "transition_reduction_rate"
                    ),
                    "validationImplementationTurnoverReduction": comparison.get(
                        "implementation_turnover_reduction"
                    ),
                }
        if isinstance(attribution, dict):
            validation_attribution = attribution.get("validation", {})
            if isinstance(validation_attribution, dict):
                reconciliation = validation_attribution.get(
                    "reconciliation",
                    {},
                )
                concentration = validation_attribution.get(
                    "concentration",
                    {},
                )
                layers["attribution"] = {
                    "validationReconciliationPassed": reconciliation.get("passed"),
                    "validationMaximumAbsoluteNetContributionShare": (
                        concentration.get("maximum_absolute_net_contribution_share")
                    ),
                    "validationAbsoluteNetContributionHhi": concentration.get(
                        "absolute_net_contribution_hhi"
                    ),
                    "validationMaximumAbsoluteRiskContributionShare": (
                        concentration.get(
                            "maximum_absolute_variance_contribution_share"
                        )
                    ),
                }
        capacity = metrics.get("liquidity_capacity")
        if isinstance(capacity, dict):
            validation_capacity = capacity.get("validation", {})
            conservative = (
                validation_capacity.get("capacity_1pct", {})
                if isinstance(validation_capacity, dict)
                else {}
            )
            if isinstance(conservative, dict):
                layers["liquidityCapacity"] = {
                    "validationTradeDateCoverage": validation_capacity.get(
                        "trade_date_coverage"
                    ),
                    "validationTenthPercentileNav1Pct": conservative.get(
                        "tenth_percentile_nav"
                    ),
                    "validationReferenceNavBreachRate1Pct": conservative.get(
                        "reference_nav_breach_rate"
                    ),
                    "selectionAuthority": capacity.get("policy", {}).get(
                        "selection_authority"
                    ),
                }
        execution_risk = metrics.get("execution_risk")
        if isinstance(execution_risk, dict):
            validation_execution_risk = execution_risk.get(
                "validation",
                {},
            )
            if isinstance(validation_execution_risk, dict):
                layers["executedBookRisk"] = {
                    "validationForecastCoverage": (
                        validation_execution_risk.get("forecast_coverage")
                    ),
                    "validationPretradeBreachDates": (
                        validation_execution_risk.get("pretrade_breach_dates")
                    ),
                    "validationRiskRebalanceOverrideDates": (
                        validation_execution_risk.get("risk_rebalance_override_dates")
                    ),
                    "validationExecutedBreachDates": (
                        validation_execution_risk.get("executed_breach_dates")
                    ),
                    "validationMaximumExecutedForecastAnnualized": (
                        validation_execution_risk.get(
                            "maximum_executed_forecast_annualized"
                        )
                    ),
                    "selectionAuthority": execution_risk.get(
                        "policy",
                        {},
                    ).get("selection_authority"),
                }
        lifecycle = metrics.get("position_lifecycle")
        if isinstance(lifecycle, dict):
            validation_lifecycle = lifecycle.get("validation", {})
            if isinstance(validation_lifecycle, dict):
                layers["positionLifecycle"] = {
                    "validationCompleteEpisodes": (
                        validation_lifecycle.get("complete_episodes")
                    ),
                    "validationCompleteEpisodeWinRate": (
                        validation_lifecycle.get("complete_episode_win_rate")
                    ),
                    "validationMedianCompleteHoldingBars": (
                        validation_lifecycle.get("median_complete_holding_bars")
                    ),
                    "validationCompletePayoffRatio": (
                        validation_lifecycle.get("complete_payoff_ratio")
                    ),
                    "validationIntentMismatchRate": (
                        validation_lifecycle.get("intent_mismatch_rate")
                    ),
                    "selectionAuthority": lifecycle.get(
                        "policy",
                        {},
                    ).get("selection_authority"),
                }
        neighborhood = metrics.get("parameter_neighborhood")
        if isinstance(neighborhood, dict):
            validation_neighborhood = neighborhood.get(
                "validation",
                {},
            )
            aggregate = (
                validation_neighborhood.get("aggregate", {})
                if isinstance(validation_neighborhood, dict)
                else {}
            )
            if isinstance(aggregate, dict):
                layers["parameterNeighborhood"] = {
                    "validationConfigurationCount": aggregate.get(
                        "configuration_count"
                    ),
                    "validationPositiveNetSharpeRate": aggregate.get(
                        "positive_net_sharpe_rate"
                    ),
                    "validationSignAgreementWithBaseRate": aggregate.get(
                        "sign_agreement_with_base_rate"
                    ),
                    "validationMinimumNetSharpe": aggregate.get("minimum_net_sharpe"),
                    "validationWorstNetSharpeDelta": aggregate.get(
                        "worst_net_sharpe_delta"
                    ),
                    "selectionAuthority": neighborhood.get(
                        "policy",
                        {},
                    ).get("selection_authority"),
                }
        translation = metrics.get("translation_robustness")
        if isinstance(translation, dict):
            diagnosis = translation.get("diagnosis")
            if isinstance(diagnosis, dict):
                layers["translationRobustness"] = {
                    "applicable": translation.get("applicable"),
                    "reason": translation.get("reason"),
                    "validationStatus": diagnosis.get("status"),
                    "minimumActiveStateAgreementRate": diagnosis.get(
                        "minimum_active_state_agreement_rate"
                    ),
                    "maximumMeanAbsoluteTargetDelta": diagnosis.get(
                        "maximum_mean_absolute_target_delta"
                    ),
                    "selectionAuthority": translation.get("policy", {}).get(
                        "selection_authority"
                    ),
                }
        return layers
    except (KeyError, TypeError):
        return None


def _factor_metric_layers(result: dict[str, Any]) -> dict[str, Any] | None:
    metrics = result["metrics"]
    if not all(isinstance(metrics.get(key), dict) for key in ("validation", "test")):
        return None
    try:
        layers = {
            "kind": "factor",
            "researchHorizon": metrics.get("research_horizon"),
            "factorOutcome": metrics.get("factor_outcome"),
            "decisionCadence": (
                metrics["portfolio_mandate"]["implementationPolicy"]["decisionPolicy"]
                if isinstance(metrics.get("portfolio_mandate"), dict)
                else None
            ),
            "validationMeanIc": metrics["validation"]["mean_ic"],
            "validationPearsonIc": (
                metrics["validation"].get("pearson_ic", {}).get("mean_ic")
            ),
            "validationIcir": metrics["validation"]["icir"],
            "testMeanIc": metrics["test"]["mean_ic"],
            "testIcir": metrics["test"]["icir"],
            "meanCoverage": metrics["mean_coverage"],
            "meanRankTurnover": metrics["mean_rank_turnover"],
            "selection": metrics.get("research_integrity"),
        }
        horizon_quality = metrics.get("horizon_quality")
        quantiles = metrics.get("quantile_analysis")
        stability = metrics.get("stability")
        styles = metrics.get("style_correlations")
        layers.update(
            {
                "validationHacTStatistic": None,
                "validationFarthestHorizonMeanIc": None,
                "farthestForwardBars": None,
                "validationQuantileSpread": None,
                "validationQuantileMonotonicity": None,
                "validationWorstFoldMeanIc": None,
                "validationMaximumAbsoluteStyleCorrelation": None,
                "validationRegimesObserved": None,
            }
        )
        hac = metrics["validation"].get("hac")
        if isinstance(hac, dict):
            layers["validationHacTStatistic"] = hac.get("t_statistic")
        if isinstance(horizon_quality, dict):
            diagnostic_bars = metrics.get("research_horizon", {}).get(
                "diagnosticForwardBars",
                [],
            )
            if diagnostic_bars:
                farthest = int(diagnostic_bars[-1])
                layers["farthestForwardBars"] = farthest
                layers["validationFarthestHorizonMeanIc"] = (
                    horizon_quality.get(str(farthest), {})
                    .get("validation", {})
                    .get("mean_ic")
                )
        if isinstance(quantiles, dict):
            primary = str(
                metrics.get("research_horizon", {}).get(
                    "primaryForwardBars",
                    1,
                )
            )
            validation_quantiles = quantiles.get(primary, {}).get("validation", {})
            layers["validationQuantileGroups"] = 3
            layers["validationQuantileSpread"] = validation_quantiles.get(
                "high_minus_low"
            )
            layers["validationQuantileMonotonicity"] = validation_quantiles.get(
                "monotonicity"
            )
        if isinstance(stability, dict):
            folds = stability.get("chronological_folds", {})
            fold_values = [
                item.get("mean_ic")
                for name, item in folds.items()
                if name.startswith("validation_") and isinstance(item, dict)
            ]
            finite_folds = [
                float(value) for value in fold_values if isinstance(value, (int, float))
            ]
            if finite_folds:
                layers["validationWorstFoldMeanIc"] = min(finite_folds)
            regimes = stability.get("causal_regimes", {}).get("validation", {})
            if isinstance(regimes, dict):
                layers["validationRegimesObserved"] = sum(
                    1
                    for item in regimes.values()
                    if isinstance(item, dict)
                    and isinstance(item.get("mean_ic"), (int, float))
                )
        if isinstance(styles, dict):
            validation_styles = styles.get("validation", {})
            style_values = [
                item.get("mean_rank_correlation")
                for item in validation_styles.values()
                if isinstance(item, dict)
            ]
            finite_styles = [
                abs(float(value))
                for value in style_values
                if isinstance(value, (int, float))
            ]
            if finite_styles:
                layers["validationMaximumAbsoluteStyleCorrelation"] = max(finite_styles)
        return layers
    except (KeyError, TypeError):
        return None


def _rl_metric_layers(result: dict[str, Any]) -> dict[str, Any] | None:
    metrics = result["metrics"]
    if not all(
        isinstance(metrics.get(key), dict)
        for key in ("rl", "baselines", "comparison", "configuration")
    ):
        return None
    try:
        aggregate = metrics["rl"]["aggregate"]
        comparison = metrics["comparison"]
        return {
            "kind": "rl-policy",
            "researchHorizon": metrics.get("research_horizon"),
            "mandate": (
                {
                    "id": metrics["portfolio_mandate"]["id"],
                    "direction": metrics["portfolio_mandate"]["source"]["direction"],
                    "family": metrics["portfolio_mandate"]["construction"]["family"],
                    "grossLimit": metrics["portfolio_mandate"]["construction"][
                        "grossLimit"
                    ],
                    "maxAbsWeight": metrics["portfolio_mandate"]["construction"][
                        "maxAbsWeight"
                    ],
                    "assetMaxAbsWeights": metrics["portfolio_mandate"]["construction"][
                        "assetMaxAbsWeights"
                    ],
                    "assetPositionRoles": metrics["portfolio_mandate"]["construction"][
                        "assetPositionRoles"
                    ],
                    "positionRolesSource": metrics["portfolio_mandate"]["source"][
                        "assetPositionRoles"
                    ],
                    "longGrossLimit": metrics["portfolio_mandate"]["construction"][
                        "longGrossLimit"
                    ],
                    "shortGrossLimit": metrics["portfolio_mandate"]["construction"][
                        "shortGrossLimit"
                    ],
                    "benchmark": metrics["portfolio_mandate"]["construction"][
                        "benchmark"
                    ],
                    "policySource": metrics["portfolio_mandate"]["source"][
                        "portfolioPolicy"
                    ],
                    "tradableAssets": metrics["portfolio_mandate"]["tradableAssets"],
                    "contextAssets": metrics["portfolio_mandate"]["contextAssets"],
                    "riskPolicy": metrics["portfolio_mandate"]["construction"][
                        "riskPolicy"
                    ],
                    "implementationPolicy": metrics["portfolio_mandate"][
                        "implementationPolicy"
                    ],
                }
                if isinstance(metrics.get("portfolio_mandate"), dict)
                else None
            ),
            "validationMeanNetSharpe": metrics["validation_mean_net_sharpe"],
            "testMeanNetSharpe": aggregate["test_net_sharpe"]["mean"],
            "validationSeedFoldStd": aggregate["validation_net_sharpe"][
                "standard_deviation"
            ],
            "testSeedFoldStd": aggregate["test_net_sharpe"]["standard_deviation"],
            "validationBaselineAdvantage": comparison[
                "mean_validation_advantage_vs_best_baseline"
            ],
            "validationCandidateFactorAdvantage": comparison.get(
                "mean_validation_advantage_vs_candidate_factor"
            ),
            "validationCandidateActionFrequency": comparison.get(
                "mean_validation_candidate_action_frequency"
            ),
            "failureRate": aggregate["failure_rate"],
            "folds": len(metrics["configuration"]["folds"]),
            "seeds": len(metrics["configuration"]["seeds"]),
            "policyBehavior": (
                {
                    "validationMeanActionRunLength": metrics["policy_rationale"][
                        "validation"
                    ]["mean_action_run_length"],
                    "validationTransitionRate": metrics["policy_rationale"][
                        "validation"
                    ]["transition_rate"],
                    "validationRetentionRate": metrics["policy_rationale"][
                        "validation"
                    ]["retention_rate"],
                    "validationMedianActionMargin": metrics["policy_rationale"][
                        "validation"
                    ]["median_action_margin"],
                    "validationTieRate": metrics["policy_rationale"]["validation"][
                        "tie_rate"
                    ],
                    "selectionAuthority": metrics["policy_rationale"]["policy"][
                        "selection_authority"
                    ],
                }
                if isinstance(metrics.get("policy_rationale"), dict)
                else None
            ),
            "factorOpportunity": (
                {
                    "validationOracleHitRate": metrics["factor_opportunity"][
                        "validation"
                    ]["oracle_hit_rate"],
                    "validationMeanSelectedRank": metrics["factor_opportunity"][
                        "validation"
                    ]["mean_selected_rank"],
                    "validationMeanRealizedRegret": metrics["factor_opportunity"][
                        "validation"
                    ]["mean_realized_regret"],
                    "validationCandidateOracleFrequency": metrics["factor_opportunity"][
                        "validation"
                    ]["candidate"]["oracle_frequency"],
                    "validationCandidateMissedOpportunityRate": metrics[
                        "factor_opportunity"
                    ]["validation"]["candidate"]["missed_opportunity_rate"],
                    "selectionAuthority": metrics["factor_opportunity"]["policy"][
                        "selection_authority"
                    ],
                }
                if isinstance(metrics.get("factor_opportunity"), dict)
                else None
            ),
            "executedBookRisk": (
                {
                    "validationForecastCoverage": metrics["execution_risk"][
                        "validation"
                    ]["forecast_coverage"],
                    "validationRiskRebalanceOverrideDates": metrics["execution_risk"][
                        "validation"
                    ]["risk_rebalance_override_dates"],
                    "validationExecutedBreachDates": metrics["execution_risk"][
                        "validation"
                    ]["executed_breach_dates"],
                    "selectionAuthority": metrics["execution_risk"]["policy"][
                        "selection_authority"
                    ],
                }
                if isinstance(metrics.get("execution_risk"), dict)
                else None
            ),
        }
    except (KeyError, TypeError):
        return None


def _run_metric_layers(result: dict[str, Any]) -> dict[str, Any] | None:
    return (
        _portfolio_metric_layers(result)
        or _rl_metric_layers(result)
        or _factor_metric_layers(result)
    )


def _project_snapshot(
    project: ProjectContext, workspace_root: Path | None = None
) -> dict[str, Any]:
    diagnostics: list[dict[str, str]] = []
    program_path = confined_path(
        project.root_dir,
        project.manifest.research_program,
        "project/research_program",
    )
    studies_raw, issues = _read_category("studies", lambda: list_studies(project))
    diagnostics.extend(issues)
    runs_raw, issues = _read_category("runs", lambda: list_runs(project))
    diagnostics.extend(issues)
    sessions_raw, issues = _read_category("sessions", lambda: list_sessions(project))
    diagnostics.extend(issues)
    intake_raw, issues = _read_category(
        "intake",
        lambda: load_project_intake(project),
    )
    diagnostics.extend(issues)
    intake = intake_raw if isinstance(intake_raw, dict) else None
    if intake is not None:
        intake["study"]["marketData"] = recorded_market_data()
        intake_command = (
            _command(
                "run.execute",
                [
                    "aq",
                    "run",
                    "execute",
                    str(project.root_dir),
                    "--study",
                    intake["study"]["id"],
                    "--json",
                ],
                "creates-artifact",
            )
            if intake["manifest"]["status"] == "ready-for-run"
            else _command(
                "session.start",
                [
                    "aq",
                    "session",
                    "start",
                    str(project.root_dir),
                    "--study",
                    intake["study"]["id"],
                    "--request",
                    str(project.root_dir / intake["manifest"]["requestPath"]),
                    "--json",
                ],
                "creates-artifact",
            )
        )
        intake = {
            **intake,
            "commands": [intake_command],
        }
    research_program_status = None
    try:
        research_program_status = load_research_program(
            project,
            optional=True,
        )
        if research_program_status is not None:
            research_program_status["marketData"] = recorded_market_data()
            for lane in research_program_status["lanes"]:
                lane["marketData"] = recorded_market_data()
                lane["study"]["marketData"] = recorded_market_data()
            for gate in research_program_status["progression"]["gates"]:
                gate["marketData"] = recorded_market_data()
    except AutoQuantValidationError as error:
        diagnostics.extend(_diagnostics("research-program", error))
    agent_work_brief_raw, issues = _read_category(
        "agent-work-brief",
        lambda: build_agent_work_brief(project),
    )
    diagnostics.extend(issues)
    agent_work_brief = (
        agent_work_brief_raw if isinstance(agent_work_brief_raw, dict) else None
    )
    external_holdout_raw, issues = _read_category(
        "external-holdout",
        lambda: load_holdout_status(
            project,
            optional=True,
            include_evidence=True,
        ),
    )
    diagnostics.extend(issues)
    external_holdout = (
        external_holdout_raw if isinstance(external_holdout_raw, dict) else None
    )
    if external_holdout is not None:
        holdout_action = external_holdout["nextAction"]
        if intake is not None:
            intake["commands"] = [holdout_action] if holdout_action is not None else []
        if research_program_status is not None:
            research_program_status = {
                **research_program_status,
                "recommendedLaneId": None,
                "recommendedAction": holdout_action,
                "lanes": [
                    {
                        **lane,
                        "commands": [
                            command
                            for command in lane["commands"]
                            if command["effect"] == "read-only"
                        ],
                    }
                    for lane in research_program_status["lanes"]
                ],
            }
    dossier_bundle, issues = _read_category(
        "dossiers",
        lambda: {
            "status": load_dossier_status(project, optional=True),
            "items": [item.to_dict() for item in list_dossiers(project)],
        },
    )
    diagnostics.extend(issues)
    if isinstance(dossier_bundle, dict):
        dossier_status = dossier_bundle["status"]
        dossiers = dossier_bundle["items"]
    else:
        dossier_status = None
        dossiers = []
    if dossier_status is not None and dossier_status.get("latestDossier"):
        dossier_status["latestDossier"]["marketData"] = recorded_market_data()
    if external_holdout is not None and dossier_status is not None:
        dossier_status = {
            **dossier_status,
            "nextAction": external_holdout["nextAction"],
        }
    studies = []
    for item in studies_raw:
        summary = item.to_dict()
        try:
            study = load_study(project, item.id)
            snapshot = load_study_dataset_snapshot(project, study)
            summary["dataset"] = study.definition.to_dict()["dataset"]
            summary["datasetHash"] = study.dataset_hash
            summary["marketData"] = recorded_market_data()
            summary["researchRequest"] = study.definition.to_dict().get(
                "research_request"
            )
            summary["upstreamEvidence"] = study.definition.to_dict().get(
                "upstream_evidence"
            )
            summary["datasetContext"] = (
                dataset_snapshot_class_context(snapshot)
                if snapshot is not None
                else None
            )
            if (
                intake
                and item.id == intake["study"]["id"]
                and not any(run.study_id == item.id for run in runs_raw)
            ):
                # The bound parameters are an extra on the intake card: a Study whose sources
                # cannot be read for them still lists, without the field.
                try:
                    parameters = bound_factor_parameters(project, study, intake)
                except AutoQuantValidationError:
                    raise
                except (ValueError, OSError, KeyError):
                    parameters = None
                if parameters is not None:
                    intake["study"]["factorParameters"] = parameters
        except AutoQuantValidationError as error:
            diagnostics.extend(_diagnostics(f"study-dataset:{item.id}", error))
        studies.append(summary)
    runs: list[dict[str, Any]] = []
    from .factor_cards import compact_evidence
    from .run_history import history_row

    for item in runs_raw:
        summary = item.to_dict()
        verified_run = load_run(project, item.id)
        summary["history"] = history_row(verified_run, intake=intake)
        summary["endedAt"] = summary["history"]["endedAt"]
        run_result = verified_run.result
        summary["summary"] = run_result["summary"]
        summary["errors"] = run_result["errors"]
        summary["failureDisposition"] = run_failure_disposition(run_result)
        summary["researchRequest"] = run_result.get("researchRequest")
        summary["upstreamEvidence"] = run_result.get("upstreamEvidence")
        metric_layers = _run_metric_layers(run_result)
        if metric_layers is not None:
            summary["metricLayers"] = metric_layers
        runs.append(summary)

    def current_program_run(lane_id: str):
        if research_program_status is None:
            return None
        lane = next(
            (
                item
                for item in research_program_status["lanes"]
                if item["id"] == lane_id
            ),
            None,
        )
        if (
            lane is None
            or not lane["currentRun"]
            or lane["latestRun"] is None
            or lane["latestRun"]["status"] != "succeeded"
        ):
            return None
        return next(
            (item for item in runs_raw if item.id == lane["latestRun"]["id"]),
            None,
        )

    factor_explorer = None
    factor_withheld = None
    factor_candidate = current_program_run("factor")
    if research_program_status is None:
        factor_candidate = next(
            (
                item
                for item in reversed(runs_raw)
                if item.status == "succeeded"
                and item.primary_metric == "validation_mean_ic"
            ),
            None,
        )
    if factor_candidate is not None and declares_explorer(
        factor_run := load_run(project, factor_candidate.id), "factor"
    ):
        history = next(r["history"] for r in runs if r["id"] == factor_candidate.id)
        try:
            factor_explorer = load_factor_diagnostics(
                project,
                factor_candidate.id,
                point_limit=DEFAULT_FACTOR_POINTS,
                workspace_root=workspace_root,
            )
            history.update(
                compact_evidence(factor_explorer, history["testAuditVisible"])
            )
            if not factor_page_visible(factor_run, factor_explorer):
                factor_withheld = {"code": AUDIT_WITHHELD, "runId": factor_candidate.id}
        except Exception as error:
            factor_explorer = None
            diagnostics.extend(_explorer_issues("factor", history, error))
    portfolio_explorer = None
    portfolio_candidate = current_program_run("portfolio")
    if research_program_status is None:
        portfolio_candidate = next(
            (
                item
                for item in reversed(runs_raw)
                if item.status == "succeeded"
                and item.primary_metric == "validation_net_sharpe"
            ),
            None,
        )
    if portfolio_candidate is not None and declares_explorer(
        load_run(project, portfolio_candidate.id), "portfolio"
    ):
        history = next(r["history"] for r in runs if r["id"] == portfolio_candidate.id)
        try:
            portfolio_explorer = load_portfolio_diagnostics(
                project,
                portfolio_candidate.id,
                point_limit=DEFAULT_PORTFOLIO_POINTS,
            )
            from .portfolio_cards import compact_portfolio

            history.update(compact_portfolio(portfolio_explorer))
        except Exception as error:
            portfolio_explorer = None
            diagnostics.extend(_explorer_issues("portfolio", history, error))
    rl_explorer = None
    rl_candidate = current_program_run("rl")
    if research_program_status is None:
        rl_candidate = next(
            (
                item
                for item in reversed(runs_raw)
                if item.status == "succeeded"
                and item.primary_metric == "validation_mean_net_sharpe"
            ),
            None,
        )
    if rl_candidate is not None:
        try:
            rl_explorer = load_rl_diagnostics(
                project,
                rl_candidate.id,
                point_limit=DEFAULT_RL_POINTS,
            )
        except AutoQuantValidationError as error:
            diagnostics.extend(
                _diagnostics(
                    f"rl-explorer:{rl_candidate.id}",
                    error,
                )
            )
    book_risk_explorer = None
    book_risk_candidate = next(
        (
            item
            for item in reversed(runs_raw)
            if item.status == "succeeded"
            and item.primary_metric == "current_component_risk_hhi"
        ),
        None,
    )
    if book_risk_candidate is not None:
        try:
            book_risk_explorer = load_book_risk_diagnostics(
                project,
                book_risk_candidate.id,
                point_limit=DEFAULT_BOOK_RISK_POINTS,
            )
        except AutoQuantValidationError as error:
            diagnostics.extend(
                _diagnostics(
                    f"book-risk-explorer:{book_risk_candidate.id}",
                    error,
                )
            )
    event_study_explorer = None
    event_study_candidate = next(
        (
            item
            for item in reversed(runs_raw)
            if item.status == "succeeded"
            and item.primary_metric == "primary_eligible_event_count"
        ),
        None,
    )
    if event_study_candidate is not None:
        try:
            event_study_explorer = load_event_study_diagnostics(
                project,
                event_study_candidate.id,
            )
        except AutoQuantValidationError as error:
            diagnostics.extend(
                _diagnostics(
                    f"event-study-explorer:{event_study_candidate.id}",
                    error,
                )
            )
    book_path_stress_explorer = None
    book_path_stress_candidate = next(
        (
            item
            for item in reversed(runs_raw)
            if item.status == "succeeded"
            and item.primary_metric == "worst_terminal_book_return"
        ),
        None,
    )
    if book_path_stress_candidate is not None:
        try:
            book_path_stress_explorer = load_book_path_stress_diagnostics(
                project,
                book_path_stress_candidate.id,
            )
        except AutoQuantValidationError as error:
            diagnostics.extend(
                _diagnostics(
                    f"book-path-stress-explorer:{book_path_stress_candidate.id}",
                    error,
                )
            )
    allocation_explorer = None
    allocation_candidate = next(
        (
            item
            for item in reversed(runs_raw)
            if item.status == "succeeded"
            and item.primary_metric == "validation_net_sharpe_advantage"
        ),
        None,
    )
    if allocation_candidate is not None:
        try:
            allocation_explorer = load_allocation_diagnostics(
                project,
                allocation_candidate.id,
                points=DEFAULT_ALLOCATION_POINTS,
            )
        except AutoQuantValidationError as error:
            diagnostics.extend(
                _diagnostics(
                    f"allocation-explorer:{allocation_candidate.id}",
                    error,
                )
            )
    run_reports: list[dict[str, Any]] = []
    try:
        run_reports = [item.to_dict() for item in list_run_reports(project)]
    except AutoQuantValidationError as error:
        diagnostics.extend(_diagnostics("run-reports", error))
    reviews: list[dict[str, Any]] = []
    try:
        reviews = [item.to_dict() for item in list_reviews(project)]
    except AutoQuantValidationError as error:
        diagnostics.extend(_diagnostics("reviews", error))
    sessions: list[dict[str, Any]] = []
    for summary in sessions_raw:
        try:
            session = load_session(project, summary.id)
            snapshot = session_snapshot(project, session)
            campaigns = [item.to_dict() for item in list_campaigns(project, session)]
            reports = [item.to_dict() for item in list_reports(project, session)]
            progress = list_campaign_progress(session)
            decision_matrix = None
            try:
                decision_matrix = load_session_decision_matrix(
                    project,
                    session.manifest["id"],
                    trial_limit=STUDIO_COMPARISON_TRIALS,
                )
            except AutoQuantValidationError as error:
                diagnostics.extend(
                    _diagnostics(
                        f"session-comparison:{session.manifest['id']}",
                        error,
                    )
                )
            authority = snapshot["authority"]
            authority["marketData"] = recorded_market_data()
            # A stale Session needs a new Session but leaves its Project valid; any
            # other authority issue is damage and still invalidates the Project.
            stale = next(
                (
                    issue
                    for issue in authority["issues"]
                    if issue["code"] in SESSION_STALE_CODES
                ),
                None,
            )
            diagnostics.extend(
                {
                    "category": "session-authority",
                    **issue,
                }
                for issue in authority["issues"]
                if issue["code"] not in SESSION_STALE_CODES
            )
            sessions.append(
                {
                    "session": snapshot["session"],
                    "worktree": snapshot["worktree"],
                    "candidate": snapshot["candidate"],
                    "delegation": snapshot["delegation"],
                    "selectionIntegrity": snapshot["selectionIntegrity"],
                    "decisionMatrix": decision_matrix,
                    "authority": authority,
                    "stale": (
                        {"code": stale["code"], "reason": stale["message"]}
                        if stale is not None
                        else None
                    ),
                    "experiments": snapshot["experiments"],
                    "campaigns": campaigns,
                    "reports": reports,
                    "progress": progress,
                    "commands": _session_commands(project, session, reports),
                }
            )
        except AutoQuantValidationError as error:
            diagnostics.extend(_diagnostics(f"session:{summary.id}", error))
    from .factor_run_roles import identify_factor_history

    identify_factor_history(runs, sessions)
    verdicts = {"KEEP": 0, "REVERT": 0, "CRASH": 0}
    for item in sessions:
        for experiment in item["experiments"]:
            verdict = experiment["verdict"]
            verdicts[verdict] += 1
    commands: list[dict[str, Any]] = []
    if factor_explorer is not None:
        commands.append(
            _command(
                "run.factor",
                [
                    "aq",
                    "run",
                    "factor",
                    str(project.root_dir),
                    "--run",
                    factor_explorer["run"]["id"],
                    "--json",
                ],
                "read-only",
            )
        )
    if portfolio_explorer is not None:
        commands.append(
            _command(
                "run.portfolio",
                [
                    "aq",
                    "run",
                    "portfolio",
                    str(project.root_dir),
                    "--run",
                    portfolio_explorer["run"]["id"],
                    "--json",
                ],
                "read-only",
            )
        )
    if rl_explorer is not None:
        commands.append(
            _command(
                "run.rl",
                [
                    "aq",
                    "run",
                    "rl",
                    str(project.root_dir),
                    "--run",
                    rl_explorer["run"]["id"],
                    "--json",
                ],
                "read-only",
            )
        )
    if book_risk_explorer is not None:
        commands.append(
            _command(
                "run.book-risk",
                [
                    "aq",
                    "run",
                    "book-risk",
                    str(project.root_dir),
                    "--run",
                    book_risk_explorer["run"]["id"],
                    "--json",
                ],
                "read-only",
            )
        )
    if event_study_explorer is not None:
        commands.append(
            _command(
                "run.event-study",
                [
                    "aq",
                    "run",
                    "event-study",
                    str(project.root_dir),
                    "--run",
                    event_study_explorer["run"]["id"],
                    "--json",
                ],
                "read-only",
            )
        )
    if book_path_stress_explorer is not None:
        commands.append(
            _command(
                "run.book-path-stress",
                [
                    "aq",
                    "run",
                    "book-path-stress",
                    str(project.root_dir),
                    "--run",
                    book_path_stress_explorer["run"]["id"],
                    "--json",
                ],
                "read-only",
            )
        )
    if allocation_explorer is not None:
        commands.append(
            _command(
                "run.allocation",
                [
                    "aq",
                    "run",
                    "allocation",
                    str(project.root_dir),
                    "--run",
                    allocation_explorer["run"]["id"],
                    "--json",
                ],
                "read-only",
            )
        )
    if research_program_status is not None:
        commands.append(
            _command(
                "project.program",
                [
                    "aq",
                    "project",
                    "program",
                    str(project.root_dir),
                    "--json",
                ],
                "read-only",
            )
        )
    if reviews:
        commands.append(
            _command(
                "review.show",
                [
                    "aq",
                    "review",
                    "show",
                    str(project.root_dir),
                    "--review",
                    reviews[-1]["id"],
                    "--json",
                ],
                "read-only",
            )
        )
    if (
        external_holdout is None
        and dossier_status is not None
        and dossier_status["nextAction"] is not None
    ):
        commands.append(dossier_status["nextAction"])
    if external_holdout is not None and external_holdout["nextAction"] is not None:
        commands.append(external_holdout["nextAction"])
    return {
        "id": project.manifest.id,
        "name": project.manifest.name,
        "description": project.manifest.description,
        "rootDir": str(project.root_dir),
        "researchProgram": {
            "path": str(program_path),
            "text": program_path.read_text(encoding="utf-8"),
        },
        "researchProgramStatus": research_program_status,
        "agentWorkBrief": agent_work_brief,
        "agentWorkBriefHash": (
            hash_json(agent_work_brief) if agent_work_brief is not None else None
        ),
        "externalHoldout": external_holdout,
        "dossierStatus": dossier_status,
        "dossiers": dossiers,
        "runReports": run_reports,
        "reviews": reviews,
        "intake": intake,
        "factorExplorer": factor_explorer,
        **({"factorExplorerWithheld": factor_withheld} if factor_withheld else {}),
        "noiseFrontier": factor_noise_frontier(sessions, runs),
        "portfolioExplorer": portfolio_explorer,
        "rlExplorer": rl_explorer,
        "bookRiskExplorer": book_risk_explorer,
        "eventStudyExplorer": event_study_explorer,
        "bookPathStressExplorer": book_path_stress_explorer,
        "allocationExplorer": allocation_explorer,
        "commands": commands,
        "valid": not diagnostics,
        "marketData": recorded_market_data(),
        "diagnostics": diagnostics,
        "counts": {
            "studies": len(studies),
            "runs": len(runs),
            "sessions": len(sessions),
            "activeSessions": sum(
                item["session"]["status"] == "active" for item in sessions
            ),
            "campaigns": sum(len(item["campaigns"]) for item in sessions),
            "runningCampaigns": sum(len(item["progress"]) for item in sessions),
            "delegatedSessions": sum(
                item["delegation"] is not None for item in sessions
            ),
            "reports": len(run_reports)
            + sum(len(item["reports"]) for item in sessions),
            "reviews": len(reviews),
            "dossiers": len(dossiers),
            "verdicts": verdicts,
        },
        "studies": studies,
        "runs": runs,
        "sessions": sessions,
        "timeline": _timeline(runs, sessions, run_reports, reviews, dossiers),
    }


def _command(command_id: str, argv: list[str], effect: str) -> dict[str, Any]:
    return {
        "id": command_id,
        "argv": argv,
        "display": shlex.join(argv),
        "effect": effect,
    }


def _session_commands(
    project: ProjectContext,
    session,
    reports: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    commands = [
        _command(
            "session.show",
            [
                "aq",
                "session",
                "show",
                str(project.root_dir),
                "--session",
                session.manifest["id"],
                "--json",
            ],
            "read-only",
        ),
        _command(
            "session.compare",
            [
                "aq",
                "session",
                "compare",
                str(project.root_dir),
                "--session",
                session.manifest["id"],
                "--json",
            ],
            "read-only",
        ),
    ]
    if session.delegation is not None and session.manifest["status"] == "active":
        commands.append(
            _command(
                "report.publish",
                [
                    "aq",
                    "report",
                    "publish",
                    str(project.root_dir),
                    "--session",
                    session.manifest["id"],
                    "--analysis",
                    "report-analysis.json",
                    "--json",
                ],
                "creates-artifact",
            )
        )
    if reports:
        commands.append(
            _command(
                "report.show",
                [
                    "aq",
                    "report",
                    "show",
                    str(project.root_dir),
                    "--session",
                    session.manifest["id"],
                    "--report",
                    reports[-1]["id"],
                    "--json",
                ],
                "read-only",
            )
        )
        if (
            session.manifest["status"] == "active"
            and session.manifest["leader"] == session.manifest["baseline"]
            and reports[-1]["leaderRunId"] == session.manifest["leader"]["runId"]
        ):
            commands.append(
                _command(
                    "session.complete",
                    [
                        "aq",
                        "session",
                        "complete",
                        str(project.root_dir),
                        "--session",
                        session.manifest["id"],
                        "--report",
                        reports[-1]["id"],
                        "--json",
                    ],
                    "creates-artifact",
                )
            )
    return commands


_OBSERVATIONS = ContextVar("studio_snapshot_observations", default=None)


def _observe_project(project, root, workspace):
    from .studio_library import library_projection
    from .studio_research import research_summary
    from .studio_snapshot_visibility import gate_project_audits

    def build():
        result = _project_snapshot(project, root if workspace else None)
        result["library"] = library_projection(project, result, root)
        gate_project_audits(result)
        result["research"] = research_summary(project.root_dir)
        return result

    scope = _OBSERVATIONS.get()
    if scope is None:
        return build()
    cache, revisions = scope
    if project.root_dir not in revisions.local:
        return build()  # Discovered while building; next GET takes a fresh inventory.
    return cache.get(
        project.root_dir, revisions.project(project.root_dir), revisions.runs, build
    )


def build_studio_snapshot(
    directory: str | Path,
    *,
    project_id: str | None = None,
    host: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return _observe_source(_resolve_source(directory, project_id), project_id, host)


def _observe_source(source, project_id, host=None):
    scope, root, workspace, projects, diagnostics = source
    archived_projects = []
    if workspace is not None:
        from .studio_project_metadata import archived_summary, metadata

        displays = {p.manifest.id: metadata(root, p) for p in projects}
        archived = {pid for pid, (data, _) in displays.items() if data.get("archived")}
        archived_projects = [
            archived_summary(p, displays[p.manifest.id][0])
            for p in projects
            if p.manifest.id in archived
        ]
        diagnostics.extend(issue for _, issue in displays.values() if issue is not None)
        if project_id is None:
            projects = [p for p in projects if p.manifest.id not in archived]
        if workspace.get("defaultProject") in archived:
            workspace["defaultProject"] = None
    with run_read_memo(), recorded_dataset_reads():
        observations = []
        for project in projects:
            observation = _observe_project(project, root, workspace)
            if workspace is not None:
                display, _ = displays[project.manifest.id]
                observation = {
                    **observation,
                    **{k: display[k] for k in ("name", "description") if k in display},
                }
            observations.append(observation)
    harness = harness_identity()
    snapshot = {
        "schemaVersion": SCHEMA_VERSION,
        "kind": STUDIO_KIND,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "harness": harness,
        "source": {
            "scope": scope,
            "rootDir": str(root),
            "workspace": workspace,
        },
        "valid": not diagnostics and all(project["valid"] for project in observations),
        "marketData": recorded_market_data(),
        "diagnostics": diagnostics,
        "projects": observations,
        "archivedProjects": archived_projects,
    }
    if host is not None:
        snapshot["host"] = host
    return snapshot


def _project_summary(project: dict[str, Any]) -> dict[str, Any]:
    studies = project.get("studies") or []
    runs = project.get("runs") or []
    started = [run["startedAt"] for run in runs if run.get("startedAt")]
    brief = project.get("agentWorkBrief") or {}
    focus = brief.get("focus") or {}
    action = brief.get("primaryAction") or {}
    holdout = project.get("externalHoldout")
    return {
        "id": project["id"],
        "name": project["name"],
        "description": project.get("description"),
        "library": project.get("library"),
        "research": project.get("research"),
        "valid": project["valid"],
        "marketData": project["marketData"],
        "diagnostics": len(project.get("diagnostics") or []),
        # Active Sessions that need a new Session; Attention lists each once.
        "staleSessions": [
            {
                "id": item["session"]["id"],
                "studyId": item["session"]["studyId"],
                "reason": item["stale"]["reason"],
            }
            for item in project.get("sessions") or []
            if item.get("stale") and item["session"]["status"] == "active"
        ],
        "counts": project.get("counts") or {},
        "studies": [
            {
                "id": study.get("id"),
                "name": study.get("name"),
                "subjectKind": study.get("subjectKind"),
            }
            for study in studies
        ],
        "runCount": len(runs),
        "latestRunAt": max(started) if started else None,
        "brief": {
            "headline": action.get("description"),
            "lane": focus.get("laneName"),
            "stage": focus.get("scientificStage"),
            "mode": focus.get("operatingMode"),
        },
        "externalHoldout": {
            "present": isinstance(holdout, dict),
            "status": (
                holdout.get("status") or holdout.get("state")
                if isinstance(holdout, dict)
                else None
            ),
        },
    }


def build_workspace_summary(
    directory: str | Path,
    *,
    project_id: str | None = None,
) -> dict[str, Any]:
    return workspace_summary_from_snapshot(
        build_studio_snapshot(directory, project_id=project_id)
    )


def workspace_summary_from_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
    summary = {
        "schemaVersion": SCHEMA_VERSION,
        "kind": "autoquant-studio-workspace-summary",
        "generatedAt": snapshot["generatedAt"],
        "harness": snapshot["harness"],
        "source": snapshot["source"],
        "valid": snapshot["valid"],
        "marketData": snapshot["marketData"],
        "diagnostics": snapshot["diagnostics"],
        "projects": [_project_summary(item) for item in snapshot["projects"]],
        "archivedProjects": snapshot.get("archivedProjects", []),
    }
    if "host" in snapshot:
        summary["host"] = snapshot["host"]
    return summary


def build_project_snapshot(
    directory: str | Path,
    requested_id: str | None,
    *,
    project_id: str | None = None,
) -> dict[str, Any]:
    if not requested_id:
        raise AutoQuantValidationError(
            [_issue("id", "project.id-required", "Query parameter id is required")]
        )
    if project_id is not None and requested_id != project_id:
        raise AutoQuantValidationError(
            [
                _issue(
                    requested_id,
                    "project.unknown",
                    f"Studio is restricted to Project {project_id}",
                )
            ]
        )
    root = Path(directory).expanduser().absolute()
    direct = (root / PROJECT_MANIFEST).is_file()
    source = _resolve_source(directory, None if direct else requested_id)
    if not source[3] or source[3][0].manifest.id != requested_id:
        raise AutoQuantValidationError(
            [
                _issue(
                    requested_id, "project.unknown", f"Unknown Project: {requested_id}"
                )
            ]
        )
    return _observe_source(source, requested_id)


@run_read_memo()
def build_run_diagnostics(
    directory: str | Path,
    requested_project: str | None,
    requested_run: str | None,
    *,
    project_id: str | None = None,
) -> dict[str, Any]:
    """Read-only Factor diagnostics for any verified Run of one Project."""

    missing = [
        _issue(name, code, f"Query parameter {name} is required")
        for name, value, code in (
            ("project", requested_project, "project.id-required"),
            ("id", requested_run, "run.id-required"),
        )
        if not value
    ]
    if missing:
        raise AutoQuantValidationError(missing)
    assert requested_project is not None and requested_run is not None
    if project_id is not None and requested_project != project_id:
        raise AutoQuantValidationError(
            [
                _issue(
                    requested_project,
                    "project.unknown",
                    f"Studio is restricted to Project {project_id}",
                )
            ]
        )
    root = Path(directory).expanduser().absolute()
    direct = (root / PROJECT_MANIFEST).is_file()
    _, _, _, projects, _ = _resolve_source(
        directory,
        None if direct else requested_project,
    )
    project = next(
        (item for item in projects if item.manifest.id == requested_project),
        None,
    )
    if project is None:
        raise AutoQuantValidationError(
            [
                _issue(
                    requested_project,
                    "project.unknown",
                    f"Unknown Project: {requested_project}",
                )
            ]
        )
    diagnostics = load_factor_diagnostics(
        project,
        requested_run,
        point_limit=DEFAULT_FACTOR_POINTS,
        workspace_root=None if direct else root,
    )
    from .studio_snapshot_visibility import development_factor

    visible = factor_page_visible(load_run(project, requested_run), diagnostics)
    return {
        "schemaVersion": SCHEMA_VERSION,
        "kind": "autoquant-studio-run",
        "projectId": requested_project,
        "runId": requested_run,
        "factorExplorer": diagnostics if visible else None,
        **({} if visible else {"developmentEvidence": development_factor(diagnostics)}),
    }


def _studio_app_bytes(relative: str) -> bytes | None:
    resource = files("autoquant").joinpath("studio_app", *relative.split("/"))
    try:
        return resource.read_bytes() if resource.is_file() else None
    except OSError:
        return None


def _asset_bytes(name: str) -> bytes:
    return files("autoquant").joinpath("studio_assets", name).read_bytes()


def _error_payload(error: Exception) -> tuple[int, dict[str, Any]]:
    if isinstance(error, AutoQuantValidationError):
        return (
            HTTPStatus.UNPROCESSABLE_ENTITY,
            {
                "schemaVersion": SCHEMA_VERSION,
                "ok": False,
                "error": {
                    "code": "validation.failed",
                    "message": str(error),
                    "issues": [issue.to_dict() for issue in error.issues],
                },
            },
        )
    return (
        HTTPStatus.INTERNAL_SERVER_ERROR,
        {
            "schemaVersion": SCHEMA_VERSION,
            "ok": False,
            "error": {
                "code": "studio.failed",
                "message": str(error),
                "issues": [],
            },
        },
    )


FINGERPRINT_SKIP = {"__pycache__", ".git", "node_modules"}


def _walk_fingerprint(paths: list[Path]) -> str:
    """Cheap change detector: relative path, mtime_ns and size of every entry.

    Same idea as make or the git index. It never reads file contents, so a
    cache hit still reflects the last verified build, and any write below a
    watched path changes the digest and forces a fresh verified build.
    """
    digest = hashlib.sha256()
    stack: list[tuple[str, Path]] = [("", path) for path in paths]
    while stack:
        label, path = stack.pop()
        try:
            stat = path.lstat()
        except OSError:
            digest.update(f"{label}{path.name}\0missing\n".encode())
            continue
        digest.update(
            f"{label}{path.name}\0{stat.st_mtime_ns}\0{stat.st_size}\n".encode()
        )
        if not path.is_dir() or path.is_symlink():
            continue
        try:
            with os.scandir(path) as entries:
                children = sorted(
                    entry.name
                    for entry in entries
                    if entry.name not in FINGERPRINT_SKIP
                )
        except OSError:
            continue
        for name in reversed(children):
            stack.append((f"{label}{path.name}/", path / name))
    return digest.hexdigest()


class _CachedPayload:
    __slots__ = ("payload", "body", "etag", "fingerprint")

    def __init__(self, payload: dict[str, Any], fingerprint: str) -> None:
        self.payload = payload
        self.body = json.dumps(
            payload, ensure_ascii=False, separators=(",", ":")
        ).encode()
        self.etag = '"' + hashlib.sha256(self.body).hexdigest()[:24] + '"'
        self.fingerprint = fingerprint


class SnapshotCache:
    """Cache response envelopes separately from their finalized Project observations."""

    def __init__(self, directory: Path) -> None:
        self._directory = directory
        self._responses = RevisionCache(32)
        self._projects = RevisionCache(64)

    def get(
        self,
        key: Any,
        scope_id: str | None,
        build: Callable[[], dict[str, Any]],
    ) -> _CachedPayload:
        with run_read_memo():
            scope = _OBSERVATIONS.get()
            revisions = (
                scope[1]
                if scope is not None
                else snapshot_revisions(self._directory, scope_id, harness_identity())
            )
            if revisions is None:
                return self._responses.get(
                    key, None, {}, lambda: _CachedPayload(build(), "")
                )
            fingerprint = hash_json(revisions.endpoint(scope_id))

            def publish():
                token = _OBSERVATIONS.set((self._projects, revisions))
                try:
                    return _CachedPayload(build(), fingerprint)
                finally:
                    _OBSERVATIONS.reset(token)

            return self._responses.get(key, fingerprint, revisions.runs, publish)


class _RequestActivity:
    """Tracks requests in flight so background prewarming yields to them.

    Prewarm builds are CPU-bound Python and share the GIL with request
    threads; running one beside a cold request roughly halves its speed.
    """

    def __init__(self, quiet: float = 0.5) -> None:
        self._quiet = quiet
        self._inflight = 0
        self._last = time.monotonic()
        self._lock = threading.Lock()

    @contextmanager
    def serving(self) -> Iterator[None]:
        with self._lock:
            self._inflight += 1
        try:
            yield
        finally:
            with self._lock:
                self._inflight -= 1
                self._last = time.monotonic()

    def idle(self) -> bool:
        with self._lock:
            return self._inflight == 0 and time.monotonic() - self._last >= self._quiet

    def wait_idle(self, poll: float = 0.1) -> None:
        while not self.idle():
            time.sleep(poll)


def _handler(
    directory: Path,
    project_id: str | None,
    actions: ActionService | None = None,
    *,
    managed: bool = False,
) -> type[BaseHTTPRequestHandler]:
    from .studio_bar_sources import BarSources
    from .studio_dataset_bars import dataset_bars

    bar_sources = BarSources()
    cache = SnapshotCache(directory)
    host = dict(MANAGED_SNAPSHOT_HOST) if managed else None
    activity = _RequestActivity()

    class StudioHandler(BaseHTTPRequestHandler):
        server_version = "AutoQuantStudio/0.1"

        def _headers(
            self,
            status: int,
            content_type: str,
            length: int,
            *,
            cache_control: str = "no-store",
            etag: str | None = None,
        ) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(length))
            self.send_header("Cache-Control", cache_control)
            if etag is not None:
                self.send_header("ETag", etag)
            for key, value in studio_security_headers(managed=managed).items():
                self.send_header(key, value)
            self.end_headers()

        def _send(
            self,
            status: int,
            content_type: str,
            body: bytes,
            *,
            cache_control: str = "no-store",
            head_only: bool = False,
            etag: str | None = None,
        ) -> None:
            self._headers(
                status,
                content_type,
                len(body),
                cache_control=cache_control,
                etag=etag,
            )
            if not head_only:
                self.wfile.write(body)

        def _cached(
            self,
            key: Any,
            scope_id: str | None,
            build: Callable[[], dict[str, Any]],
            head_only: bool,
            *,
            with_actions: bool = False,
        ) -> None:
            entry = cache.get(key, scope_id, build)
            if actions is not None and with_actions:
                entry = _CachedPayload(
                    {**entry.payload, "actions": actions.bootstrap()},
                    entry.fingerprint,
                )
            self._send_verified(entry, head_only)

        def _send_verified(self, entry: _CachedPayload, head_only: bool) -> None:
            candidates = {
                value.strip().removeprefix("W/")
                for value in self.headers.get("If-None-Match", "").split(",")
            }
            if entry.etag in candidates or "*" in candidates:
                self._headers(
                    HTTPStatus.NOT_MODIFIED,
                    "application/json; charset=utf-8",
                    0,
                    cache_control="no-cache",
                    etag=entry.etag,
                )
                return
            self._send(
                HTTPStatus.OK,
                "application/json; charset=utf-8",
                entry.body,
                cache_control="no-store" if actions is not None else "no-cache",
                head_only=head_only,
                etag=entry.etag,
            )

        def _json(
            self,
            status: int,
            payload: dict[str, Any],
            *,
            head_only: bool = False,
        ) -> None:
            self._send(
                status,
                "application/json; charset=utf-8",
                json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(),
                head_only=head_only,
            )

        def _gate(self, *, mutating: bool) -> bool:
            """Action-layer request gates; True means the request may proceed."""
            assert actions is not None
            try:
                if not actions.host_allowed(self.headers.get("Host")):
                    raise ActionError(403, "studio.host", "Host header is not allowed")
                if mutating:
                    if not actions.origin_allowed(
                        self.headers.get("Origin"),
                        self.headers.get("Sec-Fetch-Site"),
                    ):
                        raise ActionError(
                            403, "studio.origin", "Cross-origin request refused"
                        )
                    content_type = (
                        self.headers.get("Content-Type", "")
                        .split(";")[0]
                        .strip()
                        .lower()
                    )
                    if content_type != "application/json":
                        raise ActionError(
                            415,
                            "studio.content-type",
                            "Content-Type must be application/json",
                        )
                return True
            except ActionError as error:
                self._json(error.status, failure(error))
                return False

        def _token_ok(self) -> bool:
            assert actions is not None
            if actions.token_valid(self.headers.get(TOKEN_HEADER)):
                return True
            error = ActionError(
                403, "studio.token", f"Missing or invalid {TOKEN_HEADER}"
            )
            self._json(error.status, failure(error))
            return False

        def _action_get(self, path: str, head_only: bool) -> bool:
            """Serve GET action/job routes; False when path is not one."""
            assert actions is not None
            job_match = re.fullmatch(r"/api/v1/jobs/([A-Za-z0-9-]+)", path)
            if (
                path
                not in {
                    "/api/v1/actions",
                    "/api/v1/jobs",
                    "/api/v1/idea",
                    "/api/v1/idea-datasets",
                    "/api/v1/data-sources",
                    "/api/v1/assistant",
                    "/api/v1/assistant/session",
                }
                and not job_match
            ):
                return False
            if not self._token_ok():
                return True
            try:
                if path == "/api/v1/assistant":
                    data = actions.assistant.catalogue()
                elif path == "/api/v1/assistant/session":
                    ids = parse_qs(urlsplit(self.path).query).get("id") or []
                    if len(ids) != 1:
                        raise ActionError(
                            400, "assistant.session", "One conversation id is required"
                        )
                    data = actions.assistant.view(ids[0])
                elif path == "/api/v1/data-sources":
                    from .studio_data import sources

                    paths = parse_qs(urlsplit(self.path).query).get("path") or []
                    if len(paths) > 1:
                        raise ActionError(
                            422, "studio.dataset", "Select one staged source"
                        )
                    data = sources(actions, paths[0] if paths else None)
                elif path == "/api/v1/idea-datasets":
                    from .studio_ideas import datasets

                    data = datasets(actions)
                elif path == "/api/v1/idea":
                    from .studio_ideas import idea_view

                    ids = parse_qs(urlsplit(self.path).query).get("project") or []
                    data = idea_view(actions, ids[0] if ids else None)
                elif path == "/api/v1/actions":
                    ids = parse_qs(urlsplit(self.path).query).get("project") or []
                    data = actions.catalog(ids[0] if ids else None)
                elif path == "/api/v1/jobs":
                    data = {"jobs": [job.to_dict() for job in actions.runner.recent()]}
                else:
                    job = actions.runner.get(job_match.group(1))
                    if job is None:
                        raise ActionError(404, "studio.unknown-job", "Unknown job")
                    data = job.to_dict()
                self._json(HTTPStatus.OK, success(data), head_only=head_only)
            except ActionError as error:
                self._json(error.status, failure(error), head_only=head_only)
            except AutoQuantValidationError as error:
                status, payload = _error_payload(error)
                self._json(status, payload, head_only=head_only)
            return True

        def _candidate_get(self, path: str, head_only: bool) -> bool:
            """Serve GET /api/v1/candidate with or without actions."""
            if path != "/api/v1/candidate":
                return False
            query = parse_qs(urlsplit(self.path).query)
            try:
                projects_q = query.get("project") or []
                sessions_q = query.get("session") or []
                project_ref = projects_q[0] if len(projects_q) == 1 else None
                session_ref = sessions_q[0] if len(sessions_q) == 1 else None
                if actions is not None:
                    data = actions.candidate(project_ref, session_ref)
                else:
                    source = _resolve_source(directory, project_id)
                    found = (
                        {project.manifest.id: project for project in source[3]}.get(
                            project_ref
                        )
                        if isinstance(project_ref, str)
                        else None
                    )
                    if found is None:
                        raise ActionError(
                            422,
                            "validation.failed",
                            f"Unknown Project: {project_ref}",
                            [
                                ValidationIssue(
                                    "project",
                                    "project.unknown",
                                    f"Unknown Project: {project_ref}",
                                )
                            ],
                        )
                    data = candidate_view(found, session_ref, source[1], None)
                self._json(HTTPStatus.OK, success(data), head_only=head_only)
            except ActionError as error:
                self._json(error.status, failure(error), head_only=head_only)
            except AutoQuantValidationError as error:
                status, payload = _error_payload(error)
                self._json(status, payload, head_only=head_only)
            return True

        def _action_post(self, path: str) -> bool:
            """Serve POST action/job routes; False when path is not one."""
            assert actions is not None
            cancel = re.fullmatch(r"/api/v1/jobs/([A-Za-z0-9-]+)/cancel", path)
            if (
                path
                not in {
                    "/api/v1/actions/preview",
                    "/api/v1/actions",
                    "/api/v1/assistant/sessions",
                    "/api/v1/assistant/message",
                    "/api/v1/assistant/cancel",
                    "/api/v1/assistant/confirm",
                    "/api/v1/assistant/tool",
                }
                and not cancel
            ):
                return False
            if not self._gate(mutating=True) or not self._token_ok():
                return True
            try:
                try:
                    length = int(self.headers.get("Content-Length") or 0)
                except ValueError:
                    length = -1
                if not 0 <= length <= MAX_BODY_BYTES:
                    raise ActionError(
                        400, "studio.bad-request", "Invalid request body size"
                    )
                raw = self.rfile.read(length) if length else b""
                try:
                    body = json.loads(raw.decode("utf-8")) if raw else {}
                except (ValueError, UnicodeDecodeError):
                    raise ActionError(
                        400, "studio.bad-request", "Body must be valid JSON"
                    ) from None
                if path.startswith("/api/v1/assistant/"):
                    if not isinstance(body, dict):
                        raise ActionError(
                            400, "assistant.request", "Body must be an object"
                        )
                    method = {
                        "/api/v1/assistant/sessions": actions.assistant.create,
                        "/api/v1/assistant/message": actions.assistant.message,
                        "/api/v1/assistant/cancel": actions.assistant.cancel,
                        "/api/v1/assistant/confirm": actions.assistant.confirm,
                        "/api/v1/assistant/tool": actions.assistant.bridge_tool,
                    }[path]
                    self._json(
                        HTTPStatus.ACCEPTED
                        if path.endswith("/message")
                        else HTTPStatus.OK,
                        success(method(body)),
                    )
                elif cancel:
                    job = actions.runner.cancel(cancel.group(1))
                    if job is None:
                        raise ActionError(404, "studio.unknown-job", "Unknown job")
                    self._json(HTTPStatus.OK, success(job.to_dict()))
                elif path == "/api/v1/actions/preview":
                    self._json(HTTPStatus.OK, success(actions.preview(body)))
                else:
                    saved = isinstance(body, dict) and body.get("actionId") in {
                        SAVE_ID,
                        "project.archive",
                        "project.describe",
                        "project.restore",
                        "data.check",
                    }
                    self._json(
                        HTTPStatus.OK if saved else HTTPStatus.ACCEPTED,
                        success(actions.create(body)),
                    )
            except ActionError as error:
                self._json(error.status, failure(error))
            except AutoQuantValidationError as error:
                status, payload = _error_payload(error)
                self._json(status, payload)
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as error:
                status, payload = _error_payload(error)
                self._json(status, payload)
            return True

        def _route(self, *, head_only: bool = False) -> None:
            path = urlsplit(self.path).path
            if actions is not None:
                if not self._gate(mutating=False):
                    return
                if self._action_get(path, head_only):
                    return
            if self._candidate_get(path, head_only):
                return
            try:
                if path == "/api/v1/dataset-bars":
                    try:
                        payload = dataset_bars(
                            bar_sources,
                            directory,
                            project_id,
                            urlsplit(self.path).query,
                        )
                    except ActionError as error:
                        self._json(
                            error.status,
                            {"error": {"code": error.code}},
                            head_only=head_only,
                        )
                    else:
                        self._send_verified(_CachedPayload(payload, ""), head_only)
                    return
                from .studio_compare import serve_history

                if serve_history(
                    self,
                    path,
                    directory,
                    project_id,
                    lambda: (
                        cache.get(
                            "snapshot",
                            None,
                            lambda: build_studio_snapshot(
                                directory, project_id=project_id, host=host
                            ),
                        ).payload
                    ),
                    head_only,
                    runner=actions.runner if actions is not None else None,
                ):
                    return
                from .studio_charts import serve_charts

                if serve_charts(self, path, directory, project_id, head_only):
                    return
                from .studio_research import serve_research

                if serve_research(self, path, directory, project_id, head_only):
                    return
                from .studio_evolution import serve_evolution

                if serve_evolution(self, path, directory, project_id, head_only):
                    return
                from .studio_versions import serve_versions

                if serve_versions(self, path, directory, project_id, head_only):
                    return
                from .studio_openalice import OPENALICE_HANDOFF_PATH, workspace_handoff

                if path == OPENALICE_HANDOFF_PATH:
                    self._json(
                        HTTPStatus.OK,
                        workspace_handoff(
                            directory, project_id, urlsplit(self.path).query
                        ),
                        head_only=head_only,
                    )
                    return
                if path == "/api/v1/health":
                    body = json.dumps(
                        {
                            "schemaVersion": SCHEMA_VERSION,
                            "ok": True,
                            "service": "autoquant-studio",
                            "mode": (
                                "read-only" if actions is None else "local-actions"
                            ),
                        },
                        separators=(",", ":"),
                    ).encode()
                    self._send(
                        HTTPStatus.OK,
                        "application/json; charset=utf-8",
                        body,
                        head_only=head_only,
                    )
                    return
                if path == "/api/v1/snapshot":
                    self._cached(
                        "snapshot",
                        None,
                        lambda: build_studio_snapshot(
                            directory,
                            project_id=project_id,
                            host=host,
                        ),
                        head_only,
                        with_actions=True,
                    )
                    return
                if path == "/api/v1/workspace":
                    self._cached(
                        "workspace",
                        None,
                        lambda: workspace_summary_from_snapshot(
                            cache.get(
                                "snapshot",
                                None,
                                lambda: build_studio_snapshot(
                                    directory,
                                    project_id=project_id,
                                    host=host,
                                ),
                            ).payload
                        ),
                        head_only,
                        with_actions=True,
                    )
                    return
                if path == "/api/v1/project-data-check":
                    from .studio_charts import _one, resolve_studio_project

                    query = parse_qs(urlsplit(self.path).query, keep_blank_values=True)
                    project = resolve_studio_project(
                        directory, _one(query, "project"), project_id
                    )
                    self._json(
                        HTTPStatus.OK, project_data_check(project), head_only=head_only
                    )
                    return
                if path == "/api/v1/project":
                    ids = parse_qs(urlsplit(self.path).query).get("id") or []
                    requested = ids[0] if len(ids) == 1 else None
                    self._cached(
                        ("project", requested),
                        requested,
                        lambda: build_project_snapshot(
                            directory,
                            requested,
                            project_id=project_id,
                        ),
                        head_only,
                        with_actions=True,
                    )
                    return
                if path == "/api/v1/run":
                    query = parse_qs(urlsplit(self.path).query)
                    projects_q = query.get("project") or []
                    runs_q = query.get("id") or []
                    requested_p = projects_q[0] if len(projects_q) == 1 else None
                    requested_r = runs_q[0] if len(runs_q) == 1 else None
                    # This view reads peer Projects and the workspace family ledger;
                    # its ETag cannot be validated from a target-Project fingerprint.
                    payload = build_run_diagnostics(
                        directory, requested_p, requested_r, project_id=project_id
                    )
                    if payload["factorExplorer"] is None:
                        self._json(
                            HTTPStatus.CONFLICT,
                            failure(
                                ActionError(
                                    409,
                                    AUDIT_WITHHELD,
                                    "Full Factor evidence includes a withheld test audit. Use Run history or Compare for validation evidence.",
                                )
                            ),
                            head_only=head_only,
                        )
                        return
                    self._send_verified(_CachedPayload(payload, ""), head_only)
                    return
                if path.startswith(STUDIO_APP_PREFIX):
                    name = path[len(STUDIO_APP_PREFIX) :]
                    suffix = Path(name).suffix
                    data = (
                        _studio_app_bytes(name)
                        if STUDIO_APP_ASSET.match(name) and suffix in STUDIO_APP_TYPES
                        else None
                    )
                    if data is not None:
                        self._send(
                            HTTPStatus.OK,
                            STUDIO_APP_TYPES[suffix],
                            data,
                            cache_control="no-cache",
                            head_only=head_only,
                        )
                        return
                asset = STUDIO_ASSETS.get(path)
                if asset is not None:
                    name, content_type = asset
                    body = _asset_bytes(name)
                    self._send(
                        HTTPStatus.OK,
                        content_type,
                        body,
                        cache_control="no-cache",
                        head_only=head_only,
                    )
                    return
                if (
                    not path.startswith(("/api/", STUDIO_APP_PREFIX, "/assets/"))
                    and "." not in path.rsplit("/", 1)[-1]
                ):
                    index = _studio_app_bytes("index.html")
                    if index is None:
                        self._send(
                            HTTPStatus.SERVICE_UNAVAILABLE,
                            "text/html; charset=utf-8",
                            STUDIO_APP_MISSING.encode(),
                            head_only=head_only,
                        )
                    else:
                        self._send(
                            HTTPStatus.OK,
                            "text/html; charset=utf-8",
                            index,
                            cache_control="no-cache",
                            head_only=head_only,
                        )
                    return
                self._send(
                    HTTPStatus.NOT_FOUND,
                    "text/plain; charset=utf-8",
                    b"Not found\n",
                    head_only=head_only,
                )
            except (BrokenPipeError, ConnectionResetError):
                return
            except Exception as error:
                status, payload = _error_payload(error)
                body = json.dumps(
                    payload,
                    ensure_ascii=False,
                    separators=(",", ":"),
                ).encode()
                self._send(
                    status,
                    "application/json; charset=utf-8",
                    body,
                    head_only=head_only,
                )

        def do_GET(self) -> None:
            with activity.serving():
                self._route()

        def do_HEAD(self) -> None:
            with activity.serving():
                self._route(head_only=True)

        def _read_only(self) -> None:
            if actions is not None and not self._gate(mutating=False):
                return
            self._send(
                HTTPStatus.METHOD_NOT_ALLOWED,
                "application/json; charset=utf-8",
                b'{"schemaVersion":1,"ok":false,"error":{"code":"studio.read-only","message":"Studio routes are read-only","issues":[]}}',
            )

        def do_POST(self) -> None:
            with activity.serving():
                if actions is not None and self._action_post(urlsplit(self.path).path):
                    return
                self._read_only()

        def do_PUT(self) -> None:
            self._read_only()

        def do_PATCH(self) -> None:
            self._read_only()

        def do_DELETE(self) -> None:
            self._read_only()

        def do_OPTIONS(self) -> None:
            self._read_only()

        def log_message(self, format: str, *args: Any) -> None:
            return

    def prewarm_projects() -> None:
        """Build every Project payload once, so the first visit reads a warm cache.

        A cold Project build verifies and parses every Run and can take seconds;
        the Projects list asks for all of them at once. Failures are left for
        the request that hits them to report.
        """
        try:
            projects = _resolve_source(directory, project_id)[3]
        except AutoQuantValidationError:
            return
        for project in projects:
            # Builds hold the GIL for seconds; a request in flight goes first.
            activity.wait_idle()
            pid = project.manifest.id
            try:
                cache.get(
                    ("project", pid),
                    pid,
                    lambda pid=pid: build_project_snapshot(
                        directory, pid, project_id=project_id
                    ),
                )
            except Exception:  # noqa: BLE001 - a request reports it later
                continue

    StudioHandler.prewarm_projects = staticmethod(prewarm_projects)  # type: ignore[attr-defined]
    return StudioHandler


class AutoQuantStudioServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    actions: ActionService | None = None

    def server_close(self) -> None:
        try:
            assistant = getattr(self.actions, "assistant", None)
            if assistant is not None:
                assistant.close()
        finally:
            super().server_close()


def create_studio_server(
    directory: str | Path,
    *,
    project_id: str | None = None,
    host: str = "127.0.0.1",
    port: int = 8765,
    allow_actions: bool = False,
    action_options: dict[str, Any] | None = None,
    managed: bool = False,
) -> AutoQuantStudioServer:
    if not isinstance(port, int) or isinstance(port, bool) or not 0 <= port <= 65535:
        raise AutoQuantValidationError(
            [_issue(port, "studio.port", "Studio port must be from 0 to 65535")]
        )
    root = Path(directory).expanduser().absolute()
    if allow_actions and not is_loopback_host(host):
        raise AutoQuantValidationError(
            [
                _issue(
                    host,
                    "studio.actions-non-loopback",
                    "--allow-actions is only permitted with a loopback host "
                    "(127.0.0.1, localhost, ::1)",
                )
            ]
        )
    scope, resolved, _, _, _ = _resolve_source(root, project_id)
    actions: ActionService | None = None
    if allow_actions:

        def load_projects() -> dict[str, ProjectContext]:
            return {
                project.manifest.id: project
                for project in _resolve_source(root, project_id)[3]
            }

        actions = ActionService(
            resolved,
            scope=scope,
            load_projects=load_projects,
            fingerprint=lambda project: _walk_fingerprint([project.root_dir]),
            **(action_options or {}),
        )
    server = AutoQuantStudioServer(
        (host, port),
        _handler(root, project_id, actions, managed=managed),
    )
    server.actions = actions
    if actions is not None:
        actions.bind_port(server.server_port)
        from .studio_assistant import AssistantService

        actions.assistant = AssistantService(actions)
        bridge_host = "[::1]" if ":" in host else "127.0.0.1"
        actions.assistant.origin = f"http://{bridge_host}:{server.server_port}"
    return server


def serve_studio(
    directory: str | Path,
    *,
    project_id: str | None = None,
    host: str = "127.0.0.1",
    port: int = 8765,
    open_browser: bool = True,
    allow_actions: bool = False,
    managed: bool = False,
) -> None:
    server = create_studio_server(
        directory,
        project_id=project_id,
        host=host,
        port=port,
        allow_actions=allow_actions,
        managed=managed,
    )
    display_host = "127.0.0.1" if host in {"0.0.0.0", "::"} else host
    url = f"http://{display_host}:{server.server_port}"
    print(f"AutoQuant Studio: {url}", flush=True)
    print(
        "Mode: local actions enabled"
        if allow_actions
        else "Mode: local read-only observation",
        flush=True,
    )
    if open_browser:
        threading.Thread(
            target=webbrowser.open,
            args=(url,),
            daemon=True,
        ).start()
    threading.Thread(
        target=server.RequestHandlerClass.prewarm_projects,  # type: ignore[attr-defined]
        name="studio-prewarm",
        daemon=True,
    ).start()
    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


STUDIO_SNAPSHOT_JSON_SCHEMA: dict[str, Any] = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "AutoQuant Studio snapshot",
    "type": "object",
    "additionalProperties": False,
    "required": [
        "schemaVersion",
        "kind",
        "generatedAt",
        "harness",
        "source",
        "valid",
        "marketData",
        "diagnostics",
        "projects",
    ],
    "properties": {
        "schemaVersion": {"const": SCHEMA_VERSION},
        "kind": {"const": STUDIO_KIND},
        "generatedAt": {"type": "string", "minLength": 1},
        "harness": {
            "type": "object",
            "additionalProperties": False,
            "required": [
                "id",
                "version",
                "commit",
                "dirty",
                "sourceHash",
                "python",
                "buildProvenance",
            ],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "version": {"type": "string", "minLength": 1},
                "commit": {"type": "string", "minLength": 1},
                "dirty": {"type": "boolean"},
                "sourceHash": {
                    "type": "string",
                    "pattern": "^[0-9a-f]{64}$",
                },
                "python": {"type": "string", "minLength": 1},
                "buildProvenance": {
                    "enum": [
                        "embedded-distribution",
                        "source-checkout",
                        "unavailable",
                    ]
                },
            },
        },
        "source": {
            "type": "object",
            "additionalProperties": False,
            "required": ["scope", "rootDir", "workspace"],
            "properties": {
                "scope": {"enum": ["workspace", "project"]},
                "rootDir": {"type": "string", "minLength": 1},
                "workspace": {"type": ["object", "null"]},
            },
        },
        "valid": {"type": "boolean"},
        "marketData": {"$ref": "#/$defs/marketData"},
        "diagnostics": {
            "type": "array",
            "items": {"$ref": "#/$defs/diagnostic"},
        },
        "host": {
            "type": "object",
            "additionalProperties": False,
            "required": ["kind", "capability"],
            "properties": {
                "kind": {"type": "string", "minLength": 1},
                "capability": {"type": "string", "minLength": 1},
            },
        },
        "projects": {
            "type": "array",
            "items": {"$ref": "#/$defs/project"},
        },
        "archivedProjects": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["id", "name", "kind", "archivedAt"],
                "properties": {
                    "id": {"type": "string"},
                    "name": {"type": "string"},
                    "kind": {"type": ["string", "null"]},
                    "archivedAt": {"type": ["string", "null"]},
                },
            },
        },
        "actions": {
            "type": "object",
            "additionalProperties": False,
            "required": ["enabled", "token", "tokenHeader", "catalog"],
            "properties": {
                "enabled": {"const": True},
                "token": {"type": "string", "minLength": 1},
                "tokenHeader": {"type": "string", "minLength": 1},
                "catalog": {"type": "string", "minLength": 1},
            },
        },
    },
    "$defs": {
        "marketData": {"const": {"verification": "recorded-manifest"}},
        "diagnostic": {
            "type": "object",
            "additionalProperties": False,
            "required": ["category", "path", "code", "message"],
            "properties": {
                "category": {"type": "string", "minLength": 1},
                "path": {"type": "string", "minLength": 1},
                "code": {"type": "string", "minLength": 1},
                "cause": {"type": "string", "minLength": 1},
                "message": {"type": "string", "minLength": 1},
            },
        },
        "researchSummary": {
            "description": "Shinka research direction of a Project, read from research/notebook.json (studio_research.py).",
            "type": "object",
            "additionalProperties": False,
            "required": ["state", "demo"],
            "properties": {
                "state": {"enum": ["ready", "invalid"]},
                "direction": {"type": ["string", "null"]},
                "hypotheses": {"type": "integer", "minimum": 0},
                "statusCounts": {
                    "type": "object",
                    "additionalProperties": {"type": "integer", "minimum": 0},
                },
                "latestVerdict": {
                    "type": ["object", "null"],
                    "additionalProperties": False,
                    "required": ["hypothesis", "label", "at"],
                    "properties": {
                        "hypothesis": {"type": ["string", "null"]},
                        "label": {"type": ["string", "null"]},
                        "at": {"type": ["string", "null"]},
                    },
                },
                "lockbox": {"enum": ["none", "sealed", "opened"]},
                "demo": {"type": ["string", "null"]},
            },
        },
        "project": {
            "type": "object",
            "additionalProperties": False,
            "required": [
                "id",
                "name",
                "description",
                "rootDir",
                "researchProgram",
                "researchProgramStatus",
                "agentWorkBrief",
                "agentWorkBriefHash",
                "externalHoldout",
                "dossierStatus",
                "dossiers",
                "runReports",
                "reviews",
                "intake",
                "factorExplorer",
                "noiseFrontier",
                "portfolioExplorer",
                "rlExplorer",
                "bookRiskExplorer",
                "eventStudyExplorer",
                "bookPathStressExplorer",
                "allocationExplorer",
                "commands",
                "valid",
                "marketData",
                "diagnostics",
                "counts",
                "studies",
                "runs",
                "sessions",
                "timeline",
            ],
            "properties": {
                "id": {"type": "string", "minLength": 1},
                "name": {"type": "string", "minLength": 1},
                "description": {"type": "string"},
                "rootDir": {"type": "string", "minLength": 1},
                "researchProgram": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["path", "text"],
                    "properties": {
                        "path": {"type": "string", "minLength": 1},
                        "text": {"type": "string"},
                    },
                },
                "researchProgramStatus": {"type": ["object", "null"]},
                "agentWorkBrief": {"type": ["object", "null"]},
                "agentWorkBriefHash": {
                    "type": ["string", "null"],
                    "pattern": "^[0-9a-f]{64}$",
                },
                "externalHoldout": {"type": ["object", "null"]},
                "dossierStatus": {"type": ["object", "null"]},
                "dossiers": {"type": "array"},
                "runReports": {"type": "array"},
                "reviews": {"type": "array"},
                "intake": {"type": ["object", "null"]},
                "factorExplorer": {"type": ["object", "null"]},
                "factorExplorerWithheld": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["code", "runId"],
                    "properties": {
                        "code": {"const": AUDIT_WITHHELD},
                        "runId": {"type": "string", "minLength": 1},
                    },
                },
                "noiseFrontier": {"type": "object"},
                "library": {"type": ["object", "null"]},
                "research": {
                    "oneOf": [
                        {"type": "null"},
                        {"$ref": "#/$defs/researchSummary"},
                    ]
                },
                "portfolioExplorer": {"type": ["object", "null"]},
                "rlExplorer": {"type": ["object", "null"]},
                "bookRiskExplorer": {"type": ["object", "null"]},
                "eventStudyExplorer": {"type": ["object", "null"]},
                "bookPathStressExplorer": {"type": ["object", "null"]},
                "allocationExplorer": {"type": ["object", "null"]},
                "commands": {
                    "type": "array",
                    "items": {"type": "object"},
                },
                "valid": {"type": "boolean"},
                "marketData": {"$ref": "#/$defs/marketData"},
                "diagnostics": {
                    "type": "array",
                    "items": {"$ref": "#/$defs/diagnostic"},
                },
                "counts": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": [
                        "studies",
                        "runs",
                        "sessions",
                        "activeSessions",
                        "campaigns",
                        "runningCampaigns",
                        "delegatedSessions",
                        "reports",
                        "reviews",
                        "dossiers",
                        "verdicts",
                    ],
                    "properties": {
                        "studies": {"type": "integer", "minimum": 0},
                        "runs": {"type": "integer", "minimum": 0},
                        "sessions": {"type": "integer", "minimum": 0},
                        "activeSessions": {"type": "integer", "minimum": 0},
                        "campaigns": {"type": "integer", "minimum": 0},
                        "runningCampaigns": {"type": "integer", "minimum": 0},
                        "delegatedSessions": {"type": "integer", "minimum": 0},
                        "reports": {"type": "integer", "minimum": 0},
                        "reviews": {"type": "integer", "minimum": 0},
                        "dossiers": {"type": "integer", "minimum": 0},
                        "verdicts": {
                            "type": "object",
                            "additionalProperties": False,
                            "required": ["KEEP", "REVERT", "CRASH"],
                            "properties": {
                                "KEEP": {"type": "integer", "minimum": 0},
                                "REVERT": {"type": "integer", "minimum": 0},
                                "CRASH": {"type": "integer", "minimum": 0},
                            },
                        },
                    },
                },
                "studies": {"type": "array"},
                "runs": {"type": "array"},
                "sessions": {"type": "array"},
                "timeline": {"type": "array"},
            },
        },
    },
}
