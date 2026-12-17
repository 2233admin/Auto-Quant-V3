"""Read-only price and signal projection for one immutable Run.

The projection joins three already-verified sources and never computes new
evidence:

* the Run's frozen dataset bars, re-hashed against the RunResult identity;
* per-bar factor score, signal state and executed weight, executed-position
  episodes, and compounded net equity, exactly as the Run published them;
* the component declarations the Factor Judge published.

Studio (``GET /api/v1/run-chart``) and the CLI (``aq run chart``) emit the same
payload. A layer the Run did not publish is reported as ``not-published`` with a
reason; it is never filled in. Test-split evidence is withheld unless the Run
published a test audit under the visible-diagnostic role (the same rule as
``run_history.test_audit_visible``).
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

import pandas as pd

from autoquant.data.ohlcv import OhlcvValidationError, coerce_ohlcv
from autoquant.evidence.run_compare import compare_protocols, protocol_of
from autoquant.evidence.run_history import test_audit_visible
from autoquant.core.runs import RunContext, load_run
from autoquant.core.studies import hash_file
from autoquant.core.workspace import (
    AutoQuantValidationError,
    ProjectContext,
    ValidationIssue,
    confined_path,
)

RUN_CHART_KIND = "autoquant-run-price-chart"
RUN_CHART_PAIR_KIND = "autoquant-run-price-chart-pair"
RUN_CHART_SCHEMA_VERSION = 1
DEFAULT_CHART_BARS = 50_000
MIN_CHART_BARS = 100
MAX_CHART_BARS = 200_000
MAX_CHART_ARTIFACT_BYTES = 256 * 1024 * 1024
# A future Judge may publish per-bar factor and component values under this
# artifact kind: columns timestamp, asset, factor, optional state, and one
# ``component:<id>`` column per declared component. No current Judge does.
FACTOR_VALUES_KIND = "factor-values"
SPLITS = ("train", "validation", "test")
DATE_ONLY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
DAY_MS = 86_400_000


def _issue(path: Path | str, code: str, message: str) -> ValidationIssue:
    return ValidationIssue(str(path), code, message)


def _fail(path: Path | str, code: str, message: str) -> None:
    raise AutoQuantValidationError([_issue(path, code, message)])


def _finite(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _times(values: pd.Series, source: Path | str) -> list[int]:
    parsed = pd.to_datetime(values, utc=True, errors="coerce", format="mixed")
    if parsed.isna().any():
        _fail(source, "run-chart.timestamp", "Unparsable timestamp in published rows")
    epoch = pd.Timestamp(0, tz="UTC")
    return [int(v) for v in ((parsed - epoch) // pd.Timedelta(milliseconds=1))]


def _artifact(run: RunContext, kind: str) -> dict[str, Any] | None:
    """One declared artifact, confined to the Run and present in its manifest.

    ``load_run`` already re-hashed every Run file against the terminal manifest.
    """

    matches = [
        item
        for item in run.result.get("artifacts") or []
        if isinstance(item, dict) and item.get("kind") == kind
    ]
    if not matches:
        return None
    if len(matches) > 1:
        _fail(run.root_dir, "run-chart.artifact", f"Duplicate artifact kind: {kind}")
    relative = matches[0].get("path")
    if not isinstance(relative, str):
        _fail(run.root_dir, "run-chart.artifact", f"Artifact path missing: {kind}")
    path = confined_path(run.root_dir, relative, f"{run.root_dir}/artifacts/{kind}")
    digest = run.manifest.get("files", {}).get(relative)
    if not path.is_file() or not isinstance(digest, str):
        _fail(path, "run-chart.artifact", f"Artifact absent from Run identity: {kind}")
    if path.stat().st_size > MAX_CHART_ARTIFACT_BYTES:
        _fail(path, "run-chart.artifact-size", f"Artifact too large: {kind}")
    return {"kind": kind, "path": relative, "sha256": digest, "file": path}


def _source(item: dict[str, Any]) -> dict[str, str]:
    return {"kind": item["kind"], "path": item["path"], "sha256": item["sha256"]}


def _read_rows(path: Path, columns: tuple[str, ...]) -> pd.DataFrame:
    frame = pd.read_csv(path, dtype=str, keep_default_na=False)
    missing = [c for c in columns if c not in frame.columns]
    if missing:
        _fail(path, "run-chart.columns", f"Missing columns {missing}")
    return frame


def _ohlcv_namespace(key: str) -> str | None:
    """Return the `.../ohlcv` directory a dataset key lives under, if any.

    Project-root datasets live under `ohlcv/`; Study-owned datasets live under
    `studies/<study-id>/ohlcv/`.
    """
    parts = key.split("/")
    for index in range(len(parts) - 2, -1, -1):
        if parts[index] == "ohlcv":
            return "/".join(parts[: index + 1])
    return None


def base_bars_key(keys: list[str], asset: str, base_interval: str | None) -> str | None:
    """Pick the frozen base-interval bars file for one asset in any namespace."""
    name = f"{asset}.csv"
    candidates = [key for key in keys if key.split("/")[-1] == name]
    if base_interval:
        interval_hits = [
            key
            for key in candidates
            if (namespace := _ohlcv_namespace(key)) is not None
            and key == f"{namespace}/{base_interval}/{name}"
        ]
        if len(interval_hits) == 1:
            return interval_hits[0]
    flat_hits = [
        key
        for key in candidates
        if (namespace := _ohlcv_namespace(key)) is not None
        and key == f"{namespace}/{name}"
    ]
    if len(flat_hits) == 1:
        return flat_hits[0]
    return candidates[0] if len(candidates) == 1 else None


def _dataset_file(project: ProjectContext, run: RunContext, asset: str):
    dataset = run.result.get("dataset") or {}
    hashes = dataset.get("sourceHashes")
    if not isinstance(hashes, dict) or not hashes:
        _fail(
            run.root_dir,
            "run-chart.dataset-unbound",
            "Run records no frozen dataset files",
        )
    data_root = confined_path(
        project.root_dir,
        project.manifest.directories["data"],
        "project/directories/data",
    )
    keys = sorted(key for key in hashes if isinstance(key, str))
    candidates = [key for key in keys if key.split("/")[-1] == f"{asset}.csv"]
    interval = None
    if len(candidates) > 1:
        # A multi-interval snapshot names its decision (base) interval; draw that one.
        interval = (dataset.get("intervalSurface") or {}).get("baseInterval")
        snapshots = sorted(
            {
                f"{namespace}/snapshot.json"
                for namespace in (_ohlcv_namespace(key) for key in candidates)
                if namespace is not None
            }
            & set(keys)
        )
        if interval is None and len(snapshots) == 1:
            snapshot = snapshots[0]
            snapshot_path = confined_path(data_root, snapshot, f"dataset/{snapshot}")
            if (
                not snapshot_path.is_file()
                or hash_file(snapshot_path) != hashes[snapshot]
            ):
                _fail(
                    snapshot_path,
                    "run-chart.dataset-changed",
                    "Dataset snapshot no longer matches the Run's frozen hash",
                )
            surface = (
                json.loads(snapshot_path.read_text(encoding="utf-8")).get(
                    "intervalSurface"
                )
                or {}
            )
            interval = surface.get("baseInterval")
        chosen = base_bars_key(keys, asset, interval)
        candidates = [chosen] if chosen is not None else candidates
    if len(candidates) != 1:
        _fail(
            run.root_dir,
            "run-chart.dataset-asset",
            f"Run dataset has {len(candidates)} OHLCV files for asset {asset}",
        )
    relative = candidates[0]
    path = confined_path(data_root, relative, f"dataset/{relative}")
    if not path.is_file() or hash_file(path) != hashes[relative]:
        _fail(
            path,
            "run-chart.dataset-changed",
            "Dataset file no longer matches the Run's frozen hash",
        )
    return relative, hashes[relative], path, interval


def _bars(path: Path) -> tuple[dict[str, list[Any]], str]:
    raw = pd.read_csv(path)
    try:
        frame = coerce_ohlcv(raw, source=str(path))
    except OhlcvValidationError as error:
        _fail(path, "run-chart.ohlcv", str(error))
    if frame["date"].isna().any():
        _fail(path, "run-chart.ohlcv", "Unparsable bar timestamp")
    first = next(
        (
            c
            for c in raw.columns
            if str(c).strip().lower() in {"date", "datetime", "timestamp", "time"}
        ),
        None,
    )
    basis = (
        "date"
        if first is not None
        and raw[first].astype(str).str.fullmatch(DATE_ONLY.pattern).all()
        else "instant"
    )
    epoch = pd.Timestamp(0, tz="UTC")
    times = [int(v) for v in ((frame["date"] - epoch) // pd.Timedelta(milliseconds=1))]
    if any(b <= a for a, b in zip(times, times[1:])):
        _fail(path, "run-chart.ohlcv-order", "Bars must be strictly increasing in time")
    bars = {"time": times}
    for column in ("open", "high", "low", "close", "volume"):
        bars[column] = [_finite(v) for v in frame[column].tolist()]
    return bars, basis


def _split_bounds(splits: dict[str, Any] | None) -> dict[str, tuple[int, int]]:
    bounds: dict[str, tuple[int, int]] = {}
    for name in SPLITS:
        window = (splits or {}).get(name) or {}
        start, end = window.get("start"), window.get("end")
        if not isinstance(start, str) or not isinstance(end, str):
            continue
        lo, hi = _times(pd.Series([start, end]), f"splitWindows/{name}")
        # A date-only end covers that whole session date.
        bounds[name] = (lo, hi + DAY_MS - 1 if DATE_ONLY.fullmatch(end) else hi)
    return bounds


def _split_of(time: int, bounds: dict[str, tuple[int, int]]) -> str | None:
    for name, (lo, hi) in bounds.items():
        if lo <= time <= hi:
            return name
    return None


def _portfolio_signal(run, asset, index, hidden):
    item = _artifact(run, "portfolio-decisions")
    if item is None:
        return None
    frame = _read_rows(
        item["file"],
        ("timestamp", "asset", "factor", "signal_state", "executed_weight"),
    )
    frame = frame[frame["asset"] == asset]
    size = len(index)
    factor: list[float | None] = [None] * size
    state: list[int | None] = [None] * size
    weight: list[float | None] = [None] * size
    for time, f, s, w in zip(
        _times(frame["timestamp"], item["file"]),
        frame["factor"],
        frame["signal_state"],
        frame["executed_weight"],
    ):
        position = index.get(time)
        if position is None or position in hidden:
            continue
        factor[position] = _finite(f)
        state_value = _finite(s)
        state[position] = int(state_value) if state_value in (-1.0, 0.0, 1.0) else None
        weight[position] = _finite(w)
    return {
        "status": "published",
        "source": _source(item),
        "reason": None,
        "factor": factor,
        "state": state,
        "stateBasis": "signal_state",
        "executedWeight": weight,
    }


def _factor_values(run, asset, index, hidden, declared):
    item = _artifact(run, FACTOR_VALUES_KIND)
    if item is None:
        return None, None
    frame = _read_rows(item["file"], ("timestamp", "asset", "factor"))
    frame = frame[frame["asset"] == asset]
    size = len(index)
    positions = [index.get(t) for t in _times(frame["timestamp"], item["file"])]

    def column(name, convert=_finite):
        values: list[Any] = [None] * size
        for position, value in zip(positions, frame[name]):
            if position is not None and position not in hidden:
                values[position] = convert(value)
        return values

    def to_state(value):
        number = _finite(value)
        return int(number) if number in (-1.0, 0.0, 1.0) else None

    signal = {
        "status": "published",
        "source": _source(item),
        "reason": None,
        "factor": column("factor"),
        "state": column("state", to_state)
        if "state" in frame.columns
        else [None] * size,
        "stateBasis": "state" if "state" in frame.columns else None,
        "executedWeight": None,
    }
    series = [
        {"id": c["id"], "label": c["label"], "values": column(f"component:{c['id']}")}
        for c in declared
        if f"component:{c['id']}" in frame.columns
    ]
    return signal, series


def _validation_pairs(run, asset, index, hidden):
    """Factor values the Factor Judge published for the validation split only."""

    item = _artifact(run, "factor-validation-pairs")
    if item is None:
        return None
    document = json.loads(item["file"].read_text(encoding="utf-8"))
    rows = [
        r
        for r in document.get("rows") or []
        if isinstance(r, dict) and r.get("asset") == asset
    ]
    size = len(index)
    factor: list[float | None] = [None] * size
    times = (
        _times(
            pd.Series([r.get("timestamp") for r in rows], dtype=object), item["file"]
        )
        if rows
        else []
    )
    for time, row in zip(times, rows):
        position = index.get(time)
        if position is not None and position not in hidden:
            factor[position] = _finite(row.get("factor"))
    values = {v for v in factor if v is not None}
    directions = bool(values) and values <= {-1.0, 0.0, 1.0}
    return {
        "status": "published",
        "source": _source(item),
        "reason": "Validation split only: the Factor Judge publishes per-bar factor values for the selection split.",
        "factor": factor,
        # A factor published only as directions (+1/-1/0) is itself the regime.
        "state": [None if v is None else int(v) for v in factor]
        if directions
        else None,
        "stateBasis": "factor-direction" if directions else None,
        "executedWeight": None,
    }


def _declared_components(run: RunContext) -> list[dict[str, Any]]:
    item = _artifact(run, "factor-components")
    if item is None:
        return []
    document = json.loads(item["file"].read_text(encoding="utf-8"))
    components = ((document.get("evidence") or {}).get("components")) or []
    return [
        {
            "id": c.get("id"),
            "label": c.get("label"),
            "role": c.get("role"),
            "hypothesis": c.get("hypothesis"),
        }
        for c in components
        if isinstance(c, dict) and isinstance(c.get("id"), str)
    ]


def _markers(run, asset, bounds, hidden_split):
    item = _artifact(run, "portfolio-position-episodes")
    if item is None:
        return None
    frame = _read_rows(
        item["file"],
        (
            "episode_id",
            "split",
            "asset",
            "side",
            "entry_timestamp",
            "exit_timestamp",
            "entry_action",
            "exit_action",
            "left_censored",
        ),
    )
    frame = frame[frame["asset"] == asset]
    items: list[dict[str, Any]] = []
    for row in frame.to_dict("records"):
        if hidden_split and row["split"] == "test":
            continue
        if row["left_censored"] != "True" and row["entry_timestamp"]:
            items.append(
                {
                    "time": _times(pd.Series([row["entry_timestamp"]]), item["file"])[
                        0
                    ],
                    "kind": "entry",
                    "side": row["side"],
                    "action": row["entry_action"],
                    "episodeId": row["episode_id"],
                    "split": row["split"],
                }
            )
        if row["exit_timestamp"]:
            items.append(
                {
                    "time": _times(pd.Series([row["exit_timestamp"]]), item["file"])[0],
                    "kind": "exit",
                    "side": row["side"],
                    "action": row["exit_action"],
                    "episodeId": row["episode_id"],
                    "split": row["split"],
                }
            )
    items.sort(key=lambda m: (m["time"], m["kind"] != "exit", m["episodeId"]))
    return {
        "status": "published",
        "source": _source(item),
        "reason": None,
        "items": items,
    }


def _equity(run, bounds, hidden_split):
    item = _artifact(run, "portfolio-daily")
    if item is None:
        return None
    frame = _read_rows(item["file"], ("timestamp", "net_return"))
    growth = 1.0
    times: list[int] = []
    values: list[float] = []
    for time, net in zip(_times(frame["timestamp"], item["file"]), frame["net_return"]):
        value = _finite(net)
        if value is None:
            _fail(item["file"], "run-chart.equity", "Non-finite published net return")
        growth *= 1.0 + value
        if hidden_split and _split_of(time, bounds) == "test":
            continue
        times.append(time)
        values.append(growth)
    return {
        "status": "published",
        "source": _source(item),
        "reason": None,
        "basis": "compounded net_return from daily-portfolio.csv (netGrowth)",
        "time": times,
        "value": values,
    }


def _absent(reason: str, **extra: Any) -> dict[str, Any]:
    return {"status": "not-published", "source": None, "reason": reason, **extra}


def build_run_chart(
    project: ProjectContext,
    run_id: str,
    *,
    asset: str | None = None,
    max_bars: int = DEFAULT_CHART_BARS,
) -> dict[str, Any]:
    """Project one verified Run onto its frozen price bars."""

    if (
        not isinstance(max_bars, int)
        or isinstance(max_bars, bool)
        or not MIN_CHART_BARS <= max_bars <= MAX_CHART_BARS
    ):
        _fail(
            max_bars,
            "run-chart.max-bars",
            f"maxBars must be {MIN_CHART_BARS}..{MAX_CHART_BARS}",
        )
    run = load_run(project, run_id)
    if run.result.get("status") != "succeeded":
        _fail(
            run.root_dir,
            "run-chart.run-status",
            "Price chart requires a successful Run",
        )
    protocol = protocol_of(run)
    universe = [
        a
        for a in (run.result.get("dataset") or {}).get("universe") or []
        if isinstance(a, str)
    ]
    if not universe:
        _fail(run.root_dir, "run-chart.universe", "Run dataset declares no universe")
    chosen = asset if asset is not None else universe[0]
    if chosen not in universe:
        _fail(chosen, "run-chart.asset", f"Asset is not in the Run universe: {chosen}")
    relative, digest, path, interval = _dataset_file(project, run, chosen)
    bars, basis = _bars(path)
    total = len(bars["time"])
    first = max(0, total - max_bars)
    if first:
        bars = {key: values[first:] for key, values in bars.items()}
    bounds = _split_bounds(protocol.get("splitWindows"))
    visible = test_audit_visible(run.result.get("metrics") or {})
    hidden_split = not visible
    index = {time: position for position, time in enumerate(bars["time"])}
    split_of_bar = [_split_of(t, bounds) for t in bars["time"]]
    hidden = (
        {p for p, name in enumerate(split_of_bar) if name == "test"}
        if hidden_split
        else set()
    )
    declared = _declared_components(run)
    signal = _portfolio_signal(run, chosen, index, hidden)
    series = None
    if signal is None:
        signal, series = _factor_values(run, chosen, index, hidden, declared)
    if signal is None:
        signal = _validation_pairs(run, chosen, index, hidden)
    if signal is None:
        signal = _absent(
            "This Run publishes no per-bar factor values for this asset; "
            "the Factor Judge publishes cross-sectional evidence only.",
            factor=None,
            state=None,
            stateBasis=None,
            executedWeight=None,
        )
    components = {
        "declared": declared,
        **(
            {"status": "published", "reason": None, "series": series}
            if series
            else _absent(
                "No per-bar component values were published."
                if declared
                else "This Run declares no components.",
                series=[],
            )
        ),
    }
    markers = _markers(run, chosen, bounds, hidden_split) or _absent(
        "Only Portfolio Runs publish executed-position episodes.", items=[]
    )
    equity = _equity(run, bounds, hidden_split) or _absent(
        "Only Portfolio Runs publish an executed equity path.", time=[], value=[]
    )
    split_names = [n for n in SPLITS if n in bounds and (visible or n != "test")]
    return {
        "schemaVersion": RUN_CHART_SCHEMA_VERSION,
        "kind": RUN_CHART_KIND,
        "projectId": project.manifest.id,
        "runId": run.result["id"],
        "studyId": run.result["study"]["id"],
        "lane": protocol["lane"],
        "asset": chosen,
        "assets": universe,
        "dataset": {
            "id": (run.result.get("dataset") or {}).get("id"),
            "hash": (run.result.get("dataset") or {}).get("hash"),
            "path": relative,
            "sha256": digest,
            "verified": True,
            "interval": interval,
            "timeBasis": basis,
        },
        "window": {
            "totalBars": total,
            "firstIndex": first,
            "returnedBars": total - first,
            "truncated": first > 0,
            "maxBars": max_bars,
        },
        "testVisible": visible,
        "splits": [
            {"name": n, "start": bounds[n][0], "end": bounds[n][1]} for n in split_names
        ],
        "bars": bars,
        "signal": signal,
        "components": components,
        "markers": markers,
        "equity": equity,
    }


def build_run_chart_pair(
    project_a: ProjectContext,
    run_a: str,
    project_b: ProjectContext,
    run_b: str,
    *,
    asset: str | None = None,
    max_bars: int = DEFAULT_CHART_BARS,
) -> dict[str, Any]:
    """Two Runs side by side, only under the same evaluation authority."""

    left, right = load_run(project_a, run_a), load_run(project_b, run_b)
    decision = compare_protocols(protocol_of(left), protocol_of(right))
    if run_a == run_b and project_a.manifest.id == project_b.manifest.id:
        decision = {
            "status": "not-comparable",
            "differences": [
                {"field": "runId", "reason": "same-run", "a": run_a, "b": run_b}
            ],
        }
    payload: dict[str, Any] = {
        "schemaVersion": RUN_CHART_SCHEMA_VERSION,
        "kind": RUN_CHART_PAIR_KIND,
        **decision,
    }
    if decision["status"] != "comparable":
        payload["a"] = {"projectId": project_a.manifest.id, "runId": run_a}
        payload["b"] = {"projectId": project_b.manifest.id, "runId": run_b}
        return payload
    payload["a"] = build_run_chart(project_a, run_a, asset=asset, max_bars=max_bars)
    payload["b"] = build_run_chart(
        project_b, run_b, asset=payload["a"]["asset"], max_bars=max_bars
    )
    return payload


def chart_summary(chart: dict[str, Any]) -> str:
    """One human line per layer for the CLI text view."""

    window = chart["window"]
    lines = [
        f"Run chart: {chart['runId']} · {chart['lane']} · asset {chart['asset']}",
        f"Bars: {window['returnedBars']} of {window['totalBars']}"
        + (" (latest window)" if window["truncated"] else "")
        + f" · dataset {chart['dataset']['path']} verified",
    ]
    for name in ("signal", "components", "markers", "equity"):
        layer = chart[name]
        lines.append(
            f"{name}: {layer['status']}"
            + (f" · {layer['source']['path']}" if layer.get("source") else "")
            + (f" · {layer['reason']}" if layer.get("reason") else "")
        )
    if not chart["testVisible"]:
        lines.append("Test-split evidence withheld: no visible test audit.")
    return "\n".join(lines) + "\n"
