"""Read-side statistics derived from already published Factor evidence.

Nothing here reads market data, runs a candidate or regroups assets. Every
function reduces rows that the Run's Judge published and that the caller has
already verified: the per-bar IC rows and the full tear-sheet group path. The
numbers are diagnostic only and never enter an objective or a verdict.

All statistics are per bar. Only when the frozen Study declares bars per year
(`judge.periods_per_year`, owned by the caller and never inferred here) does each
return series also carry an `annualized` mean, volatility and ratio beside the
per-bar ones; drawdowns, hit rates, HAC t and IC statistics are never
annualized. For a primary horizon above one the per-bar outcomes overlap, so
compounded figures describe the published index and are not an investable
return, and the annualized scaling is an approximation that assumes
independent bars.
"""

from __future__ import annotations

import math
from typing import Any

IC_TAIL_THRESHOLD = 0.02
IC_HISTOGRAM_BINS = 20
IC_MAXIMUM_LAG = 5
MIN_SAMPLE_BARS = 20
HAC_MINIMUM_LAG = 5

IC_BASIS = (
    "per-bar cross-sectional IC at the primary horizon inside each purged "
    "split; bars without a published IC are excluded from every denominator; "
    "standard deviation uses the population formula; autocorrelation pairs "
    "each IC with the IC the stated number of rows earlier in the same split"
)
GROUP_BASIS = (
    "per-bar equal-name group outcome at the primary horizon inside each "
    "purged split, gross of costs unless stated, not annualized; the universe "
    "mean is the group-size-weighted mean of the group means, which equals "
    "the equal-weight mean of every grouped name; totalReturn and "
    "maximumDrawdown compound the per-bar outcome from a starting value of 1 "
    "and overlap when the primary horizon exceeds one bar; a group's excess is "
    "its per-bar outcome minus the universe mean, its volatility is the "
    "tracking error per bar, the information ratio is their quotient, and the "
    "excess maximumDrawdown is the largest fall of the group index divided by "
    "the universe index"
)


def annualized_basis(periods_per_year: int | float, primary_horizon: int) -> str:
    """The one sentence that states how a declared bars-per-year is applied."""

    return (
        f"the Study declares P = {periods_per_year} bars per year; with primary "
        f"horizon h = {primary_horizon} bars the annualized return is the mean "
        "per bar x P / h, the annualized volatility is the volatility per bar x "
        "sqrt(P / h), and the annualized Sharpe or information ratio is their "
        "quotient; for h > 1 the per-bar outcomes overlap, so this scaling is "
        "an approximation that assumes independent bars; annualized values "
        "exist only for a forward-return outcome and maximumDrawdown, hit "
        "rates, HAC t and IC statistics are never annualized"
    )


def group_basis(periods_per_year: int | float | None, primary_horizon: int) -> str:
    """GROUP_BASIS unchanged when nothing is declared; otherwise per bar plus scaling."""

    if periods_per_year is None:
        return GROUP_BASIS
    return (
        GROUP_BASIS.replace("unless stated, not annualized;", "unless stated, per bar;")
        + "; "
        + annualized_basis(periods_per_year, primary_horizon)
    )


def annualized(
    mean: float | None,
    volatility: float | None,
    scale: float | None,
    ratio: str,
) -> dict[str, float | None] | None:
    """Scale per-bar figures by `scale` = P / h; None when nothing is declared.

    The ratio is None whenever the per-bar ratio is: no volatility, or one
    that is effectively zero.
    """

    if scale is None:
        return None
    annual_return = mean * scale if mean is not None else None
    annual_volatility = (
        volatility * math.sqrt(scale) if volatility is not None else None
    )
    return {
        "return": annual_return,
        "volatility": annual_volatility,
        ratio: (
            annual_return / annual_volatility
            if annual_return is not None
            and volatility is not None
            and volatility > 1e-15
            else None
        ),
    }


def _mean(values: list[float]) -> float | None:
    return sum(values) / len(values) if values else None


def _population_deviation(values: list[float]) -> float | None:
    mean = _mean(values)
    if mean is None:
        return None
    return math.sqrt(sum((value - mean) ** 2 for value in values) / len(values))


def _correlation(left: list[float], right: list[float]) -> float | None:
    count = len(left)
    if count < 2:
        return None
    mean_left, mean_right = sum(left) / count, sum(right) / count
    covariance = sum((a - mean_left) * (b - mean_right) for a, b in zip(left, right))
    spread_left = sum((a - mean_left) ** 2 for a in left)
    spread_right = sum((b - mean_right) ** 2 for b in right)
    if spread_left <= 1e-24 or spread_right <= 1e-24:
        return None
    return max(-1.0, min(1.0, covariance / math.sqrt(spread_left * spread_right)))


def _average_ranks(values: list[float]) -> list[float]:
    order = sorted(range(len(values)), key=lambda index: values[index])
    ranks = [0.0] * len(values)
    start = 0
    while start < len(order):
        end = start
        while end + 1 < len(order) and values[order[end + 1]] == values[order[start]]:
            end += 1
        for position in range(start, end + 1):
            ranks[order[position]] = (start + end) / 2.0 + 1.0
        start = end + 1
    return ranks


def histogram(values: list[float], bins: int = IC_HISTOGRAM_BINS) -> dict[str, Any]:
    """Equal-width bins on a range symmetric about zero; the last bin is closed."""

    limit = max((abs(value) for value in values), default=0.0)
    # At least one hundredth wide on each side, so values that are nonzero but
    # below the rounding step still get a range instead of a zero bin width.
    limit = max(1, math.ceil(limit * 100.0 - 1e-9)) / 100.0 if limit > 0.0 else 1.0
    width = 2.0 * limit / bins
    counts = [0] * bins
    for value in values:
        counts[min(bins - 1, max(0, int((value + limit) / width + 1e-9)))] += 1
    return {
        "binEdges": [
            round(-limit + 2.0 * limit * index / bins, 12) for index in range(bins + 1)
        ],
        "counts": counts,
    }


def autocorrelation(series: list[float | None], lag: int) -> dict[str, Any]:
    """Correlation of the series with itself `lag` rows earlier, finite pairs only."""

    current, earlier = [], []
    for index in range(lag, len(series)):
        now, before = series[index], series[index - lag]
        if now is not None and before is not None:
            current.append(now)
            earlier.append(before)
    return {
        "lag": lag,
        "value": _correlation(current, earlier),
        "observations": len(current),
        "shortSample": len(current) < MIN_SAMPLE_BARS,
    }


def _ic_kind(series: list[float | None]) -> dict[str, Any]:
    values = [value for value in series if value is not None]
    count = len(values)
    return {
        "observations": count,
        "shortSample": count < MIN_SAMPLE_BARS,
        "mean": _mean(values),
        "standardDeviation": _population_deviation(values),
        "shareAbove": (
            sum(value > IC_TAIL_THRESHOLD for value in values) / count
            if count
            else None
        ),
        "shareBelow": (
            sum(value < -IC_TAIL_THRESHOLD for value in values) / count
            if count
            else None
        ),
        "histogram": histogram(values),
        "autocorrelation": [
            autocorrelation(series, lag) for lag in range(1, IC_MAXIMUM_LAG + 1)
        ],
    }


def ic_distribution(
    rows: list[dict[str, Any]],
    horizon: int,
    splits: tuple[str, ...],
    roles: dict[str, str],
) -> dict[str, Any]:
    """Tail shares, histogram and autocorrelation of the published per-bar IC."""

    return {
        "horizon": horizon,
        "tailThreshold": IC_TAIL_THRESHOLD,
        "bins": IC_HISTOGRAM_BINS,
        "maximumLag": IC_MAXIMUM_LAG,
        "minimumSampleBars": MIN_SAMPLE_BARS,
        "basis": IC_BASIS,
        "authority": "diagnostic-only",
        "splits": [
            {
                "split": split,
                "role": roles[split],
                "rank": _ic_kind(
                    [row[f"rankIcH{horizon}"] for row in rows if row["split"] == split]
                ),
                "pearson": _ic_kind(
                    [
                        row[f"pearsonIcH{horizon}"]
                        for row in rows
                        if row["split"] == split
                    ]
                ),
            }
            for split in splits
        ],
    }


def hac_t_statistic(values: list[float], lag: int) -> float | None:
    """Newey-West t of the mean with Bartlett weights, as the Judge uses for IC."""

    count = len(values)
    if count < 2:
        return None
    lag = min(lag, count - 1)
    mean = sum(values) / count
    centered = [value - mean for value in values]
    variance = sum(value * value for value in centered) / count
    for offset in range(1, lag + 1):
        covariance = (
            sum(
                centered[index] * centered[index - offset]
                for index in range(offset, count)
            )
            / count
        )
        variance += 2.0 * (1.0 - offset / (lag + 1.0)) * covariance
    error = math.sqrt(max(0.0, variance) / count)
    return mean / error if error > 1e-12 else None


def _series_block(
    values: list[float],
    timestamps: list[str],
    hac_lag: int,
    compound: bool,
    scale: float | None = None,
) -> dict[str, Any]:
    count = len(values)
    mean = _mean(values)
    deviation = None
    if count > 1:
        deviation = math.sqrt(
            sum((value - mean) ** 2 for value in values) / (count - 1)
        )
    level, peak, drawdown = 1.0, 1.0, 0.0
    solvent = compound
    for value in values if compound else ():
        level *= 1.0 + value
        if value <= -1.0 or not math.isfinite(level):
            solvent = False
            break
        peak = max(peak, level)
        drawdown = min(drawdown, level / peak - 1.0)
    months: dict[str, float] = {}
    for timestamp, value in zip(timestamps, values):
        months[timestamp[:7]] = months.get(timestamp[:7], 0.0) + value
    return {
        "observations": count,
        "shortSample": count < MIN_SAMPLE_BARS,
        "meanPerBar": mean,
        "volatilityPerBar": deviation,
        "sharpePerBar": (
            mean / deviation if deviation is not None and deviation > 1e-15 else None
        ),
        "hacTStatistic": hac_t_statistic(values, hac_lag),
        "hitRate": sum(value > 0.0 for value in values) / count if count else None,
        "months": len(months),
        "monthlyHitRate": (
            sum(total > 0.0 for total in months.values()) / len(months)
            if months
            else None
        ),
        "totalReturn": level - 1.0 if count and solvent else None,
        "maximumDrawdown": drawdown if count and solvent else None,
        "annualized": annualized(mean, deviation, scale, "sharpe"),
    }


def _excess_block(
    values: list[float],
    relative: list[float | None],
    hac_lag: int,
    scale: float | None = None,
) -> dict[str, Any]:
    """Per-bar outcome of a group minus the universe, and the relative index."""

    count = len(values)
    mean = _mean(values)
    deviation = None
    if count > 1:
        deviation = math.sqrt(
            sum((value - mean) ** 2 for value in values) / (count - 1)
        )
    peak, drawdown = 1.0, 0.0
    for level in relative:
        if level is None:
            break
        peak = max(peak, level)
        drawdown = min(drawdown, level / peak - 1.0)
    complete = bool(relative) and all(level is not None for level in relative)
    return {
        "observations": count,
        "shortSample": count < MIN_SAMPLE_BARS,
        "meanPerBar": mean,
        "volatilityPerBar": deviation,
        "informationRatioPerBar": (
            mean / deviation if deviation is not None and deviation > 1e-15 else None
        ),
        "hacTStatistic": hac_t_statistic(values, hac_lag),
        "hitRate": sum(value > 0.0 for value in values) / count if count else None,
        "maximumDrawdown": drawdown if complete else None,
        "annualized": annualized(mean, deviation, scale, "informationRatio"),
    }


def group_statistics(
    rows: list[dict[str, Any]],
    count: int,
    primary_horizon: int,
    *,
    compound: bool = True,
    periods_per_year: int | float | None = None,
) -> dict[str, Any]:
    """Per-group and spread statistics from one split's full tear-sheet path.

    Adds `universeReturn`, `universeCumulative` and `relativeCumulative` to
    every row so the caller can thin the path afterwards. Cumulative values
    are indices that start from 1, like the published `groupCumulative`. A
    relative value is the group index divided by the universe index. `compound` is
    false for an outcome that is not a return: compounded fields are then null.
    `periods_per_year` is the frozen Study's declaration; every `annualized`
    block is null without it or when `compound` is false.
    """

    scale = (
        periods_per_year / primary_horizon
        if periods_per_year is not None and compound
        else None
    )
    hac_lag = max(HAC_MINIMUM_LAG, primary_horizon - 1)
    timestamps = [row["timestamp"] for row in rows]
    universe: list[float] = []
    level: float | None = 1.0 if compound else None
    for row in rows:
        sizes = row["groupSizes"]
        mean = sum(
            size * value for size, value in zip(sizes, row["groupReturns"])
        ) / sum(sizes)
        universe.append(mean)
        level = level * (1.0 + mean) if level is not None and mean > -1.0 else None
        if level is not None and not math.isfinite(level):
            level = None
        row["universeReturn"] = mean
        row["universeCumulative"] = level
        row["relativeCumulative"] = [
            value / level if value is not None and level is not None else None
            for value in row["groupCumulative"]
        ]
    groups = []
    for index in range(count):
        values = [row["groupReturns"][index] for row in rows]
        turnover = [
            row["turnover"][index] for row in rows if row["turnover"][index] is not None
        ]
        block = _series_block(values, timestamps, hac_lag, compound, scale)
        excess = _excess_block(
            [value - mean for value, mean in zip(values, universe)],
            [row["relativeCumulative"][index] for row in rows],
            hac_lag,
            scale,
        )
        block.update(
            {
                "group": index + 1,
                "meanExcessPerBar": excess["meanPerBar"],
                "excess": excess,
                "meanTurnover": _mean(turnover),
            }
        )
        groups.append(block)
    means = [group["meanPerBar"] for group in groups]
    monotonicity = (
        _correlation(_average_ranks(means), [float(i) for i in range(1, count + 1)])
        if rows
        else None
    )
    net = [row["net"] for row in rows]
    return {
        "basis": group_basis(periods_per_year, primary_horizon),
        "authority": "diagnostic-only",
        "periodsPerYear": periods_per_year,
        "hacLag": hac_lag,
        "monotonicity": monotonicity,
        "universe": _series_block(universe, timestamps, hac_lag, compound, scale),
        "groups": groups,
        "spread": {
            "gross": _series_block(
                [row["gross"] for row in rows], timestamps, hac_lag, compound, scale
            ),
            "net": (
                _series_block(net, timestamps, hac_lag, compound, scale)
                if rows and all(value is not None for value in net)
                else None
            ),
        },
    }
