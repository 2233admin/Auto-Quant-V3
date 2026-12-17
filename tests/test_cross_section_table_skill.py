"""Exercise the packaged composer through its CLI, with only caller-supplied files."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from autoquant.data.cross_section_contract import canonical_table_bytes, table_issues


ROOT = Path(__file__).resolve().parents[1]
COMPOSER = (
    ROOT
    / "autoquant/workspace_skills/package-autoquant-cross-section-table/scripts/compose_table.py"
)
WINDOW = {"start": "2024-02-01", "end": "2024-03-08"}
METADATA = {
    "name": "Index historique – février",
    "source": {
        "name": "Caller records",
        "retrievedAt": "2024-03-09",
        "sourceUri": "urn:test:local-records",
        "terms": "internal",
    },
    "coverage": WINDOW,
}


def interval(asset, start, end, **extra):
    return {"asset": asset, "from": start, "to": end, **extra}


class CrossSectionTableSkillTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.inputs = self.root / "caller files"
        self.inputs.mkdir()
        self.manifest = self.inputs / "manifest.json"
        self.output = self.root / "composed.json"

    def csv(self, name, contents):
        (self.inputs / name).write_bytes(contents.encode("utf-8"))

    def compose(self, sections, output=None):
        self.manifest.write_text(json.dumps(METADATA | sections), encoding="utf-8")
        return self.invoke(output)

    def invoke(self, output=None):
        # Use this checkout's public W1 package even when running from a source tree.
        pythonpath = os.pathsep.join(filter(None, (str(ROOT), os.getenv("PYTHONPATH"))))
        return subprocess.run(
            [
                sys.executable,
                COMPOSER,
                "--manifest",
                self.manifest,
                "--output",
                output or self.output,
            ],
            cwd=self.root,  # Input references are relative to the manifest, not the caller.
            env={**os.environ, "PYTHONPATH": pythonpath},
            capture_output=True,
            check=False,
        )

    def assert_composed(self, sections, facts, output=None):
        result = self.compose(sections, output)
        self.assertEqual(result.returncode, 0, result.stderr)
        expected = canonical_table_bytes(
            {
                "schemaVersion": 1,
                "kind": "autoquant-factor-cross-section-table",
                **METADATA,
                **facts,
            }
        )
        emitted = (output or self.output).read_bytes()
        self.assertEqual(emitted, expected)
        self.assertEqual(table_issues(emitted), [])

    def assert_rejected(self, result):
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertFalse(self.output.exists(), "rejected input created an output file")

    def test_interval_csvs_preserve_facts_and_row_order_does_not_change_bytes(self):
        span = {"start": "2024-02-15", "end": "2024-02-29"}
        sections = {
            "universes": {"index": {"coverage": WINDOW, "members": "members.csv"}},
            "status": {"suspended": {"coverage": span, "intervals": "status.csv"}},
            "groups": {
                "industry": {
                    "coverage": span,
                    "asOf": "2024-02-15",
                    "labels": "groups.csv",
                }
            },
            "listed": "listed.csv",
        }
        facts = {
            "universes": {
                "index": {
                    "coverage": WINDOW,
                    "members": [
                        interval("A", "2024-02-01", "2024-02-27"),
                        interval("B", "2024-02-20", "2024-03-08"),
                    ],
                }
            },
            "status": {
                "suspended": {
                    "coverage": span,
                    "intervals": [
                        interval("A", "2024-02-20", "2024-02-21"),
                        interval("B", "2024-02-29", "2024-02-29"),
                    ],
                }
            },
            "groups": {
                "industry": {
                    "coverage": span,
                    "asOf": "2024-02-15",
                    "labels": [
                        interval("A", "2024-02-15", "2024-02-29", label="energy"),
                        interval("B", "2024-02-20", "2024-02-29", label="tech"),
                    ],
                }
            },
            "listed": {"A": "2021-01-01", "B": "2023-12-31"},
        }
        csvs = {
            "members.csv": (
                "asset,from,to",
                "A,2024-02-01,2024-02-27",
                "B,2024-02-20,2024-03-08",
            ),
            "status.csv": (
                "asset,from,to",
                "A,2024-02-20,2024-02-21",
                "B,2024-02-29,2024-02-29",
            ),
            "groups.csv": (
                "asset,label,from,to",
                "A,energy,2024-02-15,2024-02-29",
                "B,tech,2024-02-20,2024-02-29",
            ),
            "listed.csv": ("asset,listed", "A,2021-01-01", "B,2023-12-31"),
        }
        for reverse in (False, True):
            with self.subTest(reversed_rows=reverse):
                for name, (header, *rows) in csvs.items():
                    if reverse:
                        rows.reverse()
                    self.csv(name, "\n".join([header, *rows]) + "\n")
                self.assert_composed(
                    sections, facts, self.root / f"result-{reverse}.json"
                )

    def test_snapshots_start_at_first_observation_and_form_inclusive_intervals(self):
        # Scrambled manifest dates; A survives one rebalance, leaves, then re-enters.
        snapshots = {
            "2024-03-01": "empty.csv",
            "2024-02-26": "first.csv",
            "2024-03-04": "last.csv",
            "2024-02-28": "second.csv",
        }
        self.csv("first.csv", "asset\nB\nA\n")
        self.csv("second.csv", "asset\nA\nC\n")
        self.csv("empty.csv", "asset\n")
        self.csv("last.csv", "asset\nA\n")
        for explicit_end in (None, "2024-03-05"):
            with self.subTest(explicit_end=explicit_end):
                end = explicit_end or WINDOW["end"]
                coverage = {"start": "2024-02-26", "end": end}
                universe = {"snapshots": snapshots}
                if explicit_end:
                    universe["coverage"] = coverage
                self.assert_composed(
                    {"universes": {"index": universe}},
                    {
                        "universes": {
                            "index": {
                                "coverage": coverage,
                                "snapshotDates": [
                                    "2024-02-26",
                                    "2024-02-28",
                                    "2024-03-01",
                                    "2024-03-04",
                                ],
                                "members": [
                                    interval("A", "2024-02-26", "2024-02-29"),
                                    interval("A", "2024-03-04", end),
                                    interval("B", "2024-02-26", "2024-02-27"),
                                    interval("C", "2024-02-28", "2024-02-29"),
                                ],
                            }
                        }
                    },
                    self.root / f"snapshots-{end}.json",
                )

    def test_rejects_invalid_manifest_or_unsubstantiated_snapshot_coverage(self):
        self.csv("one.csv", "asset\nA\n")
        self.csv("members.csv", "asset,from,to\nA,2024-02-01,2024-03-08\n")
        snapshots = {"snapshots": {"2024-02-26": "one.csv"}}
        members = {"members": "members.csv"}
        valid = {"universes": {"index": members}}
        cases = {
            "unknown top-level key": valid | {"unknown": True},
            "unknown section key": {"universes": {"index": members | {"extra": 1}}},
            "ambiguous member sources": {"universes": {"index": members | snapshots}},
            "missing member source": {"universes": {"index": {}}},
            "bad section name": {"universes": {"BAD KEY": members}},
            "invalid day": {
                "universes": {"index": {"snapshots": {"2024-02-30": "one.csv"}}}
            },
            "non-ISO day": {
                "universes": {"index": {"snapshots": {"20240226": "one.csv"}}}
            },
            "snapshot outside coverage": {
                "universes": {"index": {"snapshots": {"2024-03-09": "one.csv"}}}
            },
            "coverage before first snapshot": {
                "universes": {"index": snapshots | {"coverage": WINDOW}}
            },
        }
        for description, sections in cases.items():
            with self.subTest(description=description):
                self.assert_rejected(self.compose(sections))

    def test_rejects_duplicate_manifest_key_even_if_its_last_value_is_valid(self):
        self.csv("one.csv", "asset\nA\n")
        snapshots = '{"2024-02-26":"one.csv","2024-02-26":"one.csv"}'
        self.manifest.write_text(
            json.dumps(METADATA)[:-1]
            + ',"universes":{"index":{"snapshots":'
            + snapshots
            + "}}}",
            encoding="utf-8",
        )
        self.assert_rejected(self.invoke())

    def test_csv_schema_dates_and_duplicate_facts_fail_closed(self):
        members = {"universes": {"index": {"members": "data.csv"}}}
        snapshots = {"universes": {"index": {"snapshots": {"2024-02-01": "data.csv"}}}}
        header = "asset,from,to\n"
        row = "A,2024-02-01,2024-02-29\n"
        cases = {
            "wrong header": (members, "asset,start,end\n" + row),
            "extra header": (snapshots, "asset,weight\nA,1\n"),
            "extra cell": (snapshots, "asset\nA,1\n"),
            "absent cell": (members, header + "A,2024-02-01\n"),
            "bad calendar date": (members, header + "A,2024-02-01,2024-02-30\n"),
            "reversed interval": (members, header + "A,2024-02-29,2024-02-01\n"),
            "duplicate interval": (members, header + row + row),
            "overlapping intervals": (
                members,
                header + row + "A,2024-02-28,2024-03-01\n",
            ),
            "duplicate snapshot asset": (snapshots, "asset\nA\nA\n"),
            "conflicting listing dates": (
                {"listed": "data.csv"},
                "asset,listed\nA,2020-01-01\nA,2020-02-01\n",
            ),
        }
        for description, (sections, contents) in cases.items():
            with self.subTest(description=description):
                self.csv("data.csv", contents)
                self.assert_rejected(self.compose(sections))

    def test_references_must_name_existing_files_confined_to_manifest_directory(self):
        self.csv("listed.csv", "asset,listed\nA,2024-02-01\n")
        (self.root / "outside.csv").write_bytes(
            (self.inputs / "listed.csv").read_bytes()
        )
        for reference in (
            "missing.csv",
            "../outside.csv",
            str(self.inputs / "listed.csv"),
        ):
            with self.subTest(reference=reference):
                self.assert_rejected(self.compose({"listed": reference}))

    def test_existing_destination_is_never_replaced(self):
        self.csv("listed.csv", "asset,listed\nA,2024-02-01\n")
        self.output.write_bytes(b"caller-owned\r\n")
        result = self.compose({"listed": "listed.csv"})
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.output.read_bytes(), b"caller-owned\r\n")
