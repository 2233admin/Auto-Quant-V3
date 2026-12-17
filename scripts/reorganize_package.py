"""Move the flat `autoquant/` modules into domain subpackages and rewrite references.

Move only: no module is renamed and no logic changes. Rerunnable on a clean
checkout of the commit before the move:

    uv run python scripts/reorganize_package.py            # apply
    uv run python scripts/reorganize_package.py --print    # print the mapping table

What it does, in order:

1. `git mv autoquant/<name>.py autoquant/<package>/<name>.py` for every entry in
   MAPPING, and creates each package's empty `__init__.py`.
2. Rewrites dotted names `autoquant.<name>` and paths `autoquant/<name>.py` in
   Python, TypeScript tests, Markdown, TOML and JSON files.
3. Rewrites every relative import inside the moved modules to an absolute
   import of the new location.
4. Fixes the six `Path(__file__)` lookups that now sit one directory deeper.
5. Leaves a one-line alias module at the old path for every module that a
   template Judge, a Workspace Skill script or a checked-in Project imports,
   so locked Judge bytes keep working unchanged (PUBLIC_ALIASES).
6. Runs `ruff format` with the version CI pins.

Vendored trees are not rewritten: `autoquant/project_templates`,
`autoquant/workspace_skills`, `autoquant/shinka_research`, `autoquant/studio_app`
and `projects/`. They keep importing the old paths through the aliases.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PKG = ROOT / "autoquant"

MAPPING: dict[str, list[str]] = {
    "cli": [
        "cli",
        "cli_contract",
        "capabilities",
        "analog_commands",
        "candidate_commands",
        "data_commands",
        "desk_commands",
        "progress",
        "shell_launch",
    ],
    "core": [
        "workspace",
        "templates",
        "studies",
        "study_datasets",
        "runs",
        "sessions",
        "checks",
        "selection",
        "project_leases",
        "file_stamps",
        "verified_reads",
        "version",
        "python_runner",
        "skill_bundle",
        "protocol_diff",
        "split_overlap",
        "candidate_contracts",
        "observation_inputs",
        "horizons",
        "mandates",
        "prediction_modes",
    ],
    "data": [
        "intake",
        "intake_windows",
        "intervals",
        "ohlcv",
        "data_quality",
        "data_sources",
        "market_data_identity",
        "recorded_datasets",
        "tradingview_csv",
        "cross_section_contract",
        "cross_section_reader",
        "cross_section_table",
        "position_snapshots",
    ],
    "factor": [
        "factor_artifact_csv",
        "factor_cards",
        "factor_claims",
        "factor_components",
        "factor_conversion",
        "factor_cross_section",
        "factor_daily_ic",
        "factor_derived",
        "factor_evidence_tables",
        "factor_explorer",
        "factor_lineage",
        "factor_rank_residual",
        "factor_rank_targets",
        "factor_redundancy",
        "factor_run_roles",
        "factor_runtime",
        "factor_spread",
        "factor_tearsheet",
        "factor_tearsheet_reader",
        "factor_tertiles",
        "factor_values",
        "feature_space",
        "analogs",
    ],
    "portfolio": [
        "portfolio_cards",
        "portfolio_explorer",
        "portfolio_performance",
        "portfolio_projection",
        "allocation_explorer",
        "allocation_policies",
        "book_path_stress",
        "book_path_stress_explorer",
        "book_risk_explorer",
        "book_risk_studies",
        "strategy_report",
        "strategy_report_metrics",
        "rl_explorer",
    ],
    "events": ["event_envelope", "event_explorer", "event_studies"],
    "evidence": [
        "run_chart",
        "run_compare",
        "run_history",
        "run_reports",
        "run_set_compare",
        "reports",
        "reviews",
        "dossiers",
        "research_verdict",
        "holdouts",
        "decision_matrix",
        "decision_support",
    ],
    "desk": [
        "research",
        "research_agenda",
        "research_program",
        "local_research",
        "local_model_worker",
        "trial_families",
        "trial_family_ledger",
        "trial_gate",
        "desk_fork",
        "desk_fork_leader",
        "briefs",
        "handoff",
        "orientation",
    ],
    "studio": [
        "studio",
        "studio_actions",
        "studio_assistant",
        "studio_assistant_bridge",
        "studio_assistant_providers",
        "studio_bar_sources",
        "studio_bound_factor",
        "studio_charts",
        "studio_compare",
        "studio_data",
        "studio_dataset_bars",
        "studio_desk_fork",
        "studio_evolution",
        "studio_factor_parameters",
        "studio_factor_references",
        "studio_frontier",
        "studio_ideas",
        "studio_library",
        "studio_market_data",
        "studio_openalice",
        "studio_project_metadata",
        "studio_research",
        "studio_restart",
        "studio_run_evidence",
        "studio_snapshot_cache",
        "studio_snapshot_visibility",
        "studio_strategy",
        "studio_trials",
        "studio_variant",
        "studio_variant_worker",
        "studio_versions",
    ],
}
PACKAGE_OF = {name: package for package, names in MAPPING.items() for name in names}

# Imported by template Judges, Workspace Skill scripts or checked-in Projects.
PUBLIC_ALIASES = [
    "intervals",
    "prediction_modes",
    "factor_runtime",
    "horizons",
    "factor_claims",
    "mandates",
    "factor_components",
    "workspace",
    "position_snapshots",
    "factor_tertiles",
    "factor_tearsheet",
    "factor_redundancy",
    "factor_rank_targets",
    "factor_rank_residual",
    "factor_evidence_tables",
    "factor_daily_ic",
    "factor_cross_section",
    "factor_artifact_csv",
    "event_studies",
    "cross_section_contract",
    "book_path_stress",
    "allocation_policies",
]

VENDORED = (
    "project_templates",
    "workspace_skills",
    "shinka_research",
    "studio_app",
    "studio_assets",
)
FILE_FIXES = {
    # One directory deeper: the package root is now the parent of the subpackage.
    "core/runs.py": [
        ("Path(__file__).resolve().parent", "Path(__file__).resolve().parents[1]")
    ],
    "core/skill_bundle.py": [
        (
            'Path(__file__).resolve().parent / "workspace_skills"',
            'Path(__file__).resolve().parents[1] / "workspace_skills"',
        )
    ],
    "core/version.py": [
        ("Path(__file__).resolve().parents[1]", "Path(__file__).resolve().parents[2]")
    ],
    "data/intake.py": [
        (
            'Path(__file__).parent / "project_templates',
            'Path(__file__).parents[1] / "project_templates',
        )
    ],
    # Vendored Judges import the pre-layout path; intake must keep checking it.
    "data/cross_section_contract.py": [
        (
            'module = "autoquant.factor.factor_cross_section"',
            "# Vendored Judges import the pre-layout alias path; new ones may\n"
            "    # import the subpackage path. Both name the same module.\n"
            "    modules = {\n"
            '        "autoquant.factor_cross_section",\n'
            '        "autoquant.factor.factor_cross_section",\n'
            "    }",
        ),
        ("alias.name == module for alias", "alias.name in modules for alias"),
        ("node.module == module\n", "node.module in modules\n"),
        (
            'node.module == "autoquant"\n',
            'node.module in ("autoquant", "autoquant.factor")\n',
        ),
    ],
    "portfolio/book_risk_studies.py": [
        (
            'Path(__file__).parent / "project_templates"',
            'Path(__file__).parents[1] / "project_templates"',
        )
    ],
}

# References the patterns below cannot see: a path joined from a bare file name.
REPO_FIXES = {
    "tests/test_study_cross_section.py": [
        (
            'path = ROOT / "autoquant" / f"{name}.py"',
            'path = next((ROOT / "autoquant").glob(f"*/{name}.py"))',
        ),
        (
            "                        if node.level:\n"
            "                            self.assertEqual(\n"
            "                                (name, node.level, node.module),\n"
            '                                ("studies", 1, "workspace"),\n'
            "                            )",
            '                        if node.module.startswith("autoquant."):\n'
            "                            self.assertEqual(\n"
            "                                (name, node.module),\n"
            '                                ("studies", "autoquant.core.workspace"),\n'
            "                            )",
        ),
    ],
    "studio-app/tests/factor-detail.test.tsx": [
        ("core('studio_actions.py')", "core('studio/studio_actions.py')"),
        ("core('studio_variant.py')", "core('studio/studio_variant.py')"),
        ("core('trial_gate.py')", "core('desk/trial_gate.py')"),
    ],
}

NAMES = sorted(PACKAGE_OF, key=len, reverse=True)
DOTTED = re.compile(r"\bautoquant\.(" + "|".join(NAMES) + r")(?![\w])")
SLASHED = re.compile(r"\bautoquant/(" + "|".join(NAMES) + r")\.py\b")
RELATIVE_FROM = re.compile(r"^(\s*)from \.([A-Za-z_]\w*)((?:\.\w+)*) import ", re.M)
RELATIVE_BARE = re.compile(r"^(\s*)from \. import (.+)$", re.M)
PACKAGE_FROM = re.compile(r"^(\s*)from autoquant import ([\w, ]+?)(\s*#.*)?$", re.M)


def new_dotted(name: str) -> str:
    return (
        f"autoquant.{PACKAGE_OF[name]}.{name}"
        if name in PACKAGE_OF
        else f"autoquant.{name}"
    )


def absolute_imports(text: str) -> str:
    text = RELATIVE_FROM.sub(
        lambda m: f"{m[1]}from {new_dotted(m[2])}{m[3]} import ", text
    )

    def bare(match: re.Match[str]) -> str:
        indent, names = match[1], match[2]
        lines = []
        for part in names.split(","):
            pieces = part.strip().split(" as ")
            module, alias = (
                pieces[0].strip(),
                (pieces[1].strip() if len(pieces) > 1 else pieces[0].strip()),
            )
            lines.append(f"{indent}import {new_dotted(module)} as {alias}")
        return "\n".join(lines)

    return RELATIVE_BARE.sub(bare, text)


def package_imports(match: re.Match[str]) -> str:
    """`from autoquant import a, b as c` -> one `import autoquant.<pkg>.a as a` per name."""
    indent, names, comment = match[1], match[2], match[3] or ""
    parts = [part.strip().split(" as ") for part in names.split(",")]
    if not any(piece[0].strip() in PACKAGE_OF for piece in parts):
        return match[0]
    lines = []
    for piece in parts:
        module = piece[0].strip()
        alias = piece[1].strip() if len(piece) > 1 else module
        lines.append(f"{indent}import {new_dotted(module)} as {alias}{comment}")
    return "\n".join(lines)


def references(text: str) -> str:
    # Dotted names first: the imports written next already name the new
    # locations (`autoquant.studio.studio_actions` must not grow another
    # `studio`).
    text = DOTTED.sub(lambda m: new_dotted(m[1]), text)
    text = PACKAGE_FROM.sub(package_imports, text)
    return SLASHED.sub(lambda m: f"autoquant/{PACKAGE_OF[m[1]]}/{m[1]}.py", text)


def git(*args: str) -> None:
    subprocess.run(["git", *args], cwd=ROOT, check=True)


def rewrite(path: Path, transform) -> None:
    raw = path.read_bytes()
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return
    updated = transform(text)
    if updated != text:
        path.write_bytes(updated.encode("utf-8"))


def candidates() -> list[Path]:
    files: list[Path] = []
    for path in ROOT.rglob("*"):
        rel = path.relative_to(ROOT).as_posix()
        if not path.is_file() or path.suffix not in {
            ".py",
            ".md",
            ".toml",
            ".json",
            ".ts",
            ".tsx",
            ".yml",
            ".cjs",
        }:
            continue
        parts = rel.split("/")
        # Dot directories hold installed copies of the Workspace Skills
        # (.agents, .claude) and must stay identical to their source.
        if parts[0].startswith(".") and parts[0] != ".github":
            continue
        if any(part in parts for part in ("node_modules", "projects", "plans")):
            continue
        if rel.startswith("autoquant/") and rel.split("/")[1] in VENDORED:
            continue
        if rel.startswith("studio-app/") and not rel.startswith(
            ("studio-app/tests/", "studio-app/scripts/")
        ):
            continue
        if rel == "scripts/reorganize_package.py":
            continue
        files.append(path)
    return files


def apply() -> None:
    missing = [n for n in PACKAGE_OF if not (PKG / f"{n}.py").is_file()]
    unmapped = sorted(
        p.stem
        for p in PKG.glob("*.py")
        if p.stem not in PACKAGE_OF and p.stem not in {"__init__", "__main__"}
    )
    if missing or unmapped:
        sys.exit(f"mapping out of date: missing={missing} unmapped={unmapped}")
    for package, names in MAPPING.items():
        (PKG / package).mkdir(exist_ok=True)
        init = PKG / package / "__init__.py"
        init.write_bytes(b"")
        git("add", init.relative_to(ROOT).as_posix())
        for name in names:
            git("mv", f"autoquant/{name}.py", f"autoquant/{package}/{name}.py")
    # References first: the absolute imports written next already name the new
    # locations and must not be rewritten again.
    for path in candidates():
        rewrite(path, references)
    for path in [
        PKG / "__main__.py",
        PKG / "__init__.py",
        *[PKG / p / f"{n}.py" for p, ns in MAPPING.items() for n in ns],
    ]:
        rewrite(path, absolute_imports)
    for rel, pairs in FILE_FIXES.items():
        path = PKG / rel
        text = path.read_bytes().decode("utf-8")
        for old, new in pairs:
            if old not in text:
                sys.exit(f"{rel}: expected {old!r}")
            text = text.replace(old, new, 1)
        path.write_bytes(text.encode("utf-8"))
    for rel, pairs in REPO_FIXES.items():
        path = ROOT / rel
        text = path.read_bytes().decode("utf-8")
        for old, new in pairs:
            if old not in text:
                sys.exit(f"{rel}: expected {old!r}")
            text = text.replace(old, new, 1)
        path.write_bytes(text.encode("utf-8"))
    for name in PUBLIC_ALIASES:
        alias = PKG / f"{name}.py"
        alias.write_bytes(
            (
                f'"""Alias kept for locked Judges and Skills: the module lives in `{new_dotted(name)}`."""\n\n'
                f"import sys\n\nimport {new_dotted(name)} as _module\n\nsys.modules[__name__] = _module\n"
            ).encode("utf-8")
        )
        git("add", alias.relative_to(ROOT).as_posix())
    # Longer absolute paths push lines past the limit: reflow with the
    # formatter version CI pins (.github/workflows/studio-assistant.yml).
    subprocess.run(["uvx", "ruff@0.15.21", "format", "."], cwd=ROOT, check=True)


def table() -> str:
    rows = ["| Module | New location | Alias at old path |", "| --- | --- | --- |"]
    for package, names in MAPPING.items():
        for name in names:
            rows.append(
                f"| `{name}` | `autoquant/{package}/{name}.py` | {'yes' if name in PUBLIC_ALIASES else ''} |"
            )
    return "\n".join(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--print", action="store_true", help="print the mapping table and exit"
    )
    args = parser.parse_args()
    if args.print:
        print(table())
        return 0
    apply()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
