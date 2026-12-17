"""Verify a declared Factor cross-section against a loaded Run, without replaying its Judge."""

import csv
import json
from bisect import bisect_left, bisect_right
from collections import Counter
from datetime import date

import autoquant.data.cross_section_contract as contract

REMOVED = (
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
DIAGNOSTICS = ("clippedLow", "clippedHigh", "tied", "zeroed", "exitBarFlagged")
COLUMNS = [
    "timestamp",
    "split",
    "observed",
    *REMOVED,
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
]
SPLITS = ("train", "validation", "test")
MAX_BARS = 100_000
MAX_BYTES = 8 * 1024 * 1024


def _require(condition, message):
    if not condition:
        raise ValueError(message)


def _same(actual, expected, field):
    # Python equality alone would accept a boolean as an integer count.
    def wire(value):
        return json.dumps(value, sort_keys=True, allow_nan=False)

    _require(wire(actual) == wire(expected), f"Incorrect {field}")


def _file(run, relative):
    from autoquant.core.workspace import confined_path

    _require(relative in run.manifest["files"], f"Missing frozen file: {relative}")
    return confined_path(run.root_dir, relative, relative)


def _artifact(run, kind):
    entries = [a for a in run.result["artifacts"] if a["kind"] == kind]
    _require(len(entries) == 1, f"Expected exactly one {kind} artifact")
    return _file(run, entries[0]["path"])


def _table(run, declared, window, metrics, predictions):
    raw = None
    if "table" in declared:
        path = _file(run, f"inputs/dependency-sources/{contract.TABLE_PATH}")
        with path.open("rb") as stream:
            raw = stream.read(contract.MAX_TABLE_BYTES + 1)
    issues = contract.binding_issues(
        declared,
        raw,
        window,
        {
            asset: stats["observations"]
            for asset, stats in metrics["input_availability"]["by_asset"].items()
        },
        predictions,
        metrics["factor_claim"]["claim"],
        metrics["prediction_universe"]["evaluation_mode"],
    )
    if issues:
        raise ValueError(f"{issues[0].path}: {issues[0].message}")
    return json.loads(raw) if raw is not None else None


def _header_and_limits(declared, table, window):
    universe = declared.get("universe", {})
    exclusions = declared.get("exclude", [])
    header = None
    members = []
    if table is not None:
        header = {
            **declared["table"],
            **{k: table[k] for k in ("name", "coverage", "source")},
            "authenticated": False,
        }
        for key, kind, name, rows, optional in (
            ("universe", "universes", universe.get("name"), "members", "snapshotDates"),
            (
                "groups",
                "groups",
                declared.get("neutralize", {}).get("groups"),
                "labels",
                "asOf",
            ),
        ):
            if name is None:
                continue
            section = table[kind][name]
            header[key] = {
                "name": name,
                "coverage": section.get("coverage", table["coverage"]),
                "changesInWindow": sum(
                    window["start"] < row[bound] < window["end"]
                    for row in section[rows]
                    for bound in ("from", "to")
                ),
            }
            if optional in section:
                header[key][optional] = section[optional]
            if key == "universe":
                members = section[rows]
        statuses = {
            reason: {
                "coverage": table["status"][reason].get("coverage", table["coverage"])
            }
            for reason in contract.STATUS_REASONS
            if reason in exclusions
        }
        if statuses:
            header["status"] = statuses
    conditions = (
        (True, "caller-supplied-not-authenticated"),
        (universe, "candidate-context-includes-non-members"),
        (header is not None, "candidate-process-can-read-table"),
        (
            universe.get("membership") == "constant-in-window",
            "universe-membership-constant-in-window",
        ),
        (
            universe and "snapshotDates" in header["universe"],
            "membership-held-constant-between-snapshots",
        ),
        (
            "neutralize" in declared and header["groups"]["changesInWindow"] == 0,
            "group-labels-constant-in-window",
        ),
        (universe.get("coverage") == "partial", "partial-universe-coverage"),
        ("one-price-bar" in exclusions, "one-price-bar-is-not-a-limit-test"),
        ("suspended" in exclusions, "suspended-rule-needs-observed-rows"),
        (
            "winsorize_tail_bps" in declared and "neutralize" not in declared,
            "winsorize-alone-moves-rank-ic-only-through-ties",
        ),
    )
    return header, [limit for applies, limit in conditions if applies], members


def _boundaries(members):
    return sorted(m["from"] for m in members), sorted(m["to"] for m in members)


def _active(boundaries, day):
    starts, ends = boundaries
    return bisect_right(starts, day) - bisect_left(ends, day)


def _split_summary(totals):
    observed, evaluated = totals["observed"], totals["evaluated"]
    members, covered = totals["tableMembers"], totals["coveredMembers"]
    return {
        "bars": totals["bars"],
        "barsEvaluated": totals["barsEvaluated"],
        "barsBelowMinimum": totals["bars"] - totals["barsEvaluated"],
        "observedCells": observed,
        "removed": {k: totals[k] for k in REMOVED},
        "evaluatedCells": evaluated,
        "pairedCells": totals["paired"],
        "lossShare": 1 - evaluated / observed if observed else None,
        "membership": {
            "tableMemberCells": members,
            "coveredMemberCells": covered,
            "coverage": covered / members if members else None,
        },
        **{k: totals[k] for k in DIAGNOSTICS},
        "tieCutBars": totals["tieCut"],
    }


def _verify_bars(run, evidence, members, predictions, window):
    bars = evidence["bars"]
    _require(
        evidence["barColumns"] == COLUMNS
        and isinstance(bars, list)
        and 0 < len(bars) <= MAX_BARS,
        "Invalid bar grid",
    )
    metrics = run.result["metrics"]
    horizon = metrics["research_horizon"]["primaryForwardBars"]
    windows = metrics["split_protocol"]["horizons"][str(horizon)]
    all_members = _boundaries(members)
    held_members = _boundaries([m for m in members if m["asset"] in predictions])
    totals = {name: Counter() for name in SPLITS}
    previous = ""
    availability = _artifact(run, "factor-availability")
    _require(
        availability.stat().st_size <= 32 * 1024 * 1024,
        "Oversize availability artifact",
    )
    with availability.open(encoding="utf-8", newline="") as stream:
        for values, raw in zip(bars, csv.DictReader(stream), strict=True):
            _require(isinstance(values, list), "Invalid bar row")
            day, split, *counts = values
            row = dict(zip(COLUMNS[2:], counts, strict=True))
            _require(
                date.fromisoformat(day).isoformat() == day
                and previous < day == raw["timestamp"]
                and window["start"] <= day <= window["end"],
                f"Invalid or unmatched date {day}",
            )
            previous = day
            expected_split = next(
                (
                    name
                    for name in SPLITS
                    if windows[name]["signalStart"] <= day <= windows[name]["signalEnd"]
                ),
                "purged",
            )
            _require(split == expected_split, f"Wrong primary split on {day}")
            _require(
                all(type(v) is int and v >= 0 for v in counts),
                f"Invalid counts on {day}",
            )
            evaluated, paired = row["evaluated"], row["paired"]
            _require(
                row["observed"] == evaluated + sum(row[k] for k in REMOVED)
                and row["observed"] <= min(len(predictions), int(raw["input_assets"])),
                f"Observed/removal mismatch on {day}",
            )
            _require(
                paired == int(raw[f"paired_assets_h{horizon}"])
                and paired <= evaluated <= int(raw["factor_assets"]),
                f"Availability mismatch on {day}",
            )
            _require(
                all(row[k] <= evaluated for k in DIAGNOSTICS)
                and row["tied"] <= paired
                and row["tieCut"] <= int(row["tied"] > 0),
                f"Invalid diagnostic counts on {day}",
            )
            _require(
                row["tableMembers"] == _active(all_members, day)
                and row["coveredMembers"] == _active(held_members, day),
                f"Membership count mismatch on {day}",
            )
            if split != "purged":
                totals[split].update(row)
                totals[split]["bars"] += 1
                totals[split]["barsEvaluated"] += int(evaluated > 0)
    _same(
        evidence["splits"],
        {k: _split_summary(v) for k, v in totals.items()},
        "split totals",
    )


def _load(run):
    study = json.loads(_file(run, "inputs/study.json").read_text(encoding="utf-8"))
    judge = study["judge"]
    metrics = run.result["metrics"]
    kind = "factor-cross-section"
    has_artifact = any(a["kind"] == kind for a in run.result["artifacts"])
    if "cross_section" not in judge:
        _require(
            not has_artifact and "factor_cross_section" not in metrics,
            "Unexpected accounting for undeclared Study",
        )
        return {"status": "not-declared"}
    path = _artifact(run, kind)
    _require(path.stat().st_size <= MAX_BYTES, "Accounting exceeds 8 MiB")
    payload = json.loads(path.read_text(encoding="utf-8"))
    _require(
        type(payload["schemaVersion"]) is int
        and payload["schemaVersion"] == 1
        and payload["inputHash"] == run.result["inputHash"],
        "Incorrect accounting version or Run identity",
    )
    evidence = payload["evidence"]
    declared = judge["cross_section"]
    predictions = set(metrics["prediction_universe"]["prediction_assets"])
    window = study["dataset"]["time_range"]
    table = _table(run, declared, window, metrics, predictions)
    header, limits, members = _header_and_limits(declared, table, window)
    summary = {k: v for k, v in evidence.items() if k not in ("barColumns", "bars")}
    _same(summary, metrics["factor_cross_section"], "metric echo")
    _same(
        summary,
        {
            "method": contract.METHOD,
            "declared": declared,
            "authority": "protocol-accounting; counts are diagnostic-only",
            "order": [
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
            ],
            "constants": {
                "minimumNames": 4,
                "minimumGroupNames": 2,
                "relativeZeroTolerance": 1e-12,
            },
            "statusBar": "signal-bar-equals-entry-bar-close-to-close",
            "components": "eligibility-mask-only-raw-values",
            "tieAccounting": "primary-horizon-undelayed-paired-set",
            "population": {
                "datasetAssets": len(study["dataset"]["universe"]),
                "predictionAssets": len(predictions),
            },
            "table": header,
            "limits": limits,
            "splits": evidence["splits"],
        },
        "declaration or protocol evidence",
    )
    _verify_bars(run, evidence, members, predictions, window)
    return {"status": "available", **evidence}


def load_cross_section(run):
    """Read only manifest-bound inputs and artifacts of a verified RunContext."""
    from autoquant.core.workspace import AutoQuantValidationError, ValidationIssue

    try:
        return _load(run)
    except (
        AutoQuantValidationError,
        OSError,
        ValueError,
        TypeError,
        KeyError,
        AttributeError,
        csv.Error,
    ) as error:
        raise AutoQuantValidationError(
            [ValidationIssue(str(run.root_dir), "factor.cross-section", str(error))]
        ) from error
