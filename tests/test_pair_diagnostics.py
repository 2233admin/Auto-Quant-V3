"""Exact differential contract for the cross-sectional branch of pair_diagnostics."""

import math
import unittest

import numpy as np
import pandas as pd

from autoquant.factor.factor_rank_residual import cross_sectional_rank_residual
from autoquant.factor.factor_redundancy import pair_diagnostics


def scalar_diagnostics(target, peer):
    """The pre-batching timestamp loop, including the order of the two means."""

    def rank_corr(a, b):
        if len(a) < 2 or a.nunique() < 2 or b.nunique() < 2:
            return None
        value = a.rank(method="average").corr(b.rank(method="average"))
        return float(value) if math.isfinite(value) else None

    joined = target.join(peer, how="inner", lsuffix="_target", rsuffix="_peer")
    if not joined.empty and not (joined.outcome_target == joined.outcome_peer).all():
        raise ValueError("peer-outcome-mismatch")
    correlations, ics, paired = [], [], 0
    for _, rows in joined.groupby(level="timestamp", sort=True):
        if len(rows) < 4:
            continue
        x, y = rows.factor_target, rows.factor_peer
        corr = rank_corr(x, y)
        if corr is None:
            continue
        correlations.append(corr)
        paired += len(rows)
        assets = rows.index.get_level_values("asset")
        a = pd.DataFrame([x.to_numpy()], columns=assets)
        b = pd.DataFrame([y.to_numpy()], columns=assets)
        residual = cross_sectional_rank_residual(a, b).iloc[0]
        if residual.isna().any():
            continue
        if residual.abs().max() <= 1e-12:
            ics.append(0.0)
        else:
            outcome = pd.Series(rows.outcome_target.to_numpy(), index=residual.index)
            ic = rank_corr(residual, outcome)
            if ic is not None:
                ics.append(ic)
    return {
        "correlation": sum(correlations) / len(correlations) if correlations else None,
        "residualRankIc": sum(ics) / len(ics) if ics else None,
        "observations": len(correlations),
        "pairedAssetObservations": paired,
        "residualObservations": len(ics),
        "residualReason": None,
    }


class PairDiagnosticsDifferentialTests(unittest.TestCase):
    def check_pair(self, target, peer):
        self.assertEqual(
            pair_diagnostics(target, peer, "cross-sectional"),
            scalar_diagnostics(target, peer),
        )

    def test_ragged_shuffled_overlap_ties_and_batch_boundaries(self):
        rng = np.random.default_rng(1709)
        # Different assets in each row: the union is not a panel to materialize.
        # Interleave widths so bucket traversal is not timestamp order.
        widths = np.resize([9, 4, 9, 3, 9, 8], 615)
        widths[0] = 319  # Exercise the padded cell budget as well as the row cap.
        index = pd.MultiIndex.from_arrays(
            [np.repeat(np.arange(len(widths)), widths), np.arange(widths.sum())],
            names=["timestamp", "asset"],
        )
        target = pd.DataFrame(
            {
                "factor": rng.integers(-3, 4, len(index)).astype(float),
                "outcome": rng.normal(size=len(index)),
            },
            index=index,
        )
        peer = target.copy()
        peer["factor"] = rng.integers(-4, 5, len(index)).astype(float)
        # Partial overlap removes actual observations, not just column labels.
        peer = peer.drop(index[::113]).sample(frac=1, random_state=12)
        target = target.sample(frac=1, random_state=15)
        self.check_pair(target, peer)
        self.check_pair(target.iloc[:0], peer)

    def test_null_ranks_constants_and_exact_span(self):
        index = pd.MultiIndex.from_product(
            [range(6), list("fedcba")], names=["timestamp", "asset"]
        )
        x = np.tile([1.0, 2.0, 1.0, 4.0, 3.0, 0.0], (6, 1))
        y = np.tile([2.0, 1.0, 5.0, 4.0, 1.0, 0.0], (6, 1))
        outcome = np.tile([5.0, 1.0, 1.0, 0.0, 1.0, 2.0], (6, 1))
        x[0, 2], y[0, 4] = np.nan, np.nan  # Rank first, then drop unmatched values.
        x[1], y[2] = 4.0, 2.0
        y[3], y[4] = x[3], -x[4]
        outcome[3:] = 7.0  # A zero residual counts even with a constant outcome.
        target = pd.DataFrame(
            {"factor": x.ravel(), "outcome": outcome.ravel()}, index=index
        )
        peer = target.assign(factor=y.ravel())
        self.check_pair(target, peer)
        for t in range(6):
            self.check_pair(target.loc[[t]], peer.loc[[t]])
        target.iloc[0, 1] = np.nan
        peer.iloc[0, 1] = np.nan
        with self.assertRaisesRegex(ValueError, "peer-outcome-mismatch"):
            scalar_diagnostics(target, peer)
        with self.assertRaisesRegex(ValueError, "peer-outcome-mismatch"):
            pair_diagnostics(target, peer, "cross-sectional")

    def test_dtypes_are_not_combined_before_ranking(self):
        rng = np.random.default_rng(1103)
        index = pd.MultiIndex.from_product(
            [range(8), list("gfedcba")], names=["timestamp", "asset"]
        )
        # Distinct adjacent integers collapse to ties if coerced to float64.
        large = np.uint64(2**63) + rng.integers(0, 7, len(index), dtype=np.uint64)
        small = rng.integers(-5, 6, len(index)).astype("float32")
        for factor, style, outcome in [
            (small, small[::-1].astype("float64"), small),
            (small, -small, large),
            (small, small[::-1], large),
            (large, small, large),
            (pd.array(large, dtype="UInt64"), large, small),
        ]:
            with self.subTest(factor=factor.dtype, style=style.dtype):
                target = pd.DataFrame(
                    {"factor": factor, "outcome": outcome}, index=index
                )
                self.check_pair(target, target.assign(factor=style))
