"""Verified baseline and candidate rows; never infer a parameter grid from Python."""

import json

from .factor_cards import compact_factor, sample_points
from .runs import load_run, run_read_memo
from .run_history import test_audit_visible
from .sessions import load_session, list_experiments
from .workspace import AutoQuantValidationError, ValidationIssue
from .horizons import RESEARCH_HORIZON, load_research_horizon
from .prediction_modes import FACTOR_POPULATION, load_factor_population
from .factor_tearsheet import published_cost_model


def frozen_parameters(run):
    study = json.loads((run.root_dir / "inputs/study.json").read_bytes())
    dataset, judge = study["dataset"], study["judge"]
    out = {"window": dataset["time_range"], "universe": dataset["universe"]}
    for raw, field in [
        ("quantiles", "quantiles"),
        ("periods_per_year", "periodsPerYear"),
        ("cross_section", "crossSection"),
    ]:
        if raw in judge:
            out[field] = judge[raw]
    dep = run.root_dir / "inputs/dependency-sources"
    hashes = (run.result.get("dependencies") or {}).get("sourceHashes", {})
    if RESEARCH_HORIZON in hashes:
        h = load_research_horizon(dep / RESEARCH_HORIZON)
        out.update({k: h[k] for k in ("primaryForwardBars", "diagnosticForwardBars")})
    if FACTOR_POPULATION in hashes:
        p = load_factor_population(dep / FACTOR_POPULATION)
        out.update({k: p[k] for k in ("predictionAssets", "evaluationMode")})
    cost = published_cost_model(study, dep)
    if cost is not None:
        out["costModel"] = cost
    return out


def bad_trial():
    return AutoQuantValidationError(
        [ValidationIssue("trial", "trial.reference", "Invalid trial reference")]
    )


def resolve_trial(project, study_id, trial):
    if (
        not isinstance(trial, dict)
        or set(trial) != {"session", "run"}
        or not all(isinstance(v, str) and v for v in trial.values())
    ):
        raise bad_trial()
    with run_read_memo():
        s = load_session(project, trial["session"])
        if s.manifest["studyId"] != study_id:
            raise bad_trial()
        rid = trial["run"]
        if rid == s.manifest["baseline"]["runId"]:
            run = s.baseline_run
        elif any(e.run_id == rid for e in list_experiments(project, s)):
            run = load_run(project, rid)
        else:
            raise bad_trial()
        if (
            run.result["project"]["id"] != project.manifest.id
            or run.result["study"]["id"] != study_id
            or run.result["study"]["hash"] != s.manifest["locks"]["studyHash"]
        ):
            raise bad_trial()
        return run


def trial_figures(project, run):
    r = run.result
    if (
        r["objective"]["metric"] != "validation_net_sharpe"
        or r["status"] != "succeeded"
        or not any(a["kind"] == "portfolio-daily" for a in r["artifacts"])
    ):
        return compact_factor(run)
    from .portfolio_explorer import load_portfolio_diagnostics

    explorer = load_portfolio_diagnostics(project, r["id"])
    net = explorer["strategyViability"]["validation"]["net"]
    allowed = (
        ("train", "validation", "test")
        if test_audit_visible(r["metrics"])
        else ("train", "validation")
    )
    points = [
        {"timestamp": p["timestamp"], "split": p["split"], "value": p["netGrowth"]}
        for p in explorer["path"]["points"]
        if p["split"] in allowed
    ]
    return {
        "validationNet": {
            k: net[k] for k in ("totalReturn", "sharpe", "maximumDrawdown", "sortino")
        },
        "curveKind": "portfolio-net-growth",
        "points": sample_points(points),
    }


def session_trials(project, session_id):
    with run_read_memo():
        s = load_session(project, session_id)

        def row(run, sequence, experiment, verdict, value):
            r = run.result
            result = {
                "trial": {"session": session_id, "run": r["id"]},
                "sequence": sequence,
                "experimentId": experiment,
                "role": "baseline" if experiment is None else "candidate",
                "verdict": verdict,
                "status": r["status"],
                "sourceHash": r["subject"]["sourceHash"],
                "objective": r["objective"],
                "objectiveValue": value
                if not r["objective"]["metric"].startswith("test")
                or test_audit_visible(r["metrics"])
                else None,
            }
            # The Session and Run identities above are verified. Failure to read
            # optional frozen inputs or explorer figures is local to this row.
            try:
                result["parameters"] = frozen_parameters(run)
                result.update(trial_figures(project, run))
            except (OSError, ValueError, KeyError, TypeError):
                result["diagnostic"] = {
                    "code": "studio.trial-evidence-unavailable",
                    "path": r["id"],
                }
            return result

        rows = [row(s.baseline_run, 0, None, None, s.manifest["baseline"]["value"])]
        for e in sorted(list_experiments(project, s), key=lambda x: x.sequence):
            rows.append(
                row(
                    load_run(project, e.run_id),
                    e.sequence,
                    e.id,
                    e.verdict,
                    e.candidate_value,
                )
            )
        return {
            "kind": "autoquant-session-trials",
            "projectId": project.manifest.id,
            "studyId": s.manifest["studyId"],
            "sessionId": session_id,
            "trials": rows,
        }
