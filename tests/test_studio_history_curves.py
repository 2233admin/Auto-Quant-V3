"""Studio parses the latest Factor Run eagerly, without losing older history."""

import json
import shutil
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.request import urlopen

from autoquant import factor_explorer
from autoquant.runs import list_runs, load_run
from autoquant.studio import build_studio_snapshot, create_studio_server
from autoquant.workspace import AutoQuantValidationError, load_project
from tests.test_factor_conversion import SOURCE, build_source
from tests.test_factor_explorer import rehash_run


class StudioHistoryCurvesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Executes the same Study with two different momentum lookbacks.
        directory = cls.enterClassContext(TemporaryDirectory())
        cls.factor_workspace = build_source(Path(directory), runs=2)

    def setUp(self):
        # Fresh Run paths keep the verified-read caches cold, regardless of test order.
        directory = self.enterContext(TemporaryDirectory())
        root = shutil.copytree(self.factor_workspace, Path(directory) / "workspace")
        project = load_project(root / "projects" / SOURCE)
        older, latest = sorted(list_runs(project), key=lambda r: (r.started_at, r.id))
        self.assertEqual(older.status, latest.status)
        self.assertEqual(latest.status, "succeeded")
        self.desk = root, project, older.id, latest.id

    def older_history_page(self, root):
        with create_studio_server(root, port=0) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                url = f"http://127.0.0.1:{server.server_port}/api/v1/runs?offset=1&limit=1"
                with urlopen(url, timeout=30) as response:
                    self.assertEqual(response.status, 200)
                    page = json.load(response)
            finally:
                server.shutdown()
                thread.join()
        self.assertEqual((page["total"], page["offset"], page["limit"]), (2, 1, 1))
        return page

    def test_cold_snapshot_parses_only_the_latest_factor_run(self):
        root, _, older, latest = self.desk
        with patch.object(
            factor_explorer,
            "_load_factor_diagnostics_unlocked",
            wraps=factor_explorer._load_factor_diagnostics_unlocked,
        ) as parse:
            (project,) = build_studio_snapshot(root)["projects"]

        self.assertEqual({r["id"] for r in project["runs"]}, {older, latest})
        self.assertEqual(project["factorExplorer"]["run"]["id"], latest)
        self.assertEqual(
            [call.args[0].result["id"] for call in parse.call_args_list], [latest]
        )

    def test_older_history_page_carries_that_runs_exact_curve_and_spread(self):
        root, project, older, _ = self.desk
        (row,) = self.older_history_page(root)["rows"]
        self.assertEqual(row["id"], older)

        # Compare to the older Run's full published evidence, not the latest card
        # or another call to the history projection under test.
        evidence = factor_explorer.factor_run_evidence(load_run(project, older))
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
        root, project, older, latest = self.desk
        run_root = load_run(project, older).root_dir
        daily = run_root / "artifacts" / "daily-factor-evidence.csv"
        lines = daily.read_bytes().splitlines(keepends=True)
        daily.write_bytes(b"".join(lines[:-1]))
        rehash_run(run_root)
        verified = load_run(project, older)
        with self.assertRaises(AutoQuantValidationError):
            factor_explorer.factor_run_evidence(verified)

        (snapshot,) = build_studio_snapshot(root)["projects"]
        self.assertEqual(snapshot["factorExplorer"]["run"]["id"], latest)
        page = self.older_history_page(root)
        (row,) = page["rows"]
        self.assertEqual((row["id"], row["status"]), (older, "succeeded"))
        self.assertFalse(row.get("points"))
        self.assertIsNone(row.get("validationSpread"))
        for diagnostics in (snapshot["diagnostics"], page["diagnostics"]):
            self.assertNotIn(
                f"factor-card:{older}", [d["category"] for d in diagnostics]
            )
