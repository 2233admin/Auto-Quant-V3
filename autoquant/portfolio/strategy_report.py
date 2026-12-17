"""Read-only strategy report over one verified immutable Portfolio Run.

The report repackages what the fixed Judge already published and derives only
descriptive views from verified artifacts. Every derived total is reconciled
back to the Run before it is exposed. See ``docs/design/strategy-report.md``.
"""

from __future__ import annotations

import csv
import hashlib
import io
import math
import statistics
from pathlib import Path
from typing import Any

import pandas as pd

import autoquant.portfolio.strategy_report_metrics as m
from autoquant.portfolio.portfolio_explorer import (
    DEFAULT_PORTFOLIO_POINTS,
    MAX_DECISION_ROWS,
    MAX_EPISODE_ROWS,
    MAX_PORTFOLIO_POINTS,
    MIN_PORTFOLIO_POINTS,
    POSITION_EPISODE_ARTIFACT_KIND,
    _artifact_paths,
    _parse_daily,
    _parse_position_episodes,
    _read_csv,
    load_portfolio_diagnostics,
)
from autoquant.portfolio.portfolio_projection import _fail, _finite
from autoquant.project_templates.ohlcv_portfolio_lab.portfolio_core import (
    POSITION_EPISODE_COLUMNS,
    PortfolioFailure,
    performance_metrics,
)
from autoquant.core.runs import RunContext, load_run
from autoquant.core.selection import (
    ResearchFamily,
    build_research_family,
    build_selection_adjustment,
    family_trial_count,
)
from autoquant.core.workspace import SCHEMA_VERSION, ProjectContext

STRATEGY_REPORT_KIND = "autoquant-strategy-report"
STRATEGY_REPORT_SUMMARY_KIND = "autoquant-strategy-report-summary"
STRATEGY_REPORT_METHOD = "verified-portfolio-run-strategy-report-v1"
DEFAULT_REPORT_POINTS = DEFAULT_PORTFOLIO_POINTS
MIN_REPORT_POINTS = MIN_PORTFOLIO_POINTS
MAX_REPORT_POINTS = MAX_PORTFOLIO_POINTS
DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 500
RECONCILIATION_TOLERANCE = 1e-9
SPLITS = ("train", "validation", "test")
JUDGE_ALL_COLUMN = {
    "complete_episodes": "episodes",
    "complete_episode_win_rate": "winRate",
    "average_complete_win_contribution": "averageWin",
    "average_complete_loss_contribution": "averageLoss",
    "complete_payoff_ratio": "payoffRatio",
    "complete_profit_factor": "profitFactor",
    "average_complete_holding_bars": "averageHoldingBars",
}
EPISODE_LIST_FIELDS = {
    "episode_id": "id",
    "split": "split",
    "role": "role",
    "asset": "asset",
    "side": "side",
    "entry_timestamp": "entryTimestamp",
    "last_earning_timestamp": "lastEarningTimestamp",
    "exit_timestamp": "exitTimestamp",
    "entry_action": "entryAction",
    "exit_action": "exitAction",
    "left_censored": "leftCensored",
    "right_censored": "rightCensored",
    "complete": "complete",
    "decision_bars": "decisionBars",
    "entry_weight": "entryWeight",
    "peak_abs_weight": "peakAbsWeight",
    "average_abs_weight": "averageAbsWeight",
    "gross_contribution": "grossContribution",
    "total_cost": "totalCost",
    "net_contribution": "netContribution",
    "maximum_favorable_excursion": "maximumFavorableExcursion",
    "maximum_adverse_excursion": "maximumAdverseExcursion",
}
EPISODE_BOOLEAN_FIELDS = frozenset({"left_censored", "right_censored", "complete"})
EPISODE_INTEGER_FIELDS = frozenset(
    {
        "episode_number",
        "decision_bars",
        "intent_mismatch_bars",
        "no_trade_bars",
        "risk_override_bars",
    }
)
EPISODE_TEXT_FIELDS = frozenset(
    {
        "episode_id",
        "split",
        "role",
        "asset",
        "side",
        "entry_timestamp",
        "last_earning_timestamp",
        "exit_timestamp",
        "entry_action",
        "exit_action",
    }
)
INTRABAR_EXCURSION = {
    "status": "unavailable",
    "reason": "target-weight-simulator-has-no-intrabar-fill-path",
}


def _camel(key: str) -> str:
    head, *rest = key.split("_")
    return head + "".join(part[:1].upper() + part[1:] for part in rest)


def _layer(raw: Any, path: str) -> dict[str, Any]:
    if not isinstance(raw, dict):
        _fail(
            path, "strategy-report.performance", "Performance layer must be an object"
        )
    return {
        _camel(key): (
            int(value)
            if key in {"observations", "annualization_periods"}
            else _finite(value, f"{path}/{key}")
        )
        for key, value in sorted(raw.items())
    }


def _episode_value(row: dict[str, str], field: str) -> Any:
    """Typed value of one strictly parsed position-episode artifact field."""

    raw = row[field]
    if field in EPISODE_BOOLEAN_FIELDS:
        return raw == "True"
    if field in EPISODE_INTEGER_FIELDS:
        return int(raw)
    if field in {"last_earning_timestamp", "exit_timestamp"}:
        return raw or None
    if field in EPISODE_TEXT_FIELDS:
        return raw
    return float(raw)


def _check(
    checks: list[dict[str, Any]],
    split: str,
    name: str,
    observed: float,
    reference: float,
) -> None:
    error = abs(observed - reference)
    passed = error <= RECONCILIATION_TOLERANCE
    checks.append(
        {
            "split": split,
            "check": name,
            "observed": observed,
            "reference": reference,
            "absoluteError": error,
            "passed": passed,
        }
    )
    if not passed:
        _fail(
            f"RunResult/{split}/{name}",
            "strategy-report.reconciliation",
            f"{split} {name} differs from the verified Run evidence",
        )


def _trade_analysis(
    split: str,
    episodes: list[dict[str, Any]],
    judge: Any,
    checks: list[dict[str, Any]],
) -> dict[str, Any]:
    if not isinstance(judge, dict):
        _fail(
            f"RunResult/metrics/position_lifecycle/{split}",
            "strategy-report.lifecycle",
            "Episode evidence requires published lifecycle metrics",
        )
    active = [row for row in episodes if row["decision_bars"] > 0]
    complete = sorted(
        (row for row in active if row["complete"]),
        key=lambda row: (
            row["exit_timestamp"],
            row["entry_timestamp"],
            row["asset"],
            row["episode_id"],
        ),
    )
    columns = {
        "all": m.trade_column(complete),
        "long": m.trade_column([row for row in complete if row["side"] == "long"]),
        "short": m.trade_column([row for row in complete if row["side"] == "short"]),
    }
    for judge_key, column_key in JUDGE_ALL_COLUMN.items():
        _check(
            checks,
            split,
            f"judge-{judge_key}",
            float(columns["all"][column_key]),
            _finite(judge.get(judge_key), f"position_lifecycle/{split}/{judge_key}"),
        )
    for side, side_metrics in sorted(judge.get("by_side", {}).items()):
        side_rows = [row for row in episodes if row["side"] == side]
        _check(
            checks,
            split,
            f"judge-{side}-total-net-contribution",
            math.fsum(row["net_contribution"] for row in side_rows),
            _finite(side_metrics.get("total_net_contribution"), f"by_side/{side}"),
        )
        _check(
            checks,
            split,
            f"judge-{side}-complete-win-rate",
            columns[side]["winRate"],
            _finite(side_metrics.get("complete_episode_win_rate"), f"by_side/{side}"),
        )
    values = [row["net_contribution"] for row in complete]
    censored = [row for row in active if not row["complete"]]
    return {
        "status": "available" if active else "no-positions",
        "population": "complete-episodes",
        "unit": "additive-portfolio-return-contribution",
        "histogram": m.return_histogram(values),
        "streaks": {**m.streaks(values), "order": "exit-entry-asset-id"},
        "calendar": m.calendar_tables(
            [(row["entry_timestamp"], row["net_contribution"]) for row in complete]
        ),
        "columns": columns,
        "censoredSegments": {
            "segments": len(censored),
            "netContribution": math.fsum(row["net_contribution"] for row in censored),
            "entersWinLossClaims": False,
        },
    }


def deflated_sharpe_block(run: RunContext, family: ResearchFamily) -> dict[str, Any]:
    """Validation Deflated Sharpe from the existing selection-adjustment Core."""

    adjustment = build_selection_adjustment(run, family)
    projection = family.projection
    return {
        "split": "validation",
        "status": adjustment["status"],
        "reason": adjustment["reason"],
        "method": adjustment["method"],
        "source": "selection-adjusted-research-evidence",
        "family": {
            "id": projection["id"],
            "ledgerHash": projection["ledgerHash"],
            "uniqueSourceTrials": projection["uniqueSourceTrials"],
            "inheritedSourceTrials": projection.get("inheritedSourceTrials", 0),
            "deskInheritedTrials": projection.get("deskInheritedTrials", 0),
            "effectiveTrials": family_trial_count(projection),
            "successfulSharpeTrials": len(family.successful_values),
        },
        "passes": adjustment["passes"],
        "statistics": adjustment["statistics"],
        "verdictAuthority": "diagnostic-only",
    }


def _split_report(
    name: str,
    role: str,
    rows: list[dict[str, Any]],
    episodes: list[dict[str, Any]] | None,
    run: RunContext,
    weights: dict[str, float],
    forward: dict[tuple[str, str], float],
    reference_nav: float,
    point_limit: int,
    deflated: dict[str, Any],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    checks: list[dict[str, Any]] = []
    metrics = run.result["metrics"]
    path = f"RunResult/metrics/portfolio/{name}"
    judge_split = metrics["portfolio"].get(name)
    if not isinstance(judge_split, dict):
        _fail(path, "strategy-report.performance", "Split performance is missing")
    gross = _layer(judge_split.get("gross"), f"{path}/gross")
    net = _layer(judge_split.get("net"), f"{path}/net")
    timestamps = [row["timestamp"] for row in rows]
    net_returns = [row["net_return"] for row in rows]
    benchmark_returns = [row["benchmark_return"] for row in rows]
    curve, growth = m.growth_curve(rows, reference_nav, point_limit)
    _check(checks, name, "observations", len(rows), net["observations"])
    _check(checks, name, "net-total-return", growth[-1] - 1.0, net["totalReturn"])
    _check(
        checks,
        name,
        "gross-total-return",
        curve["points"][-1]["grossGrowth"] - 1.0,
        gross["totalReturn"],
    )
    daily_cost = math.fsum(row["cost"] for row in rows)
    implementation = metrics.get("implementation", {}).get(name)
    if isinstance(implementation, dict) and "total_cost_drag" in implementation:
        _check(
            checks,
            name,
            "cost-daily-vs-judge",
            daily_cost,
            _finite(implementation["total_cost_drag"], f"implementation/{name}"),
        )
    benchmark_error = max(
        abs(
            row["benchmark_return"]
            - math.fsum(
                weight * forward[(row["timestamp"], asset)]
                for asset, weight in weights.items()
                if weight != 0.0
            )
        )
        for row in rows
    )
    _check(checks, name, "benchmark-identity-max-error", benchmark_error, 0.0)
    drawdowns = m.excursion_episodes(timestamps, growth, "drawdown")
    runups = m.excursion_episodes(timestamps, growth, "runup")
    _check(
        checks,
        name,
        "drawdown-table-vs-judge",
        drawdowns["maximumDepth"],
        net["maximumDrawdown"],
    )
    correlation = m.pearson(net_returns, benchmark_returns)
    if correlation is not None and net["benchmarkBeta"] != 0.0:
        net_sd = math.sqrt(statistics.pvariance(net_returns))
        bench_sd = math.sqrt(statistics.pvariance(benchmark_returns))
        _check(
            checks,
            name,
            "benchmark-correlation-vs-judge-beta",
            correlation,
            net["benchmarkBeta"] * bench_sd / net_sd,
        )
    try:
        benchmark_layer = performance_metrics(
            _series(timestamps, benchmark_returns),
            _series(timestamps, benchmark_returns),
        )
    except PortfolioFailure as error:
        benchmark_layer = {"status": "unavailable", "reason": error.code}
    trade = None
    if episodes is not None:
        _check(
            checks,
            name,
            "cost-episodes-vs-daily",
            math.fsum(row["total_cost"] for row in episodes),
            daily_cost,
        )
        _check(
            checks,
            name,
            "net-contribution-episodes-vs-daily",
            math.fsum(row["net_contribution"] for row in episodes),
            math.fsum(net_returns),
        )
        _check(
            checks,
            name,
            "gross-contribution-episodes-vs-daily",
            math.fsum(row["gross_contribution"] for row in episodes),
            math.fsum(row["gross_return"] for row in rows),
        )
        trade = _trade_analysis(
            name, episodes, metrics.get("position_lifecycle", {}).get(name), checks
        )
    all_column = trade["columns"]["all"] if trade else None
    lifecycle = metrics.get("position_lifecycle", {}).get(name) if trade else None
    report = {
        "role": role,
        "rows": len(rows),
        "performance": {
            "gross": gross,
            "net": net,
            "benchmark": (
                {_camel(key): value for key, value in benchmark_layer.items()}
            ),
            "source": {"gross": "judge", "net": "judge", "benchmark": "derived"},
        },
        "curve": curve,
        "drawdowns": drawdowns,
        "runups": runups,
        "periodicReturns": {
            period: m.periodic_returns(
                timestamps, net_returns, benchmark_returns, period
            )
            for period in m.PERIODS
        },
        "benchmark": {
            "totalReturn": curve["points"][-1]["benchmarkGrowth"] - 1.0,
            "dailyCorrelation": correlation,
            "beta": net["benchmarkBeta"],
            "activeAnnualReturn": net["activeAnnualReturn"],
            "trackingError": net["trackingError"],
            "informationRatio": net["informationRatio"],
        },
        "tradeAnalysis": trade
        or {"status": "unavailable", "reason": "legacy-run-without-position-episodes"},
        "metrics": {
            "omega": {
                "value": m.omega_ratio(net_returns),
                "threshold": 0.0,
                "basis": "per-bar-net-return",
                "source": "derived",
            },
            "calmar": {"value": net["calmar"], "source": "judge"},
            "recoveryFactor": {
                "value": m.recovery_factor(net["totalReturn"], net["maximumDrawdown"]),
                "source": "derived-from-judge",
            },
            "profitFactor": {
                "value": all_column["profitFactor"] if all_column else None,
                "population": "complete-episodes",
                "source": "judge" if all_column else "unavailable",
            },
            "expectancy": {
                "value": all_column["expectancy"] if all_column else None,
                "population": "complete-episodes",
                "source": "derived" if all_column else "unavailable",
            },
            "deflatedSharpe": deflated
            if name == "validation"
            else {
                "status": "not-applicable",
                "reason": "selection-adjustment-uses-validation-only",
            },
            "excursion": {
                "resolution": "decision-bar",
                "unit": "additive-portfolio-return-contribution",
                "averageSegmentMfe": lifecycle.get("average_segment_mfe")
                if lifecycle
                else None,
                "averageSegmentMae": lifecycle.get("average_segment_mae")
                if lifecycle
                else None,
                "completeEpisodes": (
                    {
                        key: all_column[key]
                        for key in (
                            "averageMfe",
                            "averageMae",
                            "largestMfe",
                            "deepestMae",
                        )
                    }
                    if all_column
                    else None
                ),
                "intrabarPrice": INTRABAR_EXCURSION,
            },
        },
    }
    return report, checks


def _series(timestamps: list[str], values: list[float]) -> pd.Series:
    return pd.Series(
        values, index=pd.to_datetime(timestamps, format="ISO8601"), dtype=float
    )


def _episode_page(
    episodes: list[dict[str, Any]], split: str | None, page: int, page_size: int
) -> dict[str, Any]:
    selected = [row for row in episodes if split is None or row["split"] == split]
    pages = max(1, math.ceil(len(selected) / page_size))
    if page > pages:
        _fail("page", "strategy-report.paging", f"page must be 1..{pages}")
    rows = selected[(page - 1) * page_size : page * page_size]
    return {
        "split": split,
        "page": page,
        "pageSize": page_size,
        "pages": pages,
        "totalRows": len(selected),
        "order": "artifact-order",
        "rows": [
            {target: row[source] for source, target in EPISODE_LIST_FIELDS.items()}
            for row in rows
        ],
    }


def _episode_csv_text(raw: list[dict[str, str]], split: str | None) -> str:
    rows = [row for row in raw if split is None or row["split"] == split]
    buffer = io.StringIO(newline="")
    writer = csv.DictWriter(buffer, fieldnames=list(POSITION_EPISODE_COLUMNS))
    writer.writeheader()
    writer.writerows(rows)
    return buffer.getvalue()


def _write_episode_csv(
    destination: Path, raw: list[dict[str, str]], split: str | None, run: RunContext
) -> dict[str, Any]:
    target = destination.expanduser().absolute()
    if target.resolve().is_relative_to(run.root_dir.resolve()):
        _fail(target, "strategy-report.export", "Export cannot write inside the Run")
    try:
        with target.open("x", encoding="utf-8", newline="") as handle:
            handle.write(_episode_csv_text(raw, split))
    except OSError:
        _fail(target, "strategy-report.export", "Cannot create a new episode CSV")
    return {
        "path": str(target),
        "rows": sum(1 for row in raw if split is None or row["split"] == split),
        "split": split,
        "sha256": hashlib.sha256(target.read_bytes()).hexdigest(),
        "columns": "position-episodes-artifact-verbatim",
    }


def _raw_episodes(paths: dict[str, Path]) -> list[dict[str, str]] | None:
    episode_path = paths.get(POSITION_EPISODE_ARTIFACT_KIND)
    if episode_path is None:
        return None
    _parse_position_episodes(episode_path)
    _, rows = _read_csv(
        episode_path,
        required=set(POSITION_EPISODE_COLUMNS),
        maximum_rows=MAX_EPISODE_ROWS,
    )
    return rows


def episode_csv_bytes(
    project: ProjectContext, run_id: str, *, split: str | None = None
) -> bytes:
    """The verified episode rows as exactly the bytes ``--episodes-csv`` writes.

    Studio serves these for download; nothing is written anywhere.
    """

    if split is not None and split not in SPLITS:
        _fail(
            "split", "strategy-report.split", "split must be train, validation, or test"
        )
    load_portfolio_diagnostics(project, run_id, point_limit=MIN_PORTFOLIO_POINTS)
    paths, _ = _artifact_paths(load_run(project, run_id))
    raw = _raw_episodes(paths)
    if raw is None:
        _fail(
            run_id,
            "strategy-report.export",
            "legacy-run-without-position-episodes",
        )
    return _episode_csv_text(raw, split).encode("utf-8")


def build_strategy_report(
    project: ProjectContext,
    run_id: str,
    *,
    point_limit: int = DEFAULT_REPORT_POINTS,
    page: int = 1,
    page_size: int = DEFAULT_PAGE_SIZE,
    split: str | None = None,
    episodes_csv: Path | None = None,
    family: ResearchFamily | None = None,
) -> dict[str, Any]:
    """Verify one Portfolio Run and project its read-only strategy report."""

    if (
        not isinstance(point_limit, int)
        or not MIN_REPORT_POINTS <= point_limit <= MAX_REPORT_POINTS
    ):
        _fail(
            "points",
            "strategy-report.points",
            f"points must be {MIN_REPORT_POINTS}..{MAX_REPORT_POINTS}",
        )
    if not isinstance(page, int) or page < 1 or not 1 <= page_size <= MAX_PAGE_SIZE:
        _fail(
            "page",
            "strategy-report.paging",
            f"page >= 1 and page size 1..{MAX_PAGE_SIZE}",
        )
    if split is not None and split not in SPLITS:
        _fail(
            "split", "strategy-report.split", "split must be train, validation, or test"
        )
    diagnostics = load_portfolio_diagnostics(
        project, run_id, point_limit=MIN_PORTFOLIO_POINTS
    )
    run = load_run(project, run_id)
    paths, _ = _artifact_paths(run)
    daily = _parse_daily(paths["portfolio-daily"])
    _, decisions = _read_csv(
        paths["portfolio-decisions"],
        required={"timestamp", "asset", "asset_forward_return"},
        maximum_rows=MAX_DECISION_ROWS,
    )
    forward = {
        (row["timestamp"], row["asset"]): _finite(
            row["asset_forward_return"], "asset_forward_return"
        )
        for row in decisions
    }
    raw_episodes = _raw_episodes(paths)
    episodes = (
        [
            {field: _episode_value(row, field) for field in POSITION_EPISODE_COLUMNS}
            for row in raw_episodes
        ]
        if raw_episodes is not None
        else None
    )
    mandate = diagnostics["mandate"]
    weights = {
        asset: float(value) for asset, value in mandate["benchmark"]["weights"].items()
    }
    reference_nav = float(mandate["implementationPolicy"]["referenceNav"])
    splits = diagnostics["selection"]["splits"]
    deflated = deflated_sharpe_block(
        run, family if family is not None else build_research_family(project, run)
    )
    split_reports: dict[str, Any] = {}
    checks: list[dict[str, Any]] = []
    for name in SPLITS:
        bounds = splits[name]
        rows = [
            row
            for row in daily.rows
            if bounds["start"] <= row["timestamp"] <= bounds["signalEnd"]
        ]
        split_reports[name], split_checks = _split_report(
            name,
            bounds["role"],
            rows,
            [row for row in episodes if row["split"] == name]
            if episodes is not None
            else None,
            run,
            weights,
            forward,
            reference_nav,
            point_limit,
            deflated,
        )
        checks.extend(split_checks)
    report = {
        "schemaVersion": SCHEMA_VERSION,
        "kind": STRATEGY_REPORT_KIND,
        "method": STRATEGY_REPORT_METHOD,
        "authority": "context-only",
        "selectionAuthority": "none",
        "tradingAuthority": "none",
        "run": diagnostics["run"],
        "artifacts": diagnostics["artifacts"],
        "selection": diagnostics["selection"],
        "benchmark": mandate["benchmark"],
        "scale": {
            "percent": "growth-minus-one",
            "regular": "reference-nav-currency",
            "referenceNav": reference_nav,
        },
        "splits": split_reports,
        "episodes": (
            _episode_page(episodes, split, page, page_size)
            if episodes is not None
            else {
                "status": "unavailable",
                "reason": "legacy-run-without-position-episodes",
            }
        ),
        "export": (
            _write_episode_csv(episodes_csv, raw_episodes, split, run)
            if episodes_csv is not None and raw_episodes is not None
            else None
        ),
        "reconciliation": {
            "passed": all(check["passed"] for check in checks),
            "tolerance": RECONCILIATION_TOLERANCE,
            "checks": checks,
        },
    }
    report["summary"] = report_summary(report)
    return report


def _summary_split(split: dict[str, Any]) -> dict[str, Any]:
    net = split["performance"]["net"]
    metrics = split["metrics"]
    trade = split["tradeAnalysis"]
    column = trade["columns"]["all"] if trade.get("columns") else None
    return {
        "netTotalReturn": net["totalReturn"],
        "netSharpe": net["sharpe"],
        "maximumDrawdown": net["maximumDrawdown"],
        "calmar": metrics["calmar"]["value"],
        "recoveryFactor": metrics["recoveryFactor"]["value"],
        "omega": metrics["omega"]["value"],
        "benchmarkTotalReturn": split["benchmark"]["totalReturn"],
        "benchmarkDailyCorrelation": split["benchmark"]["dailyCorrelation"],
        "completeEpisodes": column["episodes"] if column else None,
        "winRate": column["winRate"] if column else None,
        "profitFactor": metrics["profitFactor"]["value"],
        "expectancy": metrics["expectancy"]["value"],
        "longestLossStreak": trade["streaks"]["longestLossStreak"] if column else None,
    }


def report_summary(report: dict[str, Any]) -> dict[str, Any]:
    """Compact block shared by CLI text and campaign feedback."""

    deflated = report["splits"]["validation"]["metrics"]["deflatedSharpe"]
    statistics = deflated["statistics"] or {}
    return {
        "kind": STRATEGY_REPORT_SUMMARY_KIND,
        "schemaVersion": 1,
        "runId": report["run"]["id"],
        "authority": "context-only",
        "tradingAuthority": "none",
        "selectionSplit": "validation",
        "reconciled": report["reconciliation"]["passed"],
        "validation": _summary_split(report["splits"]["validation"]),
        "test": _summary_split(report["splits"]["test"]),
        "deflatedSharpe": {
            "status": deflated["status"],
            "probability": statistics.get("deflatedSharpeProbability"),
            "expectedMaximumAnnualizedSharpe": statistics.get(
                "expectedMaximumAnnualizedSharpe"
            ),
            "effectiveTrials": deflated["family"]["effectiveTrials"],
            "deskInheritedTrials": deflated["family"]["deskInheritedTrials"],
            "passes": deflated["passes"],
        },
    }


def _number(value: Any) -> str:
    return "n/a" if value is None else f"{value:.4g}"


def report_text(report: dict[str, Any]) -> str:
    summary = report["summary"]
    lines = [
        f"Strategy report: {report['run']['id']} · Study {report['run']['studyId']} · "
        "selection split validation · context only, trading authority none"
    ]
    for name in ("validation", "test"):
        item = summary[name]
        lines.append(
            f"{name}: net {_number(item['netTotalReturn'])} · Sharpe {_number(item['netSharpe'])}"
            f" · max DD {_number(item['maximumDrawdown'])} · Calmar {_number(item['calmar'])}"
            f" · recovery {_number(item['recoveryFactor'])} · Omega {_number(item['omega'])}"
            f" · benchmark {_number(item['benchmarkTotalReturn'])}"
            f" (corr {_number(item['benchmarkDailyCorrelation'])})"
            f" · episodes {item['completeEpisodes']} · win {_number(item['winRate'])}"
            f" · PF {_number(item['profitFactor'])} · expectancy {_number(item['expectancy'])}"
        )
    deflated = summary["deflatedSharpe"]
    lines.append(
        f"Validation Deflated Sharpe: {deflated['status']} · p {_number(deflated['probability'])}"
        f" · effective trials {deflated['effectiveTrials']}"
        f" (desk-inherited {deflated['deskInheritedTrials']}) · passes {deflated['passes']}"
    )
    episodes = report["episodes"]
    if "rows" in episodes:
        lines.append(
            f"Episodes: page {episodes['page']}/{episodes['pages']} · "
            f"{len(episodes['rows'])} of {episodes['totalRows']}"
        )
    lines.append(
        f"Reconciliation: {len(report['reconciliation']['checks'])} checks passed "
        f"within {RECONCILIATION_TOLERANCE:g}"
    )
    if report["export"] is not None:
        lines.append(
            f"Episode CSV: {report['export']['path']} ({report['export']['rows']} rows)"
        )
    return "\n".join(lines) + "\n"


def _schema_object(required: list[str], properties: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": required,
        "properties": properties,
    }


_NUMBER_OR_NULL = {"type": ["number", "null"]}
_INTEGER_OR_NULL = {"type": ["integer", "null"]}
_SHA256 = {"type": "string", "pattern": "^[0-9a-f]{64}$"}
_SPLIT = {"enum": list(SPLITS)}
_NO_VALUE = _schema_object(
    ["status", "reason"],
    {
        "status": {"enum": ["unavailable", "not-applicable", "unsupported"]},
        "reason": {"type": "string", "minLength": 1},
    },
)
_EPISODE_BOOLEAN_FIELDS = {"leftCensored", "rightCensored", "complete"}
_EPISODE_STRING_FIELDS = {
    "id",
    "split",
    "role",
    "asset",
    "side",
    "entryTimestamp",
    "lastEarningTimestamp",
    "exitTimestamp",
    "entryAction",
    "exitAction",
}


def _episode_field_schema(name: str) -> dict[str, Any]:
    if name in _EPISODE_BOOLEAN_FIELDS:
        return {"type": "boolean"}
    if name in {"lastEarningTimestamp", "exitTimestamp"}:
        # Empty in the artifact for a right-censored episode (`_episode_value`).
        return {"type": ["string", "null"]}
    if name in _EPISODE_STRING_FIELDS:
        return {"type": "string"}
    if name == "decisionBars":
        return {"type": "integer", "minimum": 0}
    return {"type": "number"}


_EPISODE_ROW = _schema_object(
    list(EPISODE_LIST_FIELDS.values()),
    {name: _episode_field_schema(name) for name in EPISODE_LIST_FIELDS.values()},
)
_SUMMARY_SPLIT_FIELDS = [
    "netTotalReturn",
    "netSharpe",
    "maximumDrawdown",
    "calmar",
    "recoveryFactor",
    "omega",
    "benchmarkTotalReturn",
    "benchmarkDailyCorrelation",
    "completeEpisodes",
    "winRate",
    "profitFactor",
    "expectancy",
    "longestLossStreak",
]
_SUMMARY_SPLIT = _schema_object(
    _SUMMARY_SPLIT_FIELDS,
    {
        name: _INTEGER_OR_NULL
        if name in {"completeEpisodes", "longestLossStreak"}
        else _NUMBER_OR_NULL
        for name in _SUMMARY_SPLIT_FIELDS
    },
)
_DEFLATED_SHARPE = {
    "type": "object",
    "required": [
        "split",
        "status",
        "reason",
        "method",
        "source",
        "family",
        "passes",
        "statistics",
        "verdictAuthority",
    ],
    "properties": {
        "split": {"const": "validation"},
        "status": {"type": "string", "minLength": 1},
        "reason": {"type": ["string", "null"]},
        "method": {"type": ["string", "null"]},
        "source": {"const": "selection-adjusted-research-evidence"},
        "family": {
            "type": "object",
            "required": [
                "id",
                "ledgerHash",
                "uniqueSourceTrials",
                "inheritedSourceTrials",
                "deskInheritedTrials",
                "effectiveTrials",
                "successfulSharpeTrials",
            ],
            "properties": {
                "effectiveTrials": {"type": "integer", "minimum": 0},
                "deskInheritedTrials": {"type": "integer", "minimum": 0},
            },
        },
        "passes": {"type": ["boolean", "null"]},
        "statistics": {"type": ["object", "null"]},
        "verdictAuthority": {"const": "diagnostic-only"},
    },
}
_METRIC = {
    "type": "object",
    "required": ["value", "source"],
    "properties": {"value": _NUMBER_OR_NULL, "source": {"type": "string"}},
}
_SPLIT_REPORT = {
    "type": "object",
    "additionalProperties": False,
    "required": [
        "role",
        "rows",
        "performance",
        "curve",
        "drawdowns",
        "runups",
        "periodicReturns",
        "benchmark",
        "tradeAnalysis",
        "metrics",
    ],
    "properties": {
        "role": {"type": "string", "minLength": 1},
        "rows": {"type": "integer", "minimum": 0},
        "performance": {
            "type": "object",
            "required": ["gross", "net", "benchmark", "source"],
            "properties": {
                "gross": {"type": "object"},
                "net": {"type": "object"},
                "benchmark": {"anyOf": [_NO_VALUE, {"type": "object"}]},
            },
        },
        "curve": {
            "type": "object",
            "required": ["pointLimit", "sampledRows", "totalRows", "points"],
            "properties": {"points": {"type": "array", "items": {"type": "object"}}},
        },
        "drawdowns": {"type": "object"},
        "runups": {"type": "object"},
        "periodicReturns": {
            "type": "object",
            "additionalProperties": False,
            "required": list(m.PERIODS),
            "properties": {period: {"type": "object"} for period in m.PERIODS},
        },
        "benchmark": _schema_object(
            [
                "totalReturn",
                "dailyCorrelation",
                "beta",
                "activeAnnualReturn",
                "trackingError",
                "informationRatio",
            ],
            {
                name: _NUMBER_OR_NULL
                for name in [
                    "totalReturn",
                    "dailyCorrelation",
                    "beta",
                    "activeAnnualReturn",
                    "trackingError",
                    "informationRatio",
                ]
            },
        ),
        "tradeAnalysis": {
            "anyOf": [
                _NO_VALUE,
                {
                    "type": "object",
                    "required": [
                        "status",
                        "population",
                        "histogram",
                        "streaks",
                        "calendar",
                        "columns",
                        "censoredSegments",
                    ],
                    "properties": {
                        "status": {"enum": ["available", "no-positions"]},
                        "population": {"const": "complete-episodes"},
                    },
                },
            ]
        },
        "metrics": {
            "type": "object",
            "additionalProperties": False,
            "required": [
                "omega",
                "calmar",
                "recoveryFactor",
                "profitFactor",
                "expectancy",
                "deflatedSharpe",
                "excursion",
            ],
            "properties": {
                "omega": _METRIC,
                "calmar": _METRIC,
                "recoveryFactor": _METRIC,
                "profitFactor": _METRIC,
                "expectancy": _METRIC,
                "deflatedSharpe": {"anyOf": [_NO_VALUE, _DEFLATED_SHARPE]},
                "excursion": {
                    "type": "object",
                    "required": ["resolution", "unit", "intrabarPrice"],
                    "properties": {"intrabarPrice": _NO_VALUE},
                },
            },
        },
    },
}

STRATEGY_REPORT_JSON_SCHEMA: dict[str, Any] = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "AutoQuant one-Run strategy report (aq run report --json)",
    "type": "object",
    "additionalProperties": False,
    "required": [
        "schemaVersion",
        "kind",
        "method",
        "authority",
        "selectionAuthority",
        "tradingAuthority",
        "run",
        "artifacts",
        "selection",
        "benchmark",
        "scale",
        "splits",
        "episodes",
        "export",
        "reconciliation",
        "summary",
    ],
    "properties": {
        "schemaVersion": {"const": SCHEMA_VERSION},
        "kind": {"const": STRATEGY_REPORT_KIND},
        "method": {"const": STRATEGY_REPORT_METHOD},
        "authority": {"const": "context-only"},
        "selectionAuthority": {"const": "none"},
        "tradingAuthority": {"const": "none"},
        "run": {
            "type": "object",
            "required": ["id", "studyId", "status", "datasetHash", "inputHash"],
            "properties": {"id": {"type": "string", "minLength": 1}},
        },
        "artifacts": {
            "type": "object",
            "additionalProperties": _schema_object(
                ["path", "sha256"],
                {"path": {"type": "string", "minLength": 1}, "sha256": _SHA256},
            ),
        },
        "selection": {
            "type": "object",
            "required": ["selectionSplit", "testRole", "testEntersSelection", "splits"],
            "properties": {
                "selectionSplit": {"const": "validation"},
                "testEntersSelection": {"const": False},
            },
        },
        "benchmark": {
            "type": "object",
            "required": ["kind", "asset", "source", "weights"],
            "properties": {
                "weights": {
                    "type": "object",
                    "additionalProperties": {"type": "number"},
                }
            },
        },
        "scale": _schema_object(
            ["percent", "regular", "referenceNav"],
            {
                "percent": {"const": "growth-minus-one"},
                "regular": {"const": "reference-nav-currency"},
                "referenceNav": {"type": "number", "exclusiveMinimum": 0},
            },
        ),
        "splits": {
            "type": "object",
            "additionalProperties": False,
            "required": list(SPLITS),
            "properties": {name: _SPLIT_REPORT for name in SPLITS},
        },
        "episodes": {
            "anyOf": [
                _NO_VALUE,
                _schema_object(
                    [
                        "split",
                        "page",
                        "pageSize",
                        "pages",
                        "totalRows",
                        "order",
                        "rows",
                    ],
                    {
                        "split": {"anyOf": [_SPLIT, {"type": "null"}]},
                        "page": {"type": "integer", "minimum": 1},
                        "pageSize": {"type": "integer", "minimum": 1, "maximum": 500},
                        "pages": {"type": "integer", "minimum": 1},
                        "totalRows": {"type": "integer", "minimum": 0},
                        "order": {"const": "artifact-order"},
                        "rows": {"type": "array", "items": _EPISODE_ROW},
                    },
                ),
            ]
        },
        "export": {
            "anyOf": [
                {"type": "null"},
                {
                    "type": "object",
                    "required": ["path", "rows", "split", "sha256", "columns"],
                    "properties": {
                        "rows": {"type": "integer", "minimum": 0},
                        "sha256": _SHA256,
                        "columns": {"const": "position-episodes-artifact-verbatim"},
                    },
                },
            ]
        },
        "reconciliation": _schema_object(
            ["passed", "tolerance", "checks"],
            {
                "passed": {"type": "boolean"},
                "tolerance": {"type": "number"},
                "checks": {
                    "type": "array",
                    "items": _schema_object(
                        [
                            "split",
                            "check",
                            "observed",
                            "reference",
                            "absoluteError",
                            "passed",
                        ],
                        {
                            "split": _SPLIT,
                            "check": {"type": "string", "minLength": 1},
                            "observed": {"type": "number"},
                            "reference": {"type": "number"},
                            "absoluteError": {"type": "number", "minimum": 0},
                            "passed": {"type": "boolean"},
                        },
                    ),
                },
            },
        ),
        "summary": _schema_object(
            [
                "kind",
                "schemaVersion",
                "runId",
                "authority",
                "tradingAuthority",
                "selectionSplit",
                "reconciled",
                "validation",
                "test",
                "deflatedSharpe",
            ],
            {
                "kind": {"const": STRATEGY_REPORT_SUMMARY_KIND},
                "schemaVersion": {"const": 1},
                "runId": {"type": "string", "minLength": 1},
                "authority": {"const": "context-only"},
                "tradingAuthority": {"const": "none"},
                "selectionSplit": {"const": "validation"},
                "reconciled": {"type": "boolean"},
                "validation": _SUMMARY_SPLIT,
                "test": _SUMMARY_SPLIT,
                "deflatedSharpe": _schema_object(
                    [
                        "status",
                        "probability",
                        "expectedMaximumAnnualizedSharpe",
                        "effectiveTrials",
                        "deskInheritedTrials",
                        "passes",
                    ],
                    {
                        "status": {"type": "string", "minLength": 1},
                        "probability": _NUMBER_OR_NULL,
                        "expectedMaximumAnnualizedSharpe": _NUMBER_OR_NULL,
                        "effectiveTrials": {"type": "integer", "minimum": 0},
                        "deskInheritedTrials": {"type": "integer", "minimum": 0},
                        "passes": {"type": ["boolean", "null"]},
                    },
                ),
            },
        ),
    },
}
