"""Distance choice experiment for similar-pattern analogs (issue #57).

Compares three distances on z-normalized close windows:

* ``znorm-euclidean``: sqrt(sum((a - b)^2));
* ``lorentzian``: sum(ln(1 + |a - b|)) (Core stand-in, see autoquant.factor.analogs);
* ``dtw``: dynamic time warping with a Sakoe-Chiba band of 10% of the window,
  squared-difference cost, prototyped here only.

Two measurements, both deterministic (fixed seeds):

1. Planted-repeat recall@5. A 35,000-bar log random walk receives six copies
   of one motif at random non-overlapping positions; each copy has its own
   scale and noise. The last copy is the selection. Recall@5 is the share of
   the five earlier copies whose end bar is within 2 bars of one of the top-5
   non-overlapping matches, pooled over 16 seeds. Variants: Gaussian noise in
   the copy's increments at four levels relative to the motif step size; two
   reverting one-bar price spikes of 4 motif steps (plus 0.25 noise); and a
   smooth time warp of at most 0.08 w bars, inside the DTW band (plus 0.25
   noise).
2. Runtime at 35,000 bars: one analog search (all earlier windows) per
   distance at w=32 and w=128, median of 3 runs.

Run: ``uv run python -X utf8 examples/similar_pattern_analogs/distance_experiment.py``
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import autoquant.factor.analogs as analogs  # noqa: E402

BARS = 35_000
WINDOW = 32
COPIES = 6
TOP = 5
TOLERANCE = 2
SEEDS = range(16)
NOISE_LEVELS = (0.0, 0.25, 0.5, 1.0)


def _dtw_rows(candidates: np.ndarray, query: np.ndarray) -> np.ndarray:
    """Banded DTW from every candidate row to the query, vectorized over rows."""

    rows, width = candidates.shape
    band = max(1, int(round(0.1 * width)))
    previous: dict[int, np.ndarray] = {}
    for i in range(width):
        current: dict[int, np.ndarray] = {}
        for j in range(max(0, i - band), min(width, i + band + 1)):
            cost = (candidates[:, j] - query[i]) ** 2
            options = [
                cell
                for cell in (previous.get(j), previous.get(j - 1), current.get(j - 1))
                if cell is not None
            ]
            best = np.minimum.reduce(options) if options else np.zeros(rows)
            current[j] = best + cost
        previous = current
    return np.sqrt(previous[width - 1])


analogs.ROW_DISTANCES.setdefault("dtw", _dtw_rows)
DISTANCES = ("znorm-euclidean", "lorentzian", "dtw")


def _motif(rng: np.random.Generator, width: int) -> np.ndarray:
    steps = rng.normal(0.0, 0.01, width - 1)
    return np.concatenate([[0.0], np.cumsum(steps)])


def _warp(path: np.ndarray, strength: float) -> np.ndarray:
    grid = np.arange(len(path), dtype=float)
    warped = grid + strength * len(path) * np.sin(np.pi * grid / (len(path) - 1))
    warped = np.clip(warped, 0, len(path) - 1)
    return np.interp(warped, grid, path)


def planted_fixture(seed: int, variant: str, noise: float):
    rng = np.random.default_rng(10_000 + seed)
    steps = rng.normal(0.0, 0.01, BARS)
    motif = _motif(rng, WINDOW)
    slots = np.sort(
        rng.choice(
            np.arange(2, (BARS - 200) // (2 * WINDOW)), COPIES - 1, replace=False
        )
    )
    starts = [int(slot * 2 * WINDOW) for slot in slots] + [BARS - WINDOW - 100]
    for position in starts:
        scale = rng.uniform(0.5, 2.0)
        path = (
            _warp(motif, 0.08)
            if variant == "warp" and position != starts[-1]
            else motif
        )
        increments = np.diff(path) * scale
        increments = increments + rng.normal(0.0, noise * 0.01 * scale, WINDOW - 1)
        if variant == "spikes" and position != starts[-1]:
            # Two one-bar price outliers that revert on the next bar.
            for where in rng.choice(np.arange(1, WINDOW - 3, 3), 2, replace=False):
                jump = rng.choice([-1, 1]) * 4 * 0.01 * scale
                increments[where] += jump
                increments[where + 1] -= jump
        steps[position + 1 : position + WINDOW] = increments
    close = 100 * np.exp(np.cumsum(steps))
    return close, starts


def recall(distance: str, variant: str, noise: float) -> float:
    found = 0
    for seed in SEEDS:
        close, starts = planted_fixture(seed, variant, noise)
        query = starts[-1]
        result = analogs.search_analogs(
            close, query, query + WINDOW - 1, k=TOP, forward_bars=1, distance=distance
        )
        ends = [item["endIndex"] for item in result["matches"]]
        for planted in starts[:-1]:
            target = planted + WINDOW - 1
            if any(abs(end - target) <= TOLERANCE for end in ends):
                found += 1
    return found / (len(SEEDS) * (COPIES - 1))


def runtime(distance: str, width: int) -> float:
    close, _ = planted_fixture(0, "gaussian", 0.25)
    samples = []
    for _ in range(3):
        began = time.perf_counter()
        analogs.search_analogs(
            close,
            BARS - width - 24,
            BARS - 25,
            k=10,
            forward_bars=24,
            distance=distance,
        )
        samples.append(time.perf_counter() - began)
    return float(np.median(samples))


def main() -> int:
    cases = [("gaussian", level) for level in NOISE_LEVELS] + [
        ("spikes", 0.25),
        ("warp", 0.25),
    ]
    table = {"recallAt5": {}, "runtimeSeconds": {}}
    for distance in DISTANCES:
        table["recallAt5"][distance] = {
            f"{variant}-{noise}": recall(distance, variant, noise)
            for variant, noise in cases
        }
        table["runtimeSeconds"][distance] = {
            f"w{width}": runtime(distance, width) for width in (32, 128)
        }
    table["setup"] = {
        "bars": BARS,
        "window": WINDOW,
        "copies": COPIES,
        "top": TOP,
        "toleranceBars": TOLERANCE,
        "seeds": len(SEEDS),
    }
    print(json.dumps(table, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
