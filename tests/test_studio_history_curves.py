"""Studio parses the latest Factor Run eagerly, without losing older history."""

import json
import shutil
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.request import urlopen

from autoquant import factor_explorer
from autoquant.run_history import history_row
from autoquant.runs import list_runs, load_run
from autoquant.studio import build_studio_snapshot, create_studio_server
from autoquant.studio_compare import serve_history
from autoquant.workspace import AutoQuantValidationError, load_project
from tests.test_factor_conversion import SOURCE, build_source
from tests.test_factor_explorer import rehash_run


class StudioHistoryCurveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Execute the same Study with two different momentum lookbacks once.
        directory = cls.enterClassContext(tempfile.TemporaryDirectory())
        cls.factor_workspace = build_source(Path(directory), runs=2)

    def setUp(self):
        # Fresh Run paths keep the verified-read caches cold, regardless of test order.
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.root = shutil.copytree(
            self.factor_workspace, Path(directory) / "workspace"
        )
        self.project = load_project(self.root / "projects" / SOURCE)
        older, latest = sorted(
            list_runs(self.project), key=lambda r: (r.started_at, r.id)
        )
        self.assertEqual((older.status, latest.status), ("succeeded", "succeeded"))
        self.older, self.latest = older.id, latest.id

    def history_page(self, query=""):
        with create_studio_server(self.root, port=0) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                url = f"http://127.0.0.1:{server.server_port}/api/v1/runs"
                with urlopen(url + query, timeout=30) as response:
                    self.assertEqual(response.status, 200)
                    return json.load(response)
            finally:
                server.shutdown()
                thread.join()

    def older_history_page(self):
        page = self.history_page("?offset=1&limit=1")
        self.assertEqual((page["total"], page["offset"], page["limit"]), (2, 1, 1))
        return page

    def test_cold_snapshot_parses_only_the_latest_factor_run(self):
        with patch.object(
            factor_explorer,
            "_load_factor_diagnostics_unlocked",
            wraps=factor_explorer._load_factor_diagnostics_unlocked,
        ) as parse:
            (project,) = build_studio_snapshot(self.root)["projects"]

        self.assertEqual({r["id"] for r in project["runs"]}, {self.older, self.latest})
        self.assertEqual(project["factorExplorer"]["run"]["id"], self.latest)
        self.assertEqual(
            [call.args[0].result["id"] for call in parse.call_args_list], [self.latest]
        )

    def test_older_history_page_carries_that_runs_exact_curve_and_spread(self):
        (row,) = self.older_history_page()["rows"]
        self.assertEqual(row["id"], self.older)

        # Compare to the older Run's full published evidence, not the latest card
        # or another call to the history projection under test.
        evidence = factor_explorer.factor_run_evidence(
            load_run(self.project, self.older)
        )
        points = evidence["quantilePath"]["cumulative"]["points"]
        if not (
            evidence["protocol"]["testRole"] == "visible-diagnostic"
            and evidence["summary"]["testAudit"]
        ):
            points = [p for p in points if p["split"] != "test"]
        self.assertGreater(len(points), 60)
        sampled = [points[i * (len(points) - 1) // 59] for i in range(60)]
        self.assertEqual(row["curveKind"], "long-short-growth")
        self.assertEqual(
            row["points"],
            [
                {"timestamp": p["timestamp"], "split": p["split"], "value": p["spread"]}
                for p in sampled
            ],
        )

        spread = evidence["spreadSummary"]
        self.assertEqual(spread["status"], "available")
        validation = next(s for s in spread["splits"] if s["split"] == "validation")
        self.assertGreater(validation["observations"], 0)
        self.assertEqual(
            row["validationSpread"],
            {
                key: validation[key]
                for key in (
                    "meanPerBar",
                    "sharpePerBar",
                    "observations",
                    "totalReturn",
                    "maximumDrawdown",
                    "annualizedReturn",
                    "annualizedSharpe",
                )
                if validation[key] is not None
            },
        )

    def test_rejected_older_evidence_leaves_no_curve_or_factor_card_diagnostic(self):
        run_root = load_run(self.project, self.older).root_dir
        daily = run_root / "artifacts" / "daily-factor-evidence.csv"
        lines = daily.read_bytes().splitlines(keepends=True)
        daily.write_bytes(b"".join(lines[:-1]))
        rehash_run(run_root)
        verified = load_run(self.project, self.older)
        with self.assertRaises(AutoQuantValidationError):
            factor_explorer.factor_run_evidence(verified)

        (snapshot,) = build_studio_snapshot(self.root)["projects"]
        self.assertEqual(snapshot["factorExplorer"]["run"]["id"], self.latest)
        page = self.older_history_page()
        (row,) = page["rows"]
        self.assertEqual((row["id"], row["status"]), (self.older, "succeeded"))
        self.assertFalse(row.get("points"))
        self.assertIsNone(row.get("validationSpread"))
        for diagnostics in (snapshot["diagnostics"], page["diagnostics"]):
            self.assertNotIn(
                f"factor-card:{self.older}", [d["category"] for d in diagnostics]
            )

    def test_cold_history_retains_latest_run_when_its_coverage_overflows(self):
        run = load_run(self.project, self.latest)
        report_path = run.root_dir / "artifacts" / "factor-report.json"
        report = json.loads(report_path.read_text(encoding="utf-8"))
        coverage = report["coverageByAsset"]
        # Valid JSON integer, too large for the optional evidence reader's float.
        coverage[next(iter(coverage))] = 10**400
        report_path.write_text(json.dumps(report), encoding="utf-8")
        rehash_run(run.root_dir)

        latest, older = self.history_page()["rows"]
        self.assertEqual((latest["id"], latest["status"]), (self.latest, "succeeded"))
        self.assertEqual(
            latest["primaryValue"], run.result["metrics"]["validation_mean_ic"]
        )
        self.assertFalse(latest.get("points"))
        self.assertNotIn("curveKind", latest)
        self.assertEqual(older["id"], self.older)
        self.assertEqual(older["curveKind"], "long-short-growth")
        self.assertTrue(older["points"])

    def test_unexpected_historical_reader_error_is_local_to_its_row(self):
        # Base rows, as for older history not already enriched in the snapshot.
        snapshot = {
            "diagnostics": [],
            "projects": [
                {
                    "diagnostics": [],
                    "sessions": [],
                    "runs": [
                        {"history": history_row(load_run(self.project, rid))}
                        for rid in (self.older, self.latest)
                    ],
                }
            ],
        }
        original = factor_explorer.factor_run_evidence

        def odd_reader(run, *args, **kwargs):
            if run.result["id"] == self.latest:
                raise RuntimeError("legacy evidence is unreadable")
            return original(run, *args, **kwargs)

        handler = Mock(path="/api/v1/runs")
        with patch.object(factor_explorer, "factor_run_evidence", odd_reader):
            serve_history(
                handler, "/api/v1/runs", self.root, None, lambda: snapshot, False
            )
        status, page = handler._json.call_args.args
        self.assertEqual(status, 200)
        odd, healthy = page["rows"]
        self.assertEqual((odd["id"], odd["status"]), (self.latest, "succeeded"))
        self.assertFalse(odd.get("points"))
        self.assertNotIn("curveKind", odd)
        self.assertEqual(healthy["id"], self.older)
        self.assertEqual(healthy["curveKind"], "long-short-growth")
        self.assertTrue(healthy["points"])
