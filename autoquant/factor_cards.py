"""Run-bound chart points for Studio cards, comparisons and trial rows."""

from .run_history import audit_visible, finite


def sample_points(points):
    if len(points) <= 60:
        return points
    return [points[i * (len(points) - 1) // 59] for i in range(60)]


def factor_points(explorer, *, visible, compact=False):
    splits = ("train", "validation", "test") if visible else ("train", "validation")
    temporal = (explorer.get("predictionUniverse") or {}).get(
        "evaluationMode"
    ) == "single-asset-temporal"
    if temporal:
        # The temporal hero is a horizon profile, not a cumulative P&L path.
        kind = "rank-ic-by-horizon"
        points = [
            {
                "horizon": row["horizon"],
                "split": split,
                "meanRankIc": row[split]["meanRankIc"],
            }
            for row in explorer.get("horizonProfile", [])
            for split in splits
            if finite((row.get(split) or {}).get("meanRankIc")) is not None
        ]
    else:
        kind = "long-short-growth"
        rows = ((explorer.get("quantilePath") or {}).get("cumulative") or {}).get(
            "points", []
        )
        points = [
            p
            for p in rows
            if p.get("split") in splits and finite(p.get("spread")) is not None
        ]
        if compact:
            points = sample_points(points)
            points = [
                {
                    **{k: p[k] for k in ("timestamp", "split") if k in p},
                    "value": p["spread"],
                }
                for p in points
            ]
    return {"curveKind": kind, "points": points} if points else {"points": []}


def validation_spread(explorer):
    summary = explorer.get("spreadSummary") or {}
    if summary.get("status") != "available":
        return None
    row = next(
        (r for r in summary.get("splits", []) if r["split"] == "validation"), None
    )
    if not row:
        return None
    fields = (
        "meanPerBar",
        "sharpePerBar",
        "observations",
        "totalReturn",
        "maximumDrawdown",
        "annualizedReturn",
        "annualizedSharpe",
    )
    return {key: row[key] for key in fields if row.get(key) is not None}


def compact_factor(run):
    from .factor_explorer import factor_run_evidence
    from .run_history import test_audit_visible

    if (
        run.result["status"] != "succeeded"
        or run.result["objective"]["metric"] != "validation_mean_ic"
        or not any(
            a.get("kind") == "factor-report" for a in run.result.get("artifacts", ())
        )
    ):
        return {}
    return compact_evidence(
        factor_run_evidence(run), test_audit_visible(run.result["metrics"])
    )


def compact_evidence(explorer, run_audit):
    visible = run_audit and audit_visible(explorer["protocol"], explorer["summary"])
    curve = factor_points(explorer, visible=visible, compact=True)
    result = curve if curve["points"] else {}
    if spread := validation_spread(explorer):
        result["validationSpread"] = spread
    return result
