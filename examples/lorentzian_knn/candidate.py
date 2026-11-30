"""Causal Lorentzian-distance KNN direction factor for the OHLCV Factor Lab.

Independent pandas/NumPy port of the Lorentzian Classification indicator
(jdehorty, Pine Script; AI Edge MIT-licensed Python port in
``artificial-intelligence-edge/lorentzian-classification``). Attribution and
the exact upstream revision are recorded in ``THIRD_PARTY_NOTICES.md``.

The module is one self-contained file because an ``ohlcv-factor-lab`` Study
hashes exactly ``factors/candidate.py`` as its editable source: copy this file
there unchanged and select a research variant with ``VARIANT``.

Upstream semantics kept on purpose (verified against the Pine and Python
sources, see ``plans/lorentzian-knn-temporal-factor.md``):

* five normalised features RSI(14), WaveTrend(10, 11), CCI(20), ADX(20),
  RSI(9), including the running (expanding) min/max normalisation;
* distance ``sum(log(1 + |x - y|))``;
* the approximate neighbour scan: chronological, skips every array index
  with ``index % 4 == 0``, accepts a bar when its distance is at least the
  running threshold, keeps a persistent queue of ``NEIGHBORS`` labels and
  lowers the threshold to the queue's 3/4 element on overflow;
* the training label ``src[4] < src[0] ? short : src[4] > src[0] ? long``:
  at bar ``j`` it compares ``close[j - 4]`` with ``close[j]`` and labels a
  rise ``-1``. It is known at ``j``;
* volatility and regime filters (upstream defaults on; ADX/EMA/SMA off) and
  the endpoint rational-quadratic Nadaraya-Watson kernel.

Causality fixes (the factor must pass the whole-panel prefix audit):

* upstream starts predictions at ``last_bar_index - maxBarsBack`` and scans
  absolute array indices ``0 .. maxBarsBack - 1``, so both depend on the
  length of the whole history. This port scans the most recent
  ``MAX_BARS_BACK`` bars ending at the decision bar and predicts on every
  bar. For histories no longer than ``MAX_BARS_BACK`` both rules coincide.
"""

from __future__ import annotations

import math
from collections import deque
from typing import Any, Iterator

import numpy as np
import pandas as pd


VARIANT = "lorentzian-vote"
VARIANTS = (
    "lorentzian-vote",
    "lorentzian-direction",
    "lorentzian-forward-label",
    "exact-knn-vote",
    "momentum-sign-4",
    "rsi-threshold",
    "random-feature-knn",
    "shuffle-label-placebo",
)

NEIGHBORS = 8
MAX_BARS_BACK = 2000
LABEL_HORIZON = 4
SCAN_STRIDE = 4
FEATURES = (
    ("RSI", 14, 1),
    ("WT", 10, 11),
    ("CCI", 20, 1),
    ("ADX", 20, 2),
    ("RSI", 9, 1),
)
REGIME_THRESHOLD = -0.1
KERNEL_LOOKBACK = 8
KERNEL_RELATIVE_WEIGHT = 8.0
KERNEL_REGRESSION_LEVEL = 25
KERNEL_LAG = 2
RSI_LOWER = 30.0
RSI_UPPER = 70.0
PLACEBO_SEED = 20261130


# --------------------------------------------------------------------------
# Indicator primitives. Loops mirror the upstream recursions operation by
# operation so the port is bit-for-bit comparable, not merely close.
# --------------------------------------------------------------------------


def _sma(src: np.ndarray, period: int) -> np.ndarray:
    out = np.full(src.shape, np.nan)
    values = src.tolist()
    for i in range(period - 1, len(values)):
        window = values[i - period + 1 : i + 1]
        if any(math.isnan(value) for value in window):
            continue
        out[i] = sum(window) / period
    return out


def _smoothed(src: np.ndarray, period: int, alpha: float) -> np.ndarray:
    values = src.tolist()
    out = [math.nan] * len(values)
    for i, value in enumerate(values):
        if math.isnan(value):
            continue
        if i > 0 and not math.isnan(out[i - 1]):
            out[i] = alpha * value + (1.0 - alpha) * out[i - 1]
            continue
        if i >= period - 1:
            window = values[i - period + 1 : i + 1]
            if not any(math.isnan(item) for item in window):
                out[i] = sum(window) / period
    return np.asarray(out, dtype=float)


def _ema(src: np.ndarray, period: int) -> np.ndarray:
    return _smoothed(src, period, 2.0 / (period + 1))


def _rma(src: np.ndarray, period: int) -> np.ndarray:
    return _smoothed(src, period, 1.0 / period)


def _wilder(src: np.ndarray, period: int) -> np.ndarray:
    values = src.tolist()
    out = [math.nan] * len(values)
    for i, value in enumerate(values):
        if i == 0 or math.isnan(out[i - 1]):
            out[i] = value
        else:
            out[i] = out[i - 1] - out[i - 1] / period + value
    return np.asarray(out, dtype=float)


def _normalize_running(src: np.ndarray) -> np.ndarray:
    out = np.full(src.shape, np.nan)
    low, high = 1e11, -1e11
    for i, value in enumerate(src.tolist()):
        if math.isnan(value):
            continue
        low = min(low, value)
        high = max(high, value)
        out[i] = 0.0 + (1.0 - 0.0) * (value - low) / max(high - low, 1e-9)
    return out


def _rescale_percent(src: np.ndarray) -> np.ndarray:
    return 0.0 + (1.0 - 0.0) * (src - 0.0) / max(100.0 - 0.0, 1e-9)


def rsi(close: np.ndarray, period: int) -> np.ndarray:
    """Wilder RSI in 0..100 with the upstream seed and zero-loss rule."""

    change = np.full(close.shape, np.nan)
    change[1:] = close[1:] - close[:-1]
    gain = np.where(np.isnan(change), np.nan, np.where(change > 0, change, 0.0))
    loss = np.where(np.isnan(change), np.nan, np.where(change < 0, -change, 0.0))
    gain_rma = _rma(gain, period)
    loss_rma = _rma(loss, period)
    out = np.full(close.shape, np.nan)
    finite = ~np.isnan(gain_rma) & ~np.isnan(loss_rma)
    zero = finite & (loss_rma == 0)
    out[zero] = 100.0
    rest = finite & ~zero
    ratio = gain_rma[rest] / loss_rma[rest]
    out[rest] = 100.0 - 100.0 / (1.0 + ratio)
    return out


def _cci(src: np.ndarray, period: int) -> np.ndarray:
    average = _sma(src, period)
    out = np.full(src.shape, np.nan)
    values = src.tolist()
    for i in np.flatnonzero(~np.isnan(average)).tolist():
        window = values[i - period + 1 : i + 1]
        mean = float(average[i])
        deviation = sum(abs(value - mean) for value in window) / period
        out[i] = (values[i] - mean) / (0.015 * deviation) if deviation != 0 else 0.0
    return out


def _wavetrend(hlc3: np.ndarray, n1: int, n2: int) -> np.ndarray:
    ema1 = _ema(hlc3, n1)
    deviation = np.where(np.isnan(ema1), np.nan, np.abs(hlc3 - ema1))
    ema2 = _ema(deviation, n1)
    ci = np.full(hlc3.shape, np.nan)
    finite = ~np.isnan(ema1) & ~np.isnan(ema2)
    nonzero = finite & (ema2 != 0)
    ci[finite & ~nonzero] = 0.0
    ci[nonzero] = (hlc3[nonzero] - ema1[nonzero]) / (0.015 * ema2[nonzero])
    wt1 = _ema(ci, n2)
    wt2 = _sma(wt1, 4)
    return _normalize_running(wt1 - wt2)


def _true_range(high: np.ndarray, low: np.ndarray, close: np.ndarray) -> np.ndarray:
    previous = np.concatenate(([0.0], close[:-1]))
    return np.maximum(
        np.maximum(high - low, np.abs(high - previous)),
        np.abs(low - previous),
    )


def _adx(
    high: np.ndarray, low: np.ndarray, close: np.ndarray, period: int
) -> np.ndarray:
    """Normalised ADX (0..1); upstream seeds previous OHLC with zero."""

    previous_high = np.concatenate(([0.0], high[:-1]))
    previous_low = np.concatenate(([0.0], low[:-1]))
    up = high - previous_high
    down = previous_low - low
    plus = np.where((up > down) & (up > 0), up, 0.0)
    minus = np.where((down > up) & (down > 0), down, 0.0)
    tr = _wilder(_true_range(high, low, close), period)
    plus_smooth = _wilder(plus, period)
    minus_smooth = _wilder(minus, period)
    with np.errstate(divide="ignore", invalid="ignore"):
        di_plus = np.where(tr != 0, plus_smooth / tr * 100, 0.0)
        di_minus = np.where(tr != 0, minus_smooth / tr * 100, 0.0)
        total = di_plus + di_minus
        dx = np.where(
            total != 0,
            np.abs(di_plus - di_minus) / np.where(total != 0, total, 1.0) * 100,
            0.0,
        )
    return _rescale_percent(_rma(dx, period))


def feature_matrix(
    high: np.ndarray,
    low: np.ndarray,
    close: np.ndarray,
    specs: tuple[tuple[str, int, int], ...] = FEATURES,
) -> np.ndarray:
    """Return the ``(bars, features)`` matrix of upstream-normalised features."""

    hlc3 = (high + low + close) / 3.0
    columns = []
    for kind, first, second in specs:
        if kind == "RSI":
            columns.append(_rescale_percent(_ema(rsi(close, first), second)))
        elif kind == "WT":
            columns.append(_wavetrend(hlc3, first, second))
        elif kind == "CCI":
            columns.append(_normalize_running(_ema(_cci(close, first), second)))
        elif kind == "ADX":
            columns.append(_adx(high, low, close, first))
        else:
            raise ValueError(f"unsupported feature {kind}")
    return np.column_stack(columns)


def volatility_filter(
    high: np.ndarray, low: np.ndarray, close: np.ndarray
) -> np.ndarray:
    tr = _true_range(high, low, close)
    recent = _rma(tr, 1)
    historical = _rma(tr, 10)
    known = ~np.isnan(recent) & ~np.isnan(historical)
    return np.where(known, recent > historical, True)


def regime_filter(
    ohlc4: np.ndarray,
    high: np.ndarray,
    low: np.ndarray,
    threshold: float = REGIME_THRESHOLD,
) -> np.ndarray:
    """Kalman-like slope regime filter with upstream's 200-bar EMA seed."""

    n = len(ohlc4)
    passed = np.ones(n, dtype=bool)
    if n == 0:
        return passed
    source, highs, lows = ohlc4.tolist(), high.tolist(), low.tolist()
    value1 = 0.0
    value2 = highs[0] - lows[0]
    klmf = source[0]
    average = 0.0
    alpha_ema = 2.0 / 201.0
    for i in range(1, n):
        value1 = 0.2 * (source[i] - source[i - 1]) + 0.8 * value1
        value2 = 0.1 * (highs[i] - lows[i]) + 0.8 * value2
        omega = abs(value1 / value2) if value2 != 0 else 0.0
        alpha = (-(omega**2) + math.sqrt(omega**4 + 16.0 * omega**2)) / 8.0
        previous = klmf
        klmf = alpha * source[i] + (1.0 - alpha) * previous
        slope = abs(klmf - previous)
        if average == 0 and i < 200:
            average = slope
        else:
            average = alpha_ema * slope + (1.0 - alpha_ema) * average
        if average != 0:
            passed[i] = (slope - average) / average >= threshold
    return passed


def _kernel(src: np.ndarray, weights: list[float]) -> np.ndarray:
    current = np.zeros(src.shape)
    cumulative = np.zeros(src.shape)
    for lag, weight in enumerate(weights):
        current[lag:] += src[: len(src) - lag] * weight
        cumulative[lag:] += weight
    return current / cumulative


def rational_quadratic_kernel(
    src: np.ndarray,
    lookback: int = KERNEL_LOOKBACK,
    relative_weight: float = KERNEL_RELATIVE_WEIGHT,
    start_at_bar: int = KERNEL_REGRESSION_LEVEL,
) -> np.ndarray:
    """Endpoint (non-repainting) Nadaraya-Watson estimate at every bar."""

    denominator = max(float(lookback**2) * 2.0 * relative_weight, 1e-10)
    weights = [
        (1.0 + (lag**2 / denominator)) ** (-relative_weight)
        for lag in range(start_at_bar + 2)
    ]
    return _kernel(src, weights)


def gaussian_kernel(
    src: np.ndarray,
    lookback: int = KERNEL_LOOKBACK - KERNEL_LAG,
    start_at_bar: int = KERNEL_REGRESSION_LEVEL,
) -> np.ndarray:
    denominator = max(2.0 * float(lookback**2), 1e-10)
    weights = [math.exp(-(lag**2) / denominator) for lag in range(start_at_bar + 2)]
    return _kernel(src, weights)


# --------------------------------------------------------------------------
# Labels and neighbour search.
# --------------------------------------------------------------------------


def upstream_labels(close: np.ndarray, *, future_shift: int = 0) -> np.ndarray:
    """Pine ``src[4] < src[0] ? -1 : src[4] > src[0] ? 1 : 0`` at each bar.

    ``future_shift`` exists only for the label-leak canary: a positive value
    makes the label at ``j`` compare ``close[j - 4 + s]`` with
    ``close[j + s]``, which is not known at ``j``.
    """

    n = len(close)
    labels = np.zeros(n)
    end = np.arange(n) + future_shift
    start = end - LABEL_HORIZON
    valid = (start >= 0) & (end < n)
    labels[end >= n] = np.nan
    earlier = close[start[valid]]
    later = close[end[valid]]
    labels[valid] = np.where(earlier < later, -1.0, np.where(earlier > later, 1.0, 0.0))
    return labels


def forward_labels(close: np.ndarray) -> np.ndarray:
    """``sign(close[j + 4] - close[j])``; unknown (NaN) for the last 4 bars."""

    labels = np.full(len(close), np.nan)
    later = close[LABEL_HORIZON:]
    earlier = close[:-LABEL_HORIZON]
    labels[:-LABEL_HORIZON] = np.sign(later - earlier)
    return labels


def _hash_unit(index: np.ndarray, salt: int) -> np.ndarray:
    """Deterministic splitmix64 hash of a bar index mapped to [0, 1)."""

    with np.errstate(over="ignore"):
        value = index.astype(np.uint64) + np.uint64(salt)
        value = value * np.uint64(0x9E3779B97F4A7C15)
        value ^= value >> np.uint64(30)
        value *= np.uint64(0xBF58476D1CE4E5B9)
        value ^= value >> np.uint64(27)
        value *= np.uint64(0x94D049BB133111EB)
        value ^= value >> np.uint64(31)
    return (value >> np.uint64(11)).astype(float) / float(1 << 53)


def causal_shuffle(labels: np.ndarray, seed: int = PLACEBO_SEED) -> np.ndarray:
    """Replace label ``j`` by the label of a hashed earlier bar in ``[0, j]``."""

    index = np.arange(len(labels))
    source = np.floor(_hash_unit(index, seed) * (index + 1)).astype(int)
    return labels[source]


def random_features(bars: int, columns: int, seed: int = PLACEBO_SEED) -> np.ndarray:
    index = np.arange(bars)
    return np.column_stack(
        [_hash_unit(index, seed + 7919 * (column + 1)) for column in range(columns)]
    )


def _windows(
    bars: int,
    max_bars_back: int,
    label_delay: int,
    upstream_window: bool,
) -> Iterator[slice | None]:
    """Candidate bars scanned at each decision bar, as a slice in scan order.

    The causal window is the latest ``max_bars_back`` bars whose labels are
    known at ``t``. ``upstream_window`` reproduces upstream exactly, including
    its dependence on the final bar index; it exists for parity tests only and
    yields ``None`` where upstream makes no prediction.
    """

    if not upstream_window:
        for t in range(bars):
            high = t - label_delay
            low = max(0, high - max_bars_back + 1)
            yield slice(low, high + 1) if high >= 0 else slice(0, 0)
        return
    last = bars - 1
    first_prediction = last - max_bars_back if last >= max_bars_back else 0
    for t in range(bars):
        if t < first_prediction:
            yield None
            continue
        size_loop = min(max_bars_back - 1, t)
        if first_prediction <= size_loop:
            yield slice(first_prediction, size_loop + 1)
        else:
            yield slice(first_prediction, size_loop - 1 if size_loop > 0 else None, -1)


class _Candidates:
    """Eligible bars packed contiguously so a window is a slice, not a gather.

    Distances are computed only for eligible bars, in a reused buffer, with
    the same per-feature operations and summation order as upstream.
    """

    def __init__(self, features: np.ndarray, labels: np.ndarray, eligible: np.ndarray):
        self.index = np.flatnonzero(eligible)
        self.features = np.ascontiguousarray(features[self.index])
        self.labels = labels[self.index]
        self.buffer = np.empty_like(self.features)

    def window(self, window: slice) -> tuple[int, int, bool]:
        """Packed bounds and scan direction for one window of bar indices."""

        if window.step == -1:
            low = 0 if window.stop is None else window.stop + 1
            high = window.start + 1
        else:
            low, high = window.start, window.stop
        first = int(np.searchsorted(self.index, low))
        last = int(np.searchsorted(self.index, high))
        return first, last, window.step == -1

    def distances(self, current: np.ndarray, first: int, last: int) -> np.ndarray:
        scratch = self.buffer[: last - first]
        np.subtract(self.features[first:last], current, out=scratch)
        np.abs(scratch, out=scratch)
        np.add(scratch, 1.0, out=scratch)
        np.log(scratch, out=scratch)
        return scratch.sum(axis=1)


def _distances(features: np.ndarray, t: int, window: slice) -> np.ndarray:
    """Lorentzian distances from bar ``t`` to every bar of ``window``."""

    return np.log(1.0 + np.abs(features[window] - features[t])).sum(axis=1)


def _eligible(features: np.ndarray, labels: np.ndarray) -> np.ndarray:
    return ~np.isnan(features).any(axis=1) & ~np.isnan(labels)


def approximate_votes(
    features: np.ndarray,
    labels: np.ndarray,
    *,
    neighbors: int = NEIGHBORS,
    max_bars_back: int = MAX_BARS_BACK,
    label_delay: int = 0,
    upstream_window: bool = False,
) -> tuple[np.ndarray, np.ndarray]:
    """Upstream approximate nearest-neighbour vote and queue size per bar.

    ``label_delay`` is the number of bars after ``j`` at which label ``j``
    becomes known; candidates later than ``t - label_delay`` are never read.
    Upstream's threshold only rises within a scan, so the queue ends up holding
    comparatively distant bars, not the nearest ones.
    """

    bars = len(features)
    votes = np.zeros(bars)
    sizes = np.zeros(bars, dtype=int)
    pool = _Candidates(
        features,
        labels,
        _eligible(features, labels) & (np.arange(bars) % SCAN_STRIDE != 0),
    )
    ready = ~np.isnan(features).any(axis=1)
    queue_distance: deque[float] = deque()
    queue_label: deque[float] = deque()
    overflow_index = round(neighbors * 3.0 / 4.0)
    windows = _windows(bars, max_bars_back, label_delay, upstream_window)
    for t, window in enumerate(windows):
        if window is None:
            continue
        if ready[t]:
            first, last, descending = pool.window(window)
            candidates = pool.distances(features[t], first, last)
            candidate_labels = pool.labels[first:last]
            if descending:
                candidates, candidate_labels = candidates[::-1], candidate_labels[::-1]
            threshold = -1.0
            position = 0
            while position < candidates.size:
                hits = candidates[position:] >= threshold
                offset = int(hits.argmax())
                if not hits[offset]:
                    break
                position += offset
                threshold = float(candidates[position])
                queue_distance.append(threshold)
                queue_label.append(float(round(candidate_labels[position])))
                if len(queue_label) > neighbors:
                    threshold = queue_distance[overflow_index]
                    queue_distance.popleft()
                    queue_label.popleft()
                position += 1
        votes[t] = sum(queue_label)
        sizes[t] = len(queue_label)
    return votes, sizes


def exact_votes(
    features: np.ndarray,
    labels: np.ndarray,
    *,
    neighbors: int = NEIGHBORS,
    max_bars_back: int = MAX_BARS_BACK,
    label_delay: int = 0,
) -> np.ndarray:
    """Exact k-nearest Lorentzian vote over every eligible earlier bar.

    No stride, threshold, or persistent queue; the decision bar itself is
    excluded; equal distances prefer the more recent bar.
    """

    bars = len(features)
    votes = np.full(bars, np.nan)
    pool = _Candidates(features, labels, _eligible(features, labels))
    ready = ~np.isnan(features).any(axis=1)
    for t, window in enumerate(_windows(bars, max_bars_back, label_delay, False)):
        window = slice(window.start, min(window.stop, t))
        if not ready[t] or window.stop <= window.start:
            continue
        first, last, _ = pool.window(window)
        if last <= first:
            continue
        distance = pool.distances(features[t], first, last)[::-1]
        chosen = pool.labels[first:last][::-1]
        if distance.size > neighbors:
            kth = np.partition(distance, neighbors - 1)[neighbors - 1]
            closer = np.flatnonzero(distance < kth)
            tied = np.flatnonzero(distance == kth)[: neighbors - closer.size]
            chosen = chosen[np.concatenate((closer, tied))]
        votes[t] = float(chosen.sum())
    return votes


# --------------------------------------------------------------------------
# Per-asset model.
# --------------------------------------------------------------------------


def lorentzian_frame(
    open_: np.ndarray,
    high: np.ndarray,
    low: np.ndarray,
    close: np.ndarray,
    *,
    label_mode: str = "upstream",
    search: str = "approximate",
    upstream_window: bool = False,
    label_shift: int = 0,
    feature_source: str = "lorentzian",
    placebo: bool = False,
) -> dict[str, np.ndarray]:
    """Compute every Lorentzian Classification series for one asset."""

    open_, high, low, close = (
        np.asarray(values, dtype=float) for values in (open_, high, low, close)
    )
    features = feature_matrix(high, low, close)
    if feature_source == "random":
        mask = np.isnan(features).any(axis=1)
        features = random_features(len(close), features.shape[1])
        features[mask] = np.nan
    if label_mode == "upstream":
        labels = upstream_labels(close, future_shift=label_shift)
        delay = 0
    elif label_mode == "forward":
        labels = forward_labels(close)
        delay = LABEL_HORIZON - label_shift
    else:
        raise ValueError(f"unsupported label mode {label_mode}")
    if placebo:
        labels = causal_shuffle(labels)
    if search == "approximate":
        prediction, queue = approximate_votes(
            features,
            labels,
            label_delay=delay,
            upstream_window=upstream_window,
        )
    elif search == "exact":
        prediction = exact_votes(features, labels, label_delay=delay)
        queue = np.where(np.isnan(prediction), 0, NEIGHBORS)
    else:
        raise ValueError(f"unsupported search {search}")

    volatility = volatility_filter(high, low, close)
    regime = regime_filter((open_ + high + low + close) / 4.0, high, low)
    yhat1 = rational_quadratic_kernel(close)
    yhat2 = gaussian_kernel(close)

    bars = len(close)
    direction = np.zeros(bars)
    buy = np.zeros(bars, dtype=bool)
    sell = np.zeros(bars, dtype=bool)
    signal = 0.0
    for i in range(bars):
        previous = signal
        passed = bool(volatility[i] and regime[i])
        if prediction[i] > 0 and passed:
            signal = 1.0
        elif prediction[i] < 0 and passed:
            signal = -1.0
        direction[i] = signal
        changed = signal != previous
        bullish = i >= 2 and yhat1[i - 1] < yhat1[i]
        bearish = i >= 2 and yhat1[i - 1] > yhat1[i]
        buy[i] = signal == 1.0 and changed and bullish
        sell[i] = signal == -1.0 and changed and bearish

    ready = ~np.isnan(features).any(axis=1) & (queue > 0)
    rate = np.full(bars, np.nan)
    rate[1:] = yhat1[1:] / yhat1[:-1] - 1.0
    return {
        "features": features,
        "prediction": prediction,
        "queue": queue.astype(float),
        "ready": ready,
        "volatility": volatility,
        "regime": regime,
        "yhat1": yhat1,
        "yhat2": yhat2,
        "kernel_rate": rate,
        "direction": direction,
        "buy": buy,
        "sell": sell,
    }


# --------------------------------------------------------------------------
# AutoQuant candidate API.
# --------------------------------------------------------------------------


_FEATURE_COMPONENTS = ("f1_rsi14", "f2_wavetrend", "f3_cci20", "f4_adx20", "f5_rsi9")

FACTOR_COMPONENTS: dict[str, dict[str, Any]] = {
    "f1_rsi14": {
        "label": "Normalised RSI(14)",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Lorentzian feature 1: 14-bar relative strength in 0..1.",
    },
    "f2_wavetrend": {
        "label": "Normalised WaveTrend(10, 11)",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Lorentzian feature 2: WaveTrend oscillator, expanding min/max scaled.",
    },
    "f3_cci20": {
        "label": "Normalised CCI(20)",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Lorentzian feature 3: 20-bar commodity channel index, expanding scaled.",
    },
    "f4_adx20": {
        "label": "Normalised ADX(20)",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Lorentzian feature 4: 20-bar trend strength in 0..1.",
    },
    "f5_rsi9": {
        "label": "Normalised RSI(9)",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Lorentzian feature 5: 9-bar relative strength in 0..1.",
    },
    "knn_vote": {
        "label": "Lorentzian neighbour vote / k",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Bars whose features resemble past 4-bar declines precede rises.",
    },
    "volatility_pass": {
        "label": "Volatility filter (ATR1 > ATR10)",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Votes matter more when one-bar range exceeds its 10-bar average.",
    },
    "regime_pass": {
        "label": "Regime filter (slope decline >= -0.1)",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Votes matter more when the filtered price slope is not fading.",
    },
    "kernel_rate": {
        "label": "Endpoint kernel one-bar rate",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "A rising causal rational-quadratic kernel estimate precedes rises.",
    },
    "direction_signal": {
        "label": "Filtered persistent direction",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Upstream's filtered long/short state predicts the next bars.",
    },
}


def _per_asset(panel: pd.DataFrame, compute) -> pd.DataFrame:
    parts = []
    for _asset, frame in panel.groupby("asset", sort=False):
        values = compute(
            frame["open"].to_numpy(dtype=float),
            frame["high"].to_numpy(dtype=float),
            frame["low"].to_numpy(dtype=float),
            frame["close"].to_numpy(dtype=float),
        )
        parts.append(pd.DataFrame(values, index=frame.index))
    return pd.concat(parts).reindex(panel.index)


def _component_values(open_, high, low, close) -> dict[str, np.ndarray]:
    model = lorentzian_frame(open_, high, low, close)
    ready = model["ready"]
    known = ~np.isnan(model["features"]).any(axis=1)
    values = {
        name: model["features"][:, column]
        for column, name in enumerate(_FEATURE_COMPONENTS)
    }
    values["knn_vote"] = np.where(ready, model["prediction"] / NEIGHBORS, np.nan)
    values["volatility_pass"] = model["volatility"].astype(float)
    values["regime_pass"] = model["regime"].astype(float)
    values["kernel_rate"] = model["kernel_rate"]
    values["direction_signal"] = np.where(known, model["direction"], np.nan)
    return values


def compute_factor_components(panel: pd.DataFrame) -> pd.DataFrame:
    """Declared causal Lorentzian sub-signals, computed per asset."""

    return _per_asset(panel, _component_values).loc[:, list(FACTOR_COMPONENTS)]


def _variant_score(variant: str):
    def score(open_, high, low, close) -> dict[str, np.ndarray]:
        if variant == "momentum-sign-4":
            value = np.full(len(close), np.nan)
            value[LABEL_HORIZON:] = np.sign(
                close[LABEL_HORIZON:] - close[:-LABEL_HORIZON]
            )
            return {"score": value}
        if variant == "rsi-threshold":
            strength = rsi(close, 14)
            value = np.where(
                strength < RSI_LOWER, 1.0, np.where(strength > RSI_UPPER, -1.0, 0.0)
            )
            return {"score": np.where(np.isnan(strength), np.nan, value)}
        options = {
            "lorentzian-vote": {},
            "lorentzian-direction": {},
            "lorentzian-forward-label": {"label_mode": "forward"},
            "exact-knn-vote": {"search": "exact"},
            "random-feature-knn": {"feature_source": "random"},
            "shuffle-label-placebo": {"placebo": True},
        }[variant]
        model = lorentzian_frame(open_, high, low, close, **options)
        if variant == "lorentzian-direction":
            known = ~np.isnan(model["features"]).any(axis=1)
            return {"score": np.where(known, model["direction"], np.nan)}
        return {
            "score": np.where(model["ready"], model["prediction"] / NEIGHBORS, np.nan)
        }

    return score


def compute_factor(panel: pd.DataFrame) -> pd.Series:
    """Return the selected causal per-asset score (higher means more bullish)."""

    if VARIANT not in VARIANTS:
        raise ValueError(f"VARIANT must be one of {', '.join(VARIANTS)}")
    scores = _per_asset(panel, _variant_score(VARIANT))["score"]
    return scores.astype(float).rename(VARIANT.replace("-", "_"))
