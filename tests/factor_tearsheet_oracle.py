"""Pre-optimization pandas oracle for the tear-sheet paths and lag diagnostics."""

import math

import numpy as np
import pandas as pd

from autoquant.factor.factor_tearsheet import (
    MIN_GROUP_MEMBERS,
    MIN_SAMPLE_BARS,
    SCHEMA_VERSION,
    SPLITS,
    factor_outcome_panels,
    latest_cross_section,
    purged_split_masks,
    quantile_count,
    statistic,
    summarize_path,
)


def rank_correlation(left, right):
    """Per-bar Spearman on finite paired names, average ties, minimum four."""
    paired = left.notna() & right.notna()
    a, b = left.where(paired), right.where(paired)
    values = a.rank(axis=1).corrwith(b.rank(axis=1), axis=1)
    return values.where(paired.sum(axis=1) >= 4).replace([np.inf, -np.inf], np.nan)


def group_path(factors, outcomes, count, cost_model=None):
    """Equal-name groups; turnover counts entrants/current members, not trades.

    Stable factor order retains asset-column order for ties (legacy convention).
    A sparse bar is refused as a whole; the next turnover has no predecessor.
    Long/short targets are +1/-1 funded units, two units gross. Linear cost is
    sum(abs(target-current_target))*bps/10000, including opening from cash.
    This is a target-change diagnostic without drift, fills, borrow or exits.
    """
    rows, previous, growth = [], None, np.ones(count + 2)
    refused = 0
    for timestamp in factors.index:
        pair = pd.DataFrame(
            {"factor": factors.loc[timestamp], "outcome": outcomes.loc[timestamp]}
        ).dropna()
        if len(pair) < count * MIN_GROUP_MEMBERS or pair.factor.nunique() < count:
            refused += 1
            previous = None
            continue
        ordered = pair.sort_values("factor", kind="mergesort")
        groups = [ordered.iloc[g] for g in np.array_split(np.arange(len(pair)), count)]
        names = [set(g.index) for g in groups]
        means = [float(g.outcome.mean()) for g in groups]
        turnover = (
            [len(now - before) / len(now) for now, before in zip(names, previous)]
            if previous
            else [None] * count
        )
        weights = {
            a: (1 / len(names[-1]) if a in names[-1] else -1 / len(names[0]))
            for a in names[0] | names[-1]
        }
        old = (
            {
                a: (
                    1 / len(previous[-1])
                    if a in previous[-1]
                    else -1 / len(previous[0])
                )
                for a in previous[0] | previous[-1]
            }
            if previous
            else {}
        )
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
        previous = names
    return rows, refused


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
    ic = {h: rank_correlation(factors, outcomes[h]) for h in horizons}
    # Signal delay: the factor k rows earlier against the primary outcome now.
    delayed = {
        k: rank_correlation(factors.shift(k), outcomes[primary])
        for k in range(maximum + 1)
    }
    # Rank once on each full bar, then correlate ranks on common names. This
    # follows Alphalens rank autocorrelation even for a changing universe.
    ranks = factors.rank(axis=1, method="average")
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
        path, refused = group_path(
            factors.loc[selected],
            outcomes[primary].loc[selected],
            count,
            cost_model if outcome == "forward-return" else None,
        )
        split_ranks = ranks.loc[labels == split]
        autocorrelation = []
        for lag in horizons:
            previous = split_ranks.shift(lag)
            common = split_ranks.notna() & previous.notna()
            values = split_ranks.corrwith(previous, axis=1).where(
                common.sum(axis=1) >= 4
            )
            autocorrelation.append({"lag": lag, **statistic(values)})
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
        }
    base["latestCrossSection"] = latest_cross_section(factors, count, masks[primary])
    return {**base, "status": "available", "reason": None}
