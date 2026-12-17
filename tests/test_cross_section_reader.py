"""Case 26: the accounting must agree with the frozen inputs and the IC population."""

import csv
import hashlib
import json
import shutil
import tempfile
import unittest
from dataclasses import replace
from datetime import date
from pathlib import Path

from autoquant.data.cross_section_contract import (
    METHOD,
    TABLE_PATH,
    canonical_table_bytes,
)
from autoquant.data.cross_section_reader import load_cross_section
from autoquant.factor.factor_explorer import load_factor_diagnostics
from autoquant.core.runs import execute_study, load_run, run_read_memo
from autoquant.core.studies import load_study
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import AutoQuantValidationError, load_project
from tests.test_factor_explorer import rehash_run
from tests.test_factor_lab import make_factor_lab


ARTIFACT = "artifacts/factor-cross-section.json"
AVAILABILITY = "artifacts/factor-availability.csv"
METRIC = "factor_cross_section"
SAMPLE = Path(__file__).resolve().parents[1] / "projects" / "sample-research-desk"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, value):
    path.write_text(json.dumps(value, allow_nan=False), encoding="utf-8")


def declared_run(project):
    study = load_study(project, OHLCV_STUDY_ID)
    raw = study.definition.to_dict()
    window = raw["dataset"]["time_range"]
    assets = sorted(raw["dataset"]["universe"])
    start, end = (date.fromisoformat(window[k]) for k in ("start", "end"))
    joined = (start + (end - start) * 2 // 3).isoformat()
    # One prediction name joins late; one member is never in the dataset. Thus
    # coveredMembers differs from tableMembers, and evaluated can be < factor_assets.
    table = canonical_table_bytes(
        {
            "schemaVersion": 1,
            "kind": "autoquant-factor-cross-section-table",
            "name": "Dated sample roster",
            "source": {
                "name": "reader fixture",
                "retrievedAt": window["end"],
                "sourceUri": "urn:test:reader-roster",
                "terms": "synthetic",
            },
            "coverage": window,
            "universes": {
                "roster": {
                    "snapshotDates": [window["start"], joined],
                    "members": [
                        {
                            "asset": asset,
                            "from": joined if asset == assets[-1] else window["start"],
                            "to": window["end"],
                        }
                        for asset in [*assets, "OUTSIDE"]
                    ],
                }
            },
        }
    )
    path = project.root_dir / TABLE_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(table)
    raw["dependencies"]["paths"].append(TABLE_PATH)
    raw["judge"]["cross_section"] = {
        "method": METHOD,
        "table": {"path": TABLE_PATH, "sha256": hashlib.sha256(table).hexdigest()},
        "universe": {
            "name": "roster",
            "coverage": "partial",
            "membership": "changes-in-window",
        },
    }
    write_json(study.manifest_path, raw)
    return execute_study(project, OHLCV_STUDY_ID), joined, len(assets)


class CrossSectionReaderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = cls.enterClassContext(tempfile.TemporaryDirectory())
        _, cls.project = make_factor_lab(directory)
        cls.original, cls.joined, cls.width = declared_run(cls.project)
        if cls.original.result["status"] != "succeeded":
            raise AssertionError(cls.original.result["errors"])

    def assert_rejected_copy(self, mutate):
        """Load a newly re-sealed Run *before* checking for the reader's own error."""
        with tempfile.TemporaryDirectory() as directory:
            owner = replace(self.project, root_dir=Path(directory))
            run_id = self.original.result["id"]
            root = Path(directory) / owner.manifest.directories["runs"] / run_id
            shutil.copytree(self.original.root_dir, root)
            mutate(root)
            rehash_run(root)
            copied = load_run(owner, run_id)
            with self.assertRaises(AutoQuantValidationError) as refused:
                load_cross_section(copied)
            self.assertEqual(
                {i.code for i in refused.exception.issues}, {"factor.cross-section"}
            )

    @staticmethod
    def edit_evidence(root, mutate):
        # Keep the summary echo consistent, so it cannot reject the evidence
        # merely because the two publishers' copies disagree.
        document = read_json(root / ARTIFACT)
        evidence = document["evidence"]
        mutate(evidence)
        write_json(root / ARTIFACT, document)
        result = read_json(root / "result.json")
        result["metrics"][METRIC] = {
            k: v for k, v in evidence.items() if k not in ("barColumns", "bars")
        }
        write_json(root / "result.json", result)

    def assert_rejected_evidence(self, mutate):
        self.assert_rejected_copy(lambda root: self.edit_evidence(root, mutate))

    def test_real_judge_evidence_matches_ic_pairs_and_membership_on_each_date(self):
        run = self.original
        evidence = read_json(run.root_dir / ARTIFACT)["evidence"]
        available = load_cross_section(run)
        self.assertEqual(available, {"status": "available", **evidence})
        self.assertEqual(available["table"]["universe"]["changesInWindow"], 1)
        self.assertIn("membership-held-constant-between-snapshots", available["limits"])
        with (run.root_dir / AVAILABILITY).open(encoding="utf-8", newline="") as f:
            source = {r["timestamp"]: r for r in csv.DictReader(f)}
        primary = run.result["metrics"]["research_horizon"]["primaryForwardBars"]
        bars = [
            dict(zip(evidence["barColumns"], r, strict=True)) for r in evidence["bars"]
        ]
        self.assertCountEqual([r["timestamp"] for r in bars], source.keys())
        masked = False
        for bar in bars:
            day = bar["timestamp"]
            self.assertEqual(bar["coveredMembers"], self.width - (day < self.joined))
            self.assertEqual(bar["tableMembers"], bar["coveredMembers"] + 1)
            self.assertEqual(
                bar["paired"], int(source[day][f"paired_assets_h{primary}"])
            )
            raw_count = int(source[day]["factor_assets"])
            self.assertLessEqual(bar["evaluated"], raw_count)
            masked |= 0 < bar["evaluated"] < raw_count
        self.assertTrue(masked, "The fixture must actually remove finite scores")

    def test_declaration_echo_and_derived_table_header(self):
        def change(evidence, keys, value):
            for key in keys[:-1]:
                evidence = evidence[key]
            evidence[keys[-1]] = value

        for keys, value in (
            (("declared", "universe", "coverage"), "complete"),
            (("table", "source", "terms"), "unverified replacement"),
            (("table", "universe", "changesInWindow"), 0),
        ):
            with self.subTest(keys=keys):
                self.assert_rejected_evidence(lambda e: change(e, keys, value))
        self.assert_rejected_evidence(
            lambda e: e["limits"].remove("membership-held-constant-between-snapshots")
        )

    def test_even_matching_study_and_metric_cannot_override_dated_membership(self):
        def edit(root):
            path = root / "inputs/study.json"
            study = read_json(path)
            declared = study["judge"]["cross_section"]
            declared["universe"]["membership"] = "constant-in-window"
            write_json(path, study)

            def echo(evidence):
                evidence["declared"] = declared
                evidence["limits"].append("universe-membership-constant-in-window")

            self.edit_evidence(root, echo)

        self.assert_rejected_copy(edit)

    def test_frozen_table_hash_is_not_just_its_echoed_header(self):
        def edit(root):
            path = root / "inputs/dependency-sources" / TABLE_PATH
            # Same decoded table and header, different bytes from the Study's hash.
            path.write_bytes(path.read_bytes() + b"\n")

        self.assert_rejected_copy(edit)

    def test_bar_identities_membership_and_external_pair_counts(self):
        def alter(evidence, column, change):
            at = {k: i for i, k in enumerate(evidence["barColumns"])}
            # A purged timestamp contributes to no split's totals. In particular,
            # a smaller paired count is still <= evaluated and >= tied: only the
            # real availability artifact can disprove it.
            row = next(
                r
                for r in evidence["bars"]
                if r[at["split"]] == "purged"
                and r[at["paired"]] > r[at["tied"]]
                and r[at["coveredMembers"]] < self.width
            )
            row[at[column]] = change(row[at[column]])

        for column, change in (
            ("candidateMissing", lambda n: n + 1),
            ("tableMembers", lambda n: n + 1),
            ("coveredMembers", lambda n: n + 1),
            ("paired", lambda n: n - 1),
        ):
            with self.subTest(column=column):
                self.assert_rejected_evidence(lambda e: alter(e, column, change))

    def test_evaluated_cannot_exceed_raw_factor_assets_even_without_exit_pairs(self):
        def edit(root):
            path = root / AVAILABILITY
            with path.open(encoding="utf-8", newline="") as f:
                rows = list(csv.DictReader(f))
            # At the final timestamp all exits are unavailable, yet the candidate
            # emitted scores. Lower just the raw count; every pair count stays valid.
            last = rows[-1]
            self.assertTrue(
                all(int(v) == 0 for k, v in last.items() if k.startswith("paired_"))
            )
            self.assertEqual(int(last["factor_assets"]), self.width)
            last["factor_assets"] = str(self.width - 1)
            with path.open("w", encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=last.keys())
                writer.writeheader()
                writer.writerows(rows)

        self.assert_rejected_copy(edit)

    def test_split_sum_must_agree_with_bar_rows(self):
        def edit(evidence):
            evidence["splits"]["validation"]["pairedCells"] -= 1

        self.assert_rejected_evidence(edit)

    def test_missing_artifact_and_missing_metric_each_refused(self):
        def edit(root, missing):
            result = read_json(root / "result.json")
            if missing == "artifact":
                result["artifacts"] = [
                    a for a in result["artifacts"] if a["path"] != ARTIFACT
                ]
                (root / ARTIFACT).unlink()
            else:
                del result["metrics"][METRIC]
            write_json(root / "result.json", result)

        for missing in ("artifact", "metric"):
            with self.subTest(missing=missing):
                self.assert_rejected_copy(lambda root: edit(root, missing))

    def test_artifact_version_and_run_identity(self):
        def edit(root, key, value):
            document = read_json(root / ARTIFACT)
            document[key] = value
            write_json(root / ARTIFACT, document)

        for key, value in (("schemaVersion", 2), ("inputHash", "0" * 64)):
            with self.subTest(key=key):
                self.assert_rejected_copy(lambda root: edit(root, key, value))

    def test_metric_must_equal_the_artifact_summary(self):
        def edit(root):
            result = read_json(root / "result.json")
            result["metrics"][METRIC]["splits"]["train"]["pairedCells"] -= 1
            write_json(root / "result.json", result)

        self.assert_rejected_copy(edit)


class HistoricalCrossSectionTests(unittest.TestCase):
    def test_all_archived_runs_are_undeclared_and_factor_handoffs_remain_open(self):
        project = load_project(SAMPLE)
        roots = sorted((SAMPLE / "runs").glob("run-*/result.json"))
        self.assertTrue(roots)
        with run_read_memo():
            for path in roots:
                run_id = path.parent.name
                with self.subTest(run_id=run_id):
                    run = load_run(project, run_id)
                    absent = {"status": "not-declared"}
                    self.assertEqual(load_cross_section(run), absent)
                    if run.result["objective"]["metric"] != "validation_mean_ic":
                        continue  # Portfolio samples have no Factor diagnostics API.
                    payload = load_factor_diagnostics(project, run_id, point_limit=64)
                    self.assertEqual(payload["crossSection"], absent)
                    self.assert_legacy_factor_payload(payload, run.result)

    def assert_legacy_factor_payload(self, payload, result):
        self.assertEqual(payload["portfolioHandoff"], {"blocked": False})
        self.assertEqual(payload["run"]["inputHash"], result["inputHash"])
        self.assertEqual(payload["run"]["objective"], result["objective"])
        for split, summary in (("validation", "validation"), ("test", "testAudit")):
            self.assertEqual(
                payload["summary"][summary]["meanRankIc"],
                result["metrics"][split]["mean_ic"],
            )
        self.assertEqual(payload["tearSheet"]["status"], "not-published")
        method = result["metrics"]["factor_components"]["method"]
        if method == "candidate-declared-components-v2":
            components = payload["factorComponents"]
            self.assertFalse(components["available"])
            self.assertEqual(components["method"], method)
            self.assertEqual(
                components["reason"], "legacy-component-method-not-projected"
            )
