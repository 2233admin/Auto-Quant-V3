"""Cross-sectional outcome summaries for the Factor Lab."""

from __future__ import annotations

import numpy as np
import pandas as pd

_COLUMNS = ("low", "middle", "high", "high_minus_low")


def _empty_outcomes() -> pd.DataFrame:
    # In particular, these are object columns even for float64 inputs.
    return pd.DataFrame(columns=_COLUMNS, index=pd.DatetimeIndex([], name="timestamp"))


def _pandas_outcomes(
    factors: pd.DataFrame, returns: pd.DataFrame, dates: pd.Index, minimum_assets: int
) -> pd.DataFrame:
    """Preserve pandas' row coercion and duplicate-label semantics off the fast path."""
    rows = []
    for date in dates:
        pair = pd.DataFrame({"factor": factors.loc[date], "outcome": returns.loc[date]})
        pair = pair.dropna()
        if len(pair) < minimum_assets or pair["factor"].nunique() < 3:
            continue
        ordered = pair.sort_values("factor", kind="mergesort")["outcome"]
        low, middle, high = (
            float(ordered.iloc[group].mean())
            for group in np.array_split(np.arange(len(ordered)), 3)
        )
        rows.append((date, low, middle, high, high - low))
    if not rows:
        return _empty_outcomes()
    return (
        pd.DataFrame(rows, columns=("timestamp", *_COLUMNS))
        .set_index("timestamp")
        .sort_index()
    )


def daily_quantile_outcomes(
    factors: pd.DataFrame,
    returns: pd.DataFrame,
    *,
    minimum_assets: int = 4,
) -> pd.DataFrame:
    """Average paired outcomes in three stable, equal-count factor buckets per date."""
    dates = factors.index.intersection(returns.index)
    if dates.empty:
        return _empty_outcomes()
    if not (
        factors.index.is_unique
        and returns.index.is_unique
        and factors.columns.is_unique
        and returns.columns.is_unique
        and factors.dtypes.eq(np.dtype("float64")).all()
        and returns.dtypes.eq(np.dtype("float64")).all()
    ):
        return _pandas_outcomes(factors, returns, dates, minimum_assets)

    assets = factors.columns
    if not assets.equals(returns.columns):
        # Construct the same Series union as the original per-date pair. In
        # particular, unequal axes may sort labels, changing who wins a tie.
        assets = pd.DataFrame(
            {"factor": factors.iloc[0], "outcome": returns.iloc[0]}
        ).index
    f = factors.reindex(index=dates, columns=assets, copy=False).to_numpy()
    r = returns.reindex(index=dates, columns=assets, copy=False).to_numpy()
    paired = pd.notna(f) & pd.notna(r)
    counts = paired.sum(axis=1)
    means = np.empty((len(dates), 3))
    keep = np.zeros(len(dates), dtype=bool)

    for n in np.unique(counts[counts >= max(3, minimum_assets)]):
        # Compact rows with equal paired breadth *before* sorting/splitting:
        # padding missing assets with zeros changes both ties and sum rounding.
        rows = np.flatnonzero(counts == n)
        valid = paired[rows]
        values = f[rows][valid].reshape(-1, n)
        outcomes = r[rows][valid].reshape(-1, n)
        order = values.argsort(axis=1, kind="stable")
        sorted_values = np.take_along_axis(values, order, axis=1)
        distinct = (sorted_values[:, 1:] != sorted_values[:, :-1]).sum(axis=1) >= 2
        rows = rows[distinct]
        if not len(rows):
            continue
        ordered = np.take_along_axis(outcomes[distinct], order[distinct], axis=1)
        # Reduce contiguous bucket values in the same order as Series.mean(),
        # not prefix sums or a masked reduction over the full asset axis.
        for i, bucket in enumerate(np.array_split(ordered, 3, axis=1)):
            means[rows, i] = bucket.mean(axis=1)
        keep[rows] = True

    if not keep.any():
        return _empty_outcomes()
    result = pd.DataFrame(means[keep], columns=_COLUMNS[:3])
    result["high_minus_low"] = result["high"] - result["low"]
    # Infer the index from timestamp scalars as in the legacy record constructor
    # (notably, do not inherit freq, categorical levels, or a MultiIndex).
    result["timestamp"] = list(dates[keep])
    return result.set_index("timestamp").sort_index()
