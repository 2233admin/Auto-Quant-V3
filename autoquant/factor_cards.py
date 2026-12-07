"""Run-bound chart points for Studio cards, comparisons and trial rows."""

from .run_history import audit_visible, finite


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
            if len(points) > 60:
                points = [points[i * (len(points) - 1) // 59] for i in range(60)]
            points = [
                {
                    **{k: p[k] for k in ("timestamp", "split") if k in p},
                    "value": p["spread"],
                }
                for p in points
            ]
    return {"curveKind": kind, "points": points} if points else {"points": []}


def compact_factor(run):
    from .factor_explorer import factor_run_evidence
    from .run_history import test_audit_visible

    if (
        run.result["status"] != "succeeded"
        or run.result["objective"]["metric"] != "validation_mean_ic"
    ):
        return {}
    explorer = factor_run_evidence(run)
    visible = test_audit_visible(run.result["metrics"]) and audit_visible(
        explorer["protocol"], explorer["summary"]
    )
    curve = factor_points(explorer, visible=visible, compact=True)
    return curve if curve["points"] else {}
