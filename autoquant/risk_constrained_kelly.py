"""Risk-constrained Kelly (RCK) risk budget and long-only capital solver.

Busseti, Ryu and Boyd, *Risk-Constrained Kelly Gambling* (2016,
arXiv:1603.06183). With ``lambda = ln(beta) / ln(alpha)`` the convex constraint
``E[(r'b)^-lambda] <= 1`` bounds ``Prob(min_t W_t / W_0 < alpha) <= beta`` for
IID returns drawn from the stated distribution; for any other ``alpha'`` the
same constraint bounds that probability by ``alpha'^lambda``.

This module is a calculation over caller-supplied numbers. It reads no market
data, creates no Run, counts no trial and has no trading authority.
"""

from __future__ import annotations

import csv
import io
import math
from pathlib import Path
from typing import Any

import numpy as np

from .workspace import AutoQuantValidationError, ValidationIssue

METHOD = "risk-constrained-kelly-v1"
REFERENCE = {
    "authors": "Enzo Busseti, Ernest K. Ryu, Stephen Boyd",
    "title": "Risk-Constrained Kelly Gambling",
    "year": 2016,
    "arxiv": "1603.06183",
}
CASH = "cash"
PROBABILITY_COLUMN = "probability"
DEFAULT_LOSSES = (0.10, 0.15, 0.20, 0.30, 0.50)
MAX_LOSSES = 20
MAX_ASSETS = 50
MAX_SCENARIOS = 10_000
MAX_SIMULATION_CELLS = 20_000_000
DEFAULT_PERIODS = 100
DEFAULT_PATHS = 10_000

# Exactly the three limits the caller named; every payload carries them.
LIMITATIONS = [
    {
        "code": "loss-is-from-initial-wealth",
        "text": (
            "Loss means 1 - min_t W_t/W_0, measured from initial wealth. It is "
            "not maximum drawdown from a running peak; after a gain, a fall of "
            "the same size from the peak is not bounded by this number."
        ),
    },
    {
        "code": "iid-assumption",
        "text": (
            "The bound assumes period returns are independent draws from the "
            "stated distribution. Real returns are not guaranteed to satisfy "
            "it, so live paths may breach the probability bound."
        ),
    },
    {
        "code": "optimal-is-not-correct",
        "text": (
            "Convex optimization returns the exact optimum for the supplied "
            "scenarios. That does not make the scenarios right; weights fitted "
            "to past returns can still overfit."
        ),
    },
]
AUTHORITY = {
    "authority": "caller-supplied-calculation",
    "tradingAuthority": "none",
    "evidence": "none",
    "trialCounted": False,
}


def _fail(path: str, code: str, message: str) -> AutoQuantValidationError:
    return AutoQuantValidationError([ValidationIssue(path, code, message)])


def _open_unit(value: Any, path: str, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise _fail(path, "rck.type", f"{name} must be a number")
    number = float(value)
    if not math.isfinite(number) or not 0.0 < number < 1.0:
        raise _fail(path, "rck.range", f"{name} must be strictly between 0 and 1")
    return number


def risk_aversion(alpha: float, beta: float) -> float:
    """Return ``lambda = ln(beta) / ln(alpha)`` for a validated budget."""

    alpha = _open_unit(alpha, "alpha", "alpha (minimum wealth fraction)")
    beta = _open_unit(beta, "beta", "beta (probability of falling below alpha)")
    return math.log(beta) / math.log(alpha)


def loss_probability_bound(loss: float, lam: float) -> float:
    """Return the bound ``(1 - loss)^lambda`` on Prob(1 - min W/W0 >= loss)."""

    loss = _open_unit(loss, "loss", "loss")
    return (1.0 - loss) ** lam


def _losses(losses: Any) -> list[float]:
    values = list(DEFAULT_LOSSES if losses is None else losses)
    if not values:
        raise _fail("losses", "rck.losses", "At least one loss threshold is required")
    if len(values) > MAX_LOSSES:
        raise _fail("losses", "rck.losses", f"At most {MAX_LOSSES} loss thresholds")
    normalized = [
        _open_unit(value, f"losses/{index}", "loss")
        for index, value in enumerate(values)
    ]
    return sorted(set(normalized))


def risk_budget(alpha: Any, beta: Any, losses: Any = None) -> dict[str, Any]:
    """Translate a caller's (alpha, beta) budget into lambda and a bound table."""

    lam = risk_aversion(alpha, beta)
    alpha_value = float(alpha)
    rows = [
        {
            "loss": loss,
            "minimumWealthFraction": 1.0 - loss,
            "probabilityBound": (1.0 - loss) ** lam,
        }
        for loss in _losses(losses)
    ]
    return {
        "schemaVersion": 1,
        "kind": "autoquant-rck-budget",
        "method": METHOD,
        "reference": REFERENCE,
        "budget": {
            "alpha": alpha_value,
            "beta": float(beta),
            "budgetLoss": 1.0 - alpha_value,
            "lambda": lam,
        },
        "lossDefinition": "1 - min_t W_t / W_0",
        "bounds": rows,
        "limitations": LIMITATIONS,
        **AUTHORITY,
    }


# --- scenarios -------------------------------------------------------------


def read_scenarios(path: str | Path) -> tuple[list[str], np.ndarray, np.ndarray]:
    """Read a scenario CSV: one column per asset of simple period returns.

    An optional ``probability`` column gives scenario probabilities (they must
    sum to one); without it the scenarios are equally likely. Cash, with
    return zero in every scenario, is always added and must not be a column.
    """

    try:
        text = Path(path).read_text(encoding="utf-8-sig")
    except OSError as error:
        raise _fail(str(path), "rck.scenarios-unreadable", str(error)) from error
    rows = list(csv.reader(io.StringIO(text)))
    rows = [row for row in rows if any(cell.strip() for cell in row)]
    if len(rows) < 2:
        raise _fail(str(path), "rck.scenarios-empty", "Need a header and scenario rows")
    header = [cell.strip() for cell in rows[0]]
    body = rows[1:]
    if len(set(header)) != len(header) or any(not name for name in header):
        raise _fail(
            str(path),
            "rck.scenarios-header",
            "Column names must be unique and non-empty",
        )
    if any(name.lower() == CASH for name in header):
        raise _fail(
            str(path),
            "rck.scenarios-cash",
            "Cash is added automatically with zero return; remove the cash column",
        )
    probability_index = (
        header.index(PROBABILITY_COLUMN) if PROBABILITY_COLUMN in header else None
    )
    assets = [name for index, name in enumerate(header) if index != probability_index]
    matrix: list[list[float]] = []
    for number, row in enumerate(body, start=2):
        if len(row) != len(header):
            raise _fail(
                f"{path}:{number}", "rck.scenarios-row", "Row width differs from header"
            )
        try:
            matrix.append([float(cell) for cell in row])
        except ValueError as error:
            raise _fail(
                f"{path}:{number}",
                "rck.scenarios-number",
                "Every cell must be a number",
            ) from error
    table = np.asarray(matrix, dtype=float)
    if probability_index is None:
        probabilities = None
        returns = table
    else:
        probabilities = table[:, probability_index]
        returns = np.delete(table, probability_index, axis=1)
    return assets, returns, probabilities


def _validated(
    assets: list[str], returns: Any, probabilities: Any
) -> tuple[list[str], np.ndarray, np.ndarray]:
    if (
        len(set(assets)) != len(assets)
        or any(not isinstance(name, str) or not name.strip() for name in assets)
        or any(name.strip().lower() in {CASH, PROBABILITY_COLUMN} for name in assets)
    ):
        raise _fail(
            "scenarios/assets",
            "rck.scenarios-assets",
            "Asset names must be unique, non-empty, and not 'cash' or "
            "'probability' (cash is added automatically)",
        )
    matrix = np.asarray(returns, dtype=float)
    if matrix.ndim != 2 or matrix.shape[1] != len(assets) or not assets:
        raise _fail(
            "scenarios", "rck.scenarios-shape", "Returns must be scenarios x assets"
        )
    if len(assets) > MAX_ASSETS:
        raise _fail("scenarios", "rck.scenarios-size", f"At most {MAX_ASSETS} assets")
    if not 1 <= matrix.shape[0] <= MAX_SCENARIOS:
        raise _fail(
            "scenarios", "rck.scenarios-size", f"1 to {MAX_SCENARIOS} scenarios"
        )
    if not np.isfinite(matrix).all() or (matrix < -1.0).any():
        raise _fail(
            "scenarios",
            "rck.scenarios-return",
            "Returns must be finite simple returns of at least -1 (total loss)",
        )
    if probabilities is None:
        weights = np.full(matrix.shape[0], 1.0 / matrix.shape[0])
    else:
        weights = np.asarray(probabilities, dtype=float)
        if (
            weights.shape != (matrix.shape[0],)
            or not np.isfinite(weights).all()
            or (weights < 0).any()
            or not math.isclose(float(weights.sum()), 1.0, abs_tol=1e-9)
        ):
            raise _fail(
                "scenarios/probability",
                "rck.scenarios-probability",
                "Probabilities must be non-negative and sum to one",
            )
    # A zero-probability scenario never happens; keeping it would put
    # 0 * log(0) or 0 * inf into the expectations once cash is removed.
    keep = weights > 0
    gross = np.column_stack([1.0 + matrix[keep], np.ones(int(keep.sum()))])
    return [*assets, CASH], gross, weights[keep]


# --- solver ----------------------------------------------------------------


def _growth(gross: np.ndarray, p: np.ndarray, b: np.ndarray) -> float:
    x = gross @ b
    with np.errstate(divide="ignore"):
        return float(p @ np.log(x))


def _risk_value(gross: np.ndarray, p: np.ndarray, b: np.ndarray, lam: float) -> float:
    x = gross @ b
    with np.errstate(divide="ignore", over="ignore"):
        return float(p @ np.power(x, -lam))


def _barrier_solve(
    gross: np.ndarray,
    p: np.ndarray,
    start: np.ndarray,
    lam: float | None,
    *,
    gap: float = 1e-11,
) -> tuple[np.ndarray, int]:
    """Log-barrier Newton method on the simplex.

    Minimizes ``-E log(r'b)`` subject to ``b >= 0``, ``1'b = 1`` and, when
    ``lam`` is given, ``E[(r'b)^-lam] <= 1``. ``start`` must be strictly
    feasible. Returns the final iterate and the Newton step count.
    """

    n = gross.shape[1]
    b = start.astype(float).copy()
    constraints = n + (1 if lam is not None else 0)
    t = 1.0
    steps = 0

    def evaluate(point: np.ndarray, t_value: float):
        x = gross @ point
        if (point <= 0).any() or (x <= 0).any():
            return None
        value = -t_value * float(p @ np.log(x)) - float(np.log(point).sum())
        if lam is not None:
            h = float(p @ np.power(x, -lam))
            if not h < 1.0:
                return None
            value -= math.log(1.0 - h)
        return value

    while True:
        for _ in range(200):
            x = gross @ b
            weighted = p / x
            grad = -t * (gross.T @ weighted) - 1.0 / b
            hess = t * (gross.T * (p / x**2)) @ gross + np.diag(1.0 / b**2)
            if lam is not None:
                h = float(p @ np.power(x, -lam))
                slack = 1.0 - h
                grad_h = -lam * (gross.T @ (p * np.power(x, -lam - 1.0)))
                hess_h = (
                    lam
                    * (lam + 1.0)
                    * ((gross.T * (p * np.power(x, -lam - 2.0))) @ gross)
                )
                grad = grad + grad_h / slack
                hess = hess + hess_h / slack + np.outer(grad_h, grad_h) / slack**2
            kkt = np.zeros((n + 1, n + 1))
            kkt[:n, :n] = hess
            kkt[:n, n] = 1.0
            kkt[n, :n] = 1.0
            rhs = np.concatenate([-grad, [0.0]])
            try:
                direction = np.linalg.solve(kkt, rhs)[:n]
            except np.linalg.LinAlgError:
                direction = np.linalg.lstsq(kkt, rhs, rcond=None)[0][:n]
            decrement = float(-grad @ direction)
            if decrement / 2.0 <= 1e-12:
                break
            current = evaluate(b, t)
            step = 1.0
            while step > 1e-16:
                candidate = b + step * direction
                value = evaluate(candidate, t)
                if value is not None and value <= current - 0.25 * step * decrement:
                    break
                step *= 0.5
            else:
                break
            b = candidate
            steps += 1
        if constraints / t < gap:
            return b, steps
        t *= 20.0


def _clean(
    b: np.ndarray, gross: np.ndarray, p: np.ndarray, lam: float | None
) -> np.ndarray:
    """Zero negligible weights only when that keeps the book valid.

    The cleaned book must keep positive wealth in every scenario and, for
    RCK, still satisfy the risk constraint; otherwise the barrier iterate is
    returned as is, because a tiny weight can be what keeps a scenario alive.
    """

    raw = b / b.sum()
    cleaned = np.where(b < 1e-9, 0.0, b)
    cleaned = cleaned / cleaned.sum()
    if (gross @ cleaned <= 0).any():
        return raw
    if lam is not None and not _risk_value(gross, p, cleaned, lam) <= 1.0:
        return raw
    return cleaned


def _finite(value: float) -> float | None:
    """JSON has no Infinity or NaN; an overflowed value is reported as null."""

    return value if math.isfinite(value) else None


def _strict_start(
    gross: np.ndarray, p: np.ndarray, kelly: np.ndarray, lam: float
) -> np.ndarray | None:
    """Find a strictly feasible interior point between cash and Kelly.

    ``kelly`` is the barrier iterate, so every weight is positive. When Kelly
    is not cash, Jensen gives ``E[r'b_kelly] > 1``, so the risk value falls
    below one on the segment just off cash in the Kelly direction. Mixing in
    the uniform book is tried only afterwards, because a losing asset can make
    every uniform mixture's expected return negative.
    """

    n = gross.shape[1]
    cash = np.zeros(n)
    cash[-1] = 1.0
    uniform = np.full(n, 1.0 / n)
    for mix in (0.0, 0.5):
        direction = (1.0 - mix) * kelly + mix * uniform
        scale = 1.0
        while scale > 1e-15:
            point = (1.0 - scale) * cash + scale * direction
            if (point > 0).all() and _risk_value(gross, p, point, lam) < 1.0:
                return point
            scale *= 0.5
    return None


def _portfolio(
    assets: list[str],
    gross: np.ndarray,
    p: np.ndarray,
    b: np.ndarray,
    lam: float | None,
) -> dict[str, Any]:
    result = {
        "weights": {asset: float(weight) for asset, weight in zip(assets, b)},
        "expectedLogGrowth": _finite(_growth(gross, p, b)),
        "expectedReturn": _finite(float(p @ (gross @ b)) - 1.0),
    }
    if lam is not None:
        # null means E[(r'b)^-lambda] overflowed float64: far above one.
        result["riskConstraintValue"] = _finite(_risk_value(gross, p, b, lam))
    return result


def solve_kelly(
    assets: list[str], returns: Any, probabilities: Any = None
) -> dict[str, Any]:
    """Long-only Kelly (maximum expected log growth) over stated scenarios."""

    names, gross, p = _validated(assets, returns, probabilities)
    n = gross.shape[1]
    b, steps = _barrier_solve(gross, p, np.full(n, 1.0 / n), None)
    return {
        **_portfolio(names, gross, p, _clean(b, gross, p, None), None),
        "newtonSteps": steps,
    }


def solve_risk_constrained_kelly(
    assets: list[str],
    returns: Any,
    probabilities: Any = None,
    *,
    alpha: Any,
    beta: Any,
) -> dict[str, Any]:
    """Kelly and RCK portfolios over one caller-supplied scenario table."""

    lam = risk_aversion(alpha, beta)
    names, gross, p = _validated(assets, returns, probabilities)
    n = gross.shape[1]
    kelly_raw, kelly_steps = _barrier_solve(gross, p, np.full(n, 1.0 / n), None)
    kelly = _clean(kelly_raw, gross, p, None)
    if _risk_value(gross, p, kelly, lam) <= 1.0:
        rck, status, rck_steps = kelly, "constraint-inactive", 0
    else:
        start = _strict_start(gross, p, kelly_raw, lam)
        if start is None:
            rck = np.zeros(n)
            rck[-1] = 1.0
            status, rck_steps = "cash-only", 0
        else:
            raw, rck_steps = _barrier_solve(gross, p, start, lam)
            rck, status = _clean(raw, gross, p, lam), "constraint-active"
    return {
        "lambda": lam,
        "status": status,
        "kelly": {
            **_portfolio(names, gross, p, kelly, lam),
            "newtonSteps": kelly_steps,
        },
        "riskConstrainedKelly": {
            **_portfolio(names, gross, p, rck, lam),
            "newtonSteps": rck_steps,
        },
    }


# --- simulation ------------------------------------------------------------


def simulate_paths(
    assets: list[str],
    returns: Any,
    probabilities: Any,
    weights: dict[str, float],
    *,
    periods: int,
    paths: int,
    seed: int,
    losses: list[float],
) -> dict[str, Any]:
    """Draw IID scenario paths and count 1 - min W/W0 events per loss level.

    Wealth starts at W0 = 1 and is rebalanced to ``weights`` every period, as
    the paper's Table 1 simulation assumes. The drawn paths satisfy the IID
    assumption by construction, so they test the arithmetic, not the market.
    """

    names, gross, p = _validated(assets, returns, probabilities)
    if not 1 <= periods or not 1 <= paths or periods * paths > MAX_SIMULATION_CELLS:
        raise _fail(
            "simulation",
            "rck.simulation-size",
            f"periods x paths must be from 1 to {MAX_SIMULATION_CELLS}",
        )
    b = np.array([float(weights[name]) for name in names])
    per_scenario = gross @ b
    rng = np.random.default_rng(seed)
    draws = rng.choice(len(p), size=(paths, periods), p=p)
    with np.errstate(divide="ignore"):
        logs = np.log(per_scenario[draws])
    cumulative = np.cumsum(logs, axis=1)
    minimum = np.minimum(np.exp(cumulative.min(axis=1)), 1.0)
    return {
        "periods": periods,
        "paths": paths,
        "seed": seed,
        "rebalance": "every-period-to-fixed-weights",
        "meanLogGrowthPerPeriod": _finite(float(cumulative[:, -1].mean() / periods)),
        "lossFrequency": [
            {
                "loss": loss,
                "frequency": float((minimum < 1.0 - loss).mean()),
            }
            for loss in losses
        ],
    }


def solve_report(
    assets: list[str],
    returns: Any,
    probabilities: Any = None,
    *,
    alpha: Any,
    beta: Any,
    losses: Any = None,
    periods: int = DEFAULT_PERIODS,
    paths: int = DEFAULT_PATHS,
    seed: int = 0,
    source: str | None = None,
) -> dict[str, Any]:
    """One complete payload: budget, Kelly vs RCK weights and path frequencies."""

    budget = risk_budget(alpha, beta, losses)
    loss_levels = [row["loss"] for row in budget["bounds"]]
    solution = solve_risk_constrained_kelly(
        assets, returns, probabilities, alpha=alpha, beta=beta
    )
    for key in ("kelly", "riskConstrainedKelly"):
        solution[key]["simulation"] = simulate_paths(
            assets,
            returns,
            probabilities,
            solution[key]["weights"],
            periods=periods,
            paths=paths,
            seed=seed,
            losses=loss_levels,
        )
    rows = np.asarray(returns, dtype=float)
    return {
        "schemaVersion": 1,
        "kind": "autoquant-rck-solution",
        "method": METHOD,
        "reference": REFERENCE,
        "budget": budget["budget"],
        "bounds": budget["bounds"],
        "lossDefinition": budget["lossDefinition"],
        "scenarios": {
            "source": source,
            "assets": list(assets),
            "cash": CASH,
            "count": int(rows.shape[0]),
            "probabilities": "equal" if probabilities is None else "caller-supplied",
            "returnMeaning": "simple return per period; cash return is zero",
        },
        "constraint": "E[(r'b)^-lambda] <= 1, 1'b = 1, b >= 0",
        "objective": "maximize E[log(r'b)]",
        **solution,
        "limitations": LIMITATIONS,
        **AUTHORITY,
    }


RCK_BUDGET_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": [
        "schemaVersion",
        "kind",
        "budget",
        "bounds",
        "limitations",
        "tradingAuthority",
    ],
    "properties": {
        "kind": {"const": "autoquant-rck-budget"},
        "tradingAuthority": {"const": "none"},
    },
}


def budget_summary_text(payload: dict[str, Any]) -> str:
    budget = payload["budget"]
    lines = [
        f"RCK budget: alpha={budget['alpha']:g} beta={budget['beta']:g} "
        f"-> lambda={budget['lambda']:.3f}",
        "Loss (1 - min W/W0)   probability bound",
    ]
    lines += [
        f"  {row['loss'] * 100:6.2f}%            {row['probabilityBound'] * 100:9.3f}%"
        for row in payload["bounds"]
    ]
    lines += ["Limits:"] + [f"  - {item['text']}" for item in payload["limitations"]]
    lines.append("Trading authority: none")
    return "\n".join(lines) + "\n"


def solution_summary_text(payload: dict[str, Any]) -> str:
    lines = [
        f"RCK solve: lambda={payload['lambda']:.3f} status={payload['status']} "
        f"scenarios={payload['scenarios']['count']}",
    ]
    for key, label in (("kelly", "Kelly"), ("riskConstrainedKelly", "RCK")):
        item = payload[key]
        weights = ", ".join(
            f"{name}={weight:.4f}"
            for name, weight in item["weights"].items()
            if weight > 0
        )
        frequencies = ", ".join(
            f"{row['loss'] * 100:g}%: {row['frequency'] * 100:.2f}%"
            for row in item["simulation"]["lossFrequency"]
        )
        growth = item["expectedLogGrowth"]
        risk = item["riskConstraintValue"]
        lines.append(
            f"{label}: growth/period="
            f"{'-inf' if growth is None else f'{growth:.6f}'} "
            f"E[(r'b)^-lambda]={'overflow' if risk is None else f'{risk:.6f}'}"
        )
        lines.append(f"  weights: {weights}")
        lines.append(f"  simulated loss frequency: {frequencies}")
    lines += ["Limits:"] + [f"  - {item['text']}" for item in payload["limitations"]]
    lines.append("Trading authority: none")
    return "\n".join(lines) + "\n"
