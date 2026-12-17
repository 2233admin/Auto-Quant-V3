"""Run-bound chart points for Studio cards, comparisons and trial rows."""

from autoquant.factor.factor_spread import annualization, partition
from autoquant.evidence.run_history import audit_visible, finite


def sample_points(points, limit=60):
    if len(points) <= limit:
        return points
    return [points[i * (len(points) - 1) // (limit - 1)] for i in range(limit)]


def _declared_curve(sheet, splits):
    # Each split's index starts from one. Keep both endpoints of each visible
    # split rather than letting a later audit displace the validation endpoint.
    paths = [
        [
            {
                "timestamp": row["timestamp"],
                "split": split,
                "value": row["grossCumulative"],
            }
            for row in sheet["splits"][split]["path"]
            if finite(row["grossCumulative"]) is not None
        ]
        for split in splits
    ]
    if sum(map(len, paths)) <= 60:
        return [p for path in paths for p in path]
    return [p for path in paths for p in sample_points(path, 60 // len(paths))]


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
    elif (
        compact
        and (sheet := explorer.get("tearSheet") or {}).get("status") == "available"
    ):
        points = (
            _declared_curve(sheet, splits)
            if sheet["outcome"] == "forward-return"
            else []
        )
        return (
            {
                "curveKind": "long-short-growth",
                **partition(sheet["quantiles"]),
                "compounding": "split-local",
                "points": points,
            }
            if points
            else {"points": []}
        )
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
        if points:
            return {
                "curveKind": kind,
                **partition(3),
                "compounding": "continuous",
                "points": points,
            }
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
    return {
        **partition(summary.get("groups", 3)),
        "annualization": summary.get("annualization")
        or annualization(summary.get("periodsPerYear")),
        **{key: row.get(key) for key in fields},
    }


def compact_factor(run):
    from autoquant.factor.factor_explorer import factor_run_evidence
    from autoquant.evidence.run_history import test_audit_visible
    from autoquant.studio.studio_run_evidence import declares_explorer

    if (
        run.result["status"] != "succeeded"
        or run.result["objective"]["metric"] != "validation_mean_ic"
        or not declares_explorer(run, "factor")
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
