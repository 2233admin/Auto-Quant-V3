"""Require an owner review record for pull requests that change the Studio UI.

Usage:
    uv run python scripts/check_ui_owner_review.py --base <sha> [--head <sha>] [--labels a,b]

A pull request that touches `studio-app/src/` or `studio-app/index.html` must add
an entry under `## Owner reviews` in docs/design/studio-design/qa.md with a
`- Served:` line and a `- Owner: "..."` line quoting the owner. A change with no
visible effect carries the `ui-review:not-visual` label instead. See AGENTS.md,
"Studio UI changes".
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
QA_PATH = "docs/design/studio-design/qa.md"
SECTION = "## Owner reviews"
EXEMPT_LABEL = "ui-review:not-visual"
UI_PREFIXES = ("studio-app/src/",)
UI_FILES = ("studio-app/index.html",)
OWNER_LINE = re.compile(r'^- Owner: "(.{2,})"\s*$')
SERVED_LINE = re.compile(r"^- Served: \S.*$")
HEADING = re.compile(r"^### \S.*$")


@dataclass(frozen=True)
class Verdict:
    ok: bool
    message: str


def touches_ui(paths: list[str]) -> list[str]:
    return [p for p in paths if p.startswith(UI_PREFIXES) or p in UI_FILES]


def evaluate(
    changed: list[str], labels: set[str], added_qa_lines: list[str], qa_text: str
) -> Verdict:
    ui = touches_ui(changed)
    if not ui:
        return Verdict(True, "No Studio UI file changed.")
    if EXEMPT_LABEL in labels:
        return Verdict(
            True, f"Studio UI files changed; exempt by label {EXEMPT_LABEL!r}."
        )
    fix = (
        f"Serve the changed Studio, show the owner the live pages, and add an entry under "
        f"{SECTION!r} in {QA_PATH} with a '- Served: ...' line and a '- Owner: \"...\"' line "
        f"in the owner's own words (AGENTS.md, 'Studio UI changes'). If the change has no "
        f"visible effect, add the {EXEMPT_LABEL!r} label instead."
    )
    listed = ", ".join(ui[:5]) + (" ..." if len(ui) > 5 else "")
    lines = [line.rstrip() for line in added_qa_lines]
    if not any(HEADING.match(line) for line in lines):
        return Verdict(
            False,
            f"Studio UI files changed ({listed}) but {QA_PATH} gained no '### ' review entry. {fix}",
        )
    if not any(SERVED_LINE.match(line) for line in lines):
        return Verdict(
            False, f"The new {QA_PATH} entry has no '- Served: ...' line. {fix}"
        )
    if not any(OWNER_LINE.match(line) for line in lines):
        return Verdict(
            False, f"The new {QA_PATH} entry has no '- Owner: \"...\"' quote. {fix}"
        )
    section_at = qa_text.find("\n" + SECTION + "\n")
    if section_at < 0:
        return Verdict(False, f"{QA_PATH} has no {SECTION!r} section. {fix}")
    heading = next(line for line in lines if HEADING.match(line))
    if qa_text.find("\n" + heading + "\n", section_at) < 0:
        return Verdict(
            False,
            f"The new entry {heading!r} is not under {SECTION!r} in {QA_PATH}. {fix}",
        )
    return Verdict(
        True, f"Studio UI files changed; owner review recorded: {heading[4:]}"
    )


def _git(*args: str) -> str:
    return subprocess.run(
        ["git", *args],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    ).stdout


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", required=True, help="pull request base commit")
    parser.add_argument("--head", default="HEAD", help="pull request head commit")
    parser.add_argument(
        "--labels", default="", help="comma-separated pull request labels"
    )
    args = parser.parse_args(argv)
    span = f"{args.base}...{args.head}"
    changed = [p for p in _git("diff", "--name-only", span).splitlines() if p]
    diff = _git("diff", "--unified=0", span, "--", QA_PATH)
    added = [
        line[1:]
        for line in diff.splitlines()
        if line.startswith("+") and not line.startswith("+++")
    ]
    qa_text = "\n" + _git("show", f"{args.head}:{QA_PATH}") + "\n"
    labels = {label.strip() for label in args.labels.split(",") if label.strip()}
    verdict = evaluate(changed, labels, added, qa_text)
    print(verdict.message, file=sys.stdout if verdict.ok else sys.stderr)
    return 0 if verdict.ok else 1


if __name__ == "__main__":
    sys.exit(main())
