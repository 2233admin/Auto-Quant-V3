from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import autoquant.core.templates as templates
from autoquant.core.checks import load_candidate_preflight
from autoquant.data.intake import prepare_project_intake
from autoquant.core.studies import load_study
from autoquant.core.templates import OHLCV_STUDY_ID, PORTFOLIO_STUDY_ID, RL_STUDY_ID
from autoquant.core.workspace import create_project, initialize_workspace
from tests.intake_helpers import write_cross_market_daily_inputs, write_intake_inputs


class FactorIntakeTimeoutTests(unittest.TestCase):
    def test_target_boundary_ragged_selection_and_caps(self):
        cases = [
            # 30 x 32,482: the real hourly target still has its original budget.
            ([32_482] * 30, [], (60, 8)),
            ([500_000, 500_000], [], (60, 8)),
            ([500_001, 500_000], [], (61, 9)),
            # Third prediction is expensive for the Judge, but not read in preflight.
            ([20_000, 40_000, 960_000, 980_000], [], (120, 8)),
            # Count all context, even before/between/after prediction symbols.
            # Preflight reads 200k + 350k + 300k + 400k = 1.25M rows.
            ([200_000, 350_000, 300_000, 400_000, 550_000, 200_000], [0, 3], (120, 10)),
            ([12_000_000], [], (600, 60)),
        ]
        for rows, contexts, expected in cases:
            with self.subTest(rows=rows):
                symbols = [f"S{i}" for i in range(len(rows))]
                snapshot = {
                    "intervalSurface": {"baseInterval": "1h"},
                    "assets": [
                        {
                            "symbol": symbol,
                            "intervals": [
                                {"interval": "1d", "observations": n // 24},
                                {"interval": "1h", "observations": n},
                            ],
                        }
                        for symbol, n in zip(symbols, rows, strict=True)
                    ],
                }
                population = {
                    "predictionAssets": [
                        s for i, s in enumerate(symbols) if i not in contexts
                    ],
                    "contextAssets": [symbols[i] for i in contexts],
                }
                limits = templates._factor_intake_timeouts(snapshot, population)
                self.assertEqual((limits.judge, limits.preflight), expected)

    def test_new_factor_studies_freeze_limits_but_other_desk_lanes_do_not(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            request, package = write_intake_inputs(root)
            workspace = initialize_workspace(root / "workspace").root_dir
            for template in ("ohlcv-factor-lab", "ohlcv-research-desk"):
                with self.subTest(template=template):
                    intake = prepare_project_intake(request, package, template)
                    # Exercise above-threshold intake with small real files: 5 x 260
                    # base rows; preflight loads only the first two symbols (520).
                    with patch.object(templates, "_FACTOR_TIMEOUT_UNIT", 500):
                        project = create_project(
                            workspace,
                            template,
                            template=template,
                            template_intake=intake,
                        )
                    # Reload *outside* the patch: manifests, not this process's rule,
                    # own the deadlines after intake.
                    expected = {OHLCV_STUDY_ID: (156, 9)}
                    if template == "ohlcv-research-desk":
                        expected.update(
                            {PORTFOLIO_STUDY_ID: (180, 8), RL_STUDY_ID: (120, 8)}
                        )
                    for study_id, deadlines in expected.items():
                        study = load_study(project, study_id)
                        preflight = load_candidate_preflight(project, study)
                        self.assertEqual(
                            (
                                study.definition.judge.timeout_seconds,
                                preflight.definition["runner"]["timeoutSeconds"],
                            ),
                            deadlines,
                        )

    def test_observed_context_counts_only_materialized_rows(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            request, package = write_cross_market_daily_inputs(root, observations=220)
            intake = prepare_project_intake(request, package, "ohlcv-factor-lab")
            # Last SPY close comes after the target's last close, so it is
            # absent from the frozen snapshot: 220 target + 219 context.
            with patch.object(templates, "_FACTOR_TIMEOUT_UNIT", 439):
                project = create_project(
                    initialize_workspace(root / "workspace").root_dir,
                    "ragged",
                    template=intake.template,
                    template_intake=intake,
                )
            study = load_study(project, OHLCV_STUDY_ID)
            self.assertEqual(study.definition.judge.timeout_seconds, 60)
            preflight = load_candidate_preflight(project, study)
            self.assertEqual(preflight.definition["runner"]["timeoutSeconds"], 8)
