# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
#
# Python port of the Pine Script v5 indicator "WaveTrend 3D" and of the
# gaussian kernel of the Pine library "KernelFunctions" v2, both
# (c) jdehorty and published under MPL-2.0 on TradingView. Attribution and
# source hashes: THIRD_PARTY_NOTICES.md and plans/wavetrend-3d-factor.md.
"""Causal WaveTrend 3D oscillator factor for the OHLCV Factor Lab.

The module is one self-contained file because an ``ohlcv-factor-lab`` Study
hashes exactly ``factors/candidate.py`` as its editable source: copy this file
there unchanged and select a research variant with ``VARIANT``.

Upstream semantics kept on purpose (defaults of the published indicator):

* ``derivative = close - close[2]`` divided by its 50-bar quadratic mean.
  ``math.sum`` is missing until 50 values exist and while any of them is
  missing; ``nz()`` turns that into a zero quadratic mean, and division by
  zero is missing, so the first finite value is at bar 51;
* ``tanh(x) = -1 + 2 / (1 + exp(-2x))``;
* the dual-pole filter ``f = d*s + g*nz(f[1]) + b*nz(f[2])`` on the two-bar
  average ``s``, with lookback ``smoothing * 20``; it restarts from zero state
  after a missing input;
* fast/normal/slow length factors 0.75/1.0/1.75 and smoothing factors
  0.45/1.0/2.5; the slow oscillator is the emphasised series;
* ``KernelFunctions.gaussian`` iterates ``i = 0 .. 1 + startAtBar`` because
  ``array.size(array.from(src))`` is always 1, so ``gaussian(x, 6, 6)``
  averages 8 bars and ``gaussian(x, 3, 2)`` 4 bars (endpoint, causal);
* crossover/valuewhen/barssince follow Pine: ``a > b and a[1] <= b[1]``,
  occurrence 1 is the second most recent event counting the current bar, and
  ``barssince`` is missing until the condition was ever true.

Not ported, because it repaints or is display only: the higher-timeframe
``timeframe`` input, the ``offset=-1`` drawing of signal markers (signals are
stamped on the bar that computes them), mirror mode, the separation offset,
EMA/CoG pre-smoothing (off by default), colours, and gradients.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd


VARIANT = "wt3d-normal"
VARIANTS = (
    "wt3d-normal",
    "momentum-sign-4",
    "rsi-threshold",
)

OSCILLATOR_LOOKBACK = 20
QUADRATIC_MEAN_LENGTH = 50
FAST_LENGTH = 0.75
FAST_SMOOTHING = 0.45
NORMAL_LENGTH = 1.0
NORMAL_SMOOTHING = 1.0
SLOW_LENGTH = 1.75
SLOW_SMOOTHING = 2.5
DIVERGENCE_DISTANCE = 30
TRIGGER_WAVE_PERCENT = 40
OVERBOUGHT_PRIMARY = 0.5
OVERBOUGHT_SECONDARY = 0.75
OVERSOLD_PRIMARY = -0.5
OVERSOLD_SECONDARY = -0.75
KERNEL_TREND = (6, 6)
KERNEL_SIGNAL = (3, 2)
MOMENTUM_BARS = 4
RSI_PERIOD = 14
RSI_LOWER = 30.0
RSI_UPPER = 70.0


def _component(label: str, hypothesis: str) -> dict[str, object]:
    return {
        "label": label,
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": hypothesis,
    }


FACTOR_COMPONENTS = {
    "wt3d_fast": _component(
        "WT3D fast oscillator",
        "Fast normalized price momentum persists over the next bars.",
    ),
    "wt3d_normal": _component(
        "WT3D normal oscillator",
        "Normal-speed normalized price momentum persists over the next bars.",
    ),
    "wt3d_slow": _component(
        "WT3D slow oscillator",
        "Slow normalized price momentum persists over the next bars.",
    ),
    "wt3d_kernel_trend": _component(
        "Gaussian kernel (8 bars) of the slow oscillator",
        "The smoothed slow oscillator carries the persistent trend component.",
    ),
    "wt3d_kernel_signal": _component(
        "Gaussian kernel (4 bars) of the slow oscillator",
        "The tightly smoothed slow oscillator tracks short trend changes.",
    ),
    "wt3d_kernel_gap": _component(
        "Kernel trend minus slow oscillator",
        "A kernel above the slow line (upstream bullish kernel trend) precedes "
        "a rebound.",
    ),
    "wt3d_zone": _component(
        "Normal oscillator overbought/oversold zone",
        "Oversold readings (below -0.5/-0.75) revert upward and overbought "
        "readings (above 0.5/0.75) revert downward.",
    ),
    "wt3d_cross": _component(
        "Fast/normal crossover",
        "A fast-over-normal cross below zero is bullish; a cross under above "
        "zero is bearish.",
    ),
    "wt3d_trigger_wave": _component(
        "Divergence trigger wave",
        "A smaller repeat cross within 30 bars, confirmed by the kernel trend, "
        "marks a reversal.",
    ),
    "wt3d_slow_median_cross": _component(
        "Slow oscillator zero cross",
        "The slow oscillator crossing zero starts a move in that direction.",
    ),
    "wt3d_normal_median_cross": _component(
        "Normal oscillator zero cross",
        "The normal oscillator crossing zero starts a move in that direction.",
    ),
    "wt3d_fast_median_cross": _component(
        "Fast oscillator zero cross",
        "The fast oscillator crossing zero starts a move in that direction.",
    ),
}


def _lag(values: np.ndarray, bars: int) -> np.ndarray:
    out = np.full(values.shape, np.nan)
    if bars < len(values):
        out[bars:] = values[: len(values) - bars]
    return out


def normalize_derivative(src: np.ndarray, length: int) -> np.ndarray:
    """Derivative over two bars divided by its quadratic mean (Pine na rules)."""

    derivative = src - _lag(src, 2)
    window_sum = (
        pd.Series(derivative * derivative)
        .rolling(length, min_periods=length)
        .sum()
        .to_numpy(dtype=float)
    )
    quadratic_mean = np.sqrt(np.nan_to_num(window_sum / length, nan=0.0))
    out = np.full(src.shape, np.nan)
    usable = quadratic_mean != 0.0
    out[usable] = derivative[usable] / quadratic_mean[usable]
    return out


def pine_tanh(values: np.ndarray) -> np.ndarray:
    return -1.0 + 2.0 / (1.0 + np.exp(-2.0 * values))


def dual_pole_filter(src: np.ndarray, lookback: float) -> np.ndarray:
    """Ehlers two-pole smoother with Pine ``nz`` history semantics."""

    omega = -99.0 * math.pi / (70.0 * lookback)
    alpha = math.exp(omega)
    beta = -(alpha**2)
    gamma = math.cos(omega) * 2.0 * alpha
    delta = 1.0 - gamma - beta
    previous = _lag(src, 1)
    sliding = 0.5 * (src + np.where(np.isnan(previous), src, previous))
    out = np.full(src.shape, np.nan)
    last = 0.0
    before_last = 0.0
    for index, value in enumerate(sliding):
        if np.isnan(value):
            current = math.nan
        else:
            current = delta * value + gamma * last + beta * before_last
        out[index] = current
        before_last = last
        last = 0.0 if math.isnan(current) else current
    return out


def oscillator(src: np.ndarray, smoothing: float) -> np.ndarray:
    return dual_pole_filter(
        pine_tanh(normalize_derivative(src, QUADRATIC_MEAN_LENGTH)),
        smoothing * OSCILLATOR_LOOKBACK,
    )


def gaussian_kernel(src: np.ndarray, lookback: int, start_at_bar: int) -> np.ndarray:
    """Endpoint Gaussian estimate over ``2 + start_at_bar`` bars."""

    weighted = np.zeros(src.shape)
    total_weight = 0.0
    for offset in range(0, 2 + start_at_bar):
        weight = math.exp(-(offset**2) / (2.0 * lookback**2))
        weighted = weighted + _lag(src, offset) * weight
        total_weight += weight
    return weighted / total_weight


def _crossover(left: np.ndarray, right: np.ndarray) -> np.ndarray:
    with np.errstate(invalid="ignore"):
        return (left > right) & (_lag(left, 1) <= _lag(right, 1))


def _crossunder(left: np.ndarray, right: np.ndarray) -> np.ndarray:
    with np.errstate(invalid="ignore"):
        return (left < right) & (_lag(left, 1) >= _lag(right, 1))


def _value_when_previous(condition: np.ndarray, source: np.ndarray) -> np.ndarray:
    """``ta.valuewhen(condition, source, 1)``."""

    out = np.full(source.shape, np.nan)
    occurrences = np.flatnonzero(condition)
    counts = np.cumsum(condition)
    eligible = counts >= 2
    out[eligible] = source[occurrences[counts[eligible] - 2]]
    return out


def _bars_since(condition: np.ndarray) -> np.ndarray:
    positions = np.arange(len(condition), dtype=float)
    last_true = np.where(condition, positions, np.nan)
    last_true = pd.Series(last_true).ffill().to_numpy(dtype=float)
    return positions - last_true


def _signed(bullish: np.ndarray, bearish: np.ndarray, known: np.ndarray) -> np.ndarray:
    value = np.where(bullish, 1.0, np.where(bearish, -1.0, 0.0))
    return np.where(known, value, np.nan)


def wavetrend_3d(close: np.ndarray) -> dict[str, np.ndarray]:
    """All WT3D series for one asset's chronological closes."""

    src = np.asarray(close, dtype=float)
    fast = FAST_LENGTH * oscillator(src, FAST_SMOOTHING)
    normal = NORMAL_LENGTH * oscillator(src, NORMAL_SMOOTHING)
    slow = SLOW_LENGTH * oscillator(src, SLOW_SMOOTHING)

    bearish_cross = _crossunder(fast, normal) & (normal > 0)
    bullish_cross = _crossover(fast, normal) & (normal < 0)
    factor = TRIGGER_WAVE_PERCENT / 100
    with np.errstate(invalid="ignore"):
        smaller_bearish = bearish_cross & (
            normal < _value_when_previous(bearish_cross, normal) * factor
        )
        smaller_bullish = bullish_cross & (
            normal > _value_when_previous(bullish_cross, normal) * factor
        )
        bearish_zone = (
            _bars_since(np.concatenate(([False], bearish_cross[:-1])))
            < DIVERGENCE_DISTANCE
        )
        bullish_zone = (
            _bars_since(np.concatenate(([False], bullish_cross[:-1])))
            < DIVERGENCE_DISTANCE
        )
        kernel_trend = gaussian_kernel(slow, *KERNEL_TREND)
        kernel_signal = gaussian_kernel(slow, *KERNEL_SIGNAL)
        bearish_trigger = smaller_bearish & bearish_zone & (kernel_trend < slow)
        bullish_trigger = smaller_bullish & bullish_zone & (kernel_trend > slow)
        zone = np.select(
            [
                normal < OVERSOLD_SECONDARY,
                normal < OVERSOLD_PRIMARY,
                normal > OVERBOUGHT_SECONDARY,
                normal > OVERBOUGHT_PRIMARY,
            ],
            [2.0, 1.0, -2.0, -1.0],
            default=0.0,
        )
    zero = np.zeros(src.shape)
    known = ~np.isnan(fast) & ~np.isnan(normal) & ~np.isnan(slow)
    return {
        "wt3d_fast": fast,
        "wt3d_normal": normal,
        "wt3d_slow": slow,
        "wt3d_kernel_trend": kernel_trend,
        "wt3d_kernel_signal": kernel_signal,
        "wt3d_kernel_gap": kernel_trend - slow,
        "wt3d_zone": np.where(np.isnan(normal), np.nan, zone),
        "wt3d_cross": _signed(bullish_cross, bearish_cross, known),
        "wt3d_trigger_wave": _signed(bullish_trigger, bearish_trigger, known),
        "wt3d_slow_median_cross": _signed(
            _crossover(slow, zero), _crossunder(slow, zero), known
        ),
        "wt3d_normal_median_cross": _signed(
            _crossover(normal, zero), _crossunder(normal, zero), known
        ),
        "wt3d_fast_median_cross": _signed(
            _crossover(fast, zero), _crossunder(fast, zero), known
        ),
    }


def _rma(values: np.ndarray, period: int) -> np.ndarray:
    """Wilder average seeded by the first full simple mean."""

    out = np.full(values.shape, np.nan)
    finite = np.flatnonzero(~np.isnan(values))
    if len(finite) < period:
        return out
    start = finite[0]
    seed_end = start + period
    if np.isnan(values[start:seed_end]).any():
        return out
    out[seed_end - 1] = values[start:seed_end].mean()
    for index in range(seed_end, len(values)):
        out[index] = (out[index - 1] * (period - 1) + values[index]) / period
    return out


def rsi(close: np.ndarray, period: int) -> np.ndarray:
    change = close - _lag(close, 1)
    gain = np.where(change > 0, change, 0.0)
    loss = np.where(change < 0, -change, 0.0)
    gain[np.isnan(change)] = np.nan
    loss[np.isnan(change)] = np.nan
    gain_average = _rma(gain, period)
    loss_average = _rma(loss, period)
    out = np.full(close.shape, np.nan)
    known = ~np.isnan(gain_average) & ~np.isnan(loss_average)
    flat = known & (loss_average == 0)
    out[flat] = 100.0
    rest = known & ~flat
    out[rest] = 100.0 - 100.0 / (1.0 + gain_average[rest] / loss_average[rest])
    return out


def _variant_score(variant: str, close: np.ndarray) -> np.ndarray:
    if variant == "wt3d-normal":
        return wavetrend_3d(close)["wt3d_normal"]
    if variant == "momentum-sign-4":
        return np.sign(close - _lag(close, MOMENTUM_BARS))
    if variant == "rsi-threshold":
        strength = rsi(close, RSI_PERIOD)
        value = np.where(
            strength < RSI_LOWER, 1.0, np.where(strength > RSI_UPPER, -1.0, 0.0)
        )
        return np.where(np.isnan(strength), np.nan, value)
    raise ValueError(f"VARIANT must be one of {', '.join(VARIANTS)}")


def _per_asset_close(panel: pd.DataFrame):
    for _asset, rows in panel.groupby("asset", sort=False):
        yield rows.index, rows["close"].to_numpy(dtype=float)


def compute_factor_components(panel: pd.DataFrame) -> pd.DataFrame:
    """Declared causal WT3D series, computed independently per asset."""

    result = pd.DataFrame(
        np.nan,
        index=panel.index,
        columns=list(FACTOR_COMPONENTS),
        dtype=float,
    )
    for index, close in _per_asset_close(panel):
        series = wavetrend_3d(close)
        for name in FACTOR_COMPONENTS:
            result.loc[index, name] = series[name]
    return result


def compute_factor(panel: pd.DataFrame) -> pd.Series:
    """Return the selected causal per-asset score (higher means more bullish)."""

    if VARIANT not in VARIANTS:
        raise ValueError(f"VARIANT must be one of {', '.join(VARIANTS)}")
    values = pd.Series(np.nan, index=panel.index, dtype=float)
    for index, close in _per_asset_close(panel):
        values.loc[index] = _variant_score(VARIANT, close)
    return values.rename(VARIANT.replace("-", "_"))
