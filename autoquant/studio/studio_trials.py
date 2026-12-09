"""Verified baseline and candidate rows; never infer a parameter grid from Python."""

import json

from autoquant.evidence.decision_matrix import BASELINE_HYPOTHESIS
from autoquant.factor.factor_cards import compact_factor
from autoquant.core.runs import load_run, run_read_memo
from autoquant.studio.studio_run_evidence import (
    declares_explorer,
    evidence_diagnostics,
    row_diagnostic,
)
from autoquant.core.sessions import load_session, list_experiments
from autoquant.core.workspace import AutoQuantValidationError, ValidationIssue
from autoquant.core.horizons import RESEARCH_HORIZON, load_research_horizon
from autoquant.core.prediction_modes import FACTOR_POPULATION, load_factor_population
from autoquant.factor.factor_tearsheet import published_cost_model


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
        or not declares_explorer(run, "portfolio")
    ):
        return compact_factor(run)
    from autoquant.portfolio.portfolio_cards import portfolio_points
    from autoquant.portfolio.portfolio_explorer import load_portfolio_diagnostics

    explorer = load_portfolio_diagnostics(project, r["id"])
    net = explorer["strategyViability"]["validation"]["net"]
    return {
        "validationNet": {
            k: net[k] for k in ("totalReturn", "sharpe", "maximumDrawdown", "sortino")
        },
        **portfolio_points(explorer),
    }


def _live_trial(runner, project_id, session_id):
    """A confirmed evaluation targets a Session before Core publishes a Run."""
    if runner is None or (job_id := runner.active_job(project_id)) is None:
        return None
    from autoquant.studio.studio_actions import EVALUATE_ID

    job = runner.get(job_id)
    if job is None or job.action_id != EVALUATE_ID:
        return None
    status = job.status
    if status not in ("queued", "running"):
        return None
    # These are the validated action's argument tokens, not a display string,
    # audit log, or a guess based on the Project's latest Session.
    try:
        target = job.argv[job.argv.index("--session") + 1]
        hypothesis = job.argv[job.argv.index("--hypothesis") + 1]
    except (ValueError, IndexError):
        return None
    if target == session_id:
        return {"jobId": job_id, "status": status, "hypothesis": hypothesis}
    return None


def session_trials(project, session_id, *, runner=None):
    with run_read_memo():
        s = load_session(project, session_id)

        def row(run, experiment=None):
            r = run.result
            value = (
                s.manifest["baseline"]["value"]
                if experiment is None
                else experiment.candidate_value
            )
            result = {
                "trial": {"session": session_id, "run": r["id"]},
                "sequence": 0 if experiment is None else experiment.sequence,
                "experimentId": None if experiment is None else experiment.id,
                "hypothesis": BASELINE_HYPOTHESIS
                if experiment is None
                else experiment.hypothesis,
                "role": "baseline" if experiment is None else "candidate",
                "verdict": None if experiment is None else experiment.verdict,
                "status": r["status"],
                "sourceHash": r["subject"]["sourceHash"],
                "objective": r["objective"],
                "objectiveValue": value
                if r["objective"]["metric"].startswith("validation_")
                else None,
            }
            # The Session and Run identities above are verified. Failure to read
            # optional frozen inputs or explorer figures is local to this row.
            try:
                result["parameters"] = frozen_parameters(run)
                result.update(trial_figures(project, run))
            except Exception as error:
                result["diagnostic"] = row_diagnostic(
                    evidence_diagnostics(r["id"], error)[0]
                )
            return result

        rows = [row(s.baseline_run)]
        for e in sorted(list_experiments(project, s), key=lambda x: x.sequence):
            rows.append(row(load_run(project, e.run_id), e))
        payload = {
            "kind": "autoquant-session-trials",
            "projectId": project.manifest.id,
            "studyId": s.manifest["studyId"],
            "sessionId": session_id,
            "trials": rows,
        }
        if live := _live_trial(runner, project.manifest.id, session_id):
            payload["liveTrial"] = live
        return payload
