# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
#
# Bar-by-bar transcription of the Pine Script v5 indicator "WaveTrend 3D" and
# of KernelFunctions v2 ``gaussian``, both (c) jdehorty, MPL-2.0. See
# THIRD_PARTY_NOTICES.md.
"""Independent bar-by-bar Pine reference for the WaveTrend 3D candidate.

It walks the bars one at a time the way the Pine runtime does: every call site
keeps its own history, ``None`` is Pine ``na``, arithmetic with ``na`` is
``na``, comparisons with ``na`` are false, ``nz`` replaces ``na`` and division
by zero is ``na``. It uses only the standard library so that it shares no code
path with the vectorised candidate. Tests and the evaluation script use it as
the parity oracle; it is not a Factor candidate.
"""

from __future__ import annotations

import math
from typing import Optional

Na = Optional[float]


class Series:
    """History of one Pine series; ``at(k)`` is ``series[k]``."""

    def __init__(self) -> None:
        self.values: list[Na] = []

    def push(self, value: Na) -> Na:
        self.values.append(value)
        return value

    def at(self, offset: int) -> Na:
        index = len(self.values) - 1 - offset
        return self.values[index] if index >= 0 else None


def nz(value: Na, replacement: float = 0.0) -> float:
    return replacement if value is None else value


def add(left: Na, right: Na) -> Na:
    return None if left is None or right is None else left + right


def sub(left: Na, right: Na) -> Na:
    return None if left is None or right is None else left - right


def mul(left: Na, right: Na) -> Na:
    return None if left is None or right is None else left * right


def div(left: Na, right: Na) -> Na:
    if left is None or right is None or right == 0:
        return None
    return left / right


def gt(left: Na, right: Na) -> bool:
    return left is not None and right is not None and left > right


def lt(left: Na, right: Na) -> bool:
    return left is not None and right is not None and left < right


def le(left: Na, right: Na) -> bool:
    return left is not None and right is not None and left <= right


def ge(left: Na, right: Na) -> bool:
    return left is not None and right is not None and left >= right


class MathSum:
    """``math.sum(x, length)``: na until length values and if any is na."""

    def __init__(self, length: int) -> None:
        self.length = length
        self.history = Series()

    def step(self, value: Na) -> Na:
        self.history.push(value)
        if len(self.history.values) < self.length:
            return None
        total = 0.0
        for offset in range(self.length):
            item = self.history.at(offset)
            if item is None:
                return None
            total += item
        return total


class NormalizeDeriv:
    def __init__(self, quadratic_mean_length: int) -> None:
        self.length = quadratic_mean_length
        self.src = Series()
        self.squares = MathSum(quadratic_mean_length)

    def step(self, src: Na) -> Na:
        self.src.push(src)
        derivative = sub(self.src.at(0), self.src.at(2))
        squared = None if derivative is None else math.pow(derivative, 2)
        quadratic_mean = math.sqrt(
            nz(div(self.squares.step(squared), float(self.length)))
        )
        return div(derivative, quadratic_mean)


def pine_tanh(value: Na) -> Na:
    if value is None:
        return None
    return -1 + 2 / (1 + math.exp(-2 * value))


class DualPoleFilter:
    def __init__(self, lookback: float) -> None:
        omega = -99 * math.pi / (70 * lookback)
        alpha = math.exp(omega)
        self.beta = -math.pow(alpha, 2)
        self.gamma = math.cos(omega) * 2 * alpha
        self.delta = 1 - self.gamma - self.beta
        self.src = Series()
        self.filter = Series()

    def step(self, src: Na) -> Na:
        self.src.push(src)
        previous = self.src.at(1)
        sliding = mul(0.5, add(src, src if previous is None else previous))
        value = add(
            add(mul(self.delta, sliding), self.gamma * nz(self.filter.at(0))),
            self.beta * nz(self.filter.at(1)),
        )
        return self.filter.push(value)


class Oscillator:
    def __init__(self, smoothing_frequency: float, quadratic_mean_length: int) -> None:
        self.derivative = NormalizeDeriv(quadratic_mean_length)
        self.filter = DualPoleFilter(smoothing_frequency)

    def step(self, src: Na) -> Na:
        return self.filter.step(pine_tanh(self.derivative.step(src)))


class Gaussian:
    """``KernelFunctions.gaussian(src, lookback, startAtBar)`` (v2)."""

    def __init__(self, lookback: int, start_at_bar: int) -> None:
        self.lookback = lookback
        self.start_at_bar = start_at_bar
        self.src = Series()

    def step(self, src: Na) -> Na:
        self.src.push(src)
        current_weight: Na = 0.0
        cumulative_weight = 0.0
        size = 1  # array.size(array.from(_src))
        for i in range(0, size + self.start_at_bar + 1):
            y = self.src.at(i)
            w = math.exp(-math.pow(i, 2) / (2 * math.pow(self.lookback, 2)))
            current_weight = add(current_weight, mul(y, w))
            cumulative_weight += w
        return div(current_weight, cumulative_weight)


class Cross:
    """``ta.crossover`` (direction=+1) or ``ta.crossunder`` (direction=-1)."""

    def __init__(self, direction: int) -> None:
        self.direction = direction
        self.left = Series()
        self.right = Series()

    def step(self, left: Na, right: Na) -> bool:
        self.left.push(left)
        self.right.push(right)
        if self.direction > 0:
            return gt(left, right) and le(self.left.at(1), self.right.at(1))
        return lt(left, right) and ge(self.left.at(1), self.right.at(1))


class ValueWhen:
    """``ta.valuewhen(condition, source, occurrence)``."""

    def __init__(self, occurrence: int) -> None:
        self.occurrence = occurrence
        self.captured: list[Na] = []

    def step(self, condition: bool, source: Na) -> Na:
        if condition:
            self.captured.append(source)
        if len(self.captured) <= self.occurrence:
            return None
        return self.captured[-1 - self.occurrence]


class BarsSince:
    def __init__(self) -> None:
        self.bars: Optional[int] = None

    def step(self, condition: bool) -> Optional[int]:
        if condition:
            self.bars = 0
        elif self.bars is not None:
            self.bars += 1
        return self.bars


def _signed(bullish: bool, bearish: bool, known: bool) -> Na:
    if not known:
        return None
    return 1.0 if bullish else -1.0 if bearish else 0.0


def reference_wavetrend_3d(closes: list[float]) -> dict[str, list[Na]]:
    """Run the WT3D defaults over one asset's closes, bar by bar."""

    oscillator_lookback = 20
    quadratic_mean_length = 50
    f_length, f_smoothing = 0.75, 0.45
    n_length, n_smoothing = 1.0, 1.0
    s_length, s_smoothing = 1.75, 2.5
    div_threshold = 30
    size_percent = 40
    ob1, ob2, os1, os2 = 0.5, 0.75, -0.5, -0.75

    fast_osc = Oscillator(f_smoothing * oscillator_lookback, quadratic_mean_length)
    normal_osc = Oscillator(n_smoothing * oscillator_lookback, quadratic_mean_length)
    slow_osc = Oscillator(s_smoothing * oscillator_lookback, quadratic_mean_length)
    bearish_cross_site = Cross(-1)
    bullish_cross_site = Cross(+1)
    median_sites = {name: (Cross(+1), Cross(-1)) for name in ("slow", "normal", "fast")}
    last_bearish_site = ValueWhen(1)
    last_bullish_site = ValueWhen(1)
    bearish_history = Series()
    bullish_history = Series()
    bearish_since = BarsSince()
    bullish_since = BarsSince()
    yhat0_site = Gaussian(6, 6)
    yhat1_site = Gaussian(3, 2)

    out: dict[str, list[Na]] = {
        name: []
        for name in (
            "wt3d_fast",
            "wt3d_normal",
            "wt3d_slow",
            "wt3d_kernel_trend",
            "wt3d_kernel_signal",
            "wt3d_kernel_gap",
            "wt3d_zone",
            "wt3d_cross",
            "wt3d_trigger_wave",
            "wt3d_slow_median_cross",
            "wt3d_normal_median_cross",
            "wt3d_fast_median_cross",
        )
    }
    for close in closes:
        src: Na = float(close)
        series_fast = mul(f_length, fast_osc.step(src))
        series_normal = mul(n_length, normal_osc.step(src))
        series_slow = mul(s_length, slow_osc.step(src))
        series_emphasis = series_slow  # speedToEmphasize = "Slow"

        bearish_cross = bearish_cross_site.step(series_fast, series_normal) and gt(
            series_normal, 0
        )
        bullish_cross = bullish_cross_site.step(series_fast, series_normal) and lt(
            series_normal, 0
        )
        medians = {
            "slow": series_slow,
            "normal": series_normal,
            "fast": series_fast,
        }
        median_crosses = {
            name: (
                median_sites[name][0].step(value, 0.0),
                median_sites[name][1].step(value, 0.0),
            )
            for name, value in medians.items()
        }

        last_bearish = last_bearish_site.step(bearish_cross, series_normal)
        last_bullish = last_bullish_site.step(bullish_cross, series_normal)
        trigger_wave_factor = size_percent / 100
        smaller_bearish = bearish_cross and lt(
            series_normal, mul(last_bearish, trigger_wave_factor)
        )
        smaller_bullish = bullish_cross and gt(
            series_normal, mul(last_bullish, trigger_wave_factor)
        )

        yhat0 = yhat0_site.step(series_emphasis)
        yhat1 = yhat1_site.step(series_emphasis)
        bearish_kernel_trend = lt(yhat0, series_slow)
        bullish_kernel_trend = gt(yhat0, series_slow)

        bearish_history.push(1.0 if bearish_cross else 0.0)
        bullish_history.push(1.0 if bullish_cross else 0.0)
        bars_bearish = bearish_since.step(bearish_history.at(1) == 1.0)
        bars_bullish = bullish_since.step(bullish_history.at(1) == 1.0)
        bearish_zone = bars_bearish is not None and bars_bearish < div_threshold
        bullish_zone = bars_bullish is not None and bars_bullish < div_threshold

        bearish_trigger = smaller_bearish and bearish_zone and bearish_kernel_trend
        bullish_trigger = smaller_bullish and bullish_zone and bullish_kernel_trend

        known = (
            series_fast is not None
            and series_normal is not None
            and series_slow is not None
        )
        if series_normal is None:
            zone: Na = None
        elif series_normal < os2:
            zone = 2.0
        elif series_normal < os1:
            zone = 1.0
        elif series_normal > ob2:
            zone = -2.0
        elif series_normal > ob1:
            zone = -1.0
        else:
            zone = 0.0

        out["wt3d_fast"].append(series_fast)
        out["wt3d_normal"].append(series_normal)
        out["wt3d_slow"].append(series_slow)
        out["wt3d_kernel_trend"].append(yhat0)
        out["wt3d_kernel_signal"].append(yhat1)
        out["wt3d_kernel_gap"].append(sub(yhat0, series_slow))
        out["wt3d_zone"].append(zone)
        out["wt3d_cross"].append(_signed(bullish_cross, bearish_cross, known))
        out["wt3d_trigger_wave"].append(
            _signed(bullish_trigger, bearish_trigger, known)
        )
        for name in ("slow", "normal", "fast"):
            up, down = median_crosses[name]
            out[f"wt3d_{name}_median_cross"].append(_signed(up, down, known))
    return out
