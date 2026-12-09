"""Pure strategy-report statistics over verified Portfolio Run rows.

Inputs are already-verified immutable Run values; outputs are descriptive
context with no selection, verdict, or trading authority. Definitions are in
``docs/design/strategy-report.md``.
"""

from __future__ import annotations

import math
import statistics
from datetime import date
from typing import Any, Sequence

from autoquant.portfolio.portfolio_projection import _sample_indices

# Equals the Judge's POSITION_EPISODE_TOLERANCE: win/loss/flat must agree with
# the published complete-episode win rate, payoff and profit factor.
EPISODE_TOLERANCE = 1e-10
DRAWDOWN_TOLERANCE = 1e-12
HISTOGRAM_BINS = 20
MAX_EXCURSION_ROWS = 20
MAX_PERIOD_ROWS = 400
PERIODS = ("day", "week", "month", "quarter", "year")
WEEKDAYS = (
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
)


def omega_ratio(returns: Sequence[float], threshold: float = 0.0) -> float | None:
    """Sum of gains above ``threshold`` over sum of losses below it."""

    gains = math.fsum(max(value - threshold, 0.0) for value in returns)
    losses = math.fsum(max(threshold - value, 0.0) for value in returns)
    return gains / losses if losses > 0.0 else None


def recovery_factor(total_return: float, maximum_drawdown: float) -> float | None:
    """Compounded total return over the absolute maximum drawdown."""

    if maximum_drawdown >= -DRAWDOWN_TOLERANCE:
        return None
    return total_return / abs(maximum_drawdown)


def trade_statistics(values: Sequence[float]) -> dict[str, Any]:
    """Win/loss/flat statistics of complete-episode net contributions.

    Win rate, average win/loss, payoff ratio and profit factor follow the
    Judge's published complete-episode convention, including 0 when one side
    is empty.
    """

    wins = [value for value in values if value > EPISODE_TOLERANCE]
    losses = [value for value in values if value < -EPISODE_TOLERANCE]
    count = len(values)
    average_win = statistics.fmean(wins) if wins else 0.0
    average_loss = statistics.fmean(losses) if losses else 0.0
    gross_profit = math.fsum(wins)
    gross_loss = abs(math.fsum(losses))
    return {
        "episodes": count,
        "wins": len(wins),
        "losses": len(losses),
        "flats": count - len(wins) - len(losses),
        "winRate": len(wins) / count if count else 0.0,
        "lossRate": len(losses) / count if count else 0.0,
        "flatRate": (count - len(wins) - len(losses)) / count if count else 0.0,
        "netContribution": math.fsum(values),
        "grossProfit": gross_profit,
        "grossLoss": gross_loss,
        "averageWin": average_win,
        "averageLoss": average_loss,
        "payoffRatio": (
            average_win / abs(average_loss)
            if average_win > 0.0 and average_loss < 0.0
            else 0.0
        ),
        "profitFactor": (
            gross_profit / gross_loss
            if gross_profit > 0.0 and gross_loss > 0.0
            else 0.0
        ),
        "expectancy": statistics.fmean(values) if count else None,
        "largestWin": max(wins) if wins else None,
        "largestLoss": min(losses) if losses else None,
    }


def return_histogram(
    values: Sequence[float], bins: int = HISTOGRAM_BINS
) -> dict[str, Any]:
    """Equal-width histogram over [min, max]; the last bin is closed."""

    if not values:
        return {"binCount": 0, "bins": [], "mean": None, "median": None}
    low, high = min(values), max(values)
    if high <= low:
        edges = [{"lower": low, "upper": high, "count": len(values)}]
    else:
        width = (high - low) / bins
        counts = [0] * bins
        for value in values:
            counts[min(int((value - low) / width), bins - 1)] += 1
        edges = [
            {
                "lower": low + index * width,
                "upper": high if index == bins - 1 else low + (index + 1) * width,
                "count": count,
            }
            for index, count in enumerate(counts)
        ]
    return {
        "binCount": len(edges),
        "bins": edges,
        "mean": statistics.fmean(values),
        "median": float(statistics.median(values)),
    }


def _outcome(value: float) -> str:
    if value > EPISODE_TOLERANCE:
        return "win"
    if value < -EPISODE_TOLERANCE:
        return "loss"
    return "flat"


def streaks(values: Sequence[float]) -> dict[str, Any]:
    """Longest consecutive win/loss runs; a flat episode ends both."""

    longest = {"win": 0, "loss": 0, "flat": 0}
    kind: str | None = None
    length = 0
    for value in values:
        outcome = _outcome(value)
        length = length + 1 if outcome == kind else 1
        kind = outcome
        longest[outcome] = max(longest[outcome], length)
    return {
        "longestWinStreak": longest["win"],
        "longestLossStreak": longest["loss"],
        "currentStreak": (
            {"outcome": kind, "length": length} if kind is not None else None
        ),
    }


def _bucket(values: Sequence[float]) -> dict[str, Any]:
    wins = sum(value > EPISODE_TOLERANCE for value in values)
    losses = sum(value < -EPISODE_TOLERANCE for value in values)
    return {
        "episodes": len(values),
        "wins": wins,
        "losses": losses,
        "winRate": wins / len(values),
        "netContribution": math.fsum(values),
        "meanNetContribution": statistics.fmean(values),
    }


def calendar_tables(items: Sequence[tuple[str, float]]) -> dict[str, Any]:
    """Entry hour/weekday/month tables of (entry timestamp, net contribution)."""

    def table(key) -> list[dict[str, Any]]:
        groups: dict[Any, list[float]] = {}
        for timestamp, value in items:
            groups.setdefault(key(timestamp), []).append(value)
        return [
            {"bucket": bucket, **_bucket(values)}
            for bucket, values in sorted(groups.items())
        ]

    intraday = any("T" in timestamp for timestamp, _ in items)
    weekday_rows = table(lambda value: date.fromisoformat(value[:10]).weekday())
    for row in weekday_rows:
        row["bucket"] = WEEKDAYS[row["bucket"]]
    return {
        "basis": "entry-timestamp-utc",
        "hour": (
            {"status": "available", "rows": table(lambda value: int(value[11:13]))}
            if intraday
            else {
                "status": "unavailable",
                "reason": "date-only-decision-bars",
                "rows": [],
            }
        ),
        "weekday": weekday_rows,
        "month": table(lambda value: int(value[5:7])),
    }


def excursion_episodes(
    timestamps: Sequence[str],
    growth: Sequence[float],
    kind: str,
    *,
    limit: int = MAX_EXCURSION_ROWS,
) -> dict[str, Any]:
    """Close-to-close drawdown or run-up episodes of one growth path.

    A drawdown starts after the running maximum close, reaches its trough, and
    recovers on the first close at or above that maximum. A run-up mirrors it
    from the running minimum. The first split close is the first reference,
    which is the Judge's maximum-drawdown convention.
    """

    if kind not in {"drawdown", "runup"}:
        raise ValueError(kind)
    drawdown = kind == "drawdown"
    found: list[dict[str, int | None]] = []
    reference = 0
    current: dict[str, int | None] | None = None
    for index in range(1, len(growth)):
        value = growth[index]
        if (value >= growth[reference]) if drawdown else (value <= growth[reference]):
            if current is not None:
                current["end"] = index
                found.append(current)
                current = None
            reference = index
            continue
        if current is None:
            current = {"start": reference, "extreme": index, "end": None}
        elif (
            (value < growth[current["extreme"]])
            if drawdown
            else (value > growth[current["extreme"]])
        ):
            current["extreme"] = index
    if current is not None:
        found.append(current)
    last = len(growth) - 1
    rows = [
        {
            "startTimestamp": timestamps[item["start"]],
            "extremeTimestamp": timestamps[item["extreme"]],
            "endTimestamp": None if item["end"] is None else timestamps[item["end"]],
            "depth": growth[item["extreme"]] / growth[item["start"]] - 1.0,
            "barsToExtreme": item["extreme"] - item["start"],
            "barsToRecovery": (
                None if item["end"] is None else item["end"] - item["extreme"]
            ),
            "durationBars": (last if item["end"] is None else item["end"])
            - item["start"],
            "recovered": item["end"] is not None,
        }
        for item in found
    ]
    ranked = sorted(rows, key=lambda row: (-abs(row["depth"]), row["startTimestamp"]))
    return {
        "kind": kind,
        "basis": "close-to-close-net-growth",
        "count": len(rows),
        "recovered": sum(row["recovered"] for row in rows),
        "maximumDepth": ranked[0]["depth"] if ranked else 0.0,
        "averageDepth": statistics.fmean(row["depth"] for row in rows)
        if rows
        else None,
        "averageDurationBars": (
            statistics.fmean(row["durationBars"] for row in rows) if rows else None
        ),
        "rowLimit": limit,
        "rows": ranked[:limit],
    }


def period_key(timestamp: str, period: str) -> str:
    """Calendar bucket of one bar label (UTC date part for intraday bars)."""

    if period == "day":
        return timestamp[:10]
    if period == "week":
        iso = date.fromisoformat(timestamp[:10]).isocalendar()
        return f"{iso[0]}-W{iso[1]:02d}"
    if period == "month":
        return timestamp[:7]
    if period == "quarter":
        return f"{timestamp[:4]}-Q{(int(timestamp[5:7]) - 1) // 3 + 1}"
    if period == "year":
        return timestamp[:4]
    raise ValueError(period)


def pearson(left: Sequence[float], right: Sequence[float]) -> float | None:
    """Pearson correlation; None below three points or with zero variance."""

    if len(left) != len(right) or len(left) < 3:
        return None
    left_mean = statistics.fmean(left)
    right_mean = statistics.fmean(right)
    covariance = math.fsum(
        (x - left_mean) * (y - right_mean) for x, y in zip(left, right)
    )
    left_square = math.fsum((x - left_mean) ** 2 for x in left)
    right_square = math.fsum((y - right_mean) ** 2 for y in right)
    if left_square <= 0.0 or right_square <= 0.0:
        return None
    return covariance / math.sqrt(left_square * right_square)


def periodic_returns(
    timestamps: Sequence[str],
    strategy: Sequence[float],
    benchmark: Sequence[float],
    period: str,
    *,
    limit: int = MAX_PERIOD_ROWS,
) -> dict[str, Any]:
    """Compounded strategy/benchmark return per calendar bucket."""

    buckets: dict[str, list[float]] = {}
    for timestamp, value, reference in zip(timestamps, strategy, benchmark):
        bucket = buckets.setdefault(period_key(timestamp, period), [1.0, 1.0, 0])
        bucket[0] *= 1.0 + value
        bucket[1] *= 1.0 + reference
        bucket[2] += 1
    if not buckets:
        raise ValueError("periodic returns need at least one bar")
    rows = [
        {
            "period": key,
            "bars": int(bars),
            "return": growth - 1.0,
            "benchmarkReturn": reference - 1.0,
            "activeReturn": growth - reference,
        }
        for key, (growth, reference, bars) in buckets.items()
    ]
    returns = [row["return"] for row in rows]
    best = max(rows, key=lambda row: (row["return"], row["period"]))
    worst = min(rows, key=lambda row: (row["return"], row["period"]))
    return {
        "period": period,
        "periods": len(rows),
        "positiveRate": sum(value > 0.0 for value in returns) / len(rows),
        "meanReturn": statistics.fmean(returns),
        "best": {"period": best["period"], "return": best["return"]},
        "worst": {"period": worst["period"], "return": worst["return"]},
        "benchmarkCorrelation": pearson(
            returns, [row["benchmarkReturn"] for row in rows]
        ),
        "rowLimit": limit,
        "truncated": len(rows) > limit,
        "rows": rows[-limit:],
    }


def growth_curve(
    rows: list[dict[str, Any]], reference_nav: float, point_limit: int
) -> tuple[dict[str, Any], list[float]]:
    """Split-rebased net/gross/benchmark growth, P&L, drawdown and run-up.

    Extremes use the full path; only the returned points are sampled.
    """

    gross = net = benchmark = 1.0
    peak = trough = None
    full: list[dict[str, Any]] = []
    for row in rows:
        gross *= 1.0 + row["gross_return"]
        net *= 1.0 + row["net_return"]
        benchmark *= 1.0 + row["benchmark_return"]
        peak = net if peak is None else max(peak, net)
        trough = net if trough is None else min(trough, net)
        full.append(
            {
                "timestamp": row["timestamp"],
                "netGrowth": net,
                "grossGrowth": gross,
                "benchmarkGrowth": benchmark,
                "netPnl": (net - 1.0) * reference_nav,
                "grossPnl": (gross - 1.0) * reference_nav,
                "benchmarkPnl": (benchmark - 1.0) * reference_nav,
                "drawdown": net / peak - 1.0,
                "runup": net / trough - 1.0,
            }
        )
    indices = range(len(full))
    anchors = {
        0,
        len(full) - 1,
        min(indices, key=lambda index: full[index]["drawdown"]),
        max(indices, key=lambda index: full[index]["runup"]),
        max(indices, key=lambda index: full[index]["netGrowth"]),
        min(indices, key=lambda index: full[index]["netGrowth"]),
    }
    selected = _sample_indices(len(full), point_limit, anchors)
    return (
        {
            "totalRows": len(full),
            "sampledRows": len(selected),
            "pointLimit": point_limit,
            "sampling": "deterministic-even-with-extreme-anchors",
            "points": [full[index] for index in selected],
        },
        [point["netGrowth"] for point in full],
    )


def _excursion_detail(episodes: list[dict[str, Any]]) -> dict[str, Any]:
    if not episodes:
        return {
            "averageMfe": None,
            "averageMae": None,
            "largestMfe": None,
            "deepestMae": None,
        }
    mfe = [row["maximum_favorable_excursion"] for row in episodes]
    mae = [row["maximum_adverse_excursion"] for row in episodes]
    return {
        "averageMfe": math.fsum(mfe) / len(mfe),
        "averageMae": math.fsum(mae) / len(mae),
        "largestMfe": max(mfe),
        "deepestMae": min(mae),
    }


def trade_column(episodes: list[dict[str, Any]]) -> dict[str, Any]:
    """Trade statistics plus holding, cost and decision-bar excursion detail."""

    values = [row["net_contribution"] for row in episodes]
    return {
        **trade_statistics(values),
        "averageHoldingBars": (
            math.fsum(row["decision_bars"] for row in episodes) / len(episodes)
            if episodes
            else 0.0
        ),
        "grossContribution": math.fsum(row["gross_contribution"] for row in episodes),
        "totalCost": math.fsum(row["total_cost"] for row in episodes),
        **_excursion_detail(episodes),
    }
