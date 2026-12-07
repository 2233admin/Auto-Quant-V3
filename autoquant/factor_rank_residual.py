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
    for i, mask in enumerate(paired.to_numpy()):
        if np.count_nonzero(mask) < max(2, minimum_assets):
            continue
        # dropna preserved intersection order. Compact *before* mean and dot:
        # padding, sorting, or summing products across a matrix can change the bits.
        y = y_rank[i, mask]
        x = x_rank[i, mask]
        if y.max() == y.min() or x.max() == x.min():
            continue
        y -= y.mean()
        x -= x.mean()
        denominator = float(np.dot(x, x))
        if denominator > 1e-15:
            beta = float(np.dot(x, y) / denominator)
            output[i, mask] = y - beta * x
    return pd.DataFrame(output, index=index, columns=columns)
