"""Judge-owned Factor tear-sheet diagnostics, independent of selection.

Formula references: JoinQuant/jqfactor_analyzer (MIT), performance.py;
Alphalens / alphalens-reloaded (Apache-2.0), performance.py. This is an
independent implementation, not copied source. See THIRD_PARTY_NOTICES.md.
Core deliberately retains split purging, stable ordinal bins, raw (not
demeaned/annualized) outcomes and per-bar diagnostic compounding.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pandas as pd

from . import factor_half_life, progress
from .project_templates.ohlcv_factor_lab.factor_diagnostics import (
    factor_outcome_panels,
    purged_split_masks,
)
from .studies import QUANTILE_CHOICES, QUANTILE_CHOICE_MESSAGE

ARTIFACT_KIND = "factor-tear-sheet"
# Version 2 adds per-split `signalDelay` and top-level `latestCrossSection`.
# `latestCrossSection.ranked` was added to version 2 later; readers accept
# its absence, so earlier version 2 artifacts stay readable.
# Version 3 adds per-split `delayHalfLife` (see factor_half_life.py).
SCHEMA_VERSION = 3
MAX_CROSS_SECTION = 256
MIN_GROUP_MEMBERS = 1
MIN_SAMPLE_BARS = 20
SPLITS = ("train", "validation", "test")


def quantile_count(study):
    """Absent fields preserve the original Study bytes and mean three groups."""
    value = study["judge"].get("quantiles", 3)
    if type(value) is not int or value not in QUANTILE_CHOICES:
        raise ValueError(QUANTILE_CHOICE_MESSAGE)
    return value


def published_cost_model(study, root):
    """Only explicitly locked mandate/request costs apply; never use defaults."""
    relative = "strategies/portfolio-mandate.json"
    paths = study.get("dependencies", {}).get("paths", [])
    if relative in paths:
        policy = json.loads((Path(root) / relative).read_text(encoding="utf-8"))[
            "implementationPolicy"
        ]
    else:
        relative = (study.get("research_request") or {}).get("path")
        if relative not in paths:
            return None
        request = json.loads((Path(root) / relative).read_text(encoding="utf-8"))
        supplied = request.get("portfolioPolicy")
        if not isinstance(supplied, dict) or "baseCostBps" not in supplied:
            return None
        # The existing request-bound baseCostBps contract is linear notional.
        policy = {
            "costModel": "linear-traded-notional-v1",
            "baseCostBps": supplied["baseCostBps"],
        }
    bps = policy["baseCostBps"]
    if (
        policy["costModel"] != "linear-traded-notional-v1"
        or type(bps) not in (int, float)
        or not math.isfinite(bps)
        or bps < 0
    ):
        raise ValueError("Unsupported locked Factor cost model")
    return {"model": policy["costModel"], "baseCostBps": bps, "source": relative}


def _pandas_spearman(left, right):
    paired = left.notna() & right.notna()
    a, b = left.where(paired), right.where(paired)
    values = a.rank(axis=1).corrwith(b.rank(axis=1), axis=1)
    return values.where(paired.sum(axis=1) >= 4).replace([np.inf, -np.inf], np.nan)


def _rank_cacheable(left, right):
    # In particular, where/shift can upcast int64 columns and *create* ties
    # above 2**53. Rank before masking only for already-floating panels.
    # When this isn't a fast-path pair, preserve pandas' label alignment too.
    return (
        left.index.equals(right.index)
        and left.columns.equals(right.columns)
        and left.dtypes.eq(np.dtype("float64")).all()
        and right.dtypes.eq(np.dtype("float64")).all()
    )


class _RankPanel:
    """Full-bar average ranks and the reusable part of pandas' Pearson formula."""

    def __init__(self, frame):
        self.ranks = frame.rank(axis=1).to_numpy()
        n = self.ranks.shape[1]
        self.count = np.count_nonzero(~np.isnan(self.ranks), axis=1)
        # In a complete row the mean is (n+1)/2 even with average ties.
        # Thus the centered ranks are exact half-integers. Incomplete rows
        # are handled separately on the actual paired population below.
        self.centered = self.ranks - (n + 1) / 2
        # Use the same std implementation as corrwith, including pandas'
        # optional accelerated backend when enabled in the calling process.
        self.std = pd.DataFrame(self.ranks).T.std().to_numpy()

    def correlate(self, other, lag=0, *, rerank=True):
        """Self at t-lag vs other at t. Result indexed by t (leading NaNs)."""
        length, width = self.ranks.shape
        values = np.full(length, np.nan)
        if width < 4 or lag >= length:
            return values
        left, right = slice(0, length - lag), slice(lag, length)
        na, nb = self.count[left], other.count[right]
        use_pandas = (na < width) | (nb < width)
        # n**3 bounds the sum of absolute products in units of quarter-ranks.
        # Only reorder sums when the integer partial sums fit in a double.
        if width**3 <= 2**53:
            a, b = self.centered[left], other.centered[right]
            numerator = np.einsum("ij,ij->i", a, b)
            first, second = self.std[left], other.std[right]
            if not rerank:  # Autocorrelation: current.corrwith(previous).
                first, second = second, first
            denom = (width - 1) * first * second
            np.divide(numerator, denom, out=values[right], where=denom > 0)
        else:
            use_pandas[:] = True
        sparse = use_pandas & (na >= 4) & (nb >= 4)
        if sparse.any():
            a = pd.DataFrame(self.ranks[left][sparse])
            b = pd.DataFrame(other.ranks[right][sparse])
            if rerank:
                # Ranking the full ranks again after intersection is the
                # same as ranking the original paired values, including ties.
                paired_values = _pandas_spearman(a, b)
            else:
                common = a.notna() & b.notna()
                paired_values = b.corrwith(a, axis=1).where(common.sum(axis=1) >= 4)
            values[right][sparse] = paired_values.to_numpy()
        return values


def rank_correlation(left, right):
    """Per-bar Spearman on paired names, average ties, minimum four."""
    if not _rank_cacheable(left, right):
        return _pandas_spearman(left, right)
    return pd.Series(_RankPanel(left).correlate(_RankPanel(right)), index=left.index)


def statistic(values):
    clean = pd.Series(values, dtype=float).dropna()
    n = len(clean)
    return {
        "value": float(clean.mean()) if n else None,
        "observations": n,
        "shortSample": n < MIN_SAMPLE_BARS,
    }


def _pandas_groups(factors, outcomes, count):
    """Let pandas perform dtype-specific selection/means off the float64 path."""
    for timestamp in factors.index:
        pair = pd.DataFrame(
            {"factor": factors.loc[timestamp], "outcome": outcomes.loc[timestamp]}
        ).dropna()
        if len(pair) < count * MIN_GROUP_MEMBERS or pair.factor.nunique() < count:
            yield None
            continue
        ordered = pair.sort_values("factor", kind="mergesort")
        groups = [ordered.iloc[g] for g in np.array_split(np.arange(len(pair)), count)]
        yield [g.index for g in groups], [float(g.outcome.mean()) for g in groups]


def _ordered_groups(factors, outcomes, count):
    """Batch stable sorts and equal-name means for bars of the same size."""
    if not (
        factors.dtypes.eq(np.dtype("float64")).all()
        and outcomes.dtypes.eq(np.dtype("float64")).all()
    ):
        return _pandas_groups(factors, outcomes, count)
    if not factors.index.equals(outcomes.index):
        outcomes = outcomes.loc[factors.index]
    if not factors.columns.equals(outcomes.columns):
        # The old per-bar two-Series DataFrame used their sorted union.
        factors, outcomes = factors.align(outcomes, axis=1, join="outer")
    f, y = factors.to_numpy(), outcomes.to_numpy()
    valid = factors.notna().to_numpy() & outcomes.notna().to_numpy()
    n = valid.sum(axis=1)
    ranks = np.argsort(f, axis=1, kind="stable")
    assets = factors.columns.to_numpy(dtype=object)
    groups = [None] * len(f)
    for size in np.unique(n):
        if size < count * MIN_GROUP_MEMBERS:
            continue
        bars = np.flatnonzero(n == size)
        order = ranks[bars]
        if size != f.shape[1]:
            # Retain the relative ordering of the paired names only.
            order = order[np.take_along_axis(valid[bars], order, axis=1)].reshape(
                -1, size
            )
        ordered = np.take_along_axis(f[bars], order, axis=1)
        distinct = 1 + (ordered[:, 1:] != ordered[:, :-1]).sum(axis=1)
        accepted = distinct >= count
        bars, order = bars[accepted], order[accepted]
        values = np.take_along_axis(y[bars], order, axis=1)
        # As in array_split, the first (size % count) bins get one extra.
        ends = np.cumsum([size // count + (i < size % count) for i in range(count)])
        slices = [slice(int(a), int(b)) for a, b in zip([0, *ends[:-1]], ends)]
        means = np.column_stack([values[:, s].mean(axis=1) for s in slices])
        for i, names, row_means in zip(bars, assets[order].tolist(), means.tolist()):
            groups[i] = [names[s] for s in slices], row_means
    return groups


def group_path(factors, outcomes, count, cost_model=None):
    """Equal-name groups; turnover counts entrants/current members, not trades.

    Stable factor order retains asset-column order for ties (legacy convention).
    A sparse bar is refused as a whole; the next turnover has no predecessor.
    Long/short targets are +1/-1 funded units, two units gross. Linear cost is
    sum(abs(target-current_target))*bps/10000, including opening from cash.
    This is a target-change diagnostic without drift, fills, borrow or exits.
    """
    rows, previous, growth = [], None, np.ones(count + 2)
    old = {}
    refused = 0
    for timestamp, bar in zip(factors.index, _ordered_groups(factors, outcomes, count)):
        if bar is None:
            refused += 1
            previous, old = None, {}
            continue
        groups, means = bar
        # Insertion order in these sets and both key unions below determines
        # the addition order (and last bits) of legacy tradedNotional.
        names = [set(g) for g in groups]
        turnover = (
            [len(now - before) / len(now) for now, before in zip(names, previous)]
            if previous
            else [None] * count
        )
        weights = {
            a: (1 / len(names[-1]) if a in names[-1] else -1 / len(names[0]))
            for a in names[0] | names[-1]
        }
        traded = sum(
            abs(weights.get(a, 0) - old.get(a, 0)) for a in weights.keys() | old.keys()
        )
        gross = means[-1] - means[0]
        net = (
            gross - traded * cost_model["baseCostBps"] / 10000
            if cost_model is not None
            else None
        )
        steps = means + [gross, net if net is not None else 0]
        # Insolvent diagnostic paths are unavailable, never clipped to zero.
        growth = np.where(
            (growth > 0) & (np.asarray(steps) > -1),
            growth * (1 + np.asarray(steps)),
            np.nan,
        )
        finite = lambda v: float(v) if math.isfinite(v) else None
        rows.append(
            {
                "timestamp": timestamp.isoformat(),
                "groupReturns": means,
                "groupSizes": [len(g) for g in groups],
                "turnover": turnover,
                "gross": gross,
                "net": net,
                "tradedNotional": traded,
                "groupCumulative": [finite(v) for v in growth[:count]],
                "grossCumulative": finite(growth[-2]),
                "netCumulative": finite(growth[-1]) if net is not None else None,
            }
        )
        previous, old = names, weights
    return rows, refused


def summarize_path(rows, count):
    return {
        "observations": len(rows),
        "shortSample": len(rows) < MIN_SAMPLE_BARS,
        "quantileMeans": [
            statistic([r["groupReturns"][q] for r in rows]) for q in range(count)
        ],
        "meanTurnover": [
            statistic([r["turnover"][q] for r in rows]) for q in range(count)
        ],
        "longShortGross": statistic([r["gross"] for r in rows]),
        "longShortNet": statistic([r["net"] for r in rows]),
    }


def latest_cross_section(factors, count, masks):
    """Factor values of the last bar with any finite value; no outcome is read.

    Groups follow `group_path`: stable ascending factor order (ties keep
    asset-column order), ordinal `array_split`, group 1 lowest, and the same
    refusal rule applied to the factor values alone. Rank 1 is the highest
    factor; rank is the reverse of that stable order, so groups never rise as
    rank increases. At most the 256 highest-ranked names are listed: `total`
    rows of the `ranked` names that have a finite factor on that bar.
    """
    numeric = factors.astype(float)
    finite = numeric.where(np.isfinite(numeric))
    present = finite.notna().any(axis=1)
    if not present.any():
        raise ValueError("Factor panel has no finite value")
    timestamp = present.index[present.to_numpy()][-1]
    ordered = finite.loc[timestamp].dropna().sort_values(kind="mergesort")
    n = len(ordered)
    groups = [None] * n
    if n >= count * MIN_GROUP_MEMBERS and ordered.nunique() >= count:
        for group, members in enumerate(np.array_split(np.arange(n), count), 1):
            for position in members:
                groups[position] = group
    rows = [
        {"asset": str(asset), "factor": float(value), "rank": n - p, "group": groups[p]}
        for p, (asset, value) in enumerate(ordered.items())
    ][::-1][:MAX_CROSS_SECTION]
    return {
        "timestamp": timestamp.isoformat(),
        "split": next((s for s in SPLITS if masks[s].loc[timestamp]), None),
        "quantiles": count,
        "total": len(rows),
        "ranked": n,
        "assets": rows,
    }


def compute_tearsheet(
    study, factors, closes, horizon, outcome, evaluation_mode, cost_model=None
):
    count = quantile_count(study)
    maximum = max(horizon["diagnosticForwardBars"])
    primary = horizon["primaryForwardBars"]
    base = {
        "schemaVersion": SCHEMA_VERSION,
        "quantiles": count,
        "primaryHorizon": primary,
        "maximumLag": maximum,
        "minimumGroupMembers": MIN_GROUP_MEMBERS,
        "minimumSampleBars": MIN_SAMPLE_BARS,
        "outcome": outcome,
        "authority": "diagnostic-only",
        "costModel": cost_model,
        "splits": {},
        "latestCrossSection": None,
    }
    if evaluation_mode != "cross-sectional":
        return {
            **base,
            "status": "protocol-unavailable",
            "reason": "cross-sectional-population-required",
        }
    if len(factors.columns) < count * MIN_GROUP_MEMBERS:
        raise ValueError(
            f"{count} quantiles require at least {count * MIN_GROUP_MEMBERS} prediction assets"
        )
    horizons = tuple(range(1, maximum + 1))
    outcomes = factor_outcome_panels(closes, outcome, horizons)
    masks, _, labels = purged_split_masks(pd.DatetimeIndex(factors.index), horizons)
    ranks = _RankPanel(factors)
    if _rank_cacheable(factors, outcomes[primary]):
        target = _RankPanel(outcomes[primary])
        ic = {
            h: pd.Series(
                ranks.correlate(target if h == primary else _RankPanel(outcomes[h])),
                index=factors.index,
            )
            for h in horizons
        }
        delayed = {
            k: pd.Series(ranks.correlate(target, k), index=factors.index)
            for k in horizons
        }
    else:
        # Labeled alignment and dtype promotion must precede ranking here.
        ic = {h: _pandas_spearman(factors, outcomes[h]) for h in horizons}
        delayed = {
            k: _pandas_spearman(factors.shift(k), outcomes[primary]) for k in horizons
        }
    delayed[0] = ic[primary]
    # Autocorrelation compares full ranks without re-ranking common names.
    # Legacy corrwith places current ranks first (denominator order matters).
    auto = {
        h: pd.Series(ranks.correlate(ranks, h, rerank=False), index=factors.index)
        for h in horizons
    }
    for split in SPLITS:
        selected = masks[primary][split]
        # Both the delayed and the current bar stay inside this split's mask.
        signal_delay = [
            {
                "delay": k,
                **statistic(
                    delayed[k].loc[selected & selected.shift(k, fill_value=False)]
                ),
            }
            for k in range(maximum + 1)
        ]
        rows = selected.to_numpy(dtype=bool)
        delay_matrix = np.column_stack(
            [
                delayed[k]
                .where(selected & selected.shift(k, fill_value=False))
                .to_numpy(dtype=float)[rows]
                for k in range(maximum + 1)
            ]
        )
        half_life = factor_half_life.estimate(
            delay_matrix, [row["value"] for row in signal_delay], primary
        )
        path, refused = group_path(
            factors.loc[selected],
            outcomes[primary].loc[selected],
            count,
            cost_model if outcome == "forward-return" else None,
        )
        in_split = labels == split
        autocorrelation = [
            {"lag": lag, **statistic(auto[lag].loc[in_split].iloc[lag:])}
            for lag in horizons
        ]
        base["splits"][split] = {
            **summarize_path(path, count),
            "refusedBars": refused,
            "path": path,
            "icDecay": [
                {"horizon": h, **statistic(ic[h].loc[masks[h][split]])}
                for h in horizons
            ],
            "autocorrelation": autocorrelation,
            "signalDelay": signal_delay,
            "delayHalfLife": half_life,
        }
    base["latestCrossSection"] = latest_cross_section(factors, count, masks[primary])
    return {**base, "status": "available", "reason": None}


def summary_of(evidence):
    """Keep full paths only in the artifact, summaries reconciled in Run metrics.

    `signalDelay` stays like `icDecay`; cross-section rows leave like `path`.
    A version-1 evidence has neither key and summarizes exactly as before.
    """
    summary = {
        **evidence,
        "splits": {
            s: {k: v for k, v in data.items() if k != "path"}
            for s, data in evidence["splits"].items()
        },
    }
    cross = evidence.get("latestCrossSection")
    if cross is not None:
        summary["latestCrossSection"] = {
            k: v for k, v in cross.items() if k != "assets"
        }
    return summary


def publish_tearsheet(
    study, factors, closes, horizon, outcome, mode, input_hash, root, artifacts
):
    evidence = compute_tearsheet(
        study,
        factors,
        closes,
        horizon,
        outcome,
        mode,
        published_cost_model(study, root),
    )
    payload = {
        "schemaVersion": SCHEMA_VERSION,
        "inputHash": input_hash,
        "evidence": evidence,
    }
    (Path(artifacts) / "factor-tear-sheet.json").write_text(
        json.dumps(payload, allow_nan=False) + "\n", encoding="utf-8"
    )
    summary = summary_of(evidence)
    progress.mark("tear-sheet-published")
    return summary
