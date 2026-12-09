"""End-to-end regression for the wide, continuous hourly Factor Study."""

import json
import tempfile
import unittest
from pathlib import Path

import pandas as pd

from autoquant.data.intake import prepare_project_intake
from autoquant.core.runs import execute_study
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import create_project, initialize_workspace
from tests.intake_helpers import write_multi_interval_inputs


HOURS = 32_000
ASSETS = ("BTC", "ETH", *(f"COIN{i:02d}" for i in range(28)))
HORIZONS = (1, 4, 12, 24, 48)
PRIMARY = 4


def wide_hourly_project(root):
    request, package = write_multi_interval_inputs(
        root,
        observations=HOURS,
        assets=ASSETS,
        horizon_policy={
            "primaryForwardBars": PRIMARY,
            "diagnosticForwardBars": [h for h in HORIZONS if h != PRIMARY],
        },
    )
    intake = prepare_project_intake(request, package, "ohlcv-factor-lab", quantiles=5)
    return create_project(
        initialize_workspace(root / "workspace").root_dir,
        "wide-hourly",
        template=intake.template,
        template_intake=intake,
    )


class WideHourlyFactorJudgeTests(unittest.TestCase):
    def test_full_judge_publishes_purged_validation_paths_within_budget(self):
        with tempfile.TemporaryDirectory() as directory:
            project = wide_hourly_project(Path(directory))
            run = execute_study(project, OHLCV_STUDY_ID)
            result = run.result
            self.assertEqual(result["status"], "succeeded", result["errors"])
            # Only the Judge subprocess is timed, not intake, hashing or teardown.
            self.assertLessEqual(result["execution"]["durationMs"], 60_000)
            self.assertEqual(
                result["dataset"]["intervalSurface"]["featureIntervals"],
                ["3h", "4h", "6h", "12h", "1d"],
            )
            metrics = result["metrics"]
            self.assertEqual(metrics["prediction_assets"], len(ASSETS))
            self.assertEqual(
                metrics["input_availability"]["observed_rows"], HOURS * len(ASSETS)
            )
            self.assertEqual(
                {c["id"] for c in metrics["factor_components"]["components"]},
                {
                    "base_momentum_10",
                    "momentum_3h_4",
                    "momentum_12h_2",
                    "momentum_1d_3",
                },
            )

            artifacts = run.root_dir / "artifacts"
            daily = pd.read_csv(artifacts / "daily-factor-evidence.csv")
            validation = daily.loc[daily["split"] == "validation"]
            # Continuous, fully warmed-up validation panel. Only the last h bars
            # are ineligible because their forward labels cross the split boundary.
            validation_hours = HOURS // 5
            self.assertEqual(len(validation), validation_hours)
            self.assertEqual(
                set(metrics["horizon_quality"]), {str(h) for h in HORIZONS}
            )
            for h in HORIZONS:
                with self.subTest(horizon=h):
                    for measure in ("rank_ic", "pearson_ic"):
                        self.assertEqual(
                            validation[f"{measure}_h{h}"].count(), validation_hours - h
                        )
            self.assertEqual(result["objective"]["metric"], "validation_mean_ic")
            self.assertAlmostEqual(
                metrics["validation_mean_ic"],
                validation[f"rank_ic_h{PRIMARY}"].mean(),
                12,
            )

            sheet = json.loads((artifacts / "factor-tear-sheet.json").read_bytes())
            evidence = sheet["evidence"]
            self.assertEqual(evidence["quantiles"], 5)
            self.assertEqual(evidence["latestCrossSection"]["ranked"], len(ASSETS))
            path = evidence["splits"]["validation"]
            self.assertEqual(len(path["path"]), validation_hours - PRIMARY)
            self.assertEqual(
                [(row["horizon"], row["observations"]) for row in path["icDecay"]],
                [(h, validation_hours - h) for h in range(1, max(HORIZONS) + 1)],
            )
