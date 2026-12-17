"""First Studio GETs must project an hourly Factor Lab without opening its bars.

Default: python -m unittest tests.test_studio_snapshot_reads
Set AQ_STUDIO_BENCH_FULL=1 for 30 assets x 30,000 hourly bars. To measure an
existing fixture without regenerating it, use a new scratch directory per GET:
    python -m tests.test_studio_snapshot_reads FIXTURE SCRATCH /api/v1/workspace
The other endpoint is '/api/v1/project?id=hourly-factor'. Creation, server
startup and JSON checks are untimed. Latency is reported, not asserted.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from collections import Counter
from contextlib import ExitStack
from datetime import datetime
from pathlib import Path
from time import perf_counter
from urllib.request import urlopen

import autoquant.data.intake as intake

import autoquant.data.intervals as intervals

import autoquant.studio.studio as studio
from autoquant.core.runs import execute_study
from autoquant.core.studies import create_study
from autoquant.studio.studio_market_data import project_data_check
from autoquant.core.workspace import create_project, initialize_workspace
from tests.intake_helpers import write_multi_interval_inputs
from tests.study_helpers import make_project, study_definition

FACTOR = "hourly-factor"
SIBLING = "unrelated"
PROJECT = f"/api/v1/project?id={FACTOR}"
WORKSPACE = "/api/v1/workspace"


def hourly_workspace(root: Path):
    count, rows = (30, 30_000) if os.getenv("AQ_STUDIO_BENCH_FULL") == "1" else (4, 192)
    initialize_workspace(root)
    staging = root / "staging"
    staging.mkdir()
    symbols = tuple(f"ASSET{i:02}" for i in range(count))
    request, package = write_multi_interval_inputs(
        staging, observations=rows, assets=symbols
    )
    # Reconcile a completed higher interval, but don't spend the full benchmark
    # repeatedly aggregating five overlapping surfaces in the unfixed reader.
    dataset = json.loads(package.read_text(encoding="utf-8"))
    dataset["featureIntervals"] = ["1d"]
    package.write_text(json.dumps(dataset), encoding="utf-8")
    raw = json.loads(request.read_text(encoding="utf-8"))
    raw["assets"] = [{**raw["assets"][0], "symbol": symbol} for symbol in symbols]
    raw["factorPolicy"] = {
        "claim": "decision-signal",
        "knownStyle": None,
        "outcome": "forward-return",
        "predictionAssets": symbols,
    }
    request.write_text(json.dumps(raw), encoding="utf-8")
    prepared = intake.prepare_project_intake(request, package, "ohlcv-factor-lab")
    project = create_project(
        root, FACTOR, template=prepared.template, template_intake=prepared
    )
    create_project(root, SIBLING)
    snapshot = json.loads(
        (project.root_dir / intake.DATASET_SNAPSHOT).read_text(encoding="utf-8")
    )
    assert {
        asset["symbol"]: next(
            row["observations"] for row in asset["intervals"] if row["interval"] == "1h"
        )
        for asset in snapshot["assets"]
    } == dict.fromkeys(symbols, rows)
    print(f"hourly fixture: {root} ({count} assets x {rows} rows)", flush=True)
    return root


def cold_get(fixture: Path, root: Path, endpoint: str):
    """Run once in a fresh interpreter so spies, audit hook and caches are local."""
    initialize_workspace(root)
    with studio.create_studio_server(root, port=0) as server:
        # Install Projects after startup so that even constructor-time reads in
        # older servers cannot prewarm the target data or evidence.
        shutil.copytree(fixture / "projects", root / "projects", dirs_exist_ok=True)
        shutil.copytree(fixture / "staging", root / "staging")
        market = root / "projects" / FACTOR / "data" / "ohlcv"
        counts = Counter(
            load_project_intake=0,
            load_multi_interval_asset=0,
            staged_csv_read_opens=0,
            normalized_csv_read_opens=0,
        )

        def count_open(event, args):
            if event == "open":
                filename, _, flags = args
                if (
                    isinstance(filename, str)
                    and filename.endswith(".csv")
                    and not flags & os.O_WRONLY
                ):
                    parents = Path(filename).parents
                    if market in parents:
                        counts["normalized_csv_read_opens"] += 1
                    if root / "staging" in parents:
                        counts["staged_csv_read_opens"] += 1

        def count_calls(fn):
            def counted(*args, **kwargs):
                counts[fn.__name__] += 1
                return fn(*args, **kwargs)

            return counted

        # Capture existing from-imports as well as future (lazy) imports. Never
        # short-circuit the loader; a red baseline must time the actual work.
        for fn in (intake.load_project_intake, intervals.load_multi_interval_asset):
            counted = count_calls(fn)
            for name, module in sys.modules.copy().items():
                if (
                    name.startswith("autoquant.")
                    and getattr(module, fn.__name__, None) is fn
                ):
                    setattr(module, fn.__name__, counted)
        projected = []
        project_snapshot = studio._project_snapshot

        def observe_project(project, *args, **kwargs):
            projected.append(project.manifest.id)
            return project_snapshot(project, *args, **kwargs)

        studio._project_snapshot = observe_project
        sys.addaudithook(count_open)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}{endpoint}"
            start = perf_counter()
            with urlopen(url, timeout=900) as response:
                body = response.read()
                seconds = perf_counter() - start
                status = response.status
        finally:
            server.shutdown()
            thread.join()
    page = json.loads(body)
    assert status == 200 and page["valid"], page["diagnostics"]
    assert page["kind"] == (
        "autoquant-studio-snapshot"
        if endpoint == PROJECT
        else "autoquant-studio-workspace-summary"
    )
    ids = sorted(item["id"] for item in page["projects"])
    assert ids == ([FACTOR] if endpoint == PROJECT else sorted([FACTOR, SIBLING]))
    factor = next(
        item["library"]["factor"] for item in page["projects"] if item["id"] == FACTOR
    )
    route = factor["buildStrategy"]
    assert (
        factor["studyId"] == "ohlcv-factor-quality"
        and factor["verdict"] == "Not tested"
    )
    assert (route["mode"], route["reasonCode"]) == ("blocked", "source-not-tested")
    return dict(
        endpoint=endpoint,
        seconds=round(seconds, 4),
        status=status,
        bytes=len(body),
        projects=ids,
        projected=projected,
        reason=route["reasonCode"],
        counts=dict(counts),
    )


class StudioSnapshotReadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        cls.fixture = hourly_workspace(Path(directory.name) / "workspace")

    def assert_cold_read(self, endpoint):
        with tempfile.TemporaryDirectory() as directory:
            result = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "tests.test_studio_snapshot_reads",
                    str(self.fixture),
                    str(Path(directory) / "cold"),
                    endpoint,
                ],
                capture_output=True,
                text=True,
                timeout=1000,
            )
        self.assertEqual(result.returncode, 0, result.stderr)
        print(result.stdout.strip())
        sample = json.loads(result.stdout)
        # A targeted read must not build a sibling and filter it out later.
        self.assertCountEqual(sample["projected"], sample["projects"])
        for key in (
            "load_multi_interval_asset",
            "normalized_csv_read_opens",
            "staged_csv_read_opens",
        ):
            self.assertEqual(sample["counts"][key], 0, sample)

    def test_first_project_get_does_not_load_market_data(self):
        self.assert_cold_read(PROJECT)

    def test_first_workspace_get_does_not_load_market_data(self):
        self.assert_cold_read(WORKSPACE)

    def test_byte_check_uses_unambiguous_pre_intake_run_evidence(self):
        with tempfile.TemporaryDirectory() as directory:
            _, project = make_project(directory)
            folder = project.root_dir / "data/bars"
            folder.mkdir()
            bars = folder / "AAA.csv"
            bars.write_bytes(b"timestamp,close\n2026-01-01,1\n")
            create_study(project, study_definition(dataset_paths=["bars/**"]))
            missing = project_data_check(project)
            self.assertFalse(missing["valid"])
            self.assertEqual(
                missing["diagnostics"][0]["code"], "studio.data-check-unavailable"
            )
            execute_study(project, "factor-quality")
            self.assertTrue(project_data_check(project)["valid"])
            bars.write_bytes(b"timestamp,close\n2026-01-01,2\n")
            bad = project_data_check(project)
            self.assertFalse(bad["valid"])
            self.assertEqual(bad["diagnostics"][0]["path"], "bars/AAA.csv")

    def test_same_size_substitution_requires_fresh_byte_check(self):
        with tempfile.TemporaryDirectory() as directory:
            root = shutil.copytree(self.fixture, Path(directory) / "desk")
            bars = root / "projects" / FACTOR / "data/ohlcv/1h/ASSET00.csv"
            original = bars.read_bytes()
            # Change the least significant volume digit of the first bar. The
            # new CSV is still well formed and has exactly the recorded size.
            digit = original.index(b"\n", original.index(b"\n") + 1) - 1
            self.assertTrue(original[digit : digit + 1].isdigit())
            changed = (
                original[:digit]
                + (b"7" if original[digit : digit + 1] != b"7" else b"8")
                + original[digit + 1 :]
            )
            with ExitStack() as stack:
                server = stack.enter_context(studio.create_studio_server(root, port=0))
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                stack.callback(thread.join)
                stack.callback(server.shutdown)

                def get(endpoint):
                    with urlopen(
                        f"http://127.0.0.1:{server.server_port}{endpoint}", timeout=30
                    ) as response:
                        return json.load(response)

                endpoint = f"/api/v1/project-data-check?project={FACTOR}"
                clean = get(endpoint)
                self.assertEqual(
                    set(clean),
                    {"projectId", "verification", "valid", "checkedAt", "diagnostics"},
                )
                self.assertEqual(
                    (
                        clean["projectId"],
                        clean["verification"],
                        clean["valid"],
                        clean["diagnostics"],
                    ),
                    (FACTOR, "bytes", True, []),
                )
                self.assertIsNotNone(datetime.fromisoformat(clean["checkedAt"]).tzinfo)
                bars.write_bytes(changed)
                self.assertEqual(bars.stat().st_size, len(original))
                marker = {"verification": "recorded-manifest"}
                for path in (WORKSPACE, PROJECT):
                    answer = get(path)
                    self.assertTrue(answer["valid"], answer["diagnostics"])
                    for project in answer["projects"]:
                        self.assertEqual(project["marketData"], marker)
                        self.assertTrue(project["valid"])
                    if path == PROJECT:
                        self.assertEqual(
                            project["intake"]["study"]["marketData"], marker
                        )
                bad = get(endpoint)
                self.assertFalse(bad["valid"])
                self.assertIn(
                    (str(bars), "intake.data-hash"),
                    [(d["path"], d["code"]) for d in bad["diagnostics"]],
                )
                bars.write_bytes(original)
                self.assertTrue(get(endpoint)["valid"])
                for mismatch in ("size", "missing"):
                    if mismatch == "size":
                        bars.write_bytes(original + b"\n")
                    else:
                        bars.unlink()
                    with self.subTest(mismatch=mismatch):
                        for path in (PROJECT, WORKSPACE):
                            answer = get(path)
                            self.assertFalse(answer["valid"])
                            project = next(
                                p for p in answer["projects"] if p["id"] == FACTOR
                            )
                            self.assertFalse(project["valid"])
                            if path == PROJECT:
                                self.assertIn(
                                    str(bars),
                                    [d["path"] for d in project["diagnostics"]],
                                )


if __name__ == "__main__":
    print(json.dumps(cold_get(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])))
