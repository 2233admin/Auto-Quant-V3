"""Causal analog-forecast factor candidate (issue #57).

At every bar t of one asset, the candidate z-normalizes the last
``WINDOW_BARS`` closes, finds the ``NEIGHBOURS`` most similar earlier windows,
and forecasts the forward log return as the mean of what followed them.
During warm-up it emits a value once ``MIN_MATCHES`` analogs exist.

Causality: a candidate window ending at bar e is eligible at t only when its
forward label is complete (``e + LABEL_BARS <= t``) and it does not overlap the
current window (``e <= t - WINDOW_BARS``). Matches never overlap each other
(greedy by rank, ties by earlier end bar). Similarity is the Pearson
correlation of z-normalized windows, which ranks exactly as z-normalized
Euclidean distance (``d^2 = 2 w (1 - rho)``), the distance chosen in
plans/similar-pattern-analogs.md.

Budget constants (the fixed Judge allows 60 seconds for everything): the
search covers the latest ``LOOKBACK_BARS`` eligible window ends, and only
ends on every ``CANDIDATE_STRIDE``-th absolute bar, as the upstream Lorentzian
Classification scan does. Interactive Core search (``aq analogs``) uses the
full history at stride 1.

Determinism across panel prefixes: query windows are processed in fixed
blocks aligned to absolute bar positions, and each block multiplies a
zero-padded candidate band whose shape depends only on the constants, never
on the panel length. A query row therefore sees bit-identical similarities
whether or not later bars exist.

``VARIANT = "shuffled-history-placebo"`` keeps the same matches but replaces
each match's label with the label of a hash-chosen earlier bar
(``sigma(e) <= e``, so the label is still known at t). It breaks the
pattern-to-outcome link while keeping the label distribution causal.

Self-contained by design: Run source closures hash this file only.
"""

from __future__ import annotations

import numpy as np
import pandas as pd


VARIANT = "analog"  # "analog" or "shuffled-history-placebo"
WINDOW_BARS = 24
NEIGHBOURS = 10
MIN_MATCHES = 3  # warm-up floor: emit once this many analogs exist, up to NEIGHBOURS
LABEL_BARS = 24
LOOKBACK_BARS = 8760  # one year of hourly window ends
CANDIDATE_STRIDE = 4
BLOCK_ROWS = 256  # multiple of CANDIDATE_STRIDE

FACTOR_COMPONENTS = {
    "analog_forecast_mean": {
        "label": "Mean forward log return of 10 nearest analogs",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": (
            "The 24-bar path that followed the most similar earlier 24-bar "
            "close shapes predicts the next 24 bars."
        ),
    },
    "analog_forecast_median": {
        "label": "Median forward log return of 10 nearest analogs",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "A median analog outcome is robust to one extreme match.",
    },
    "analog_hit_rate": {
        "label": "Share of analogs that rose, minus one half",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Analog direction agreement predicts the forward sign.",
    },
    "analog_similarity": {
        "label": "Mean correlation of the 10 analogs with the current window",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": (
            "Closer analogs mark recurring shapes; similarity itself is a "
            "diagnostic, not a directional claim."
        ),
    },
}


def _znormalize(close: np.ndarray, window: int) -> tuple[np.ndarray, np.ndarray]:
    views = np.ascontiguousarray(
        np.lib.stride_tricks.sliding_window_view(close, window)
    )
    finite = np.isfinite(views).all(axis=1)
    centered = views - views.mean(axis=1, keepdims=True)
    std = np.sqrt(np.mean(centered**2, axis=1))
    usable = finite & np.isfinite(std) & (std > 0)
    safe = np.where(usable, std, 1.0)[:, None]
    return np.where(usable[:, None], centered / safe, 0.0), usable


def _placebo_index(ends: np.ndarray) -> np.ndarray:
    """Hash-chosen earlier bar sigma(e) in [0, e], prefix-stable (splitmix64)."""

    z = ends.astype(np.uint64) + np.uint64(0x9E3779B97F4A7C15)
    z = (z ^ (z >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
    z = (z ^ (z >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
    z = z ^ (z >> np.uint64(31))
    unit = (z >> np.uint64(11)).astype(np.float64) / float(1 << 53)
    return np.floor(unit * (ends + 1)).astype(np.int64)


def _band_geometry():
    """Candidate band of one query block, in strided candidate coordinates.

    Window q ends at bar q + WINDOW_BARS - 1 and is a candidate when
    q is a multiple of the stride. Row r of a block starting at window
    ``first`` may use candidate windows ``q - gap - LOOKBACK_BARS + 1 ..
    q - gap`` with ``q = first + r``.
    """

    stride, gap = CANDIDATE_STRIDE, max(WINDOW_BARS, LABEL_BARS)
    low = -((gap + LOOKBACK_BARS - 1) // stride)  # ceil((-gap - L + 1) / s)
    high = (BLOCK_ROWS - 1 - gap) // stride
    rows = np.arange(BLOCK_ROWS)
    row_low = -((gap + LOOKBACK_BARS - 1 - rows) // stride) - low
    row_high = (rows - gap) // stride - low
    columns = np.arange(high - low + 1)[None, :]
    band = (columns >= row_low[:, None]) & (columns <= row_high[:, None])
    return low, high - low + 1, band


def analog_arrays(close: np.ndarray, variant: str = VARIANT) -> dict[str, np.ndarray]:
    """Per-bar analog statistics for one chronological close series."""

    close = np.asarray(close, dtype=float)
    bars = len(close)
    window, k, horizon = WINDOW_BARS, NEIGHBOURS, LABEL_BARS
    stride, gap = CANDIDATE_STRIDE, max(WINDOW_BARS, LABEL_BARS)
    out = {name: np.full(bars, np.nan) for name in FACTOR_COMPONENTS}
    if bars < window + gap + 1:
        return out
    with np.errstate(divide="ignore", invalid="ignore"):
        log_close = np.log(close)
    labels = np.full(bars, np.nan)
    labels[: bars - horizon] = log_close[horizon:] - log_close[: bars - horizon]
    if variant == "shuffled-history-placebo":
        labels = labels[_placebo_index(np.arange(bars))]
    elif variant != "analog":
        raise ValueError(f"Unknown VARIANT {variant!r}")
    label_by_window = labels[window - 1 :]

    z, usable = _znormalize(close, window)
    count = len(z)
    blocks = -(-count // BLOCK_ROWS)
    queries = np.zeros((blocks * BLOCK_ROWS, window), dtype=np.float32)
    queries[:count] = z
    low, width, band = _band_geometry()
    outside = ~band
    pad = -low
    strided = z[::stride]
    candidates = np.zeros(
        (pad + blocks * BLOCK_ROWS // stride + width, window), dtype=np.float32
    )
    candidates[pad : pad + len(strided)] = strided
    candidate_ok = np.zeros(len(candidates), dtype=bool)
    candidate_ok[pad : pad + len(strided)] = usable[::stride]
    shortlist = min(width, k * (2 * ((window - 1) // stride) + 1))
    rows = np.arange(BLOCK_ROWS)

    for block in range(blocks):
        first = block * BLOCK_ROWS
        base = first // stride + low + pad
        similarity = (
            queries[first : first + BLOCK_ROWS] @ candidates[base : base + width].T
        )
        similarity[outside] = -np.inf
        similarity[:, ~candidate_ok[base : base + width]] = -np.inf
        top = np.sort(
            np.argpartition(-similarity, shortlist - 1, axis=1)[:, :shortlist], axis=1
        )
        values = np.take_along_axis(similarity, top, axis=1)
        order = np.argsort(-values, axis=1, kind="stable")
        top = np.take_along_axis(top, order, axis=1)
        values = np.take_along_axis(values, order, axis=1)
        ends = (top + (first // stride + low)) * stride  # candidate window index

        picks = np.full((BLOCK_ROWS, k), -(10**9), dtype=np.int64)
        picked_values = np.full((BLOCK_ROWS, k), np.nan)
        filled = np.zeros(BLOCK_ROWS, dtype=np.int64)
        for rank in range(shortlist):
            open_rows = np.isfinite(values[:, rank]) & (filled < k)
            if not open_rows.any():
                break
            candidate = ends[:, rank]
            ok = open_rows & (np.abs(picks - candidate[:, None]) >= window).all(axis=1)
            picks[rows[ok], filled[ok]] = candidate[ok]
            picked_values[rows[ok], filled[ok]] = values[ok, rank]
            filled[ok] += 1

        ready = (filled >= MIN_MATCHES) & usable_rows(usable, first, count)
        if not ready.any():
            continue
        taken = np.arange(k)[None, :] < filled[ready][:, None]
        chosen = np.where(
            taken, label_by_window[np.where(taken, picks[ready], 0)], np.nan
        )
        bar = first + rows[ready] + window - 1
        out["analog_forecast_mean"][bar] = np.nanmean(chosen, axis=1)
        out["analog_forecast_median"][bar] = np.nanmedian(chosen, axis=1)
        out["analog_hit_rate"][bar] = (
            np.nansum(chosen > 0, axis=1) / filled[ready] - 0.5
        )
        out["analog_similarity"][bar] = (
            np.nanmean(picked_values[ready], axis=1) / window
        )
    return out


def usable_rows(usable: np.ndarray, first: int, count: int) -> np.ndarray:
    rows = np.zeros(BLOCK_ROWS, dtype=bool)
    stop = min(count, first + BLOCK_ROWS)
    rows[: stop - first] = usable[first:stop]
    return rows


def compute_factor_components(panel: pd.DataFrame) -> pd.DataFrame:
    """Per-asset analog statistics aligned to the panel index."""

    frame = pd.DataFrame(
        index=panel.index, columns=list(FACTOR_COMPONENTS), dtype=float
    )
    for _asset, rows in panel.groupby("asset", sort=False):
        arrays = analog_arrays(rows["close"].to_numpy(dtype=float))
        for name, values in arrays.items():
            frame.loc[rows.index, name] = values
    return frame


def compute_factor(panel: pd.DataFrame) -> pd.Series:
    """Analog forecast: mean forward log return of the nearest earlier shapes."""

    values = pd.Series(np.nan, index=panel.index, dtype=float)
    for _asset, rows in panel.groupby("asset", sort=False):
        values.loc[rows.index] = analog_arrays(rows["close"].to_numpy(dtype=float))[
            "analog_forecast_mean"
        ]
    return values.rename("analog_forecast")
