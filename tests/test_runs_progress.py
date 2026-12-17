"""Progress is observable outside a declared factor Run, never part of its evidence."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from autoquant.core.runs import execute_study
from autoquant.core.studies import hash_file, load_study
from autoquant.core.templates import OHLCV_STUDY_ID
from tests.test_factor_lab import make_factor_lab


STAGES = [
    "inputs-frozen",
    "judge-started",
    "panel-built",
    "candidate-evaluated",
    "cross-section-applied",
    "tear-sheet-published",
    "judge-exited",
    "evidence-validated",
    "run-recorded",
]


def file_hashes(root, *, exclude=()):
    return {
        path.relative_to(root).as_posix(): hash_file(path)
        for path in root.rglob("*")
        if path.is_file() and not any(path.is_relative_to(item) for item in exclude)
    }


class RunProgressTests(unittest.TestCase):
    def test_declared_factor_progress_is_external_to_run_evidence(self):
        with tempfile.TemporaryDirectory() as directory:
            _, project = make_factor_lab(directory)
            manifest = load_study(project, OHLCV_STUDY_ID).manifest_path
            study = json.loads(manifest.read_bytes())
            declaration = {
                "method": "declared-cross-section-v1",
                "winsorize_tail_bps": 250,
            }
            study["judge"]["cross_section"] = declaration
            manifest.write_text(json.dumps(study) + "\n", encoding="utf-8")
            before = file_hashes(project.root_dir)

            sink = Path(directory).resolve() / "observer-only.jsonl"
            sink.touch()
            with patch.dict(os.environ, PYTHONHASHSEED="0"):
                os.environ.pop("AUTOQUANT_PROGRESS_PATH", None)
                plain = execute_study(project, OHLCV_STUDY_ID)
                self.assertEqual(
                    plain.result["status"], "succeeded", plain.result["errors"]
                )
                self.assertEqual(sink.read_bytes(), b"")
                os.environ["AUTOQUANT_PROGRESS_PATH"] = str(sink)
                measured = execute_study(project, OHLCV_STUDY_ID)
            self.assertEqual(
                measured.result["status"], "succeeded", measured.result["errors"]
            )
            records = [json.loads(line) for line in sink.read_bytes().splitlines()]
            self.assertEqual([record["stage"] for record in records], STAGES)

            self.assertEqual(plain.result["inputHash"], measured.result["inputHash"])
            self.assertEqual(
                plain.result["metrics"]["factor_cross_section"]["declared"], declaration
            )
            self.assertEqual(plain.result["metrics"], measured.result["metrics"])
            self.assertEqual(plain.result["artifacts"], measured.result["artifacts"])

            # Read the actual files: even an unmanifested or renamed sidecar is a leak.
            # Only result.json and manifest.json have per-execution IDs and timings.
            evidence = []
            for run in (plain, measured):
                self.assertEqual((run.root_dir / "stdout.txt").read_bytes(), b"")
                self.assertEqual((run.root_dir / "stderr.txt").read_bytes(), b"")
                metadata = [
                    run.root_dir / name for name in ("result.json", "manifest.json")
                ]
                for path in metadata:
                    payload = path.read_bytes()
                    for token in (sink.name, "AUTOQUANT_PROGRESS_PATH", *STAGES):
                        self.assertFalse(
                            token.encode() in payload, f"{token} leaked into {path}"
                        )
                evidence.append(file_hashes(run.root_dir, exclude=metadata))
            self.assertIn("artifacts/factor-cross-section.json", evidence[0])
            self.assertEqual(evidence[0], evidence[1])
            self.assertEqual(
                file_hashes(
                    project.root_dir, exclude=(plain.root_dir, measured.root_dir)
                ),
                before,
            )
