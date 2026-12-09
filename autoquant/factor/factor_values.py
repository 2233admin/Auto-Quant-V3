"""Latest complete prediction population at the last permitted evaluation."""

import csv
import math

import pandas as pd

from autoquant.factor.factor_explorer import MAX_ARTIFACT_BYTES, MAX_DAILY_ROWS
from autoquant.factor.factor_redundancy import ARTIFACT_KIND as PAIRS_KIND, _pairs
from autoquant.factor.factor_tearsheet_reader import load_tearsheet
from autoquant.evidence.run_chart import _artifact
from autoquant.evidence.run_history import test_audit_visible
from autoquant.core.runs import load_run


def _latest_evaluation(run, metrics, primary):
    daily = _artifact(run, "factor-daily")
    if daily is None:
        return None
    path = daily["file"]
    if path.stat().st_size > MAX_ARTIFACT_BYTES:
        raise ValueError("factor.daily-size")
    protocol = metrics["split_protocol"]
    windows = protocol["horizons"][str(primary)]
    allowed = ["train", "validation"]
    if test_audit_visible(metrics):
        allowed.append("test")
    bounds = {}
    prior_end = None
    for split in ("train", "validation", "test"):
        window = protocol["splits"][split]
        lo, hi = pd.Timestamp(window["start"]), pd.Timestamp(window["end"])
        if lo > hi or (prior_end is not None and lo <= prior_end):
            raise ValueError("factor.split-order")
        prior_end = hi
        if split in allowed:
            start = pd.Timestamp(windows[split]["signalStart"])
            end = pd.Timestamp(windows[split]["signalEnd"])
            if not lo <= start <= end <= hi:
                raise ValueError("factor.horizon-order")
            bounds[split] = start, end
    latest = None
    field = f"rank_ic_h{primary}"
    with path.open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream)
        if not {"timestamp", "split", field} <= set(reader.fieldnames or []):
            raise ValueError("factor.daily-columns")
        for n, row in enumerate(reader, 1):
            if n > MAX_DAILY_ROWS:
                raise ValueError("factor.row-limit")
            split = row["split"]
            if split not in bounds or row[field] == "":
                continue
            stamp = pd.Timestamp(row["timestamp"])
            start, end = bounds[split]
            if not start <= stamp <= end or not math.isfinite(float(row[field])):
                raise ValueError("factor.daily-evaluation")
            if latest is None or stamp > latest[0]:
                latest = stamp, row["timestamp"], split
    return latest


def latest_values(project, run_id, offset=0, limit=20):
    if offset < 0 or not 1 <= limit <= 200:
        raise ValueError(
            "offset must be nonnegative and limit must be between 1 and 200"
        )
    run = load_run(project, run_id)
    response = {
        "kind": "autoquant-factor-values",
        "projectId": project.manifest.id,
        "runId": run_id,
        "status": "not-published",
        "timestamp": None,
        "split": None,
        "rows": [],
        "total": 0,
        "offset": offset,
        "limit": limit,
    }
    metrics = run.result["metrics"]
    population = (metrics.get("prediction_universe") or {}).get("prediction_assets")
    primary = (metrics.get("research_horizon") or {}).get("primaryForwardBars")
    if (
        run.result["status"] != "succeeded"
        or not population
        or not primary
        or not metrics.get("split_protocol")
    ):
        return response
    if (
        not isinstance(population, list)
        or not all(isinstance(a, str) and a for a in population)
        or len(set(population)) != len(population)
    ):
        raise ValueError("factor.prediction-universe")
    anchor = _latest_evaluation(run, metrics, primary)
    if anchor is None:
        return response
    stamp, label, split = anchor
    response.update(timestamp=label, split=split)
    wanted = set(population)
    values = {}
    header = (metrics.get("factor_tear_sheet") or {}).get("latestCrossSection")
    # The header is only a cheap negative filter. Rows always come from the verified reader.
    if (
        header
        and header["split"] == split
        and pd.Timestamp(header["timestamp"]) == stamp
    ):
        cross = load_tearsheet(run, point_limit=2)["latestCrossSection"]
        values = {r["asset"]: r["factor"] for r in cross["assets"]}
    if (
        values.keys() != wanted
        and split == "validation"
        and any(item["kind"] == PAIRS_KIND for item in run.result["artifacts"])
    ):
        series = _pairs(run)["factor"]
        times = pd.to_datetime(
            series.index.get_level_values("timestamp"), format="mixed", utc=True
        )
        instant = (
            stamp.tz_localize("UTC")
            if stamp.tzinfo is None
            else stamp.tz_convert("UTC")
        )
        same_bar = series[times == instant]
        for (_, asset), factor in same_bar.items():
            number = float(factor)
            if asset in values and values[asset] != number:
                raise ValueError("factor.values-disagree")
            values[asset] = number
    if values.keys() != wanted:
        return response
    ordered = sorted(values, key=lambda asset: (-values[asset], asset))
    rows = [
        {"timestamp": label, "asset": a, "factor": values[a]}
        for a in ordered[offset : offset + limit]
    ]
    return {**response, "status": "published", "total": len(ordered), "rows": rows}
