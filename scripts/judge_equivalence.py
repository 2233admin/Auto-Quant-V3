"""Record or compare every template Judge's published evidence on its bundled fixture.

The pandas-to-Polars migration (plans/pandas-to-polars-migration.md) must keep
every Judge numerically equivalent. This script runs each template's Studies in
a fresh temporary Workspace and writes one canonical JSON document of what the
Run published: status, metrics, Judge output and every artifact (JSON parsed,
CSV cells parsed as numbers where they are numbers). Identity fields that
change by construction (ids, timestamps, durations, hashes, paths) are dropped.

    uv run python scripts/judge_equivalence.py record OUT.json
    uv run python scripts/judge_equivalence.py compare BASELINE.json CANDIDATE.json

Compare applies the plan's tolerance: summary statistics within 1e-12 relative
(or 1e-12 absolute near zero); every other value, including ranks, group
membership, decisions, strings and integers, exactly. It exits 1 and lists the
first differences per Study when anything else differs.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import re
import sys
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

TEMPLATES = [
    "ohlcv-factor-lab",
    "ohlcv-portfolio-lab",
    "ohlcv-rl-factor-lab",
    "ohlcv-book-risk-lab",
    "ohlcv-event-study-lab",
    "ohlcv-book-path-stress-lab",
    "ohlcv-allocation-lab",
]
RELATIVE = 1e-12
# Keys whose values change by construction between two executions or two implementations.
VOLATILE = re.compile(
    r"(^|_)(id|runId|startedAt|completedAt|generatedAt|createdAt|durationMs|elapsed\w*|"
    r"\w*[Hh]ash(es)?|digest|sha256|path|rootDir|python|platform|harness)$"
)


def _scrub(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _scrub(v) for k, v in sorted(value.items()) if not VOLATILE.search(k)}
    if isinstance(value, list):
        return [_scrub(v) for v in value]
    return value


def _cell(text: str) -> Any:
    try:
        number = float(text)
    except ValueError:
        return text
    return int(text) if re.fullmatch(r"-?\d+", text) else number


def _read_artifact(path: Path) -> Any:
    if path.suffix == ".json":
        return _scrub(json.loads(path.read_text(encoding="utf-8")))
    if path.suffix == ".csv":
        rows = list(csv.reader(io.StringIO(path.read_text(encoding="utf-8"))))
        return [rows[0], *[[_cell(c) for c in r] for r in rows[1:]]] if rows else []
    return {"bytes": path.stat().st_size}


def _run_payload(run_root: Path) -> dict[str, Any]:
    result = json.loads((run_root / "result.json").read_text(encoding="utf-8"))
    payload: dict[str, Any] = {
        "status": result.get("status"),
        "metrics": _scrub(result.get("metrics")),
        "objective": _scrub(result.get("objective")),
        "errors": result.get("errors"),
    }
    judge_output = run_root / "judge-output.json"
    if judge_output.is_file():
        payload["judgeOutput"] = _scrub(json.loads(judge_output.read_text(encoding="utf-8")))
    artifacts = run_root / "artifacts"
    if artifacts.is_dir():
        payload["artifacts"] = {
            p.relative_to(artifacts).as_posix(): _read_artifact(p)
            for p in sorted(artifacts.rglob("*"))
            if p.is_file()
        }
    return payload


def record() -> dict[str, Any]:
    from autoquant.runs import execute_study
    from autoquant.studies import list_studies
    from autoquant.workspace import create_project, initialize_workspace

    import pandas

    out: dict[str, Any] = {"engine": {"pandas": pandas.__version__}, "templates": {}}
    with tempfile.TemporaryDirectory() as directory:
        workspace = initialize_workspace(Path(directory) / "workspace", name="Judge equivalence")
        for template in TEMPLATES:
            entry: dict[str, Any] = {}
            try:
                project = create_project(workspace.root_dir, template.replace("ohlcv-", "eq-"), template=template)
            except Exception as error:  # Recorded, not raised: a template that cannot build is itself a finding.
                out["templates"][template] = {"createError": f"{type(error).__name__}: {error}"}
                continue
            for study in list_studies(project):
                try:
                    run = execute_study(project, study.id)
                    entry[study.id] = _run_payload(run.root_dir)
                except Exception as error:
                    entry[study.id] = {"executeError": f"{type(error).__name__}: {error}"}
            out["templates"][template] = entry
    return out


def _differences(base: Any, other: Any, where: str, found: list[str], limit: int) -> None:
    if len(found) >= limit:
        return
    if isinstance(base, dict) and isinstance(other, dict):
        for key in sorted(set(base) | set(other)):
            if key not in base or key not in other:
                found.append(f"{where}/{key}: present only in {'candidate' if key not in base else 'baseline'}")
            else:
                _differences(base[key], other[key], f"{where}/{key}", found, limit)
        return
    if isinstance(base, list) and isinstance(other, list):
        if len(base) != len(other):
            found.append(f"{where}: length {len(base)} != {len(other)}")
            return
        for i, (a, b) in enumerate(zip(base, other)):
            _differences(a, b, f"{where}[{i}]", found, limit)
        return
    if isinstance(base, float) and isinstance(other, (int, float)) and not isinstance(other, bool):
        if math.isnan(base) and math.isnan(float(other)):
            return
        if math.isclose(base, float(other), rel_tol=RELATIVE, abs_tol=RELATIVE):
            return
    if base != other:
        found.append(f"{where}: {base!r} != {other!r}")


def compare(baseline: dict[str, Any], candidate: dict[str, Any], limit: int = 20) -> dict[str, list[str]]:
    report: dict[str, list[str]] = {}
    for template in sorted(set(baseline["templates"]) | set(candidate["templates"])):
        found: list[str] = []
        _differences(baseline["templates"].get(template), candidate["templates"].get(template), template, found, limit)
        if found:
            report[template] = found
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    rec = sub.add_parser("record")
    rec.add_argument("output", type=Path)
    cmp = sub.add_parser("compare")
    cmp.add_argument("baseline", type=Path)
    cmp.add_argument("candidate", type=Path)
    args = parser.parse_args(argv)
    if args.command == "record":
        payload = record()
        args.output.write_text(json.dumps(payload, indent=1, sort_keys=True, allow_nan=True) + "\n", encoding="utf-8")
        failed = {t: e for t, e in payload["templates"].items() if "createError" in e or any("executeError" in s for s in e.values())}
        for template, entry in failed.items():
            print(f"{template}: {json.dumps(entry)[:300]}")
        print(f"recorded {sum(len(e) for e in payload['templates'].values())} Studies over {len(payload['templates'])} templates -> {args.output}")
        return 0
    report = compare(json.loads(args.baseline.read_text(encoding="utf-8")), json.loads(args.candidate.read_text(encoding="utf-8")))
    for template, lines in report.items():
        print(f"== {template}")
        for line in lines:
            print(f"  {line}")
    print("equivalent" if not report else f"{len(report)} template(s) differ")
    return 1 if report else 0


if __name__ == "__main__":
    raise SystemExit(main())
