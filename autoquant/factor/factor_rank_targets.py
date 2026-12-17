"""Reuse row ranks across fixed horizons without reusing the wrong pair population."""

import numpy as np

from autoquant.factor.factor_daily_ic import _as_series, daily_rank_correlation


class _Ranks:
    def __init__(self, panel):
        self.panel = panel
        self.count = panel.notna().sum(axis=1).to_numpy()
        width = panel.shape[1]
        self.centered = np.array(panel.rank(axis=1), order="C", copy=True)
        self.centered -= (width + 1) / 2
        self.squares = np.einsum("ij,ij->i", self.centered, self.centered)


class RankTargets:
    """A fixed set of outcome panels for a single cross-sectional evidence phase."""

    def __init__(self, outcomes):
        self.targets = {h: _Ranks(target) for h, target in outcomes.items()}

    def correlations(self, panel, *, minimum_assets, constant_left_value=None):
        score = _Ranks(panel)
        return {
            h: self._correlation(score, target, minimum_assets, constant_left_value)
            for h, target in self.targets.items()
        }

    @staticmethod
    def _correlation(score, target, minimum, constant):
        left, right = score.panel, target.panel
        width = left.shape[1]
        if not (
            left.index.equals(right.index)
            and left.columns.equals(right.columns)
            and max(2, minimum) <= width <= 256
        ):
            return daily_rank_correlation(
                left, right, minimum_assets=minimum, constant_left_value=constant
            )
        full = (score.count == width) & (target.count == width)
        # On a complete row of average ranks the mean is exactly (n+1)/2,
        # even with ties. Centered values are half integers. At n<=256 all
        # products and sums are exactly representable regardless of order.
        scale = 1.0 / (width - 1)
        cov = np.einsum("ij,ij->i", score.centered, target.centered) * scale
        with np.errstate(invalid="ignore", divide="ignore"):
            corr = (
                cov / np.sqrt(score.squares * scale) / np.sqrt(target.squares * scale)
            )
        corr = np.clip(corr, -1.0, 1.0)
        if constant is not None:
            corr[full & (score.squares == 0) & (target.squares > 0)] = constant
        partial = ~full & (score.count >= minimum) & (target.count >= minimum)
        if partial.any():
            # Individual panel ranks are invalid on a smaller paired universe.
            sparse = daily_rank_correlation(
                left.loc[partial],
                right.loc[partial],
                minimum_assets=minimum,
                constant_left_value=constant,
            )
            corr[partial] = sparse.reindex(left.index[partial]).to_numpy()
        return _as_series(left.index, corr)
