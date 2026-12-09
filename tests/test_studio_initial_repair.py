"""The initial candidate reopens only for a failure Core calls repairable."""

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import autoquant.studio.studio_ideas as studio_ideas
from autoquant.studio.studio_actions import ActionError


class InitialRepairTests(unittest.TestCase):
    def _path(self, disposition):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "candidate.py"
            file.write_text("x = 1")
            run = SimpleNamespace(
                status="failed",
                failure_disposition=disposition,
                study_id="study",
                subject_kind="factor",
            )
            bound = {
                "manifest": {"template": "ohlcv-factor-lab"},
                "study": {"id": "study"},
            }
            project = SimpleNamespace(root_dir=Path(directory))
            with (
                mock.patch.object(studio_ideas, "list_sessions", return_value=[]),
                mock.patch.object(studio_ideas, "list_runs", return_value=[run]),
                mock.patch.object(studio_ideas, "safe_path", return_value=file),
                mock.patch.object(
                    studio_ideas.intake, "load_project_intake", return_value=bound
                ),
            ):
                return studio_ideas.initial_path(object(), project).name

    def test_a_repair_required_failure_reopens_the_initial_candidate(self):
        self.assertEqual(self._path("repair-required"), "candidate.py")

    def test_a_scientific_limit_failure_stays_closed(self):
        with self.assertRaises(ActionError) as caught:
            self._path("scientific-limit")
        self.assertEqual(caught.exception.code, "studio.blocked")


if __name__ == "__main__":
    unittest.main()
