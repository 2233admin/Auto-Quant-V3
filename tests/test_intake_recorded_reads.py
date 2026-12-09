from __future__ import annotations

import io
import json
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from autoquant.data.intake import (
    load_project_intake,
    load_study_dataset_snapshot,
    prepare_project_intake,
)
from autoquant.core.mandates import PORTFOLIO_MANDATE, build_portfolio_mandate
from autoquant.data.market_data_identity import snapshot_market_identity
from autoquant.data.recorded_datasets import recorded_dataset_reads
from autoquant.core.studies import hash_file, load_study
from autoquant.core.workspace import (
    AutoQuantValidationError,
    create_project,
    initialize_workspace,
)
from tests.intake_helpers import write_intake_inputs, write_multi_interval_inputs


@contextmanager
def forbid_market_opens():
    # Cover both pathlib and the builtin open used by CSV readers. Metadata
    # files remain readable, and paths may still be resolved and stat'ed.
    original_open = io.open

    def checked_open(file, *args, **kwargs):
        if not isinstance(file, int) and Path(file).suffix == ".csv":
            raise AssertionError(f"Observation opened market data: {file}")
        return original_open(file, *args, **kwargs)

    with patch("builtins.open", checked_open), patch("io.open", checked_open):
        yield


class IntakeRecordedReadTests(unittest.TestCase):
    def project(self, inputs=write_intake_inputs):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        prepared = prepare_project_intake(*inputs(root), "ohlcv-portfolio-lab")
        return create_project(
            initialize_workspace(root / "workspace").root_dir,
            "recorded-portfolio",
            template=prepared.template,
            template_intake=prepared,
        )

    def test_same_size_change_only_passes_as_recorded_evidence(self):
        project = self.project(write_multi_interval_inputs)
        strict = load_project_intake(project)
        self.assertNotIn("marketDataVerification", strict)
        study_id = strict["study"]["id"]
        study = load_study(project, study_id)
        data = project.root_dir / "data" / "ohlcv" / "12h" / "BTC.csv"
        original = data.read_bytes()
        # Alter the first digit of an open price without changing CSV layout.
        digit = original.index(b",", original.index(b"\n")) + 1
        self.assertTrue(original[digit : digit + 1].isdigit())
        replacement = b"8" if original[digit : digit + 1] != b"8" else b"9"
        data.write_bytes(original[:digit] + replacement + original[digit + 1 :])
        self.assertEqual(data.stat().st_size, len(original))

        with forbid_market_opens(), recorded_dataset_reads():
            observed = load_project_intake(project)
            self.assertEqual(
                observed, {**strict, "marketDataVerification": "recorded-manifest"}
            )
            observed_study = load_study(project, study_id)
            self.assertEqual(
                load_study_dataset_snapshot(project, observed_study), strict["dataset"]
            )

        with self.assertRaises(AutoQuantValidationError) as intake_error:
            load_project_intake(project)
        self.assertIn(
            "intake.data-hash", {issue.code for issue in intake_error.exception.issues}
        )
        # Even a Study obtained before the change must not act as a strict hash cache.
        with self.assertRaises(AutoQuantValidationError) as bound_error:
            load_study_dataset_snapshot(project, study)
        self.assertIn(
            "study.dataset-file-hash",
            {issue.code for issue in bound_error.exception.issues},
        )

    def test_snapshot_sizes_are_optional_but_must_cover_exactly_the_recorded_files(
        self,
    ):
        project = self.project()
        intake = load_project_intake(project)
        study = load_study(project, intake["study"]["id"])
        path = project.root_dir / intake["manifest"]["datasetSnapshotPath"]
        snapshot = intake["dataset"].copy()
        sizes = snapshot.pop("normalizedFileSizes")
        self.assertEqual(
            snapshot_market_identity(snapshot),
            snapshot_market_identity(intake["dataset"]),
        )
        path.write_text(json.dumps(snapshot), encoding="utf-8")
        with forbid_market_opens(), recorded_dataset_reads():
            self.assertEqual(load_study_dataset_snapshot(project, study), snapshot)
            for invalid in ({}, {**sizes, "unexpected": 1}, dict.fromkeys(sizes, True)):
                with self.subTest(sizes=invalid):
                    path.write_text(
                        json.dumps({**snapshot, "normalizedFileSizes": invalid}),
                        encoding="utf-8",
                    )
                    with self.assertRaises(AutoQuantValidationError) as error:
                        load_study_dataset_snapshot(project, study)
                    self.assertIn(
                        "intake.snapshot-file-sizes",
                        {i.code for i in error.exception.issues},
                    )

    def test_observation_requires_bound_hash_and_file(self):
        project = self.project()
        strict = load_project_intake(project)
        study = load_study(project, strict["study"]["id"])
        snapshot = strict["dataset"]
        record = snapshot["assets"][0]
        record["normalizedHash"] = "0" * 64
        snapshot_path = project.root_dir / strict["manifest"]["datasetSnapshotPath"]
        snapshot_path.write_text(json.dumps(snapshot), encoding="utf-8")
        with forbid_market_opens(), recorded_dataset_reads():
            with self.assertRaises(AutoQuantValidationError) as mismatch:
                load_study_dataset_snapshot(project, study)
            self.assertIn(
                "study.dataset-file-hash",
                {issue.code for issue in mismatch.exception.issues},
            )

        (project.root_dir / "data" / record["normalizedPath"]).unlink()
        with forbid_market_opens(), recorded_dataset_reads():
            with self.assertRaises(AutoQuantValidationError) as missing:
                load_study_dataset_snapshot(project, study)
            self.assertIn(
                "study.dataset-file", {issue.code for issue in missing.exception.issues}
            )

    def test_observed_intake_reads_legacy_json_paths_but_not_market_paths(self):
        project = self.project()
        strict = load_project_intake(project)
        manifest = strict["manifest"]
        manifest_path = project.root_dir / "intake.json"
        legacy = project.root_dir / "legacy-snapshot.json"
        canonical = project.root_dir / manifest["datasetSnapshotPath"]
        legacy.write_bytes(canonical.read_bytes())
        manifest["datasetSnapshotPath"] = legacy.name
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        with forbid_market_opens(), recorded_dataset_reads():
            self.assertEqual(load_project_intake(project)["dataset"], strict["dataset"])

        # A self-consistent alternate snapshot must still match the Study inventory.
        snapshot = strict["dataset"]
        record = snapshot["assets"][0]
        record["normalizedHash"] = "0" * 64
        legacy.write_text(json.dumps(snapshot), encoding="utf-8")
        manifest["datasetSnapshotHash"] = hash_file(legacy)
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        with forbid_market_opens(), recorded_dataset_reads():
            with self.assertRaises(AutoQuantValidationError) as mismatch:
                load_project_intake(project)
            self.assertIn(
                "intake.data-hash", {issue.code for issue in mismatch.exception.issues}
            )

        for key in ("requestPath", "datasetSnapshotPath"):
            with self.subTest(key=key), forbid_market_opens(), recorded_dataset_reads():
                redirected = {**manifest, key: "data/" + record["normalizedPath"]}
                manifest_path.write_text(json.dumps(redirected), encoding="utf-8")
                with self.assertRaises(AutoQuantValidationError) as invalid:
                    load_project_intake(project)
                self.assertIn(
                    "intake.record-path",
                    {issue.code for issue in invalid.exception.issues},
                )

    def test_observation_still_binds_valid_mandate_to_request(self):
        project = self.project()
        intake = load_project_intake(project)
        other = build_portfolio_mandate(
            {**intake["request"], "title": "Different research question"},
            intake["dataset"]["universe"],
        )
        (project.root_dir / PORTFOLIO_MANDATE).write_text(
            json.dumps(other), encoding="utf-8"
        )
        with forbid_market_opens(), recorded_dataset_reads():
            with self.assertRaises(AutoQuantValidationError) as mismatch:
                load_project_intake(project)
        self.assertIn(
            "intake.portfolio-mandate",
            {issue.code for issue in mismatch.exception.issues},
        )
