"""Read-only feature-space projection for one Run: points, labels, neighbours.

Core owns every number Studio draws in the point cloud: the per-bar feature
vectors, the label that followed each bar, the 3D placement, and the neighbour
ids for a requested bar. The browser only renders them.

Neighbour seam: ``reference_neighbours`` is an exact causal k-nearest-neighbour
search under the Lorentzian distance ``sum(log(1 + |x - y|))``. It stands in
until the Lorentzian factor module (``plans/lorentzian-knn-temporal-factor``)
publishes its own search; swap ``NEIGHBOUR_SEARCH`` (and its ``id``) for that
module's function so the highlighted ids are exactly the ids the factor voted
with. Eligibility is causal in both: neighbour ``j`` of bar ``t`` satisfies
``j + horizon <= t`` (its forward label is known at ``t``) and
``t - j <= max_bars_back``.

A Run supplies points through the artifact kind ``factor-feature-space``: a CSV
with ``timestamp``, ``asset``, ``label`` and one ``feature:<id>`` column per
feature. No current Judge publishes it, so Run payloads report
``not-published`` until one does.
"""

from __future__ import annotations

import math
from typing import Any, Callable

import numpy as np
import pandas as pd

from autoquant.evidence.run_chart import _artifact, _split_bounds, _split_of, _times
from autoquant.evidence.run_compare import protocol_of
from autoquant.evidence.run_history import test_audit_visible
from autoquant.core.runs import load_run
from autoquant.core.workspace import (
    AutoQuantValidationError,
    ProjectContext,
    ValidationIssue,
)

FEATURE_SPACE_KIND = "autoquant-run-feature-space"
FEATURE_SPACE_ARTIFACT = "factor-feature-space"
FEATURE_SPACE_SCHEMA_VERSION = 1
MAX_FEATURE_POINTS = 100_000
DEFAULT_NEIGHBOURS = 8
DEFAULT_LABEL_HORIZON = 4
DEFAULT_MAX_BARS_BACK = 2000
LANDMARKS = 512
PLACEMENTS = ("raw3", "pca", "mds")
# Chosen by the trustworthiness experiment in plans/feature-space-point-cloud.
DEFAULT_PLACEMENT = "pca"


def _fail(path: Any, code: str, message: str) -> None:
    raise AutoQuantValidationError([ValidationIssue(str(path), code, message)])


def lorentzian_to(vectors: np.ndarray, point: np.ndarray) -> np.ndarray:
    """Lorentzian distance from every row of ``vectors`` to ``point``."""

    return np.log1p(np.abs(vectors - point)).sum(axis=1)


def reference_neighbours(
    vectors: np.ndarray,
    t: int,
    *,
    k: int = DEFAULT_NEIGHBOURS,
    horizon: int = DEFAULT_LABEL_HORIZON,
    max_bars_back: int = DEFAULT_MAX_BARS_BACK,
) -> list[tuple[int, float]]:
    """Exact causal kNN; ties break toward the earlier bar."""

    lo, hi = max(0, t - max_bars_back), t - horizon
    if hi < lo or not np.isfinite(vectors[t]).all():
        return []
    window = np.arange(lo, hi + 1)
    window = window[np.isfinite(vectors[window]).all(axis=1)]
    distance = lorentzian_to(vectors[window], vectors[t])
    order = np.lexsort((window, distance))[:k]
    return [(int(window[i]), float(distance[i])) for i in order]


reference_neighbours.id = "reference-exact-lorentzian-knn-v1"  # type: ignore[attr-defined]
NEIGHBOUR_SEARCH: Callable[..., list[tuple[int, float]]] = reference_neighbours


def _unit_cube(coords: np.ndarray) -> np.ndarray:
    centre = (coords.max(axis=0) + coords.min(axis=0)) / 2
    span = float(np.abs(coords - centre).max()) or 1.0
    return (coords - centre) / span


def _landmarks(n: int, m: int = LANDMARKS) -> np.ndarray:
    return np.unique(np.linspace(0, n - 1, num=min(n, m)).round().astype(int))


def placement(vectors: np.ndarray, method: str) -> np.ndarray:
    """Deterministic 3D placement of finite feature rows, scaled to [-1, 1]."""

    if method not in PLACEMENTS:
        _fail(method, "feature-space.placement", f"Unknown placement: {method}")
    columns = vectors.shape[1]
    if method == "raw3" or columns <= 3:
        coords = np.zeros((len(vectors), 3))
        coords[:, : min(3, columns)] = vectors[:, :3]
        return _unit_cube(coords)
    if method == "pca":
        centred = vectors - vectors.mean(axis=0)
        _, _, basis = np.linalg.svd(centred, full_matrices=False)
        # Fix each axis sign so the largest loading is positive.
        signs = np.sign(basis[np.arange(3), np.abs(basis[:3]).argmax(axis=1)])
        return _unit_cube(centred @ (basis[:3].T * signs))
    # Landmark classical MDS on the Lorentzian distance (de Silva & Tenenbaum).
    marks = _landmarks(len(vectors))
    sample = vectors[marks]
    squared = np.stack([lorentzian_to(sample, row) for row in sample]) ** 2
    m = len(marks)
    centring = np.eye(m) - np.ones((m, m)) / m
    gram = -0.5 * centring @ squared @ centring
    values, vecs = np.linalg.eigh(gram)
    top = np.argsort(values)[::-1][:3]
    values, vecs = np.clip(values[top], 1e-12, None), vecs[:, top]
    vecs = vecs * np.sign(vecs[np.abs(vecs).argmax(axis=0), np.arange(3)])
    pseudo = vecs / np.sqrt(values)
    mean_sq = squared.mean(axis=0)
    coords = np.empty((len(vectors), 3))
    for start in range(0, len(vectors), 2048):
        block = vectors[start : start + 2048]
        delta = (
            np.log1p(np.abs(block[:, None, :] - sample[None, :, :])).sum(axis=2) ** 2
        )
        coords[start : start + 2048] = -0.5 * (delta - mean_sq) @ pseudo
    return _unit_cube(coords)


def trustworthiness(original: np.ndarray, embedded: np.ndarray, k: int) -> float:
    """Venna-Kaski trustworthiness of an embedding against original distances.

    ``original`` is an n×n distance matrix; ``embedded`` is n×d coordinates.
    """

    n = len(original)
    ranks = np.empty_like(original, dtype=np.int64)
    order = np.argsort(original, axis=1, kind="stable")
    rows = np.arange(n)[:, None]
    ranks[rows, order] = np.arange(n)[None, :]
    space = np.sqrt(((embedded[:, None, :] - embedded[None, :, :]) ** 2).sum(axis=2))
    np.fill_diagonal(space, np.inf)
    near = np.argsort(space, axis=1, kind="stable")[:, :k]
    penalty = np.clip(ranks[rows, near] - k, 0, None).sum()
    return float(1.0 - 2.0 / (n * k * (2 * n - 3 * k - 1)) * penalty)


def build_feature_space(
    times: list[int],
    vectors: np.ndarray,
    labels: list[int | None],
    features: list[dict[str, str]],
    *,
    bar: int | None = None,
    k: int = DEFAULT_NEIGHBOURS,
    horizon: int = DEFAULT_LABEL_HORIZON,
    max_bars_back: int = DEFAULT_MAX_BARS_BACK,
    method: str = DEFAULT_PLACEMENT,
    search: Callable[..., list[tuple[int, float]]] | None = None,
) -> dict[str, Any]:
    """Points, placement and the requested bar's causal neighbours."""

    search = search or NEIGHBOUR_SEARCH
    n = len(times)
    if not 0 < n <= MAX_FEATURE_POINTS:
        _fail(n, "feature-space.points", f"Point count must be 1..{MAX_FEATURE_POINTS}")
    if vectors.shape != (n, len(features)) or len(labels) != n:
        _fail(n, "feature-space.shape", "Times, vectors and labels must align")
    finite = np.isfinite(vectors).all(axis=1)
    coords = np.full((n, 3), np.nan)
    if finite.any():
        coords[finite] = placement(vectors[finite], method)
    chosen = n - 1 if bar is None else bar
    if not 0 <= chosen < n:
        _fail(bar, "feature-space.bar", f"bar must be 0..{n - 1}")
    found = search(vectors, chosen, k=k, horizon=horizon, max_bars_back=max_bars_back)

    def clean(value: float) -> float | None:
        return round(float(value), 6) if math.isfinite(value) else None

    return {
        "features": features,
        "placement": {"method": method, "scale": "unit-cube"},
        "label": {
            "horizonBars": horizon,
            "meaning": "sign(close[t + horizon] - close[t]): 1 up, -1 down, 0 flat",
        },
        "neighbourSearch": {
            "id": getattr(search, "id", search.__name__),
            "k": k,
            "labelHorizonBars": horizon,
            "maxBarsBack": max_bars_back,
            "eligibility": "j + horizon <= t and t - j <= maxBarsBack",
            "distance": "sum(log(1 + |x_i - y_i|))",
        },
        "points": {
            "count": n,
            "time": list(times),
            "label": list(labels),
            "vectors": [[clean(v) for v in row] for row in vectors.tolist()],
            "position": [[clean(v) for v in row] for row in coords.tolist()],
        },
        "query": {
            "index": chosen,
            "time": times[chosen],
            "label": labels[chosen],
            "neighbours": [
                {
                    "index": j,
                    "time": times[j],
                    "distance": round(d, 12),
                    "label": labels[j],
                }
                for j, d in found
            ],
        },
    }


def _label(value: Any) -> int | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return int(number) if number in (-1.0, 0.0, 1.0) else None


def load_run_feature_space(
    project: ProjectContext,
    run_id: str,
    *,
    asset: str | None = None,
    bar: int | None = None,
) -> dict[str, Any]:
    run = load_run(project, run_id)
    base = {
        "schemaVersion": FEATURE_SPACE_SCHEMA_VERSION,
        "kind": FEATURE_SPACE_KIND,
        "projectId": project.manifest.id,
        "runId": run.result["id"],
    }
    item = (
        _artifact(run, FEATURE_SPACE_ARTIFACT)
        if run.result.get("status") == "succeeded"
        else None
    )
    if item is None:
        return {
            **base,
            "status": "not-published",
            "asset": asset,
            "reason": (
                "This Run publishes no per-bar feature vectors. The Lorentzian "
                "factor module will publish them (factor-feature-space)."
            ),
        }
    frame = pd.read_csv(item["file"], dtype=str, keep_default_na=False)
    feature_columns = [c for c in frame.columns if c.startswith("feature:")]
    if not feature_columns or not {"timestamp", "asset", "label"} <= set(frame.columns):
        _fail(
            item["file"],
            "feature-space.columns",
            "Feature-space artifact columns invalid",
        )
    assets = sorted(set(frame["asset"]))
    chosen = asset if asset is not None else assets[0]
    if chosen not in assets:
        _fail(chosen, "feature-space.asset", f"Asset has no feature rows: {chosen}")
    frame = frame[frame["asset"] == chosen]
    times = _times(frame["timestamp"], item["file"])
    visible = test_audit_visible(run.result.get("metrics") or {})
    if not visible:
        bounds = _split_bounds(protocol_of(run).get("splitWindows"))
        keep = [_split_of(t, bounds) != "test" for t in times]
        frame = frame[keep]
        times = [t for t, k in zip(times, keep) if k]
    vectors = (
        frame[feature_columns].apply(pd.to_numeric, errors="coerce").to_numpy(float)
    )
    space = build_feature_space(
        times,
        vectors,
        [_label(v) for v in frame["label"]],
        [
            {"id": c.removeprefix("feature:"), "label": c.removeprefix("feature:")}
            for c in feature_columns
        ],
        bar=bar,
    )
    return {
        **base,
        "status": "published",
        "asset": chosen,
        "assets": assets,
        "testVisible": visible,
        "source": {
            "kind": item["kind"],
            "path": item["path"],
            "sha256": item["sha256"],
        },
        **space,
    }
