from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import autoquant.core.runs as runs_module
import autoquant.desk.trial_families as trial_families
from autoquant.core.runs import list_runs, load_run, run_read_memo
from autoquant.core.sessions import evaluate_experiment, start_session
from autoquant.core.studies import create_study
from autoquant.studio.studio import build_studio_snapshot
from autoquant.core.workspace import initialize_workspace
from tests.study_helpers import make_project, study_definition


class StudioRunReadMemoTests(unittest.TestCase):
    def _project(self, directory: str):
        _, project = make_project(directory)
        create_study(project, study_definition())
        session = start_session(project, "factor-quality")
        candidate = session.worktree_project.root_dir / "factors/candidate.py"
        candidate.write_text("SCORE = 2.0\n")
        evaluate_experiment(project, session.manifest["id"], "Improve the factor")
        return project

    def test_memo_is_scoped_to_one_block_and_cli_paths_read_disk(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            project = self._project(directory)
            run_dirs = sorted((project.root_dir / "runs").iterdir())
            run_id = run_dirs[0].name
            real = runs_module._load_run_uncached
            with mock.patch.object(
                runs_module, "_load_run_uncached", wraps=real
            ) as disk:
                load_run(project, run_id)
                load_run(project, run_id)
                self.assertEqual(disk.call_count, 2)

                disk.reset_mock()
                with run_read_memo():
                    first = load_run(project, run_id)
                    second = load_run(project, run_id)
                    list_runs(project)
                    list_runs(project)
                self.assertIs(first, second)
                self.assertEqual(disk.call_count, len(run_dirs))

                disk.reset_mock()
                load_run(project, run_id)
                self.assertEqual(disk.call_count, 1)
            self.assertIsNone(runs_module._READ_MEMO.get())

    def test_snapshot_builds_do_not_share_state_and_see_changed_runs(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            project = self._project(directory)
            before = build_studio_snapshot(project.root_dir)
            self.assertTrue(before["valid"])
            run_count = len(sorted((project.root_dir / "runs").iterdir()))
            self.assertEqual(len(before["projects"][0]["runs"]), run_count)
            self.assertIsNone(runs_module._READ_MEMO.get())

            result_path = (
                sorted((project.root_dir / "runs").iterdir())[0] / "result.json"
            )
            value = json.loads(result_path.read_text())
            value["summary"] = "tampered"
            result_path.write_text(json.dumps(value))

            after = build_studio_snapshot(project.root_dir)
            self.assertFalse(after["valid"])
            self.assertEqual(after["projects"][0]["runs"], [])

    def test_validation_failure_is_memoized_only_inside_the_block(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            project = self._project(directory)
            result_path = (
                sorted((project.root_dir / "runs").iterdir())[0] / "result.json"
            )
            run_id = result_path.parent.name
            value = json.loads(result_path.read_text())
            value["summary"] = "tampered"
            result_path.write_text(json.dumps(value))
            real = runs_module._load_run_uncached
            with mock.patch.object(
                runs_module, "_load_run_uncached", wraps=real
            ) as disk:
                with run_read_memo():
                    for _ in range(3):
                        with self.assertRaises(Exception):
                            load_run(project, run_id)
                self.assertEqual(disk.call_count, 1)
                with self.assertRaises(Exception):
                    load_run(project, run_id)
                self.assertEqual(disk.call_count, 2)


class StudioFamilyIndexMemoTests(unittest.TestCase):
    def test_one_scan_per_workspace_and_fresh_reads_after_scope(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            workspace, project = make_project(directory)
            root = workspace.root_dir
            other = initialize_workspace(Path(directory) / "empty").root_dir
            create_study(project, study_definition())
            first = (project.manifest.id, "factor-quality")
            with mock.patch.object(
                trial_families,
                "_workspace_projects",
                wraps=trial_families._workspace_projects,
            ) as scan:
                with run_read_memo():
                    self.assertEqual(set(trial_families._live_index(root)), {first})
                    self.assertEqual(trial_families._live_index(other), {})
                    self.assertEqual(set(trial_families._live_index(root)), {first})
                self.assertEqual(
                    scan.call_args_list, [mock.call(root), mock.call(other)]
                )

                create_study(project, study_definition(study_id="second"))
                with run_read_memo():
                    self.assertEqual(
                        set(trial_families._live_index(root)),
                        {first, (project.manifest.id, "second")},
                    )

                scan.reset_mock()
                trial_families._live_index(root)
                trial_families._live_index(root)
                self.assertEqual(scan.call_count, 2)


if __name__ == "__main__":
    unittest.main()
