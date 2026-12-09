"""Studio parses the latest Factor Run eagerly, without losing older history."""

import json
import shutil
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch
from urllib.request import urlopen

import autoquant.factor.factor_explorer as factor_explorer
from autoquant.factor.factor_tearsheet_reader import load_tearsheet
from autoquant.evidence.run_history import history_row
from autoquant.core.runs import list_runs, load_run
from autoquant.studio.studio import build_studio_snapshot, create_studio_server
from autoquant.studio.studio_compare import serve_history
from autoquant.core.workspace import load_project
from tests.test_factor_conversion import SOURCE, build_source
from tests.test_factor_explorer import rehash_run


def retain_run_artifacts(run_root, kinds):
    """Model an older judge that published only these kinds in a verified Run."""
    for name in ("result.json", "judge-output.json"):
        path = run_root / name
        record = json.loads(path.read_bytes())
        if name == "result.json":
            for item in record["artifacts"]:
                if item["kind"] not in kinds:
                    (run_root / item["path"]).unlink()
        record["artifacts"] = [a for a in record["artifacts"] if a["kind"] in kinds]
        path.write_text(json.dumps(record), encoding="utf-8")
    rehash_run(run_root)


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

    def history_page(self, root, query=""):
        with create_studio_server(root, port=0) as server:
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

    def older_history_page(self, root):
        page = self.history_page(root, "?offset=1&limit=1")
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

        # Use the older Run's full tear sheet, not the latest card or another
        # call to the history projection. Each split restarts its growth index.
        sheet = load_tearsheet(load_run(project, older), point_limit=10_000)
        self.assertEqual(sheet["status"], "available")
        permitted = {"train", "validation", "test"}
        self.assertTrue(row["testAuditVisible"])
        self.assertEqual(row["curveKind"], "long-short-growth")
        self.assertEqual(row["groups"], sheet["quantiles"])
        points = row["points"]
        self.assertGreater(sum(len(s["path"]) for s in sheet["splits"].values()), 60)
        self.assertLessEqual(len(points), 60)
        self.assertEqual({p["split"] for p in points}, permitted)
        for split in permitted:
            with self.subTest(split=split):
                path = sheet["splits"][split]["path"]
                levels = {p["timestamp"]: p["grossCumulative"] for p in path}
                sampled = [p for p in points if p["split"] == split]
                dates = [p["timestamp"] for p in sampled]
                self.assertEqual(dates, sorted(set(dates)))
                self.assertEqual(
                    (dates[0], dates[-1]), (path[0]["timestamp"], path[-1]["timestamp"])
                )
                self.assertEqual(
                    [p["value"] for p in sampled], [levels[t] for t in dates]
                )

        gross = sheet["splits"]["validation"]["derived"]["spread"]["gross"]
        self.assertGreater(gross["observations"], 0)
        spread = row["validationSpread"]
        self.assertEqual(spread["groups"], sheet["quantiles"])
        for field in (
            "meanPerBar",
            "sharpePerBar",
            "observations",
            "totalReturn",
            "maximumDrawdown",
        ):
            self.assertEqual(spread[field], gross[field], field)
        annualized = gross["annualized"] or {}
        self.assertEqual(spread["annualizedReturn"], annualized.get("return"))
        self.assertEqual(spread["annualizedSharpe"], annualized.get("sharpe"))

    def test_rejected_older_factor_evidence_reports_core_issue_on_its_row(self):
        root, project, older, latest = self.desk
        run_root = load_run(project, older).root_dir
        daily = run_root / "artifacts" / "daily-factor-evidence.csv"
        lines = daily.read_bytes().splitlines(keepends=True)
        daily.write_bytes(b"".join(lines[:-1]))
        rehash_run(run_root)

        (snapshot,) = build_studio_snapshot(root)["projects"]
        self.assertEqual(snapshot["factorExplorer"]["run"]["id"], latest)
        page = self.older_history_page(root)
        (row,) = page["rows"]
        self.assertEqual((row["id"], row["status"]), (older, "succeeded"))
        self.assertEqual(
            row["diagnostic"],
            {
                "code": "studio.run-evidence-invalid",
                "path": str(daily),
                "cause": "factor.split-rows",
            },
        )
        for key in ("curveKind", "points", "validationSpread"):
            self.assertNotIn(key, row)
        for diagnostics in (snapshot["diagnostics"], page["diagnostics"]):
            self.assertNotIn(
                f"factor-card:{older}", [d["category"] for d in diagnostics]
            )

    def test_hash_failure_during_lazy_history_read_keeps_the_snapshot_row(self):
        root, project, older, _ = self.desk
        snapshot = build_studio_snapshot(root)
        run = load_run(project, older)
        # The snapshot already verified this older Run's identity. The later
        # page read must not trust evidence changed since that observation.
        report = run.root_dir / "artifacts/factor-report.json"
        with report.open("ab") as f:
            f.write(b"\n")

        handler = Mock(path="/api/v1/runs?offset=1&limit=1")
        serve_history(handler, "/api/v1/runs", root, None, lambda: snapshot, False)
        status, page = handler._json.call_args.args
        self.assertEqual(status, 200)
        (row,) = page["rows"]
        self.assertEqual((row["id"], row["status"]), (older, "succeeded"))
        self.assertEqual(
            row["diagnostic"],
            {
                "code": "studio.run-evidence-invalid",
                "path": str(run.root_dir),
                "cause": "run.tampered",
            },
        )
        for key in ("curveKind", "points", "validationSpread"):
            self.assertNotIn(key, row)

    def test_older_factor_run_without_published_artifacts_has_no_diagnostic(self):
        root, project, older, _ = self.desk
        retain_run_artifacts(load_run(project, older).root_dir, set())
        (row,) = self.older_history_page(root)["rows"]
        self.assertEqual((row["id"], row["status"]), (older, "succeeded"))
        for key in ("diagnostic", "curveKind", "points", "validationSpread"):
            self.assertNotIn(key, row)

    def test_cold_history_retains_latest_run_when_its_coverage_overflows(self):
        root, project, older_id, latest_id = self.desk
        run = load_run(project, latest_id)
        report_path = run.root_dir / "artifacts" / "factor-report.json"
        report = json.loads(report_path.read_text(encoding="utf-8"))
        coverage = report["coverageByAsset"]
        # Valid JSON integer, too large for the optional evidence reader's float.
        asset = next(iter(coverage))
        coverage[asset] = 10**400
        report_path.write_text(json.dumps(report), encoding="utf-8")
        rehash_run(run.root_dir)

        expected = {
            "code": "studio.run-evidence-invalid",
            "path": f"factor-report/coverageByAsset/{asset}",
            "cause": "factor.number",
        }
        (snapshot,) = build_studio_snapshot(root)["projects"]
        self.assertIsNone(snapshot["factorExplorer"])
        (issue,) = [
            d
            for d in snapshot["diagnostics"]
            if d["category"] == f"factor-explorer:{latest_id}"
        ]
        self.assertEqual(issue["cause"], expected["cause"])
        self.assertEqual(issue["path"], expected["path"])

        latest, older = self.history_page(root)["rows"]
        self.assertEqual(latest["diagnostic"], expected)
        self.assertEqual((latest["id"], latest["status"]), (latest_id, "succeeded"))
        self.assertEqual(
            latest["primaryValue"], run.result["metrics"]["validation_mean_ic"]
        )
        for key in ("curveKind", "points", "validationSpread"):
            self.assertNotIn(key, latest)
        self.assertNotIn("diagnostic", older)
        self.assertEqual(older["id"], older_id)
        self.assertEqual(older["curveKind"], "long-short-growth")
        self.assertTrue(older["points"])

    def test_unexpected_historical_reader_error_is_local_to_its_row(self):
        root, project, older_id, latest_id = self.desk
        # Base rows, as for older history not already enriched in the snapshot.
        snapshot = {
            "diagnostics": [],
            "projects": [
                {
                    "diagnostics": [],
                    "sessions": [],
                    "runs": [
                        {"history": history_row(load_run(project, rid))}
                        for rid in (older_id, latest_id)
                    ],
                }
            ],
        }
        original = factor_explorer.factor_run_evidence

        def odd_reader(run, *args, **kwargs):
            if run.result["id"] == latest_id:
                raise RuntimeError("legacy evidence is unreadable")
            return original(run, *args, **kwargs)

        handler = Mock(path="/api/v1/runs")
        with patch.object(factor_explorer, "factor_run_evidence", odd_reader):
            serve_history(handler, "/api/v1/runs", root, None, lambda: snapshot, False)
        status, page = handler._json.call_args.args
        self.assertEqual(status, 200)
        odd, healthy = page["rows"]
        self.assertEqual((odd["id"], odd["status"]), (latest_id, "succeeded"))
        self.assertEqual(
            odd["diagnostic"],
            {
                "code": "studio.run-evidence-unavailable",
                "path": latest_id,
                "cause": "RuntimeError",
            },
        )
        self.assertFalse(odd.get("points"))
        self.assertNotIn("curveKind", odd)
        self.assertEqual(healthy["id"], older_id)
        self.assertEqual(healthy["curveKind"], "long-short-growth")
        self.assertTrue(healthy["points"])
