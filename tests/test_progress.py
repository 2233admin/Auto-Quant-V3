import io
import json
import os
import tempfile
import unittest
from contextlib import chdir, redirect_stderr, redirect_stdout
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from autoquant.cli.progress import mark


class ProgressTests(unittest.TestCase):
    def test_unavailable_target_is_a_silent_noop(self):
        with tempfile.TemporaryDirectory() as tmp, chdir(tmp):
            relative = Path("relative.jsonl")
            readonly = Path(tmp).resolve() / "readonly.jsonl"
            missing = readonly.with_name("missing.jsonl")
            relative.write_bytes(b"unchanged")
            readonly.write_bytes(b"unchanged")
            readonly.chmod(0o444)
            try:
                for target in (None, str(relative), str(missing), str(readonly)):
                    with self.subTest(target=target), patch.dict(os.environ):
                        if target is None:
                            os.environ.pop("AUTOQUANT_PROGRESS_PATH", None)
                        else:
                            os.environ["AUTOQUANT_PROGRESS_PATH"] = target
                        output = io.StringIO()
                        with redirect_stdout(output), redirect_stderr(output):
                            self.assertIsNone(mark("panel-built"))
                        self.assertEqual(output.getvalue(), "")
                self.assertEqual(relative.read_bytes(), b"unchanged")
                self.assertEqual(readonly.read_bytes(), b"unchanged")
                self.assertFalse(missing.exists())
            finally:
                readonly.chmod(0o644)

    def test_existing_file_receives_one_utc_record_per_mark(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "progress.jsonl"
            path.touch()
            stages = ["panel-built", "candidate-evaluated"]
            with patch.dict(os.environ, AUTOQUANT_PROGRESS_PATH=str(path)):
                for stage in stages:
                    mark(stage)
            lines = path.read_bytes().splitlines(keepends=True)
            self.assertEqual(len(lines), len(stages))
            for line, stage in zip(lines, stages, strict=True):
                self.assertTrue(line.endswith(b"\n"))
                record = json.loads(line)
                self.assertEqual(set(record), {"stage", "at"})
                self.assertEqual(record["stage"], stage)
                self.assertEqual(
                    datetime.fromisoformat(record["at"]).utcoffset(), timedelta(0)
                )
