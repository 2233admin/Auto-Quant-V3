"""Cross-sectional projection of candidate ranks onto contemporaneous style ranks."""

from __future__ import annotations

import numpy as np
import pandas as pd


def _float_panel(frame: pd.DataFrame) -> bool:
    # Optimize ordinary judge panels; keep pandas .loc behavior for ambiguous
    # labels (e.g. booleans/duplicates) and row coercion rules for other dtypes.
    return (
        frame.index.is_unique
        and frame.columns.is_unique
        and frame.index.inferred_type in ("datetime64", "integer", "string")
        and frame.columns.inferred_type in ("integer", "string")
        and frame.dtypes.isin([np.dtype("float64"), np.dtype("float32")]).all()
    )


def _pandas_rows(
    candidate: pd.DataFrame,
    style: pd.DataFrame,
    index: pd.Index,
    columns: pd.Index,
    minimum_assets: int,
) -> pd.DataFrame:
    """Keep the original row algorithm for inputs outside the numeric fast path."""
    output = pd.DataFrame(np.nan, index=index, columns=columns, dtype=float)
    for timestamp in index:
        pair = pd.DataFrame(
            {
                "candidate": candidate.loc[timestamp, columns],
                "style": style.loc[timestamp, columns],
            }
        ).dropna()
        if (
            len(pair) < minimum_assets
            or pair["candidate"].nunique() < 2
            or pair["style"].nunique() < 2
        ):
            continue
        y = pair["candidate"].rank(method="average", pct=True)
        x = pair["style"].rank(method="average", pct=True)
        y = y - float(y.mean())
        x = x - float(x.mean())
        denominator = float(np.dot(x, x))
        if denominator <= 1e-15:
            continue
        beta = float(np.dot(x, y) / denominator)
        output.loc[timestamp, pair.index] = y - beta * x
    return output


def cross_sectional_rank_residual(
    candidate: pd.DataFrame,
    style: pd.DataFrame,
    *,
    minimum_assets: int = 4,
) -> pd.DataFrame:
    """Remove one contemporaneous style exposure from candidate ranks."""
    index = candidate.index.intersection(style.index)
    columns = candidate.columns.intersection(style.columns)
    if not (_float_panel(candidate) and _float_panel(style)):
        return _pandas_rows(candidate, style, index, columns, minimum_assets)

    candidate = candidate.reindex(index=index, columns=columns)
    style = style.reindex(index=index, columns=columns)
    paired = candidate.notna() & style.notna()
    y_rank = candidate.where(paired).rank(axis=1, method="average", pct=True).to_numpy()
    x_rank = style.where(paired).rank(axis=1, method="average", pct=True).to_numpy()
    output = np.full(paired.shape, np.nan)
    valid = paired.to_numpy()
    counts = valid.sum(axis=1)
    for width in np.unique(counts[counts >= max(2, minimum_assets)]):
        rows = np.flatnonzero(counts == width)
        mask = valid[rows]
        # Compact in candidate column order. The inner contiguous axis is
        # the original 1-D vector; padding would change the mean and dot.
        y = y_rank[rows][mask].reshape(-1, width)
        x = x_rank[rows][mask].reshape(-1, width)
        varies = (x != x[:, :1]).any(axis=1) & (y != y[:, :1]).any(axis=1)
        x -= x.mean(axis=1, keepdims=True)
        y -= y.mean(axis=1, keepdims=True)
        # Retain the original two 1-D BLAS operations, not an algebraically
        # equivalent sum of products with a different accumulation order.
        beta = np.full(len(rows), np.nan)
        for i in np.flatnonzero(varies):
            denominator = float(np.dot(x[i], x[i]))
            if denominator > 1e-15:
                beta[i] = np.dot(x[i], y[i]) / denominator
        row, col = np.nonzero(mask)
        output[rows[row], col] = (y - beta[:, None] * x).ravel()
    return pd.DataFrame(output, index=index, columns=columns)
