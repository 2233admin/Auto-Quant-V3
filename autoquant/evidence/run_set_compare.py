"""Two-to-four Run same-authority comparison read by CLI JSON and Studio.

Core decides comparability, metric direction and per-row reading marks;
surfaces only render. Marks are display-only: there is no overall winner or
aggregate score, and selection stays validation-only through the fixed Judge.
"""

from __future__ import annotations

from autoquant.core.protocol_diff import protocol_differences
from autoquant.factor.factor_cards import factor_points
from autoquant.evidence.run_compare import compare_protocol_set
from autoquant.evidence.run_history import audit_visible, finite

KIND = "autoquant-run-set-comparison"
OBJECTIVE_DIRECTIONS = {"maximize": "higher", "minimize": "lower"}
# Drawdown is a non-positive return, so closer to zero is higher. Volatility
# and observation counts describe size, not quality, and the two-sided HAC
# p-value ignores the IC sign; none of them is marked.
HEADLINES = (
    ("netTotalReturn", "higher"),
    ("netAnnualReturn", "higher"),
    ("maxDrawdown", "higher"),
    ("annualVolatility", None),
)
FACTOR_METRICS = (
    ("meanRankIc", "higher"),
    ("rankIcir", "higher"),
    ("hacTStatistic", "higher"),
    ("hacNormalPValue", None),
    ("rankHitRate", "higher"),
    ("observations", None),
)


def gated_factor(explorer, *, run_audit=False):
    """Allow-listed Factor summary and curve; test values pass the audit gate."""
    visible = run_audit and audit_visible(explorer["protocol"], explorer["summary"])
    return {
        "protocol": {"testRole": explorer["protocol"].get("testRole")},
        "summary": {
            "validation": explorer["summary"]["validation"],
            "testAudit": explorer["summary"].get("testAudit") if visible else None,
        },
        **factor_points(explorer, visible=visible),
    }


def _marks(values, direction):
    present = [(i, v) for i, v in enumerate(values) if v is not None]
    if direction is None or len(present) < 2:
        return [], []
    high = max(v for _, v in present)
    low = min(v for _, v in present)
    if high == low:
        return [], []
    top = [i for i, v in present if v == high]
    bottom = [i for i, v in present if v == low]
    return (top, bottom) if direction == "higher" else (bottom, top)


def _row(metric, source, scope, direction, values, *, focal=False, marked=True):
    values = [finite(v) for v in values]
    best, worst = _marks(values, direction) if marked else ([], [])
    return {
        "metric": metric,
        "source": source,
        "scope": scope,
        "direction": direction,
        "values": values,
        "best": best,
        "worst": worst,
        "focal": focal,
    }


def metric_rows(rows, factors=None):
    """Validation rows for a comparable set; test-audit rows are never marked."""
    objective = rows[0]["protocol"].get("objective") or {}
    direction = OBJECTIVE_DIRECTIONS.get(objective.get("direction"))
    if factors is None:
        out = [
            _row(
                rows[0]["primaryMetric"],
                "objective",
                "validation",
                direction,
                [r["primaryValue"] for r in rows],
                focal=True,
            )
        ]
        for key, key_direction in HEADLINES:
            values = [(r.get("validationHeadlines") or {}).get(key) for r in rows]
            if any(finite(v) is not None for v in values):
                out.append(
                    _row(key, "validationHeadline", "validation", key_direction, values)
                )
        return out
    scopes = [("validation", "validation")]
    if all(audit_visible(f["protocol"], f["summary"]) for f in factors):
        scopes.append(("test-audit", "testAudit"))
    ic_direction = (
        direction if objective.get("metric") == "validation_mean_ic" else "higher"
    )
    return [
        _row(
            metric,
            "factorSummary",
            scope,
            ic_direction if metric == "meanRankIc" else metric_direction,
            [(f["summary"].get(key) or {}).get(metric) for f in factors],
            focal=scope == "validation" and metric == "meanRankIc",
            marked=scope == "validation",
        )
        for scope, key in scopes
        for metric, metric_direction in FACTOR_METRICS
    ]


def trial_families(rows, family_of):
    """Desk trial count of each distinct family behind the compared Runs."""
    families = {}
    unresolved = []
    for index, row in enumerate(rows):
        state = family_of(row)
        if state is None:
            unresolved.append(index)
            continue
        entry = families.setdefault(
            state["id"],
            {
                "id": state["id"],
                "deskTrialCount": state["deskTrialCount"],
                "memberProjects": state["memberProjects"],
                "countAssumption": state["trialCountAssumption"],
                "runs": [],
            },
        )
        entry["runs"].append(index)
    return {"families": list(families.values()), "unresolvedRuns": unresolved}


def run_set_comparison(rows, *, factor_loader=None, family_of=None):
    """Compare verified history rows; the first row is the reference."""
    decision = compare_protocol_set(
        [r["protocol"] for r in rows],
        [(r["project"]["id"], r["id"]) for r in rows],
    )
    payload = {
        "kind": KIND,
        "status": decision["status"],
        "reference": 0,
        "runs": rows,
        "differences": decision["differences"],
        "runDifferences": decision["runDifferences"],
        "protocolDifferences": [
            protocol_differences(rows[0]["declaredProtocol"], row["declaredProtocol"])
            for row in rows[1:]
        ],
        "markAuthority": "display-only",
        "metrics": [],
        "trialFamilies": trial_families(rows, family_of) if family_of else None,
    }
    if decision["status"] == "comparable":
        factors = None
        if rows[0]["lane"] == "Factor" and factor_loader is not None:
            factors = [
                gated_factor(
                    factor_loader(r), run_audit=r.get("testAuditVisible", False)
                )
                for r in rows
            ]
            payload["factors"] = factors
        payload["metrics"] = metric_rows(rows, factors)
    return payload
