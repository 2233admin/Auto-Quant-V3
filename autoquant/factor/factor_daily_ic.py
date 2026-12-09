"""Per-date correlations over the same ordered pairs as the Factor Judge."""

import numpy as np
import pandas as pd


def _pandas_correlations(left, right, index, minimum_assets, rank, constant_left_value):
    """Preserve pandas row coercion and label semantics on non-Judge panels."""
    values = {}
    for t in index:
        pair = pd.DataFrame({"a": left.loc[t], "b": right.loc[t]}).dropna()
        if len(pair) < minimum_assets or pair.b.nunique() < 2:
            continue
        if pair.a.nunique() < 2:
            if rank and constant_left_value is not None:
                values[t] = float(constant_left_value)
            continue
        a, b = (pair.a.rank(), pair.b.rank()) if rank else (pair.a, pair.b)
        value = a.corr(b)
        if np.isfinite(value):
            values[t] = float(value)
    return pd.Series(values, dtype=float).sort_index()


def _correlations(left, right, minimum_assets, *, rank, constant_left_value=None):
    index = left.index.intersection(right.index)
    if index.empty:
        return pd.Series(dtype=float)
    if not all(
        frame.index.is_unique
        and frame.columns.is_unique
        and frame.dtypes.eq(np.dtype("float64")).all()
        for frame in (left, right)
    ):
        return _pandas_correlations(
            left, right, index, minimum_assets, rank, constant_left_value
        )
    if not left.columns.equals(right.columns):
        # Ask the original two-Series constructor for its aligned asset order.
        columns = pd.DataFrame({"a": left.iloc[0], "b": right.iloc[0]}).index
        left, right = left.reindex(columns=columns), right.reindex(columns=columns)
    x = left.reindex(index, copy=False).to_numpy()
    y = right.reindex(index, copy=False).to_numpy()
    paired = pd.notna(x) & pd.notna(y)
    breadth = paired.sum(axis=1)
    result = np.full(len(index), np.nan)
    for width in np.unique(breadth):
        if width < max(2, minimum_assets):
            continue
        rows = np.flatnonzero(breadth == width)
        mask = paired[rows]
        a = x[rows][mask].reshape(-1, width)
        b = y[rows][mask].reshape(-1, width)
        left_varies = (a != a[:, :1]).any(axis=1)
        right_varies = (b != b[:, :1]).any(axis=1)
        if rank and constant_left_value is not None:
            result[rows[~left_varies & right_varies]] = constant_left_value
        if rank:
            a = pd.DataFrame(a).rank(axis=1).to_numpy()
            b = pd.DataFrame(b).rank(axis=1).to_numpy()
        # Series.corr calls np.corrcoef. Preserve np.cov's contiguous
        # two-row product, reciprocal multiplier, and *two* divisions;
        # corrwith and sums of elementwise products do not match its bits.
        pairs = np.empty((len(rows), 2, width), dtype=float)
        pairs[:, 0], pairs[:, 1] = a, b
        with np.errstate(invalid="ignore", divide="ignore", over="ignore"):
            pairs -= pairs.mean(axis=2, keepdims=True)
            cov = pairs @ pairs.swapaxes(1, 2)
            cov *= 1.0 / (int(width) - 1)
            corr = cov[:, 0, 1] / np.sqrt(cov[:, 0, 0]) / np.sqrt(cov[:, 1, 1])
            corr = np.clip(corr, -1.0, 1.0)
        keep = left_varies & right_varies & np.isfinite(corr)
        result[rows[keep]] = corr[keep]
    return _as_series(index, result)


def _as_series(index, result):
    keep = ~np.isnan(result)
    if not keep.any():
        return pd.Series(dtype=float)
    labels = index[keep].rename(None)
    if isinstance(labels, pd.DatetimeIndex):
        labels = pd.DatetimeIndex(labels, freq=None)
    return pd.Series(result[keep], index=labels).sort_index()


def daily_rank_correlation(left, right, *, minimum_assets=4, constant_left_value=None):
    return _correlations(
        left, right, minimum_assets, rank=True, constant_left_value=constant_left_value
    )


def daily_pearson_correlation(left, right, *, minimum_assets=4):
    return _correlations(left, right, minimum_assets, rank=False)
