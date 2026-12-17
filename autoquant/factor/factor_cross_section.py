"""Apply a Study's dated cross-section to prediction scores, never to outcome prices."""

import json
import math
from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

import autoquant.data.cross_section_contract as contract
import autoquant.cli.progress as progress
from autoquant.factor.factor_runtime import FactorRuntimeError

CROSS_SECTION_ARTIFACT = {
    "kind": "factor-cross-section",
    "path": "factor-cross-section.json",
    "description": "Declared signal-bar eligibility, transforms and primary-pair accounting",
}
REASONS = (
    "notMember",
    "suspended",
    "specialTreatment",
    "limitLocked",
    "newlyListed",
    "onePriceBar",
    "candidateMissing",
    "unlabelled",
    "smallGroup",
    "belowMinimum",
)
COUNT_COLUMNS = (
    "observed",
    *REASONS,
    "evaluated",
    "paired",
    "tableMembers",
    "coveredMembers",
    "clippedLow",
    "clippedHigh",
    "tied",
    "tieCut",
    "zeroed",
    "exitBarFlagged",
)
ORDER = [
    "membership",
    "status",
    "listing-age",
    "one-price-bar",
    "candidate-missing",
    "group-label",
    "group-size",
    "minimum-names",
    "robust-centre",
    "group-demean",
    "final-clip",
]
MIN_NAMES = 4
MIN_GROUP = 2
ZERO_TOLERANCE = 1e-12
MAX_BARS = 100_000
MAX_ARTIFACT_BYTES = 8 * 1024 * 1024


@dataclass
class _State:
    summary: dict
    days: list[str]
    counts: dict[str, np.ndarray]
    eligible: pd.DataFrame
    exit_flags: np.ndarray
    quantiles: int


def _bound_table(declaration, window, frames, predictions, claim, mode, root):
    raw = None
    if isinstance(declaration, dict) and "table" in declaration:
        try:
            with (Path(root) / contract.TABLE_PATH).open("rb") as file:
                raw = file.read(contract.MAX_TABLE_BYTES + 1)
        except OSError as error:
            raise FactorRuntimeError(
                "factor.cross-section-binding", f"intake.cross-section-table: {error}"
            ) from error
    issues = contract.binding_issues(
        declaration,
        raw,
        window,
        {a: len(f) for a, f in frames.items()},
        predictions,
        claim["claim"],
        mode,
    )
    if issues:
        raise FactorRuntimeError(
            "factor.cross-section-binding",
            "; ".join(f"{i.code} {i.path}: {i.message}" for i in issues),
        )
    return json.loads(raw) if raw is not None else None


def _table_evidence(declared, table, window):
    universe = declared.get("universe", {})
    exclude = declared.get("exclude", ())
    header = None
    snapshots = constant_labels = False
    if table is not None:
        header = {
            **declared["table"],
            **{k: table[k] for k in ("name", "coverage", "source")},
            "authenticated": False,
        }
        for kind, name, field, rows, optional in (
            ("universes", universe.get("name"), "universe", "members", "snapshotDates"),
            (
                "groups",
                declared.get("neutralize", {}).get("groups"),
                "groups",
                "labels",
                "asOf",
            ),
        ):
            if name is None:
                continue
            section = table[kind][name]
            changes = sum(
                window["start"] < row[key] < window["end"]
                for row in section[rows]
                for key in ("from", "to")
            )
            header[field] = {
                "name": name,
                "coverage": section.get("coverage", table["coverage"]),
                "changesInWindow": changes,
            }
            if optional in section:
                header[field][optional] = section[optional]
            if kind == "universes":
                snapshots = optional in section
            else:
                constant_labels = changes == 0
        statuses = {
            r: {"coverage": table["status"][r].get("coverage", table["coverage"])}
            for r in contract.STATUS_REASONS
            if r in exclude
        }
        if statuses:
            header["status"] = statuses
    conditions = (
        (True, "caller-supplied-not-authenticated"),
        (universe, "candidate-context-includes-non-members"),
        (table is not None, "candidate-process-can-read-table"),
        (
            universe.get("membership") == "constant-in-window",
            "universe-membership-constant-in-window",
        ),
        (snapshots, "membership-held-constant-between-snapshots"),
        (constant_labels, "group-labels-constant-in-window"),
        (universe.get("coverage") == "partial", "partial-universe-coverage"),
        ("one-price-bar" in exclude, "one-price-bar-is-not-a-limit-test"),
        ("suspended" in exclude, "suspended-rule-needs-observed-rows"),
        (
            "winsorize_tail_bps" in declared and "neutralize" not in declared,
            "winsorize-alone-moves-rank-ic-only-through-ties",
        ),
    )
    return header, [text for condition, text in conditions if condition]


def _interval_grid(rows, days, assets, *, groups=False, member_counts=None):
    """Paint inclusive intervals on the actual timeline. Unheld members still count."""
    cols = {a: i for i, a in enumerate(assets)}
    grid = np.zeros((len(days), len(assets)), dtype=np.int32 if groups else bool)
    codes = {}
    for row in rows:
        start, stop = bisect_left(days, row["from"]), bisect_right(days, row["to"])
        if member_counts is not None:
            member_counts[start] += 1
            member_counts[stop] -= 1
        if (column := cols.get(row["asset"])) is not None:
            value = codes.setdefault(row["label"], len(codes) + 1) if groups else True
            grid[start:stop, column] = value
    return grid


def _observed_bars(panel, frames, need_price):
    observed = np.zeros(panel.shape, dtype=bool)
    flat = np.zeros_like(observed) if need_price else None
    for j, asset in enumerate(panel.columns):
        frame = frames[asset]
        rows = panel.index.get_indexer(pd.DatetimeIndex(frame["timestamp"]))
        # The Judge supplies the union timeline and a validated close for every row.
        observed[rows, j] = frame["close"].notna().to_numpy()
        if need_price:
            flat[rows, j] = frame["high"].to_numpy() == frame["low"].to_numpy()
    return observed, flat


def eligibility(declared, table, panel, frames, days):
    exclude = declared.get("exclude", ())
    observed, flat = _observed_bars(panel, frames, "one-price-bar" in exclude)
    live = observed.copy()
    exit_flags = np.zeros_like(observed)
    counts = {key: np.zeros(len(days), dtype=np.int64) for key in COUNT_COLUMNS}
    counts["observed"] = observed.sum(axis=1)

    def remove(reason, mask):
        counts[reason] = (live & mask).sum(axis=1)
        live[mask] = False

    def flag(reason, mask):
        # A dated caller flag can exist without an observed price at the exit.
        exit_flags[mask] = True
        remove(reason, mask)

    if universe := declared.get("universe"):
        deltas = np.zeros(len(days) + 1, dtype=np.int64)
        members = _interval_grid(
            table["universes"][universe["name"]]["members"],
            days,
            panel.columns,
            member_counts=deltas,
        )
        counts["tableMembers"] = deltas[:-1].cumsum()
        counts["coveredMembers"] = members.sum(axis=1)
        flag("notMember", ~members)
    for reason, name in zip(contract.STATUS_REASONS, REASONS[1:4], strict=True):
        if reason in exclude:
            flag(
                name,
                _interval_grid(
                    table["status"][reason]["intervals"], days, panel.columns
                ),
            )
    if "newly-listed" in exclude:
        listed = np.array(
            [table["listed"].get(a) for a in panel.columns], dtype="datetime64[D]"
        )
        ages = np.array(days, dtype="datetime64[D]")[:, None] - listed
        flag("newlyListed", ~(ages >= np.timedelta64(declared["min_listed_days"], "D")))
    if flat is not None:
        flag("onePriceBar", flat)
    remove("candidateMissing", panel.isna().to_numpy())
    labels = None
    if neutralize := declared.get("neutralize"):
        labels = _interval_grid(
            table["groups"][neutralize["groups"]]["labels"],
            days,
            panel.columns,
            groups=True,
        )
        remove("unlabelled", labels == 0)
        for i, (row, group) in enumerate(zip(live, labels, strict=True)):
            idx = np.flatnonzero(row)
            _, inverse, sizes = np.unique(
                group[idx], return_inverse=True, return_counts=True
            )
            small = idx[sizes[inverse] < MIN_GROUP]
            row[small] = False
            counts["smallGroup"][i] = small.size
    n = live.sum(axis=1)
    below = n < MIN_NAMES
    counts["belowMinimum"] = np.where(below, n, 0)
    live[below] = False
    counts["evaluated"] = np.where(below, 0, n)
    return live, labels, counts, exit_flags


def winsor_bounds(values, bps):
    x = np.sort(values)
    j, remainder = divmod(bps * (len(x) - 1), 10_000)
    g = remainder / 10_000
    return x[j] + g * (x[j + 1] - x[j]), x[-1 - j] - g * (x[-1 - j] - x[-2 - j])


def group_demean(values, centres, labels):
    """Subtract each group's robust centre from its raw values, with no absolute floor."""
    order = np.argsort(labels, kind="stable")
    sorted_labels = labels[order]
    starts = np.r_[0, np.flatnonzero(sorted_labels[:-1] != sorted_labels[1:]) + 1]
    stops = np.r_[starts[1:], len(order)]
    sizes = stops - starts
    sorted_centres = centres[order]
    means = [
        math.fsum(sorted_centres[a:b]) / (b - a)
        for a, b in zip(starts, stops, strict=True)
    ]
    tolerance = ZERO_TOLERANCE * np.maximum.reduceat(np.abs(sorted_centres), starts)
    residual = values[order] - np.repeat(means, sizes)
    zero = np.abs(residual) <= np.repeat(tolerance, sizes)
    residual[zero] = 0.0
    result = np.empty_like(residual)
    result[order] = residual
    return result, int(zero.sum())


def _transform(panel, live, labels, bps, counts):
    raw = panel.to_numpy(dtype=float)
    output = np.where(live, raw, np.nan)
    if labels is not None or bps is not None:
        for i in np.flatnonzero(counts["evaluated"]):
            mask = live[i]
            v = raw[i, mask]
            if bps is not None:
                lo, hi = winsor_bounds(v, bps)
            if labels is not None:
                centres = v if bps is None else np.clip(v, lo, hi)
                v, counts["zeroed"][i] = group_demean(v, centres, labels[i, mask])
                if bps is not None:
                    lo, hi = winsor_bounds(v, bps)
            if bps is not None:
                counts["clippedLow"][i] = np.count_nonzero(v < lo)
                counts["clippedHigh"][i] = np.count_nonzero(v > hi)
                v = np.clip(v, lo, hi)
            output[i, mask] = v
    return pd.DataFrame(output, index=panel.index, columns=panel.columns)


def declare_cross_section(
    study, factor_panel, frames, evaluation_mode, factor_claim, project_root
):
    judge = study["judge"]
    if "cross_section" not in judge:
        return factor_panel, None
    declared = judge["cross_section"]
    window = study["dataset"]["time_range"]
    table = _bound_table(
        declared,
        window,
        frames,
        factor_panel.columns,
        factor_claim,
        evaluation_mode,
        project_root,
    )
    if len(factor_panel) > MAX_BARS:
        raise FactorRuntimeError(
            "factor.cross-section", "Accounting exceeds 100,000 bars."
        )
    index = factor_panel.index
    if index.tz is not None or not index.is_normalized or not index.is_unique:
        raise FactorRuntimeError(
            "factor.cross-section-binding",
            "study.cross-section-daily: expected one timezone-naive midnight bar per date.",
        )
    days = index.strftime("%Y-%m-%d").tolist()
    live, labels, counts, flags = eligibility(
        declared, table, factor_panel, frames, days
    )
    panel = _transform(
        factor_panel, live, labels, declared.get("winsorize_tail_bps"), counts
    )
    header, limits = _table_evidence(declared, table, window)
    summary = {
        "method": contract.METHOD,
        "authority": "protocol-accounting; counts are diagnostic-only",
        "declared": declared,
        "order": ORDER,
        "constants": {
            "minimumNames": MIN_NAMES,
            "minimumGroupNames": MIN_GROUP,
            "relativeZeroTolerance": ZERO_TOLERANCE,
        },
        "statusBar": "signal-bar-equals-entry-bar-close-to-close",
        "components": "eligibility-mask-only-raw-values",
        "tieAccounting": "primary-horizon-undelayed-paired-set",
        "table": header,
        "limits": limits,
        "population": {
            "datasetAssets": len(frames),
            "predictionAssets": len(panel.columns),
        },
    }
    state = _State(
        summary,
        days,
        counts,
        pd.DataFrame(live, index=panel.index, columns=panel.columns),
        flags,
        judge.get("quantiles", 3),
    )
    progress.mark("cross-section-applied")
    return panel, state


def mask_components(component_panels, state):
    if state is None:
        return component_panels
    return {
        name: panel.where(state.eligible) for name, panel in component_panels.items()
    }


def tie_cut(values, quantiles):
    """Count paired names in a tie, and whether a tear-sheet partition cuts one."""
    x = np.sort(values)
    equal = x[1:] == x[:-1]
    tied = int(np.count_nonzero(np.r_[False, equal] | np.r_[equal, False]))
    if not tied or len(x) - np.count_nonzero(equal) < quantiles:
        return tied, 0
    width, extra = divmod(len(x), quantiles)
    groups = np.arange(1, quantiles)
    edges = width * groups + np.minimum(groups, extra)
    return tied, int(equal[edges - 1].any())


def _split_counts(counts, mask):
    totals = {k: int(v[mask].sum()) for k, v in counts.items()}
    observed, evaluated = totals["observed"], totals["evaluated"]
    members, covered = totals["tableMembers"], totals["coveredMembers"]
    return {
        "bars": int(mask.sum()),
        "barsEvaluated": int(np.count_nonzero(counts["evaluated"][mask])),
        "barsBelowMinimum": int(np.count_nonzero(counts["evaluated"][mask] == 0)),
        "observedCells": observed,
        "removed": {k: totals[k] for k in REASONS},
        "evaluatedCells": evaluated,
        "pairedCells": totals["paired"],
        "lossShare": 1 - evaluated / observed if observed else None,
        "membership": {
            "tableMemberCells": members,
            "coveredMemberCells": covered,
            "coverage": covered / members if members else None,
        },
        **{
            k: totals[k]
            for k in ("clippedLow", "clippedHigh", "tied", "zeroed", "exitBarFlagged")
        },
        "tieCutBars": totals["tieCut"],
    }


def publish_cross_section(
    state,
    factor_panel,
    primary_outcomes,
    primary_split_masks,
    primary_horizon,
    input_hash,
    artifacts_dir,
):
    counts = state.counts.copy()
    values = factor_panel.to_numpy()
    paired = (
        state.eligible.to_numpy()
        & primary_outcomes.reindex_like(factor_panel).notna().to_numpy()
    )
    counts["paired"] = paired.sum(axis=1)
    counts["tied"], counts["tieCut"] = np.array(
        [
            tie_cut(row[mask], state.quantiles)
            for row, mask in zip(values, paired, strict=True)
        ],
        dtype=np.int64,
    ).T
    flags = np.zeros(len(values), dtype=np.int64)
    flags[:-primary_horizon] = (
        state.eligible.to_numpy()[:-primary_horizon]
        & state.exit_flags[primary_horizon:]
    ).sum(axis=1)
    counts["exitBarFlagged"] = flags
    split = np.full(len(values), "purged", dtype=object)
    splits = {}
    for name, selection in primary_split_masks.items():
        mask = selection.reindex(factor_panel.index).to_numpy(dtype=bool)
        split[mask] = name
        splits[name] = _split_counts(counts, mask)
    summary = {**state.summary, "splits": splits}
    numbers = np.column_stack([counts[k] for k in COUNT_COLUMNS]).tolist()
    bars = [
        [day, label, *row]
        for day, label, row in zip(state.days, split, numbers, strict=True)
    ]
    evidence = {
        **summary,
        "barColumns": ["timestamp", "split", *COUNT_COLUMNS],
        "bars": bars,
    }
    data = json.dumps(
        {"schemaVersion": 1, "inputHash": input_hash, "evidence": evidence},
        allow_nan=False,
        separators=(",", ":"),
    ).encode("utf-8")
    if len(data) > MAX_ARTIFACT_BYTES:
        raise FactorRuntimeError("factor.cross-section", "Accounting exceeds 8 MiB.")
    (Path(artifacts_dir) / CROSS_SECTION_ARTIFACT["path"]).write_bytes(data)
    return summary
