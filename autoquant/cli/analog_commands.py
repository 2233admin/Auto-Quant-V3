"""CLI registration and dispatch for read-only similar-pattern analog search."""

from __future__ import annotations

from autoquant.factor.analogs import (
    DEFAULT_DISTANCE,
    DEFAULT_FORWARD_BARS,
    DEFAULT_MATCHES,
    MAX_FORWARD_BARS,
    MAX_MATCHES,
    ROW_DISTANCES,
    analog_summary_text,
    build_analog_search,
)
from autoquant.cli.cli_contract import project_context


ANALOG_COMMANDS = frozenset({"analogs"})


def add_analog_parser(subcommands, json_argument) -> None:
    parser = subcommands.add_parser(
        "analogs",
        help=(
            "find the most similar earlier windows of one asset's frozen bars "
            "and summarize what followed them (read-only)"
        ),
    )
    parser.add_argument("path")
    parser.add_argument("--project")
    parser.add_argument(
        "--run",
        help="search this Run's hash-verified frozen bars (default: Project dataset snapshot)",
    )
    parser.add_argument("--asset")
    parser.add_argument(
        "--start", required=True, help="selection start timestamp (ISO-8601)"
    )
    parser.add_argument(
        "--end", required=True, help="selection end timestamp (ISO-8601)"
    )
    parser.add_argument(
        "--k", type=int, default=DEFAULT_MATCHES, metavar=f"1..{MAX_MATCHES}"
    )
    parser.add_argument(
        "--forward-bars",
        type=int,
        default=DEFAULT_FORWARD_BARS,
        metavar=f"1..{MAX_FORWARD_BARS}",
    )
    parser.add_argument(
        "--distance", choices=sorted(ROW_DISTANCES), default=DEFAULT_DISTANCE
    )
    parser.set_defaults(command_id="analogs")
    json_argument(parser)


def run_analog_command(args, select_project, result_type):
    project = select_project(args)
    payload = build_analog_search(
        project,
        start=args.start,
        end=args.end,
        run_id=args.run,
        asset=args.asset,
        k=args.k,
        forward_bars=args.forward_bars,
        distance=args.distance,
    )
    return result_type(
        "analogs", payload, analog_summary_text(payload), project_context(project), []
    )
