"""Signal-delay half-life: inference over the tear sheet's delay IC curve.

The tear sheet publishes, per split, the mean rank IC between the factor
observed d bars earlier and the primary-horizon outcome (d = 0..H). This
module fits |IC(d)| = |IC(0)| * exp(-d / tau) on the delays that keep the
delay-0 sign, reports the half-life tau * ln 2 in bars of delay, a
moving-block bootstrap interval, a shape label, and the longest contiguous
delay that still keeps half of the delay-0 IC.

Method reference: QuantSkills skill-factor-decay method notes (GPL-3.0).
This is an independent implementation, not copied source, and it measures
decay over signal delay rather than over cumulative forward horizons.

Deterministic parts (fit, R², shape, half-IC window) are pure functions of
the published delay means and intervals, so the reader recomputes them.
Diagnostic only; nothing here selects, promotes or trades.
"""

from __future__ import annotations

import math

import numpy as np

METHOD = "signal-delay-log-linear-exponential-block-bootstrap-v1"
CONFIDENCE = 0.90
BOOTSTRAP_SAMPLES = 500
SEED = 117
MIN_BOOTSTRAP_BARS = 60
MIN_R2 = 0.5
SHAPES = (
    "decaying",
    "persistent",
    "sign-reversal",
    "noise",
    "irregular",
    "short-sample",
)
KEYS = {
    "method",
    "status",
    "shape",
    "confidence",
    "bootstrapSamples",
    "blockBars",
    "seed",
    "bars",
    "intervals",
    "fit",
    "halfLifeBars",
    "lowerBars",
    "upperBars",
    "finiteShare",
    "halfIcDelayBars",
}


def _usable(value):
    return value is not None and math.isfinite(value) and abs(value) > 1e-12


def fit_decay(values):
    """Log-linear exponential fit on delays sharing the delay-0 sign.

    `values[d]` is the mean IC at delay d (None when unobserved). Returns
    {"ic0", "tauBars", "halfLifeBars", "r2", "points"}; tauBars and
    halfLifeBars are None when the slope is not negative (no decay).
    Returns None when fewer than two usable delays remain.
    """
    if not values or not _usable(values[0]):
        return None
    sign = math.copysign(1.0, values[0])
    points = [
        (d, math.log(abs(v)))
        for d, v in enumerate(values)
        if _usable(v) and math.copysign(1.0, v) == sign
    ]
    if len(points) < 2:
        return None
    x = np.array([p[0] for p in points], dtype=float)
    y = np.array([p[1] for p in points], dtype=float)
    slope, intercept = np.polyfit(x, y, 1)
    residual = y - (slope * x + intercept)
    total = float(np.sum((y - y.mean()) ** 2))
    r2 = 1.0 - float(np.sum(residual**2)) / total if total > 0 else 1.0
    tau = -1.0 / float(slope) if slope < 0 else None
    return {
        "ic0": sign * math.exp(float(intercept)),
        "tauBars": tau,
        "halfLifeBars": tau * math.log(2.0) if tau is not None else None,
        "r2": r2,
        "points": len(points),
    }


def classify(values, intervals, fit):
    """Shape from delay means plus each delay's bootstrap interval."""
    significant = [
        lo is not None and hi is not None and (lo > 0 or hi < 0)
        for lo, hi in ((i["lower"], i["upper"]) for i in intervals)
    ]
    if not any(significant):
        return "noise"
    first, last = values[0], values[-1]
    if (
        _usable(first)
        and _usable(last)
        and significant[0]
        and significant[-1]
        and (first > 0) != (last > 0)
    ):
        return "sign-reversal"
    if fit is None or not significant[0]:
        return "irregular"
    if fit["tauBars"] is None:
        return "persistent"
    return "decaying" if fit["r2"] >= MIN_R2 else "irregular"


def half_ic_delay(values, shape):
    """Longest delay d such that delays 0..d all keep >= half the delay-0 IC
    with its sign. None for noise, sign reversal and short samples."""
    if shape in ("noise", "sign-reversal", "short-sample") or not _usable(values[0]):
        return None
    last = 0
    for d, v in enumerate(values):
        if v is None or not math.isfinite(v) or v * values[0] <= 0:
            break
        if abs(v) < 0.5 * abs(values[0]):
            break
        last = d
    return last


def _bootstrap_means(matrix, rng, block, samples):
    """Column means of `samples` moving-block resamples of whole bars.

    Each resample draws ceil(n / block) block starts; the last block is cut so
    a resample has exactly n bars. A resample's column sums are the start
    counts times the per-start block sums, so the cost is one matrix product
    rather than copying n bars per draw.
    """
    n = matrix.shape[0]
    finite = np.isfinite(matrix)
    zero = np.zeros((1, matrix.shape[1]))
    value_sums = np.vstack([zero, np.cumsum(np.where(finite, matrix, 0.0), axis=0)])
    count_sums = np.vstack([zero, np.cumsum(finite, axis=0, dtype=float)])
    positions = n - block + 1
    blocks = -(-n // block)
    tail = n - (blocks - 1) * block
    starts = rng.integers(0, positions, size=(samples, blocks))
    full = np.zeros((samples, positions))
    rows = np.repeat(np.arange(samples), blocks - 1)
    np.add.at(full, (rows, starts[:, :-1].ravel()), 1.0)
    last = starts[:, -1]
    sums = full @ (value_sums[block:] - value_sums[:positions])
    sums += value_sums[last + tail] - value_sums[last]
    counts = full @ (count_sums[block:] - count_sums[:positions])
    counts += count_sums[last + tail] - count_sums[last]
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(counts > 0, sums / np.maximum(counts, 1.0), np.nan)


def estimate(matrix, values, primary, *, samples=BOOTSTRAP_SAMPLES, seed=SEED):
    """Half-life record for one split.

    `matrix` is bars x (H + 1): per-bar rank IC at each delay, NaN outside
    that delay's population. `values` are the published delay means.
    """
    matrix = np.asarray(matrix, dtype=float)
    bars = int(np.sum(np.isfinite(matrix).any(axis=1)))
    record = {
        "method": METHOD,
        "confidence": CONFIDENCE,
        "bootstrapSamples": 0,
        "blockBars": None,
        "seed": seed,
        "bars": bars,
        "intervals": [
            {"delay": d, "lower": None, "upper": None} for d in range(len(values))
        ],
        "fit": None,
        "halfLifeBars": None,
        "lowerBars": None,
        "upperBars": None,
        "finiteShare": None,
        "halfIcDelayBars": None,
    }
    if bars < MIN_BOOTSTRAP_BARS:
        return {**record, "status": "short-sample", "shape": "short-sample"}
    matrix = matrix[np.isfinite(matrix).any(axis=1)]
    block = max(1, min(int(primary), bars // 4))
    rng = np.random.default_rng(seed)
    means = _bootstrap_means(matrix, rng, block, samples)
    half_lives = np.full(samples, np.inf)
    for k in range(samples):
        drawn = fit_decay(
            [None if not math.isfinite(v) else float(v) for v in means[k]]
        )
        if drawn is not None and drawn["halfLifeBars"] is not None:
            half_lives[k] = drawn["halfLifeBars"]
    tail = (1.0 - CONFIDENCE) / 2.0
    intervals = []
    for d in range(matrix.shape[1]):
        column = means[:, d]
        column = column[np.isfinite(column)]
        intervals.append(
            {
                "delay": d,
                "lower": float(np.quantile(column, tail)) if column.size else None,
                "upper": float(np.quantile(column, 1 - tail)) if column.size else None,
            }
        )
    fit = fit_decay(values)
    shape = classify(values, intervals, fit)
    record = {
        **record,
        "bootstrapSamples": samples,
        "blockBars": block,
        "intervals": intervals,
        "fit": fit,
        "halfIcDelayBars": half_ic_delay(values, shape),
    }
    if shape != "decaying":
        return {**record, "status": "no-half-life", "shape": shape}
    finite = half_lives[np.isfinite(half_lives)]
    return {
        **record,
        "status": "estimated",
        "shape": shape,
        "halfLifeBars": fit["halfLifeBars"],
        "lowerBars": float(np.quantile(finite, tail)) if finite.size else None,
        # Any non-decaying draw makes the upper bound unbounded.
        "upperBars": (
            float(np.quantile(finite, 1 - tail)) if finite.size == samples else None
        ),
        "finiteShare": finite.size / samples,
    }


def verify(record, values, primary):
    """Reader-side check: recompute what the published means determine."""

    def require(condition, message):
        if not condition:
            raise ValueError(message)

    require(
        isinstance(record, dict) and set(record) == KEYS, "Invalid half-life record"
    )
    require(
        record["method"] == METHOD and record["confidence"] == CONFIDENCE,
        "Half-life method mismatch",
    )
    require(record["shape"] in SHAPES, "Unknown half-life shape")
    intervals = record["intervals"]
    require(
        isinstance(intervals, list)
        and [i.get("delay") for i in intervals] == list(range(len(values))),
        "Incomplete half-life interval axis",
    )
    for item in intervals:
        lo, hi = item["lower"], item["upper"]
        require(set(item) == {"delay", "lower", "upper"}, "Invalid half-life interval")
        require((lo is None) == (hi is None), "Half-open half-life interval")
        if lo is not None:
            require(
                math.isfinite(lo) and math.isfinite(hi) and lo <= hi,
                "Invalid half-life interval",
            )
    if record["shape"] == "short-sample":
        require(
            record["status"] == "short-sample"
            and record["bars"] < MIN_BOOTSTRAP_BARS
            and record["fit"] is None
            and record["halfLifeBars"] is None
            and record["halfIcDelayBars"] is None,
            "Invalid short-sample half-life",
        )
        return
    require(record["bars"] >= MIN_BOOTSTRAP_BARS, "Half-life sample mismatch")
    require(
        record["blockBars"] == max(1, min(int(primary), record["bars"] // 4)),
        "Half-life block mismatch",
    )
    fit = fit_decay(values)
    require(record["fit"] == fit, "Half-life fit does not reconcile")
    shape = classify(values, intervals, fit)
    require(record["shape"] == shape, "Half-life shape does not reconcile")
    require(
        record["halfIcDelayBars"] == half_ic_delay(values, shape),
        "Half-IC delay does not reconcile",
    )
    if shape != "decaying":
        require(
            record["status"] == "no-half-life"
            and record["halfLifeBars"] is None
            and record["lowerBars"] is None
            and record["upperBars"] is None,
            "Half-life published without decay",
        )
        return
    require(
        record["status"] == "estimated"
        and record["halfLifeBars"] == fit["halfLifeBars"],
        "Half-life point does not reconcile",
    )
    share = record["finiteShare"]
    require(type(share) in (int, float) and 0 <= share <= 1, "Invalid finite share")
    lo, hi = record["lowerBars"], record["upperBars"]
    require((lo is None) == (share == 0), "Half-life lower bound mismatch")
    require((hi is None) == (share < 1), "Half-life upper bound mismatch")
    if lo is not None and hi is not None:
        require(0 < lo <= hi, "Invalid half-life bounds")
