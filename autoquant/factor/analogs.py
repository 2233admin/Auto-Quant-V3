"""Similar-pattern analog search over one asset's frozen bars.

A researcher or the research Agent selects a contiguous window of bars. Core
returns the most similar earlier windows and summarizes the price paths that
followed them. The search is descriptive evidence only: it carries no
forecast, selection, or trading authority.

Contract (one Core contract for CLI JSON and the later Studio route):

* every candidate window ends strictly before the selection starts, so no
  match uses a bar at or after the selection start;
* matches never overlap each other (greedy by rank) or the selection;
* windows are compared after z-normalizing close prices inside the window,
  so level and scale do not matter, only shape;
* ties break deterministically by distance, then earlier end bar;
* a match whose forward window would reach the selection start is kept in
  the match list but excluded from the forward summary and counted;
* forward paths are close[e + i] / close[e] for i = 0..h, so every path
  starts at 1.0 at its match-end bar.

Distance seam: ``ROW_DISTANCES`` maps a public distance id to a function
``(candidates_z: (n, w) float64, query_z: (w,) float64) -> (n,) float64`` that
is deterministic, non-negative, and finite for finite input. The Lorentzian
row here (``sum(ln(1 + |a - b|))``) is a local stand-in. When the shared
Lorentzian distance from [[plans/lorentzian-knn-temporal-factor]] lands as a
Core module, register its row distance under ``"lorentzian"`` instead of
``_lorentzian_rows``; the search, tests, and payload do not change. The
distance choice and its measured evidence are recorded in
[[plans/similar-pattern-analogs]].
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Callable

import numpy as np
import pandas as pd

from autoquant.data.ohlcv import OhlcvValidationError, coerce_ohlcv
from autoquant.core.runs import load_run
from autoquant.core.studies import hash_file
from autoquant.core.workspace import (
    AutoQuantValidationError,
    ProjectContext,
    ValidationIssue,
    confined_path,
)


ANALOG_SEARCH_KIND = "autoquant-analog-search"
ANALOG_SEARCH_SCHEMA_VERSION = 1
DEFAULT_DISTANCE = "znorm-euclidean"
MIN_WINDOW_BARS = 3
MAX_WINDOW_BARS = 1024
MAX_MATCHES = 50
MAX_FORWARD_BARS = 1000
DEFAULT_MATCHES = 10
DEFAULT_FORWARD_BARS = 24
_CHUNK_ROWS = 4096


def _fail(path: Any, code: str, message: str) -> None:
    raise AutoQuantValidationError([ValidationIssue(str(path), code, message)])


def _euclidean_rows(candidates: np.ndarray, query: np.ndarray) -> np.ndarray:
    return np.sqrt(np.sum((candidates - query) ** 2, axis=1))


def _lorentzian_rows(candidates: np.ndarray, query: np.ndarray) -> np.ndarray:
    # Local stand-in; see the module docstring for the shared-distance seam.
    return np.sum(np.log1p(np.abs(candidates - query)), axis=1)


ROW_DISTANCES: dict[str, Callable[[np.ndarray, np.ndarray], np.ndarray]] = {
    "znorm-euclidean": _euclidean_rows,
    "lorentzian": _lorentzian_rows,
}


def znormalize_rows(windows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Z-normalize each row; return values and a mask of usable rows.

    A row is unusable when it contains a non-finite value or has zero
    population standard deviation (a flat window has no shape).
    """

    values = np.asarray(windows, dtype=float)
    finite = np.isfinite(values).all(axis=1)
    mean = values.mean(axis=1, keepdims=True)
    centered = values - mean
    std = np.sqrt(np.mean(centered**2, axis=1))
    usable = finite & np.isfinite(std) & (std > 0)
    safe = np.where(usable, std, 1.0)[:, None]
    z = np.where(usable[:, None], centered / safe, 0.0)
    return z, usable


def window_distances(
    close: np.ndarray,
    window: int,
    last_end: int,
    query_z: np.ndarray,
    distance: str,
) -> tuple[np.ndarray, np.ndarray]:
    """Distances from ``query_z`` to every window ending at ``window-1..last_end``.

    Returns ``(distances, usable)`` indexed by end bar minus ``window - 1``.
    Windows are processed in fixed chunks to bound memory.
    """

    row_distance = ROW_DISTANCES[distance]
    count = last_end - window + 2
    if count <= 0:
        return np.empty(0), np.empty(0, dtype=bool)
    views = np.lib.stride_tricks.sliding_window_view(close[: last_end + 1], window)
    distances = np.empty(count, dtype=float)
    usable = np.empty(count, dtype=bool)
    for begin in range(0, count, _CHUNK_ROWS):
        stop = min(count, begin + _CHUNK_ROWS)
        z, ok = znormalize_rows(views[begin:stop])
        distances[begin:stop] = row_distance(z, query_z)
        usable[begin:stop] = ok
    return distances, usable


def _validate(
    close: np.ndarray, start: int, end: int, k: int, forward_bars: int, distance: str
) -> int:
    if distance not in ROW_DISTANCES:
        _fail(
            distance,
            "analogs.distance",
            "distance must be one of " + ", ".join(sorted(ROW_DISTANCES)),
        )
    for name, value, low, high in (
        ("k", k, 1, MAX_MATCHES),
        ("forwardBars", forward_bars, 1, MAX_FORWARD_BARS),
    ):
        if (
            isinstance(value, bool)
            or not isinstance(value, int)
            or not low <= value <= high
        ):
            _fail(value, f"analogs.{name}", f"{name} must be an integer {low}..{high}")
    if not 0 <= start <= end < len(close):
        _fail(f"{start}..{end}", "analogs.selection", "Selection lies outside the bars")
    window = end - start + 1
    if not MIN_WINDOW_BARS <= window <= MAX_WINDOW_BARS:
        _fail(
            window,
            "analogs.window",
            f"Selection must span {MIN_WINDOW_BARS}..{MAX_WINDOW_BARS} bars",
        )
    return window


def search_analogs(
    close: np.ndarray,
    start: int,
    end: int,
    *,
    k: int = DEFAULT_MATCHES,
    forward_bars: int = DEFAULT_FORWARD_BARS,
    distance: str = DEFAULT_DISTANCE,
) -> dict[str, Any]:
    """Rank non-overlapping earlier windows by shape similarity to ``start..end``.

    ``close`` is the chronological close series of one asset. Indices are
    zero-based bar positions. The result is index-based; callers attach
    timestamps.
    """

    close = np.asarray(close, dtype=float)
    window = _validate(close, start, end, k, forward_bars, distance)
    query_z, query_ok = znormalize_rows(close[start : end + 1][None, :])
    if not bool(query_ok[0]):
        _fail(
            f"{start}..{end}",
            "analogs.flat-selection",
            "Selection is flat or contains a non-finite close; it has no shape",
        )
    last_end = start - 1
    distances, usable = window_distances(close, window, last_end, query_z[0], distance)
    ends = np.arange(window - 1, window - 1 + len(distances))
    eligible = usable & np.isfinite(distances)
    order = np.lexsort((ends[eligible], distances[eligible]))
    ranked_ends = ends[eligible][order]
    ranked_distances = distances[eligible][order]

    picked: list[int] = []
    picked_distance: list[float] = []
    for end_bar, value in zip(ranked_ends.tolist(), ranked_distances.tolist()):
        if all(abs(end_bar - other) >= window for other in picked):
            picked.append(end_bar)
            picked_distance.append(value)
            if len(picked) == k:
                break

    matches = []
    for rank, (end_bar, value) in enumerate(zip(picked, picked_distance), start=1):
        reaches = end_bar + forward_bars >= start
        path = (
            None
            if reaches
            else (close[end_bar : end_bar + forward_bars + 1] / close[end_bar]).tolist()
        )
        matches.append(
            {
                "rank": rank,
                "startIndex": end_bar - window + 1,
                "endIndex": end_bar,
                "distance": float(value),
                "forward": {
                    "status": "excluded-reaches-selection" if reaches else "included",
                    "finalReturn": None if path is None else float(path[-1] - 1.0),
                    "path": path,
                },
            }
        )
    return {
        "parameters": {
            "windowBars": window,
            "k": k,
            "forwardBars": forward_bars,
            "distance": distance,
            "normalization": "z-score-close-within-window",
            "overlap": "none-between-matches-or-with-selection",
            "tieBreak": "distance-then-earlier-end-bar",
        },
        "selection": {"startIndex": start, "endIndex": end},
        "candidates": {
            "windows": int(len(distances)),
            "eligible": int(eligible.sum()),
            "unusable": int(len(distances) - eligible.sum()),
        },
        "matches": matches,
        "forward": forward_summary(matches, forward_bars),
    }


def forward_summary(matches: list[dict[str, Any]], forward_bars: int) -> dict[str, Any]:
    """Median path, interquartile band, and hit rate over included matches."""

    paths = [
        item["forward"]["path"]
        for item in matches
        if item["forward"]["status"] == "included"
    ]
    excluded = len(matches) - len(paths)
    if not paths:
        return {
            "includedMatches": 0,
            "excludedReachesSelection": excluded,
            "steps": list(range(forward_bars + 1)),
            "median": None,
            "q25": None,
            "q75": None,
            "hitRate": None,
            "meanFinalReturn": None,
            "medianFinalReturn": None,
        }
    array = np.asarray(paths, dtype=float)
    finals = array[:, -1] - 1.0
    return {
        "includedMatches": len(paths),
        "excludedReachesSelection": excluded,
        "steps": list(range(forward_bars + 1)),
        "median": np.median(array, axis=0).tolist(),
        "q25": np.quantile(array, 0.25, axis=0).tolist(),
        "q75": np.quantile(array, 0.75, axis=0).tolist(),
        "hitRate": float(np.mean(finals > 0)),
        "meanFinalReturn": float(np.mean(finals)),
        "medianFinalReturn": float(np.median(finals)),
    }


# --- Workspace binding -----------------------------------------------------


def _data_root(project: ProjectContext) -> Path:
    return confined_path(
        project.root_dir,
        project.manifest.directories["data"],
        "project/directories/data",
    )


def _base_file_key(
    keys: list[str], asset: str, base_interval: str | None
) -> str | None:
    # Shared with the price chart so Study-owned `studies/<id>/ohlcv/` datasets
    # resolve the same way as Project-root `ohlcv/` datasets.
    from autoquant.evidence.run_chart import base_bars_key

    return base_bars_key(keys, asset, base_interval)


def _run_bars_file(project: ProjectContext, run_id: str, asset: str | None):
    run = load_run(project, run_id)
    dataset = run.result.get("dataset") or {}
    hashes = dataset.get("sourceHashes")
    if not isinstance(hashes, dict) or not hashes:
        _fail(
            run.root_dir,
            "analogs.dataset-unbound",
            "Run records no frozen dataset files",
        )
    universe = [a for a in dataset.get("universe") or [] if isinstance(a, str)]
    chosen = asset if asset is not None else (universe[0] if universe else None)
    if chosen is None or (universe and chosen not in universe):
        _fail(chosen, "analogs.asset", f"Asset is not in the Run universe: {chosen}")
    base = (dataset.get("intervalSurface") or {}).get("baseInterval")
    key = _base_file_key(sorted(hashes), chosen, base)
    if key is None:
        _fail(
            run.root_dir,
            "analogs.dataset-asset",
            f"Run dataset has no base bars for {chosen}",
        )
    path = confined_path(_data_root(project), key, f"dataset/{key}")
    if not path.is_file() or hash_file(path) != hashes[key]:
        _fail(
            path,
            "analogs.dataset-changed",
            "Dataset file no longer matches the Run's frozen hash",
        )
    source = {
        "kind": "run",
        "runId": run.result["id"],
        "datasetId": dataset.get("id"),
        "datasetHash": dataset.get("hash"),
        "path": key,
        "sha256": hashes[key],
        "verified": True,
    }
    return chosen, path, source


def _snapshot_bars_file(project: ProjectContext, asset: str | None):
    root = _data_root(project)
    snapshot_path = root / "ohlcv" / "snapshot.json"
    if snapshot_path.is_file():
        snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
        base = (snapshot.get("intervalSurface") or {}).get("baseInterval")
        assets = [
            item for item in snapshot.get("assets") or [] if isinstance(item, dict)
        ]
        chosen = (
            asset
            if asset is not None
            else (assets[0].get("symbol") if assets else None)
        )
        entry = next((item for item in assets if item.get("symbol") == chosen), None)
        if entry is None:
            _fail(
                chosen,
                "analogs.asset",
                f"Asset is not in the dataset snapshot: {chosen}",
            )
        intervals = [i for i in entry.get("intervals") or [] if isinstance(i, dict)]
        record = next((i for i in intervals if i.get("interval") == base), None)
        if record is None and len(intervals) == 1:
            record = intervals[0]
        relative = (record or {}).get("normalizedPath") or entry.get("normalizedPath")
        digest = (record or {}).get("normalizedHash") or entry.get("normalizedHash")
        if not isinstance(relative, str) or not isinstance(digest, str):
            _fail(
                snapshot_path,
                "analogs.dataset-asset",
                f"Snapshot has no base bars for {chosen}",
            )
        path = confined_path(root, relative, f"dataset/{relative}")
        if not path.is_file() or hash_file(path) != digest:
            _fail(
                path,
                "analogs.dataset-changed",
                "Dataset file no longer matches its snapshot hash",
            )
        return (
            chosen,
            path,
            {
                "kind": "dataset-snapshot",
                "runId": None,
                "datasetId": snapshot.get("id"),
                "datasetHash": None,
                "path": relative,
                "sha256": digest,
                "verified": True,
            },
        )
    if asset is None:
        files = sorted(p.stem for p in (root / "ohlcv").glob("*.csv"))
        asset = files[0] if files else None
    relative = f"ohlcv/{asset}.csv"
    path = confined_path(root, relative, f"dataset/{relative}")
    if asset is None or not path.is_file():
        _fail(relative, "analogs.asset", f"Project data has no bars for asset {asset}")
    return (
        asset,
        path,
        {
            "kind": "project-data",
            "runId": None,
            "datasetId": None,
            "datasetHash": None,
            "path": relative,
            "sha256": hash_file(path),
            "verified": False,
        },
    )


def load_bars(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """Return (epoch-ms times, close) for one strictly chronological OHLCV file."""

    try:
        frame = coerce_ohlcv(pd.read_csv(path), source=str(path))
    except OhlcvValidationError as error:
        _fail(path, "analogs.ohlcv", str(error))
    if frame["date"].isna().any():
        _fail(path, "analogs.ohlcv", "Unparsable bar timestamp")
    epoch = pd.Timestamp(0, tz="UTC")
    times = ((frame["date"] - epoch) // pd.Timedelta(milliseconds=1)).to_numpy(
        dtype=np.int64
    )
    if np.any(np.diff(times) <= 0):
        _fail(path, "analogs.ohlcv-order", "Bars must be strictly increasing in time")
    return times, frame["close"].to_numpy(dtype=float)


def _instant(value: str, label: str) -> int:
    try:
        stamp = pd.Timestamp(value)
    except (TypeError, ValueError) as error:
        _fail(value, f"analogs.{label}", f"Unparsable {label} timestamp: {error}")
    if stamp.tzinfo is None:
        stamp = stamp.tz_localize("UTC")
    return int((stamp - pd.Timestamp(0, tz="UTC")) // pd.Timedelta(milliseconds=1))


def _iso(ms: int) -> str:
    return pd.Timestamp(int(ms), unit="ms", tz="UTC").isoformat().replace("+00:00", "Z")


def build_analog_search(
    project: ProjectContext,
    *,
    start: str,
    end: str,
    run_id: str | None = None,
    asset: str | None = None,
    k: int = DEFAULT_MATCHES,
    forward_bars: int = DEFAULT_FORWARD_BARS,
    distance: str = DEFAULT_DISTANCE,
) -> dict[str, Any]:
    """Analog search over a Run's frozen bars or the Project's dataset snapshot."""

    if run_id is not None:
        chosen, path, source = _run_bars_file(project, run_id, asset)
    else:
        chosen, path, source = _snapshot_bars_file(project, asset)
    times, close = load_bars(path)
    lo, hi = _instant(start, "start"), _instant(end, "end")
    first = int(np.searchsorted(times, lo, side="left"))
    last = int(np.searchsorted(times, hi, side="right")) - 1
    if first > last:
        _fail(f"{start}..{end}", "analogs.selection", "Selection contains no bars")
    result = search_analogs(
        close, first, last, k=k, forward_bars=forward_bars, distance=distance
    )
    for item in result["matches"]:
        item["startTime"] = int(times[item["startIndex"]])
        item["endTime"] = int(times[item["endIndex"]])
        item["startTimestamp"] = _iso(times[item["startIndex"]])
        item["endTimestamp"] = _iso(times[item["endIndex"]])
    result["selection"].update(
        {
            "startTime": int(times[first]),
            "endTime": int(times[last]),
            "startTimestamp": _iso(times[first]),
            "endTimestamp": _iso(times[last]),
            "anchorClose": float(close[last]),
        }
    )
    return {
        "schemaVersion": ANALOG_SEARCH_SCHEMA_VERSION,
        "kind": ANALOG_SEARCH_KIND,
        "projectId": project.manifest.id,
        "asset": chosen,
        "source": source,
        "totalBars": int(len(close)),
        **result,
        "authority": {
            "evidence": "descriptive-analog-paths",
            "forecast": "none",
            "selection": "none",
            "trading": "none",
        },
    }


def analog_summary_text(payload: dict[str, Any]) -> str:
    """Human lines for the CLI text view."""

    selection = payload["selection"]
    forward = payload["forward"]
    parameters = payload["parameters"]
    lines = [
        f"Analogs: {payload['projectId']} · {payload['asset']} · "
        f"{payload['source']['kind']} {payload['source']['path']}",
        f"Selection {selection['startTimestamp']} .. {selection['endTimestamp']} "
        f"({parameters['windowBars']} bars) · k={parameters['k']} "
        f"h={parameters['forwardBars']} · {parameters['distance']}",
    ]
    for item in payload["matches"]:
        final = item["forward"]["finalReturn"]
        lines.append(
            f"  #{item['rank']} {item['startTimestamp']} .. {item['endTimestamp']} "
            f"d={item['distance']:.4f} "
            + (
                "forward excluded (reaches selection)"
                if final is None
                else f"forward {final:+.4%}"
            )
        )
    hit = forward["hitRate"]
    lines.append(
        f"Forward: {forward['includedMatches']} included, "
        f"{forward['excludedReachesSelection']} excluded; hit rate "
        + (
            "n/a"
            if hit is None or (isinstance(hit, float) and math.isnan(hit))
            else f"{hit:.0%}"
        )
        + ". Descriptive only; no forecast or trading authority."
    )
    return "\n".join(lines) + "\n"


def _schema_object(required: list[str], properties: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": required,
        "properties": properties,
    }


_NUMBER_ARRAY_OR_NULL = {
    "anyOf": [{"type": "array", "items": {"type": "number"}}, {"type": "null"}]
}
_BAR_SPAN = {
    "startIndex": {"type": "integer", "minimum": 0},
    "endIndex": {"type": "integer", "minimum": 0},
    "startTime": {"type": "integer"},
    "endTime": {"type": "integer"},
    "startTimestamp": {"type": "string", "minLength": 1},
    "endTimestamp": {"type": "string", "minLength": 1},
}

ANALOG_SEARCH_JSON_SCHEMA: dict[str, Any] = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "AutoQuant similar-pattern analog search (aq analogs --json)",
    **_schema_object(
        [
            "schemaVersion",
            "kind",
            "projectId",
            "asset",
            "source",
            "totalBars",
            "parameters",
            "candidates",
            "selection",
            "matches",
            "forward",
            "authority",
        ],
        {
            "schemaVersion": {"const": ANALOG_SEARCH_SCHEMA_VERSION},
            "kind": {"const": ANALOG_SEARCH_KIND},
            "projectId": {"type": "string", "minLength": 1},
            "asset": {"type": "string", "minLength": 1},
            "source": _schema_object(
                [
                    "kind",
                    "runId",
                    "datasetId",
                    "datasetHash",
                    "path",
                    "sha256",
                    "verified",
                ],
                {
                    "kind": {"enum": ["run", "dataset-snapshot", "project-data"]},
                    "runId": {"type": ["string", "null"]},
                    "datasetId": {"type": ["string", "null"]},
                    "datasetHash": {"type": ["string", "null"]},
                    "path": {"type": "string", "minLength": 1},
                    "sha256": {"type": "string", "pattern": "^[0-9a-f]{64}$"},
                    "verified": {"type": "boolean"},
                },
            ),
            "totalBars": {"type": "integer", "minimum": 1},
            "parameters": _schema_object(
                [
                    "windowBars",
                    "k",
                    "forwardBars",
                    "distance",
                    "normalization",
                    "overlap",
                    "tieBreak",
                ],
                {
                    "windowBars": {
                        "type": "integer",
                        "minimum": MIN_WINDOW_BARS,
                        "maximum": MAX_WINDOW_BARS,
                    },
                    "k": {"type": "integer", "minimum": 1, "maximum": MAX_MATCHES},
                    "forwardBars": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": MAX_FORWARD_BARS,
                    },
                    "distance": {"enum": sorted(ROW_DISTANCES)},
                    "normalization": {"const": "z-score-close-within-window"},
                    "overlap": {"const": "none-between-matches-or-with-selection"},
                    "tieBreak": {"const": "distance-then-earlier-end-bar"},
                },
            ),
            "candidates": _schema_object(
                ["windows", "eligible", "unusable"],
                {
                    name: {"type": "integer", "minimum": 0}
                    for name in ["windows", "eligible", "unusable"]
                },
            ),
            "selection": _schema_object(
                [*_BAR_SPAN, "anchorClose"],
                {**_BAR_SPAN, "anchorClose": {"type": "number"}},
            ),
            "matches": {
                "type": "array",
                "maxItems": MAX_MATCHES,
                "items": _schema_object(
                    ["rank", *_BAR_SPAN, "distance", "forward"],
                    {
                        "rank": {"type": "integer", "minimum": 1},
                        **_BAR_SPAN,
                        "distance": {"type": "number", "minimum": 0},
                        "forward": _schema_object(
                            ["status", "finalReturn", "path"],
                            {
                                "status": {
                                    "enum": ["included", "excluded-reaches-selection"]
                                },
                                "finalReturn": {"type": ["number", "null"]},
                                "path": _NUMBER_ARRAY_OR_NULL,
                            },
                        ),
                    },
                ),
            },
            "forward": _schema_object(
                [
                    "includedMatches",
                    "excludedReachesSelection",
                    "steps",
                    "median",
                    "q25",
                    "q75",
                    "hitRate",
                    "meanFinalReturn",
                    "medianFinalReturn",
                ],
                {
                    "includedMatches": {"type": "integer", "minimum": 0},
                    "excludedReachesSelection": {"type": "integer", "minimum": 0},
                    "steps": {
                        "type": "array",
                        "items": {"type": "integer", "minimum": 0},
                    },
                    "median": _NUMBER_ARRAY_OR_NULL,
                    "q25": _NUMBER_ARRAY_OR_NULL,
                    "q75": _NUMBER_ARRAY_OR_NULL,
                    "hitRate": {"type": ["number", "null"], "minimum": 0, "maximum": 1},
                    "meanFinalReturn": {"type": ["number", "null"]},
                    "medianFinalReturn": {"type": ["number", "null"]},
                },
            ),
            "authority": _schema_object(
                ["evidence", "forecast", "selection", "trading"],
                {
                    "evidence": {"const": "descriptive-analog-paths"},
                    "forecast": {"const": "none"},
                    "selection": {"const": "none"},
                    "trading": {"const": "none"},
                },
            ),
        },
    ),
}
