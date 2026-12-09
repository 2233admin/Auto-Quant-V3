"""A newly constructed Factor Study freezes only the clock its intake knows."""

import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

from autoquant.data.intake import RAGGED_PANEL_POLICY, prepare_project_intake
from autoquant.core.studies import load_study
from autoquant.core.templates import OHLCV_STUDY_ID, PORTFOLIO_STUDY_ID, RL_STUDY_ID
from autoquant.core.workspace import (
    AutoQuantValidationError,
    create_project,
    initialize_workspace,
)
from tests.intake_helpers import (
    write_configurable_continuous_inputs,
    write_intake_inputs,
    write_multi_interval_inputs,
    write_observed_intraday_inputs,
    write_session_interval_inputs,
)


class FactorIntakeClockTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.workspace = initialize_workspace(self.root / "workspace").root_dir

    def project(self, name, inputs, template="ohlcv-factor-lab", **options):
        prepared = prepare_project_intake(*inputs, template, **options)
        return create_project(
            self.workspace, name, template=template, template_intake=prepared
        )

    def judge(self, project, study_id=OHLCV_STUDY_ID):
        path = load_study(project, study_id).manifest_path
        return json.loads(path.read_bytes())["judge"]

    def test_continuous_uses_the_base_interval_not_feature_intervals(self):
        for name, writer, expected in (
            ("hourly", write_multi_interval_inputs, 8760),
            ("quarter-hour", write_configurable_continuous_inputs, 35040),
        ):
            with self.subTest(name=name):
                directory = self.root / name
                directory.mkdir()
                project = self.project(name, writer(directory))
                self.assertEqual(self.judge(project)["periods_per_year"], expected)

    def test_sparse_sample_does_not_redefine_a_verified_continuous_clock(self):
        inputs = write_multi_interval_inputs(self.root)
        intake = prepare_project_intake(*inputs, "ohlcv-factor-lab")
        # V2/V3 check the full grid at intake. Sampling that prepared grid
        # must not turn a verified hourly market into a six-hour market.
        sampled = replace(
            intake,
            assets=tuple(
                replace(asset, frame=asset.frame.iloc[::6]) for asset in intake.assets
            ),
        )
        self.assertEqual(sampled.factor_periods_per_year, 8760)

    def test_session_daily_and_ragged_daily_freeze_252(self):
        inputs = write_intake_inputs(self.root)
        daily = self.project("daily", inputs)
        self.assertEqual(self.judge(daily)["periods_per_year"], 252)
        package = inputs[1]
        manifest = json.loads(package.read_bytes())
        manifest.update(schemaVersion=4, panelPolicy=RAGGED_PANEL_POLICY)
        package.write_text(json.dumps(manifest), encoding="utf-8")
        path = package.parent / "SPY.csv"
        header, *rows = path.read_bytes().splitlines(keepends=True)
        path.write_bytes(header + b"".join(rows[::2]))
        ragged = self.project("ragged", inputs)
        self.assertEqual(self.judge(ragged)["periods_per_year"], 252)

    def test_session_intraday_uses_the_portfolio_basis_even_for_partial_closes(self):
        inputs = write_session_interval_inputs(self.root)
        project = self.project("desk", inputs, template="ohlcv-research-desk")
        # The fixture's median regular session contains six whole hours and
        # a last, half-hour bar. Portfolio counts seven decisions per session.
        self.assertEqual(self.judge(project)["periods_per_year"], 7 * 252)
        for other in (PORTFOLIO_STUDY_ID, RL_STUDY_ID):
            self.assertNotIn("periods_per_year", self.judge(project, other))

    def test_one_session_day_has_no_overnight_gap_to_read_a_clock_from(self):
        import pandas as pd

        from autoquant.data.intervals import annualization_periods, spans_sessions

        day = pd.date_range("2026-03-02 14:31", periods=390, freq="min", tz="UTC")
        two = day.append(day + pd.Timedelta(days=1))
        # The Portfolio convention alone would call the single day a 24/7 market.
        self.assertEqual(annualization_periods(day), 525600)
        self.assertFalse(spans_sessions(day))
        self.assertTrue(spans_sessions(two))
        self.assertEqual(annualization_periods(two), 252 * 390)

    def test_explicit_fractional_override_wins_over_a_verified_clock(self):
        inputs = write_multi_interval_inputs(self.root)
        project = self.project("override", inputs, periods_per_year=250.5)
        self.assertEqual(self.judge(project)["periods_per_year"], 250.5)

    def test_observed_only_packages_need_an_explicit_basis(self):
        inputs = write_observed_intraday_inputs(self.root)
        observed = self.project("observed", inputs)
        self.assertNotIn("periods_per_year", self.judge(observed))
        package = inputs[1]
        manifest = json.loads(package.read_bytes())
        provider = manifest.pop("provider")
        manifest.update(schemaVersion=6, sources=[])
        for i, asset in enumerate(manifest["assets"]):
            source_id = f"feed-{i}"
            asset["sourceId"] = source_id
            manifest["sources"].append(
                {
                    "id": source_id,
                    "sourcePackage": {
                        "id": source_id,
                        "version": "v1",
                        "sha256": str(i) * 64,
                    },
                    "provider": {**provider, "name": source_id},
                }
            )
        package.write_text(json.dumps(manifest), encoding="utf-8")
        multi_source = self.project("multi-source", inputs)
        self.assertNotIn("periods_per_year", self.judge(multi_source))
        declared = self.project("declared", inputs, periods_per_year=365)
        self.assertEqual(self.judge(declared)["periods_per_year"], 365)

    def test_crypto_symbols_cannot_supply_a_missing_clock(self):
        inputs = write_multi_interval_inputs(self.root)
        package = inputs[1]
        manifest = json.loads(package.read_bytes())
        del manifest["market"]["clock"]
        package.write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaises(AutoQuantValidationError):
            prepare_project_intake(*inputs, "ohlcv-factor-lab")

    def test_factor_scaffolds_do_not_invent_a_clock(self):
        for template in ("ohlcv-factor-lab", "ohlcv-research-desk"):
            with self.subTest(template=template):
                project = create_project(self.workspace, template, template=template)
                self.assertNotIn("periods_per_year", self.judge(project))
