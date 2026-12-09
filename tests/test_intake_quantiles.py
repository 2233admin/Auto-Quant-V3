from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import jsonschema

from autoquant.factor.factor_explorer import (
    FACTOR_DIAGNOSTICS_JSON_SCHEMA,
    load_factor_diagnostics,
)
from autoquant.factor.factor_tearsheet import quantile_count
from autoquant.data.intake import prepare_project_intake
from autoquant.core.runs import execute_study
from autoquant.core.studies import QUANTILE_CHOICES, load_study
from autoquant.studio.studio_factor_parameters import parameter_support
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import (
    AutoQuantValidationError,
    create_project,
    initialize_workspace,
)
from tests.intake_helpers import INTAKE_ASSETS, write_intake_inputs
from tests.test_cli import json_output, run_cli


class FactorLabIntakeQuantileTests(unittest.TestCase):
    def _inputs(self, root: Path, name: str, **options):
        directory = root / name
        directory.mkdir()
        return write_intake_inputs(directory, **options)

    def _project(self, root: Path, name: str, quantiles: int | None, **options):
        request, package = self._inputs(root, name, **options)
        prepared = prepare_project_intake(
            request, package, "ohlcv-factor-lab", quantiles=quantiles
        )
        return create_project(
            initialize_workspace(root / f"{name}-workspace").root_dir,
            name,
            template=prepared.template,
            template_intake=prepared,
        )

    def _study(self, root: Path, name: str, quantiles: int | None, **options):
        project = self._project(root, name, quantiles, **options)
        study = load_study(project, OHLCV_STUDY_ID)
        manifest = json.loads(study.manifest_path.read_text(encoding="utf-8"))
        return study, manifest

    def test_the_allowed_set_is_the_study_set(self) -> None:
        self.assertEqual(QUANTILE_CHOICES, (3, 5, 10, 20))

    def test_an_explicit_count_reaches_the_frozen_judge_like_study_create(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            _, default = self._study(root, "default", None)
            wide = tuple(f"AST{number:02d}" for number in range(10))
            for count, options in (
                (3, {}),
                (5, {}),
                (10, {"assets": wide, "request_assets": wide[:2]}),
            ):
                study, manifest = self._study(root, f"q{count}", count, **options)
                self.assertEqual(study.definition.judge.quantiles, count)
                self.assertEqual(
                    manifest["judge"], {**default["judge"], "quantiles": count}
                )
                if not options:
                    self.assertEqual(
                        {
                            key: value
                            for key, value in manifest.items()
                            if key != "judge"
                        },
                        {
                            key: value
                            for key, value in default.items()
                            if key != "judge"
                        },
                    )

    def test_leaving_the_count_out_keeps_the_study_bytes_unchanged(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            study, manifest = self._study(root, "plain", None)
            self.assertIsNone(study.definition.judge.quantiles)
            self.assertNotIn("quantiles", manifest["judge"])
            self.assertEqual(study.definition.to_dict(), manifest)
            self.assertEqual(quantile_count(manifest), 3)

    def test_twenty_assets_publish_twenty_groups_in_verified_diagnostics(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            assets = tuple(f"AST{i:02d}" for i in range(20))
            project = self._project(
                Path(directory), "twenty", 20, assets=assets, request_assets=assets[:2]
            )
            run = execute_study(project, OHLCV_STUDY_ID)
            frozen = json.loads((run.root_dir / "inputs/study.json").read_bytes())
            self.assertEqual(frozen["judge"]["quantiles"], 20)
            diagnostics = load_factor_diagnostics(project, run.result["id"])
            jsonschema.validate(diagnostics, FACTOR_DIAGNOSTICS_JSON_SCHEMA)
            sheet = diagnostics["tearSheet"]
            self.assertEqual((sheet["status"], sheet["quantiles"]), ("available", 20))
            rows = sheet["splits"]["validation"]["path"]
            self.assertTrue(rows)
            for row in rows:
                self.assertEqual(row["groupSizes"], [1] * 20)
                self.assertEqual(len(row["groupReturns"]), 20)
                self.assertAlmostEqual(
                    row["gross"], row["groupReturns"][19] - row["groupReturns"][0]
                )
            spread = diagnostics["spreadSummary"]
            self.assertEqual(
                (spread["groups"], spread["long"], spread["short"]), (20, "Q20", "Q1")
            )

    def test_twenty_groups_refused_for_nineteen_assets(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            assets = tuple(f"AST{i:02d}" for i in range(19))
            request, package = self._inputs(
                Path(directory), "narrow", assets=assets, request_assets=assets[:2]
            )
            with self.assertRaises(AutoQuantValidationError) as caught:
                prepare_project_intake(
                    request, package, "ohlcv-factor-lab", quantiles=20
                )
            self.assertEqual(
                [(issue.path, issue.code) for issue in caught.exception.issues],
                [("quantiles", "study.quantile-population")],
            )

    def test_group_choices_follow_prediction_breadth_not_context_breadth(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            assets = tuple(f"AST{i:02d}" for i in range(20))
            request, package = self._inputs(
                Path(directory),
                "context",
                assets=assets,
                request_assets=assets,
                factor_policy={
                    "claim": "decision-signal",
                    "knownStyle": None,
                    "predictionAssets": list(assets[:19]),
                },
            )
            dataset = json.loads(package.read_bytes())
            self.assertEqual(
                parameter_support(dataset)["groupsSupported"],
                {"supported": True, "reason": None, "choices": [3, 5, 10, 20]},
            )
            self.assertEqual(
                parameter_support(dataset, json.loads(request.read_bytes()))[
                    "groupsSupported"
                ],
                {"supported": True, "reason": None, "choices": [3, 5, 10]},
            )
            with self.assertRaises(AutoQuantValidationError) as caught:
                prepare_project_intake(
                    request, package, "ohlcv-factor-lab", quantiles=20
                )
            self.assertEqual(
                [issue.code for issue in caught.exception.issues],
                ["study.quantile-population"],
            )
            temporal = json.loads(request.read_bytes())
            temporal["factorPolicy"]["predictionAssets"] = [assets[0]]
            request.write_text(json.dumps(temporal), encoding="utf-8")
            with self.assertRaises(AutoQuantValidationError) as caught:
                prepare_project_intake(
                    request, package, "ohlcv-factor-lab", quantiles=20
                )
            self.assertIn(
                "study.quantile-population", [i.code for i in caught.exception.issues]
            )

    def test_ten_groups_need_ten_assets(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            request, package = self._inputs(root, "ten")
            with self.assertRaises(AutoQuantValidationError) as caught:
                prepare_project_intake(
                    request, package, "ohlcv-factor-lab", quantiles=10
                )
            self.assertEqual(
                [issue.code for issue in caught.exception.issues],
                ["study.quantile-population"],
            )

    def test_a_cross_sectional_population_must_fill_every_group(self) -> None:
        policy = {
            "claim": "decision-signal",
            "knownStyle": None,
            "predictionAssets": list(INTAKE_ASSETS[:4]),
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            request, package = self._inputs(
                root, "pop", factor_policy=policy, request_assets=INTAKE_ASSETS
            )
            with self.assertRaises(AutoQuantValidationError) as caught:
                prepare_project_intake(
                    request, package, "ohlcv-factor-lab", quantiles=5
                )
            issue = caught.exception.issues[0]
            self.assertEqual(issue.code, "study.quantile-population")
            self.assertIn(
                "5 quantiles require at least 5 prediction assets", issue.message
            )
            prepared = prepare_project_intake(
                request, package, "ohlcv-factor-lab", quantiles=3
            )
            self.assertEqual(prepared.quantiles, 3)

    def test_other_templates_and_other_counts_are_refused(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            request, package = self._inputs(root, "other")
            with self.assertRaises(AutoQuantValidationError) as caught:
                prepare_project_intake(
                    request, package, "ohlcv-research-desk", quantiles=5
                )
            self.assertEqual(
                [issue.code for issue in caught.exception.issues],
                ["intake.quantiles-template"],
            )
            for bad in (4, 0, True, "5"):
                with self.assertRaises(AutoQuantValidationError) as caught:
                    prepare_project_intake(
                        request, package, "ohlcv-factor-lab", quantiles=bad
                    )  # type: ignore[arg-type]
                self.assertEqual(
                    [issue.code for issue in caught.exception.issues],
                    ["schema.choice"],
                    bad,
                )

    def test_the_cli_accepts_only_the_study_set_and_freezes_the_count(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            request, package = self._inputs(root, "cli")
            workspace = initialize_workspace(root / "cli-workspace").root_dir
            base = [
                "project",
                "intake",
                str(workspace),
                "five",
                "--request",
                str(request),
                "--dataset",
                str(package),
                "--template",
                "ohlcv-factor-lab",
            ]
            refused = run_cli(*base, "--quantiles", "4", "--json")
            self.assertEqual(refused.returncode, 2)
            self.assertEqual(json_output(refused)["error"]["code"], "cli.usage")
            self.assertIn(
                "invalid choice: 4 (choose from 3, 5, 10, 20)",
                json_output(refused)["error"]["message"],
            )
            made = run_cli(*base, "--quantiles", "5", "--json")
            self.assertEqual(made.returncode, 0, made.stderr)
            self.assertTrue(json_output(made)["ok"])
            study = json.loads(
                (
                    workspace
                    / "projects"
                    / "five"
                    / "studies"
                    / OHLCV_STUDY_ID
                    / "study.json"
                ).read_text(encoding="utf-8")
            )
            self.assertEqual(study["judge"]["quantiles"], 5)


if __name__ == "__main__":
    unittest.main()
