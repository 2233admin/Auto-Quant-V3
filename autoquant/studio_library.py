"""Small, Run-bound library projections; no browser diagnostic fan-out."""

from __future__ import annotations

import ast
import json
import re
from pathlib import Path

from .factor_cards import factor_points, validation_spread
from .factor_run_roles import run_role, study_sessions
from .portfolio_cards import compact_portfolio
from .runs import load_run
from .run_history import audit_visible, finite
from .research_verdict import factor_development_verdict
from .selection import build_research_family, build_selection_adjustment
from .studio_actions import _is_link, confine_workspace_path
from .studio_factor_references import factor_references
from .studio_market_data import recorded_market_data
from .studio_frontier import portfolio_noise_frontier
from .workspace import AutoQuantValidationError


def _counted_tuning(snapshot, portfolio_ids, evidence):
    """A counted tuning task: a Session on a Portfolio Study with at least one candidate Experiment beyond its baseline,
    or more than one unique source trial in the research family.

    Starting a Session only runs and records the baseline, and the pre-declared parameter neighbourhood every Portfolio
    Run publishes is robustness context, so neither alone makes a Strategy Tuned (issue #21).
    """
    for entry in snapshot.get("sessions") or []:
        study = (entry.get("session") or {}).get("studyId") or entry.get("studyId")
        if study not in portfolio_ids:
            continue
        trials = (entry.get("selectionIntegrity") or {}).get("candidateTrials")
        if (isinstance(trials, int) and trials > 0) or entry.get("experiments"):
            return True
    trials = ((evidence or {}).get("researchFamily") or {}).get("uniqueSourceTrials")
    return isinstance(trials, int) and trials > 1


def _read(project, relative):
    try:
        path = confine_workspace_path(project.root_dir, relative, "library source")
        if any(
            _is_link(p) for p in [path, *path.parents] if p != project.root_dir.parent
        ):
            return ""
        return (
            path.read_text(encoding="utf-8")
            if path.is_file() and path.stat().st_size <= 512_000
            else ""
        )
    except (OSError, ValueError, AutoQuantValidationError):
        return ""


def _ended_at(run):
    return (run or {}).get("history", {}).get("endedAt")


def _text(value):
    return value if isinstance(value, str) and value.strip() else None


def _run_dataset(run, intake):
    """Dataset id, version and bar frequency of one loaded Run, each as published or null.

    Id and version come from the Run's own dataset block. The frequency is the base interval a multi-interval Run
    records, otherwise the `frequency` of the dataset snapshot the Run bound. That snapshot is read from the Project
    intake the Studio snapshot already verified, and only when its hash equals the Run's frozen hash of its single
    bound snapshot, so no file is read here and nothing is derived from names.
    """
    dataset = run.result.get("dataset") if isinstance(run.result, dict) else None
    if not isinstance(dataset, dict):
        return None
    surface = dataset.get("intervalSurface")
    frequency = (
        _text(surface.get("baseInterval")) if isinstance(surface, dict) else None
    )
    hashes = dataset.get("sourceHashes")
    bound = (
        [
            digest
            for key, digest in hashes.items()
            if isinstance(key, str)
            and (key == "ohlcv/snapshot.json" or key.endswith("/ohlcv/snapshot.json"))
        ]
        if isinstance(hashes, dict)
        else []
    )
    intake = intake if isinstance(intake, dict) else {}
    manifest, published = intake.get("manifest"), intake.get("dataset")
    if (
        frequency is None
        and len(bound) == 1
        and isinstance(manifest, dict)
        and isinstance(published, dict)
        and manifest.get("datasetSnapshotHash") == bound[0]
    ):
        frequency = _text(published.get("frequency"))
    return {
        "id": _text(dataset.get("id")),
        "version": _text(dataset.get("version")),
        "frequency": frequency,
    }


def _factor_result(project, row, explorer, session=None):
    """Bind qualification and selection adjustment to the same Run."""
    run = evidence = None
    exact = bool(row and explorer.get("run", {}).get("id") == row["id"])
    if row:
        try:
            run = load_run(project, row["id"])
            if session:
                integrity = session["selectionIntegrity"]
                evidence = {
                    k: integrity[k] for k in ("researchFamily", "selectionAdjustment")
                }
            else:
                family = build_research_family(project, run)
                evidence = {
                    "researchFamily": family.projection,
                    "selectionAdjustment": build_selection_adjustment(run, family),
                }
            evidence["runId"] = row["id"]
        except (OSError, AutoQuantValidationError):
            exact = False
    word = factor_development_verdict(
        tested=bool(row),
        exact=exact,
        run_status=row["status"] if row else None,
        qualification=explorer.get("factorQualification") if exact else None,
        adjustment=(evidence or {}).get("selectionAdjustment"),
    )["word"]
    return run, evidence, exact, word


def failed_preflight_projects(workspace_root):
    """Operational state for Factor cards with no Run, partitioned by Project."""
    audit = Path(workspace_root) / ".autoquant" / "studio-actions.jsonl"
    failed = set()
    if audit.is_file() and not _is_link(audit.parent) and not _is_link(audit):
        started = {}
        for line in audit.read_text(encoding="utf-8").splitlines():
            try:
                entry = json.loads(line)
            except ValueError:
                continue
            job = entry.get("jobId")
            if (
                entry.get("actionId") == "session.start"
                and entry.get("event") == "started"
            ):
                started.setdefault(job, set()).add(entry.get("project"))
            if entry.get("event") == "finished" and entry.get("status") != "succeeded":
                failed.update(started.get(job, ()))
    return failed


FACTOR_METRIC = "validation_mean_ic"
PORTFOLIO_METRIC = "validation_net_sharpe"


def _newest_first(runs):
    return sorted(runs, key=lambda r: (r["startedAt"], r["id"]), reverse=True)


def _study_explorer(snapshot, key, study_id, runs, lane_studies, load):
    """The diagnostics a Study's card reads, never another Study's.

    The Project snapshot projects one explorer per lane. A Study whose Run it
    shows reuses it. A research-program lane Study it does not show has no
    current Run, so its card reads nothing. Any other Study reads its own
    newest succeeded Run (the rule the snapshot applies without a program).
    """
    explorer = snapshot.get(key) or {}
    if any(r["id"] == (explorer.get("run") or {}).get("id") for r in runs):
        return explorer
    candidate = next((r for r in runs if r["status"] == "succeeded"), None)
    if study_id in lane_studies or candidate is None:
        return {}
    try:
        return load(candidate["id"])
    except Exception:
        # Optional diagnostics must not replace a Study's card with another Run's evidence.
        return {}


def _factor_card(project, snapshot, workspace_root, study, lane_studies):
    from .factor_explorer import load_factor_diagnostics
    from .studio_strategy import observed_strategy_route

    runs = _newest_first(r for r in snapshot["runs"] if r["studyId"] == study["id"])
    latest = runs[0] if runs else None
    session = study_sessions(snapshot.get("sessions", [])).get(study["id"])
    selected = latest
    if session:
        leader_id = session["session"]["leader"]["runId"]
        selected = next((r for r in runs if r["id"] == leader_id), latest)
    # The snapshot explorer shows the newest succeeded Run; only the newest Run can match it.
    explorer = _study_explorer(
        snapshot,
        "factorExplorer",
        study["id"],
        runs[:1],
        lane_studies,
        lambda run_id: load_factor_diagnostics(project, run_id),
    )
    secondary = {}
    if selected is not latest:
        secondary = {
            "latestRunId": latest["id"],
            "latestVerdict": _factor_result(project, latest, explorer)[3],
        }
        try:
            explorer = load_factor_diagnostics(project, selected["id"])
        except Exception:
            # Optional leader diagnostics must not replace it with another Run's evidence.
            explorer = {}
    # The Session's selection evidence describes its leader only.
    leads = session and selected["id"] == session["session"]["leader"]["runId"]
    run, evidence, exact, verdict = _factor_result(
        project, selected, explorer, session if leads else None
    )
    qualification = explorer.get("factorQualification") or {}
    claim = qualification.get("claim") or {} if exact else {}
    # Failed preflights have no Run. Preserve their operational failure state.
    if not latest and project.manifest.id in failed_preflight_projects(workspace_root):
        verdict = "Could not be tested"
    try:
        request = json.loads(_read(project, "request.json") or "null")
    except ValueError:
        request = None
    if selected is None:
        source = _read(project, "factors/candidate.py")
    elif run and "factors/candidate.py" in run.result.get("subject", {}).get(
        "sourcePaths", []
    ):
        source = _read(run, "sources/factors/candidate.py")
    else:
        source = ""
    expression = ""
    adapter = re.fullmatch(
        r'import pandas as pd\n\ndef compute_factor\(panel: pd.DataFrame\) -> pd.Series:\n    return \((.+)\).rename\("idea_factor"\)\n?',
        source,
        re.DOTALL,
    )
    if adapter:
        expression = adapter[1]
    try:
        tree = ast.parse(source)
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign) and any(
                isinstance(t, ast.Name) and t.id == "result" for t in node.targets
            ):
                expression = ast.get_source_segment(source, node.value) or ""
    except SyntaxError:
        pass
    protocol = (explorer.get("protocol") or {}) if exact else {}
    summary = explorer.get("summary") or {}
    visible = (
        exact
        and audit_visible(protocol, summary)
        and bool(selected.get("history", {}).get("testAuditVisible"))
    )
    card = {
        "studyId": study["id"],
        "studyName": study.get("name"),
        "runId": selected["id"] if selected else None,
        "role": run_role(selected["id"], latest["id"], session) if selected else None,
        **secondary,
        "verdict": verdict,
        "evidence": evidence,
        "question": request.get("question")
        if request
        else project.manifest.description,
        "request": request,
        "bound": request is not None,
        "expression": expression,
        "validation": summary.get("validation") if exact else None,
        "redundancy": explorer.get("redundancy") if exact else None,
        "trials": evidence["researchFamily"]["totalExecutions"]
        if evidence
        else len(runs),
        "updatedAt": _ended_at(selected),
        "protocol": {"testRole": protocol.get("testRole")},
        "testAudit": visible,
        **(
            factor_points(explorer, visible=visible, compact=True)
            if exact
            else {"points": []}
        ),
        "dataset": _run_dataset(run, snapshot.get("intake"))
        if run is not None
        else None,
        "validationSpread": validation_spread(explorer) if exact else None,
    }
    card["buildStrategy"] = observed_strategy_route(
        project,
        snapshot.get("researchProgramStatus"),
        workspace_root,
        outcome=claim.get("outcome"),
    )
    card["buildStrategy"]["marketData"] = recorded_market_data()
    return card


def _strategy_card(project, snapshot, study, lane_studies):
    from .portfolio_explorer import DEFAULT_PORTFOLIO_POINTS, load_portfolio_diagnostics
    from .studio_strategy import lineage_summary

    runs = _newest_first(r for r in snapshot["runs"] if r["studyId"] == study["id"])
    explorer = _study_explorer(
        snapshot,
        "portfolioExplorer",
        study["id"],
        runs,
        lane_studies,
        lambda run_id: load_portfolio_diagnostics(
            project, run_id, point_limit=DEFAULT_PORTFOLIO_POINTS
        ),
    )
    latest = next(
        (r for r in runs if explorer.get("run", {}).get("id") == r["id"]), None
    )
    exact = latest and latest["status"] == "succeeded"
    validation = (explorer.get("strategyViability") or {}).get("validation") or {}
    evidence = None
    if exact:
        try:
            run = load_run(project, latest["id"])
            family = build_research_family(project, run)
            adjustment = build_selection_adjustment(run, family)
            evidence = {
                "runId": latest["id"],
                "researchFamily": family.projection,
                "selectionAdjustment": adjustment,
                "noiseFrontier": portfolio_noise_frontier(
                    adjustment, family.projection
                ),
            }
        except (OSError, AutoQuantValidationError):
            pass
    state = "Defined"
    if exact and validation.get("net"):
        state = (
            "Tuned"
            if _counted_tuning(snapshot, {study["id"]}, evidence)
            else "Backtested"
        )
    return {
        "studyId": study["id"],
        "studyName": study.get("name"),
        "state": state,
        "request": (snapshot.get("intake") or {}).get("request"),
        "evidence": evidence,
        "net": validation.get("net") if exact else None,
        "sharpe": finite((validation.get("net") or {}).get("sharpe"))
        if exact
        else None,
        "updatedAt": _ended_at(latest or (runs[0] if runs else None)),
        **(compact_portfolio(explorer) if exact else {"points": []}),
        "lineage": lineage_summary(project, snapshot),
    }


def library_projection(project, snapshot, workspace_root):
    """One library card per research line: each Factor Study is a factor card, each Portfolio Study a strategy card.

    A Project with both lanes appears in both libraries. Cards follow the Project's Study order.
    """
    lanes = (snapshot.get("researchProgramStatus") or {}).get("lanes") or []
    lane_studies = {lane.get("studyId") for lane in lanes}
    studies = snapshot["studies"]
    result = {
        "factors": [
            _factor_card(project, snapshot, workspace_root, study, lane_studies)
            for study in studies
            if study.get("primaryMetric") == FACTOR_METRIC
        ],
        "strategies": [
            _strategy_card(project, snapshot, study, lane_studies)
            for study in studies
            if study.get("primaryMetric") == PORTFOLIO_METRIC
        ],
    }
    references = factor_references(project, snapshot["runs"])
    if references is not None:
        result["factorReferences"] = references
    return result
