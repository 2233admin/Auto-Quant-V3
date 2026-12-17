"""CLI registration and dispatch for the risk-constrained Kelly calculator."""

from __future__ import annotations

from .risk_constrained_kelly import (
    DEFAULT_PATHS,
    DEFAULT_PERIODS,
    budget_summary_text,
    read_scenarios,
    risk_budget,
    solution_summary_text,
    solve_report,
)


RCK_COMMANDS = frozenset({"rck.budget", "rck.solve"})


def _budget_arguments(parser) -> None:
    parser.add_argument(
        "--alpha",
        type=float,
        required=True,
        help="minimum wealth fraction, 0 < alpha < 1 (0.8 = lose at most 20%%)",
    )
    parser.add_argument(
        "--beta",
        type=float,
        required=True,
        help="allowed probability of ending below alpha at any time, 0 < beta < 1",
    )
    parser.add_argument(
        "--loss",
        type=float,
        action="append",
        dest="losses",
        metavar="FRACTION",
        help="loss level for the bound table (repeatable; default 0.1 0.15 0.2 0.3 0.5)",
    )


def add_rck_parser(subcommands, json_argument) -> None:
    rck = subcommands.add_parser(
        "rck",
        help="risk-constrained Kelly budget and long-only sizing (no trading authority)",
    )
    actions = rck.add_subparsers(dest="rck_action", required=True)
    budget = actions.add_parser(
        "budget", help="lambda = ln(beta)/ln(alpha) and loss probability bounds"
    )
    _budget_arguments(budget)
    budget.set_defaults(command_id="rck.budget")
    json_argument(budget)
    solve = actions.add_parser(
        "solve",
        help="Kelly and RCK weights over a caller-supplied scenario CSV plus cash",
    )
    solve.add_argument(
        "--scenarios",
        required=True,
        metavar="CSV",
        help="one column per asset of simple period returns; optional probability column",
    )
    _budget_arguments(solve)
    solve.add_argument("--periods", type=int, default=DEFAULT_PERIODS)
    solve.add_argument("--paths", type=int, default=DEFAULT_PATHS)
    solve.add_argument("--seed", type=int, default=0)
    solve.set_defaults(command_id="rck.solve")
    json_argument(solve)


def run_rck_command(args, result_type):
    if args.command_id == "rck.budget":
        payload = risk_budget(args.alpha, args.beta, args.losses)
        return result_type("rck.budget", payload, budget_summary_text(payload))
    assets, returns, probabilities = read_scenarios(args.scenarios)
    payload = solve_report(
        assets,
        returns,
        probabilities,
        alpha=args.alpha,
        beta=args.beta,
        losses=args.losses,
        periods=args.periods,
        paths=args.paths,
        seed=args.seed,
        source=str(args.scenarios),
    )
    return result_type("rck.solve", payload, solution_summary_text(payload))
