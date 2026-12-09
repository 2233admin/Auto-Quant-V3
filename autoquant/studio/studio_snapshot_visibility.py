"""Keep unexposed Run audits out of Studio read models."""

from autoquant.evidence.run_history import test_audit_visible

AUDIT_WITHHELD = "studio.audit-withheld"


def factor_page_visible(run, explorer):
    metrics = run.result["metrics"]
    # Pre-integrity Factor pages already published their audit. This exception
    # applies only to a verified full explorer, not to comparison or card data.
    if "research_integrity" not in metrics:
        return bool(explorer["summary"].get("testAudit"))
    return test_audit_visible(metrics)


def development_factor(explorer):
    """Only the development fields consumed by Factor comparisons, never a full explorer."""
    result = {
        "kind": "autoquant-factor-development",
        "predictionUniverse": explorer["predictionUniverse"],
    }
    result["protocol"] = {"selectionSplit": "validation", "testRole": "withheld"}
    result["summary"] = {
        "validation": explorer["summary"]["validation"],
        "testAudit": None,
    }
    result["horizonProfile"] = [
        {k: row[k] for k in ("horizon", "train", "validation") if k in row}
        for row in explorer.get("horizonProfile", [])
    ]
    cumulative = (explorer.get("quantilePath") or {}).get("cumulative") or {}
    result["quantilePath"] = {
        "groups": 3,
        "cumulative": {
            "groups": 3,
            "points": [
                row
                for row in cumulative.get("points", [])
                if row.get("split") in ("train", "validation")
            ],
        },
    }
    return result


def _development_layers(layers):
    # In these Studio metric groups audit fields are named test*. The two
    # unqualified Factor measurements are calculated across the full panel.
    if layers["kind"] in ("factor", "rl-policy"):
        return {
            key: value
            for key, value in layers.items()
            if not key.startswith("test")
            and key not in ("meanCoverage", "meanRankTurnover", "failureRate")
        }
    result = layers.copy()
    for key in ("factor", "portfolio", "implementation", "robustness"):
        result[key] = {k: v for k, v in layers[key].items() if not k.startswith("test")}
    return result


def _gate_matrix(matrix, visible):
    if not matrix:
        return
    keys = [m["key"] for m in matrix["metrics"] if m["split"] in ("test", "full")]
    baseline_visible = matrix["session"]["baselineRunId"] in visible
    for trial in matrix["trials"]:
        trial_visible = trial["runId"] in visible
        for key in keys:
            if not trial_visible:
                trial["metrics"][key] = None
            if not (trial_visible and baseline_visible):
                trial["vsBaseline"][key] = "unavailable"


def gate_project_audits(project):
    """Finish a fresh Studio projection *after* its library verdicts are built.

    Only change response-owned fields. The raw diagnostics and Run metrics
    can be shared with other readers and retain their original contracts.
    """
    runs = {run["id"]: run for run in project["runs"]}
    visible = {key for key, run in runs.items() if run["history"]["testAuditVisible"]}
    for run_id, run in runs.items():
        if run_id in visible:
            continue
        # A failed Run has no test audit to withhold; its summary is the
        # failure reason the page shows. Everything else fails closed.
        if run.get("status") != "failed":
            run["summary"] = "Full Run summary withheld with the test audit."
        layers = run.get("metricLayers")
        if isinstance(layers, dict) and layers.get("kind") in (
            "factor",
            "portfolio",
            "rl-policy",
        ):
            run["metricLayers"] = _development_layers(layers)
        else:
            run.pop("metricLayers", None)
    for lane in (project.get("researchProgramStatus") or {}).get("lanes", []):
        latest = lane.get("latestRun")
        if latest and latest["id"] in runs and latest["id"] not in visible:
            latest["summary"] = runs[latest["id"]]["summary"]
    for session in project["sessions"]:
        _gate_matrix(session["decisionMatrix"], visible)

    # These full diagnostic models require test fields and include statistics
    # derived from the whole path. A partially scrubbed explorer isn't one.
    for key, section in (
        ("factorExplorer", "factorQualification"),
        ("portfolioExplorer", "strategyViability"),
        ("rlExplorer", None),
    ):
        explorer = project[key]
        if key == "factorExplorer" and not project.get("factorExplorerWithheld"):
            continue
        if explorer and explorer["run"]["id"] not in visible:
            run = runs.get(explorer["run"]["id"])
            diagnosis = (explorer.get(section) or {}).get("diagnosis")
            if (
                run is not None
                and diagnosis
                and diagnosis.get("selectionSplit") == "validation"
                and diagnosis.get("testEntersDiagnosis") is False
            ):
                run["history"]["validationDiagnosis"] = diagnosis
            project[key] = None
