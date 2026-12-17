"""Case 24: reconcile a full-width declared Factor Run through its public readers."""

import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from autoquant.data.cross_section_reader import load_cross_section
from autoquant.factor.factor_explorer import load_factor_diagnostics
from autoquant.factor.factor_tearsheet_reader import load_tearsheet
from autoquant.core.runs import execute_study
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import initialize_workspace, load_project
from tests.intake_helpers import write_intake_inputs


def suspension_table(assets, days):
    # Each asset is suspended for 70 of 210 signal closes. Unequal group sizes
    # distinguish the three intervals, including both dates at each transition.
    intervals = []
    for names, first in ((assets[:64], 0), (assets[64:144], 70), (assets[144:], 140)):
        intervals.extend(
            {"asset": name, "from": days[first], "to": days[first + 69]}
            for name in names
        )
    return {
        "schemaVersion": 1,
        "kind": "autoquant-factor-cross-section-table",
        "name": "Synthetic suspension history",
        "source": {
            "name": "case 24",
            "retrievedAt": days[-1],
            "sourceUri": "urn:test:case-24",
            "terms": "test fixture only",
        },
        "coverage": {"start": days[0], "end": days[-1]},
        "status": {"suspended": {"intervals": intervals}},
    }


class CrossSectionEndToEndTests(unittest.TestCase):
    def test_full_width_mask_and_primary_pairs(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        workspace = initialize_workspace(root / "workspace").root_dir
        assets = tuple(f"A{i:03}" for i in range(256))
        request, package = write_intake_inputs(
            root, assets=assets, observations=210, request_assets=assets
        )
        with (package.parent / f"{assets[0]}.csv").open(
            encoding="utf-8", newline=""
        ) as f:
            days = [row["date"] for row in csv.DictReader(f)]
        caller = root / "suspensions.json"
        caller.write_text(json.dumps(suspension_table(assets, days)), encoding="utf-8")
        intake = subprocess.run(
            [
                sys.executable,
                "-m",
                "autoquant",
                "project",
                "intake",
                str(workspace),
                "declared",
                "--template",
                "ohlcv-factor-lab",
                "--request",
                str(request),
                "--dataset",
                str(package),
                "--cross-section-table",
                str(caller),
                "--exclude",
                "suspended",
                "--json",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(intake.returncode, 0, intake.stdout + intake.stderr)
        project = load_project(workspace / "projects" / "declared")
        run = execute_study(project, OHLCV_STUDY_ID)
        self.assertEqual(run.result["execution"]["timeoutSeconds"], 60)
        self.assertFalse(run.result["execution"]["timedOut"])
        self.assertEqual(run.result["status"], "succeeded", run.result["errors"])

        sheet = load_tearsheet(run)
        self.assertEqual((sheet["status"], sheet["schemaVersion"]), ("available", 2))
        section = load_cross_section(run)
        self.assertEqual(section["status"], "available")
        explorer = load_factor_diagnostics(project, run.result["id"])
        self.assertEqual(explorer["crossSection"], section)
        self.assertEqual(explorer["tearSheet"]["artifact"], sheet["artifact"])

        bars = [
            dict(zip(section["barColumns"], r, strict=True)) for r in section["bars"]
        ]
        self.assertEqual([r["timestamp"] for r in bars], days)
        self.assertEqual([r["observed"] for r in bars], [256] * 210)
        self.assertEqual(
            [r["suspended"] for r in bars], [64] * 70 + [80] * 70 + [112] * 70
        )
        primary = sheet["primaryHorizon"]
        with (run.root_dir / "artifacts/factor-availability.csv").open(
            encoding="utf-8", newline=""
        ) as f:
            availability = list(csv.DictReader(f))
        self.assertEqual([r["timestamp"] for r in availability], days)
        for bar, raw in zip(bars, availability, strict=True):
            with self.subTest(day=bar["timestamp"]):
                self.assertEqual(bar["paired"], int(raw[f"paired_assets_h{primary}"]))
                # Every asset has a close on every fixture date, even when its
                # status at the exit would exclude a new signal there.
                has_exit = bar["timestamp"] <= days[-primary - 1]
                self.assertEqual(bar["paired"], bar["evaluated"] if has_exit else 0)
                if int(raw["factor_assets"]) == len(assets):
                    self.assertEqual(bar["evaluated"], len(assets) - bar["suspended"])
