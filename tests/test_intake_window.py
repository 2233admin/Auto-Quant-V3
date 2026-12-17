from __future__ import annotations

import csv
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path

from autoquant.data.intake import load_project_intake, load_study_dataset_snapshot
from autoquant.core.studies import load_study
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import create_project, initialize_workspace, load_project
from tests.intake_helpers import (
    INTAKE_ASSETS,
    write_configurable_continuous_inputs,
    write_intake_inputs,
    write_observed_intraday_inputs,
)
from tests.test_cli import json_output, run_cli


START = "2024-02-03"  # Saturday
END = "2024-11-17"  # Sunday
EFFECTIVE = {"start": "2024-02-05", "end": "2024-11-15"}


def dates(path, column):
    with path.open(encoding="utf-8", newline="") as src:
        return [row[column] for row in csv.DictReader(src)]


def sha(data):
    return hashlib.sha256(data).hexdigest()


class IntakeWindowTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.request, self.package = write_intake_inputs(self.root)
        self.workspace = initialize_workspace(self.root / "workspace").root_dir

    def project_intake(self, name, *flags):
        return run_cli(
            "project",
            "intake",
            str(self.workspace),
            name,
            "--template",
            "ohlcv-factor-lab",
            "--request",
            str(self.request),
            "--dataset",
            str(self.package),
            *flags,
            "--json",
        )

    def make_v4(self, retained):
        package = json.loads(self.package.read_bytes())
        package.update(
            schemaVersion=4,
            panelPolicy={
                "alignment": "observed-only",
                "missingObservation": "absent-no-fill",
            },
        )
        self.package.write_text(
            json.dumps(package, indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )
        source = self.package.parent / "SPY.csv"
        header, *rows = source.read_bytes().splitlines(keepends=True)
        selected = [r for r in rows if START <= r[:10].decode() <= END]
        keep = set(retained(selected))
        source.write_bytes(
            header + b"".join(r for r in rows if r not in selected or r in keep)
        )

    def assert_snapshot(self, snapshot, directory, first, last):
        self.assertEqual(snapshot["universe"], list(INTAKE_ASSETS))
        records = {r["symbol"]: r for r in snapshot["assets"]}
        self.assertEqual(set(records), set(INTAKE_ASSETS))
        union = set()
        for symbol in INTAKE_ASSETS:
            with self.subTest(symbol=symbol):
                raw = self.package.parent / f"{symbol}.csv"
                expected = [d for d in dates(raw, "date") if first <= d <= last]
                union.update(expected)
                record = records[symbol]
                self.assertEqual(
                    (record["start"], record["end"], record["observations"]),
                    (expected[0], expected[-1], len(expected)),
                )
                self.assertEqual(record["sourceHash"], sha(raw.read_bytes()))
                self.assertEqual(
                    dates(directory / f"{symbol}.csv", "timestamp"), expected
                )
        self.assertEqual(
            snapshot["timeRange"], {"start": min(union), "end": max(union)}
        )

    def test_cut_snapshot_and_study_round_trip(self):
        for name, requested, flags in (
            ("aligned", {"start": START, "end": END}, ("--start", START, "--end", END)),
            ("from-only", {"start": START}, ("--start", START)),
            ("until-only", {"end": END}, ("--end", END)),
            ("ragged", {"start": START, "end": END}, ("--start", START, "--end", END)),
        ):
            with self.subTest(name=name):
                if name == "ragged":
                    self.make_v4(lambda rows: rows[1:-1])
                result = self.project_intake(name, *flags)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                root = self.workspace / "projects" / name
                project = load_project(root)
                manifest = json.loads((root / "intake.json").read_bytes())
                self.assertEqual(manifest["requestedWindow"], requested)
                snapshot = json.loads(
                    (root / manifest["datasetSnapshotPath"]).read_bytes()
                )
                self.assert_snapshot(
                    snapshot,
                    root / "data/ohlcv",
                    requested.get("start", ""),
                    requested.get("end", "9999-12-31"),
                )
                self.assertEqual(load_project_intake(project)["dataset"], snapshot)
                definition = load_study(project, OHLCV_STUDY_ID).definition.to_dict()
                self.assertEqual(
                    definition["dataset"]["time_range"], snapshot["timeRange"]
                )
                if len(requested) == 2:
                    self.assertEqual(snapshot["timeRange"], EFFECTIVE)

    def test_rejects_one_short_asset_even_when_panel_is_long_enough(self):
        self.make_v4(lambda rows: rows[:119])
        spy = dates(self.package.parent / "SPY.csv", "date")
        self.assertGreaterEqual(len(spy), 120)
        self.assertEqual(sum(START <= d <= END for d in spy), 119)
        aapl = dates(self.package.parent / "AAPL.csv", "date")
        self.assertGreaterEqual(sum(START <= d <= END for d in aapl), 180)
        failed = self.project_intake("too-short", "--start", START, "--end", END)
        self.assertEqual(failed.returncode, 1, failed.stdout + failed.stderr)
        issues = json_output(failed)["error"]["issues"]
        self.assertTrue(
            any(
                i["code"] == "dataset.asset-observations" and "SPY" in i["message"]
                for i in issues
            ),
            issues,
        )
        self.assertFalse((self.workspace / "projects/too-short").exists())

    def assert_intake_refused(self, name, window, code):
        result = self.project_intake(
            name, "--start", window["start"], "--end", window["end"]
        )
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        issues = json_output(result)["error"]["issues"]
        self.assertIn(code, [issue["code"] for issue in issues], issues)
        self.assertFalse((self.workspace / "projects" / name).exists())

    def test_v3_refuses_a_window_with_enough_base_bars_but_no_complete_day(self):
        self.request, self.package = write_configurable_continuous_inputs(self.root)
        package = json.loads(self.package.read_bytes())
        package["featureIntervals"].append("1d")
        self.package.write_text(json.dumps(package), encoding="utf-8")
        # 180 quarter-hour closes, but neither UTC day is complete. A daily
        # feature must not silently disappear or borrow pre-window bars.
        window = {"start": "2026-01-01T01:30:00Z", "end": "2026-01-02T22:15:00Z"}
        self.assert_intake_refused(
            "no-daily-feature", window, "intake.window-feature-empty"
        )

    def test_v5_counts_target_and_context_only_inside_the_retained_target_span(self):
        self.request, self.package = write_observed_intraday_inputs(self.root)
        request = json.loads(self.request.read_bytes())
        request["horizonPolicy"] = {
            "primaryForwardBars": 1,
            "diagnosticForwardBars": [5],
        }
        self.request.write_text(json.dumps(request), encoding="utf-8")
        gold = dates(self.package.parent / "GC%3DF.csv", "timestamp")
        index = self.package.parent / "DX-Y.NYB.csv"
        hours = dates(index, "timestamp")
        # The 18th hour exists only on the context clock. Gold omitted it.
        requested = {"start": hours[17], "end": gold[195]}
        effective = {"start": gold[16], "end": gold[195]}
        self.assertLess(requested["start"], effective["start"])
        self.assert_intake_refused(
            "179-target-closes", {**requested, "end": gold[194]}, "dataset.observations"
        )

        header, *rows = index.read_bytes().splitlines(keepends=True)
        retained = [t for t in hours if effective["start"] <= t <= effective["end"]]
        by_time = dict(zip(hours, rows, strict=True))
        outside = [t for t in hours if t < effective["start"] or t > effective["end"]]

        def keep_context(count):
            keep = sorted(outside + retained[:count])
            index.write_bytes(header + b"".join(by_time[t] for t in keep))

        # 120 context bars satisfy the *requested* range, but only 119 fall
        # inside the target's effective span. Neither filling nor using the
        # untrimmed context history is permissible.
        keep_context(119)
        self.assert_intake_refused(
            "119-context-closes", requested, "dataset.asset-observations"
        )
        keep_context(120)
        result = self.project_intake(
            "at-minimum", "--start", requested["start"], "--end", requested["end"]
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        project = load_project(self.workspace / "projects/at-minimum")
        intake = load_project_intake(project)
        self.assertEqual(intake["manifest"]["requestedWindow"], requested)
        self.assertEqual(intake["dataset"]["timeRange"], effective)
        study = load_study(project, OHLCV_STUDY_ID)
        self.assertEqual(study.definition.to_dict()["dataset"]["time_range"], effective)
        root = project.root_dir / "data/ohlcv/1h"
        self.assertEqual(dates(root / "GC=F.csv", "timestamp"), gold[16:196])
        self.assertEqual(dates(root / "DX-Y.NYB.csv", "timestamp"), retained[:120])

    def test_study_create_external_request_owns_the_cut_snapshot(self):
        project = create_project(
            self.workspace, "existing", template="ohlcv-factor-lab"
        )
        old = load_study(project, OHLCV_STUDY_ID).manifest_path
        original = old.read_bytes()
        result = run_cli(
            "study",
            "create",
            str(project.root_dir),
            "narrower",
            "--subject-kind",
            "factor",
            "--judge",
            "judges/ohlcv_factor.py",
            "--judge-path",
            "judges/**",
            "--editable",
            "factors/**",
            "--request",
            str(self.request),
            "--dataset",
            str(self.package),
            "--start",
            START,
            "--end",
            END,
            "--json",
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(
            json_output(result)["data"]["definition"]["dataset"]["time_range"],
            EFFECTIVE,
        )
        study = load_study(project, "narrower")
        # This is a caller-defined Study with owned data, not a Factor template.
        self.assertIsNone(study.definition.judge.periods_per_year)
        snapshot = load_study_dataset_snapshot(project, study)
        self.assertIsNotNone(snapshot)
        self.assert_snapshot(
            snapshot, project.root_dir / "data/studies/narrower/ohlcv", START, END
        )
        self.assertEqual(snapshot["timeRange"], EFFECTIVE)
        self.assertEqual(old.read_bytes(), original)

    def test_no_window_preserves_historical_bytes_except_the_new_clock(self):
        # Use the unmodified default fixture on the actual reference host. On
        # POSIX use exact integers for prices and volume: trailing libm digits
        # in the fixture's sin/exp values would alter the *source* CSV hashes.
        windows = os.linesep == "\r\n"
        if not windows:
            for k, symbol in enumerate(INTAKE_ASSETS):
                path = self.package.parent / f"{symbol}.csv"
                rows = ["date,open,high,low,close,volume\n"]
                for i, d in enumerate(dates(path, "date")):
                    p = 1000 + 30 * k + i
                    rows.append(
                        f"{d},{p},{p + 2},{p - 1},{p + 1},{1000000 + 10 * i + k}\n"
                    )
                path.write_bytes("".join(rows).encode("ascii"))
        result = self.project_intake("window")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        root = self.workspace / "projects/window"
        snapshot = (root / "data/ohlcv/snapshot.json").read_bytes()
        manifest = (root / "intake.json").read_bytes()
        study = load_study(load_project(root), OHLCV_STUDY_ID)
        # The only Study byte change from the historical no-window fixture
        # is the new daily Factor clock. Preserve its original byte oracle.
        receipt = json.loads(manifest)
        self.assertEqual(receipt["studyInputHash"], study.input_hash)
        self.assertEqual(receipt["studyHash"], study.study_hash)
        self.assertEqual(receipt["datasetHash"], study.dataset_hash)
        self.assertEqual(receipt["datasetSnapshotHash"], sha(snapshot))
        self.assertNotIn("requestedWindow", receipt)
        # The size map is additive. Keep both platform-specific golden hashes
        # for all pre-existing snapshot fields, including every CSV hash.
        records = json.loads(snapshot)
        self.assertEqual(
            records.pop("normalizedFileSizes"),
            {
                asset["normalizedPath"]: (root / "data" / asset["normalizedPath"])
                .stat()
                .st_size
                for asset in records["assets"]
            },
        )
        legacy_bytes = (
            (json.dumps(records, indent=2, sort_keys=True) + "\n")
            .replace("\n", os.linesep)
            .encode("utf-8")
        )
        if windows:
            expected = (
                "024808dc7d4058a2f0c7aeceb8a90d6fdd66e6d145ce54c8004f13436aa0bc75",
                "c4ab4c0cb8d336142ba17fd3269c6ae99618fdf50659eea122776444734d4c90",
            )
        else:
            expected = (
                "cb02c919d283af541fe7370059ad057a6ec96b5631a743c86f8b490a78a89d49",
                "4ff4de738c2ba719ce8ab8c9489a75f2dcb0073475c3cfd21494a4a22d160096",
            )
        raw = study.manifest_path.read_bytes()
        clock_line = b'    "periods_per_year": 252,' + os.linesep.encode()
        self.assertEqual(raw.count(clock_line), 1)
        self.assertEqual(
            (sha(legacy_bytes), sha(raw.replace(clock_line, b""))),
            expected,
        )
