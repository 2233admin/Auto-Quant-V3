"""Read-only identity checks for immutable Run measurements.

Callers must obtain RunContexts through load_run. Candidate source identity is
deliberately not a comparability requirement: it is the intervention measured.
"""

from __future__ import annotations

from .runs import RunContext
from .studies import hash_json


FIELDS = (
    "objectKind",
    "lane",
    "study",
    "datasetId",
    "datasetHash",
    "splitWindows",
    "horizon",
    "costModel",
    "objective",
)
REQUIRED = set(FIELDS) - {"costModel"}
LANES = {
    "validation_mean_ic": ("factor", "Factor"),
    "validation_net_sharpe": ("strategy", "Portfolio"),
    "validation_mean_net_sharpe": ("strategy", "RL policy"),
    "book_risk_audit": ("analysis", "Book Risk"),
    "current_component_risk_hhi": ("analysis", "Book Risk"),
    "primary_eligible_event_count": ("analysis", "Event Study"),
    "worst_terminal_book_return": ("analysis", "Path Stress"),
    "validation_net_sharpe_advantage": ("analysis", "Allocation"),
}


def run_lane(result):
    metric = result["objective"]["metric"]
    if metric in LANES:
        return LANES[metric]
    # Analysis and custom lanes keep their exact objective, avoiding accidental
    # pooling of unrelated research/model Studies under a generic lane.
    kind = result["subject"]["kind"]
    return (kind if kind in {"factor", "strategy"} else "analysis", metric)


def protocol_of(run: RunContext):
    result = run.result
    metrics = result["metrics"]
    dataset = result["dataset"]
    kind, lane = run_lane(result)
    study = result["study"]
    implementation = (metrics.get("portfolio_mandate") or {}).get(
        "implementationPolicy"
    )
    cost = implementation if implementation is not None else metrics.get("cost_model")
    if cost is None and lane == "RL policy":
        cost = (metrics.get("configuration") or {}).get("costBps")
    # A strategy without a cost contract cannot establish a common baseline.
    if cost is None and kind == "strategy":
        cost = {"unknown": True}
    splits = (metrics.get("split_protocol") or {}).get("splits")
    if splits:
        splits = {
            name: {key: window.get(key) for key in ("start", "end")}
            for name, window in splits.items()
        }
    return {
        "objectKind": kind,
        "lane": lane,
        "study": {
            "id": study["id"],
            "hash": study["hash"],
            "judgeHash": result["judge"]["hash"],
            "programHash": study["programHash"],
            "dependenciesHash": (result.get("dependencies") or {}).get("hash"),
        },
        "datasetId": dataset["id"],
        "datasetHash": dataset["hash"],
        "splitWindows": splits,
        "horizon": metrics.get("research_horizon"),
        "costModel": cost,
        "objective": result["objective"],
    }


def _missing_authority(field, value):
    if field not in REQUIRED:
        return False
    if not value:
        return True
    if field == "splitWindows":
        return not isinstance(value, dict) or any(
            not (value.get(split) or {}).get(key)
            for split in ("train", "validation", "test")
            for key in ("start", "end")
        )
    if field == "horizon":
        return not isinstance(value, dict) or not value.get("primaryForwardBars")
    return False


def compare_protocols(a, b):
    """Exact field reasons; absent authority never proves equivalence."""
    differences = []
    for field in FIELDS:
        left, right = a.get(field), b.get(field)
        missing = _missing_authority(field, left) or _missing_authority(field, right)
        unknown_cost = field == "costModel" and {"unknown": True} in (left, right)
        if missing or unknown_cost or left != right:
            differences.append(
                {
                    "field": field,
                    "reason": "missing" if missing or unknown_cost else "different",
                    "a": left,
                    "b": right,
                }
            )
    return {
        "status": "not-comparable" if differences else "comparable",
        "differences": differences,
    }


def compare_runs(a: RunContext, b: RunContext):
    return compare_protocols(protocol_of(a), protocol_of(b))


MIN_SET_RUNS = 2
MAX_SET_RUNS = 4


def check_set_size(count):
    if not MIN_SET_RUNS <= count <= MAX_SET_RUNS:
        raise ValueError(
            f"Compare between {MIN_SET_RUNS} and {MAX_SET_RUNS} Runs; got {count}"
        )


def _own_authority_missing(field, value):
    return _missing_authority(field, value) or (
        field == "costModel" and value == {"unknown": True}
    )


def compare_protocol_set(protocols, identities=None):
    """Two to four protocols; the first is the reference.

    Every later Run carries exactly ``compare_protocols(reference, run)``
    reasons, so a two-Run set repeats the two-Run decision. A repeated
    ``(project, run)`` identity is refused as ``same-run`` for that position.
    """
    check_set_size(len(protocols))
    identities = list(identities or [None] * len(protocols))
    reference = protocols[0]
    run_differences = []
    for index in range(1, len(protocols)):
        identity = identities[index]
        if identity is not None and identity in identities[:index]:
            differences = [
                {
                    "field": "runId",
                    "reason": "same-run",
                    "a": identity[1],
                    "b": identity[1],
                }
            ]
        else:
            differences = compare_protocols(reference, protocols[index])[
                "differences"
            ]
        run_differences.append({"run": index, "differences": differences})
    union = []
    for field in ("runId", *FIELDS):
        reasons = {
            d["reason"]
            for item in run_differences
            for d in item["differences"]
            if d["field"] == field
        }
        if not reasons:
            continue
        if field == "runId":
            values = [identity[1] if identity else None for identity in identities]
            runs = [
                item["run"]
                for item in run_differences
                if any(d["field"] == field for d in item["differences"])
            ]
        else:
            values = [protocol.get(field) for protocol in protocols]
            runs = [
                index
                for index, value in enumerate(values)
                if _own_authority_missing(field, value)
                or (index and value != values[0])
            ]
        reason = next(r for r in ("same-run", "missing", "different") if r in reasons)
        union.append({"field": field, "reason": reason, "values": values, "runs": runs})
    return {
        "status": "not-comparable" if union else "comparable",
        "differences": union,
        "runDifferences": run_differences,
    }


def cost_model_id(protocol):
    cost = protocol["costModel"]
    return "sha256:" + hash_json(cost) if cost is not None else None
