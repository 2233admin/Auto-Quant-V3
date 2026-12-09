"""Caller-declared bars per year: Study contract and annualized Factor figures."""

from __future__ import annotations

import json
import math
import tempfile
import unittest
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import jsonschema
import numpy as np

import autoquant.factor.factor_explorer as factor_explorer
from autoquant.factor.factor_derived import GROUP_BASIS, group_statistics
from autoquant.factor.factor_explorer import (
    FACTOR_DIAGNOSTICS_JSON_SCHEMA,
    _spread_summary,
    load_factor_diagnostics,
)
from autoquant.data.intake import prepare_project_intake
from autoquant.core.runs import execute_study
from autoquant.core.studies import (
    STUDY_JSON_SCHEMA,
    create_study,
    hash_json,
    load_study,
    parse_study_definition,
)
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import (
    AutoQuantValidationError,
    create_project,
    initialize_workspace,
)
from tests.intake_helpers import write_intake_inputs
from tests.study_helpers import make_project
from tests.test_cli import json_output, run_cli
from tests.test_factor_derived import path_rows

ROOT = Path(__file__).resolve().parents[1]
SAMPLE_STUDIES = sorted(
    (ROOT / "projects/sample-research-desk/studies").glob("*/study.json")
)
SPREAD_FIELDS = ("annualizedReturn", "annualizedVolatility", "annualizedSharpe")
PER_BAR_FIELDS = (
    "observations",
    "meanPerBar",
    "volatilityPerBar",
    "sharpePerBar",
    "totalReturn",
    "maximumDrawdown",
    "hitRate",
)


def _sample_study() -> dict:
    return json.loads(SAMPLE_STUDIES[0].read_text(encoding="utf-8"))


class StudyPeriodsPerYearTests(unittest.TestCase):
    def test_sample_studies_keep_absent_serialization_and_hash(self):
        self.assertTrue(SAMPLE_STUDIES)
        for path in SAMPLE_STUDIES:
            raw = json.loads(path.read_text(encoding="utf-8"))
            self.assertNotIn("periods_per_year", raw["judge"])
            definition = parse_study_definition(raw, path)
            self.assertIsNone(definition.judge.periods_per_year)
            self.assertEqual(definition.to_dict(), raw)
            self.assertEqual(hash_json(definition.to_dict()), hash_json(raw))

    def test_declared_values_round_trip_and_change_the_hash(self):
        raw = _sample_study()
        absent = hash_json(parse_study_definition(raw, Path("study.json")).to_dict())
        hashes = set()
        for value in (1, 1.0, 252, 252.5, 8760, 525600):
            changed = deepcopy(raw)
            changed["judge"]["periods_per_year"] = value
            jsonschema.validate(changed, STUDY_JSON_SCHEMA)
            definition = parse_study_definition(changed, Path("study.json"))
            self.assertEqual(definition.judge.periods_per_year, value)
            self.assertIs(type(definition.judge.periods_per_year), type(value))
            self.assertEqual(definition.to_dict(), changed)
            self.assertNotIn("periodsPerYear", definition.to_dict()["judge"])
            hashes.add(hash_json(definition.to_dict()))
        self.assertNotIn(absent, hashes)
        # 1 and 1.0 serialize differently, so every declaration is its own identity.
        self.assertEqual(len(hashes), 6)

    def test_bounds_and_type_are_refused(self):
        raw = _sample_study()
        for invalid in (0, 0.999, 525601, -1, True, False, "252", None, [], {}):
            changed = deepcopy(raw)
            changed["judge"]["periods_per_year"] = invalid
            with self.assertRaises(AutoQuantValidationError) as caught:
                parse_study_definition(changed, Path("study.json"))
            issue = caught.exception.issues[0]
            self.assertTrue(issue.path.endswith("/judge/periods_per_year"), issue)
            self.assertEqual(issue.code, "schema.range")
            with self.assertRaises(jsonschema.ValidationError):
                jsonschema.validate(changed, STUDY_JSON_SCHEMA)
        for invalid in (math.nan, math.inf, -math.inf):
            changed = deepcopy(raw)
            changed["judge"]["periods_per_year"] = invalid
            with self.assertRaises(AutoQuantValidationError):
                parse_study_definition(changed, Path("study.json"))
        # Study keys are snake_case; the payload spelling is not a Study key.
        camel = deepcopy(raw)
        camel["judge"]["periodsPerYear"] = 252
        with self.assertRaisesRegex(AutoQuantValidationError, "Unknown field"):
            parse_study_definition(camel, Path("study.json"))
        with self.assertRaises(jsonschema.ValidationError):
            jsonschema.validate(camel, STUDY_JSON_SCHEMA)

    def test_study_create_flag_round_trip(self):
        with tempfile.TemporaryDirectory() as directory:
            _, project = make_project(directory)
            common = (
                "study",
                "create",
                str(project.root_dir),
                "--subject-kind",
                "factor",
                "--judge",
                "judges/evaluate.py",
                "--editable",
                "factors/**",
                "--metric",
                "score",
                "--dataset-id",
                "synthetic-bars",
                "--asset-class",
                "crypto",
                "--asset",
                "AAA/USD",
                "--start",
                "2026-01-01",
                "--end",
                "2026-01-31",
                "--json",
            )

            def create(study_id: str, *extra: str):
                return run_cli(*common[:3], study_id, *common[3:-1], *extra, "--json")

            self.assertEqual(create("plain").returncode, 0)
            for study_id, text, expected in (
                ("hourly", "8760", 8760),
                ("fractional", "252.5", 252.5),
                ("float-text", "365.0", 365.0),
            ):
                made = create(study_id, "--periods-per-year", text)
                self.assertEqual(made.returncode, 0, made.stdout + made.stderr)
                study = load_study(project, study_id)
                manifest = json.loads(study.manifest_path.read_text(encoding="utf-8"))
                self.assertEqual(manifest["judge"]["periods_per_year"], expected)
                self.assertIs(
                    type(manifest["judge"]["periods_per_year"]), type(expected)
                )
                self.assertEqual(study.definition.judge.periods_per_year, expected)
            plain = load_study(project, "plain")
            self.assertNotIn(
                "periods_per_year",
                json.loads(plain.manifest_path.read_text(encoding="utf-8"))["judge"],
            )
            for text in ("0", "525601", "nan", "inf", "-5", "daily"):
                refused = create(f"bad-{len(text)}", "--periods-per-year", text)
                self.assertEqual(refused.returncode, 2, text)
                error = json_output(refused)["error"]
                self.assertEqual(error["code"], "cli.usage")
                self.assertIn("Bars per year must be a finite number", error["message"])

    def test_project_intake_flag_is_factor_lab_only_and_frozen(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            request, package = write_intake_inputs(root)
            with self.assertRaises(AutoQuantValidationError) as caught:
                prepare_project_intake(
                    request, package, "ohlcv-research-desk", periods_per_year=252
                )
            self.assertIn(
                "intake.periods-per-year-template",
                [issue.code for issue in caught.exception.issues],
            )
            with self.assertRaises(AutoQuantValidationError):
                prepare_project_intake(
                    request, package, "ohlcv-factor-lab", periods_per_year=0
                )
            workspace = initialize_workspace(root / "workspace").root_dir
            made = run_cli(
                "project",
                "intake",
                str(workspace),
                "declared",
                "--request",
                str(request),
                "--dataset",
                str(package),
                "--template",
                "ohlcv-factor-lab",
                "--periods-per-year",
                "252",
                "--json",
            )
            self.assertEqual(made.returncode, 0, made.stdout + made.stderr)
            study = json.loads(
                (
                    workspace
                    / "projects/declared/studies"
                    / OHLCV_STUDY_ID
                    / "study.json"
                ).read_text(encoding="utf-8")
            )
            self.assertEqual(study["judge"]["periods_per_year"], 252)


class DerivedAnnualizedTests(unittest.TestCase):
    RETURNS = [[0.00, 0.04], [0.03, -0.01], [0.00, 0.02], [0.02, -0.02], [0.01, 0.03]]

    def test_undeclared_keeps_basis_and_publishes_null_blocks(self):
        result = group_statistics(path_rows(self.RETURNS, [1, 1]), 2, 1)
        self.assertIsNone(result["periodsPerYear"])
        self.assertEqual(result["basis"], GROUP_BASIS)
        for block in (
            result["universe"],
            result["spread"]["gross"],
            result["spread"]["net"],
            *result["groups"],
        ):
            self.assertIsNone(block["annualized"])
        for group in result["groups"]:
            self.assertIsNone(group["excess"]["annualized"])

    def _check_scaled(self, horizon: int, periods: float) -> None:
        rows = path_rows(self.RETURNS, [1, 1])
        plain = group_statistics(deepcopy(rows), 2, horizon)
        result = group_statistics(rows, 2, horizon, periods_per_year=periods)
        self.assertEqual(result["periodsPerYear"], periods)
        top = [values[1] for values in self.RETURNS]
        mean, deviation = float(np.mean(top)), float(np.std(top, ddof=1))
        scale = periods / horizon
        annual = result["groups"][1]["annualized"]
        self.assertAlmostEqual(annual["return"], mean * scale)
        self.assertAlmostEqual(annual["volatility"], deviation * math.sqrt(scale))
        self.assertAlmostEqual(
            annual["sharpe"], mean * scale / (deviation * math.sqrt(scale))
        )
        self.assertAlmostEqual(
            annual["sharpe"], result["groups"][1]["sharpePerBar"] * math.sqrt(scale)
        )
        excess = [(b - a) / 2 for a, b in self.RETURNS]
        excess_mean = float(np.mean(excess))
        excess_deviation = float(np.std(excess, ddof=1))
        relative = result["groups"][1]["excess"]["annualized"]
        self.assertEqual(set(relative), {"return", "volatility", "informationRatio"})
        self.assertAlmostEqual(relative["return"], excess_mean * scale)
        self.assertAlmostEqual(
            relative["volatility"], excess_deviation * math.sqrt(scale)
        )
        self.assertAlmostEqual(
            relative["informationRatio"],
            excess_mean * scale / (excess_deviation * math.sqrt(scale)),
        )
        gross = [b - a for a, b in self.RETURNS]
        self.assertAlmostEqual(
            result["spread"]["gross"]["annualized"]["return"],
            float(np.mean(gross)) * scale,
        )
        self.assertIsNotNone(result["spread"]["net"]["annualized"])
        self.assertIsNotNone(result["universe"]["annualized"])
        # Per-bar numbers, drawdowns, hit rates and HAC t are untouched.
        for key in ("groups", "universe", "spread", "monotonicity", "hacLag"):
            self.assertEqual(plain[key], _drop_annualized(result[key]))
        self.assertIn("unless stated, per bar;", result["basis"])
        self.assertNotIn("not annualized", result["basis"])
        self.assertIn(f"P = {periods} bars per year", result["basis"])
        self.assertIn(f"h = {horizon} bars", result["basis"])
        self.assertIn("approximation that assumes independent bars", result["basis"])

    def test_one_bar_horizon_against_hand_numbers(self):
        self._check_scaled(1, 252)

    def test_multi_bar_horizon_divides_by_the_horizon(self):
        self._check_scaled(5, 8760)
        rows = path_rows([[0.0, 0.01], [0.0, 0.03]], [1, 1])
        annual = group_statistics(rows, 2, 4, periods_per_year=365)["groups"][1][
            "annualized"
        ]
        self.assertAlmostEqual(annual["return"], 0.02 * 365 / 4)
        self.assertAlmostEqual(
            annual["volatility"], math.sqrt(2 * 0.01**2) * math.sqrt(365 / 4)
        )

    def test_non_return_outcome_and_degenerate_series(self):
        level_rows = path_rows([[5.0, 7.0]] * 3, [1, 1])
        for row in level_rows:
            row["groupCumulative"] = [None, None]
        levels = group_statistics(
            level_rows, 2, 1, compound=False, periods_per_year=252
        )
        self.assertEqual(levels["periodsPerYear"], 252)
        self.assertIsNone(levels["groups"][1]["annualized"])
        self.assertIsNone(levels["groups"][1]["excess"]["annualized"])
        self.assertIsNone(levels["spread"]["gross"]["annualized"])
        self.assertIn("only for a forward-return outcome", levels["basis"])
        flat = group_statistics(
            path_rows([[0.0, 0.01]] * 3, [1, 1]), 2, 1, periods_per_year=252
        )
        annual = flat["groups"][1]["annualized"]
        self.assertAlmostEqual(annual["return"], 0.01 * 252)
        self.assertAlmostEqual(annual["volatility"], 0.0)
        self.assertIsNone(annual["sharpe"])
        single = group_statistics(
            path_rows([[0.0, 0.01]], [1, 1]), 2, 1, periods_per_year=252
        )["groups"][1]["annualized"]
        self.assertEqual(single["volatility"], None)
        self.assertIsNone(single["sharpe"])
        empty = group_statistics([], 2, 1, periods_per_year=252)
        self.assertEqual(
            empty["universe"]["annualized"],
            {"return": None, "volatility": None, "sharpe": None},
        )


def _drop_annualized(value):
    if isinstance(value, dict):
        return {
            key: None if key == "annualized" else _drop_annualized(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [_drop_annualized(item) for item in value]
    return value


class SpreadSummaryAnnualizedTests(unittest.TestCase):
    def rows(self):
        values = {"train": [0.02, -0.01, 0.03], "validation": [0.01, 0.02, -0.005]}
        return [
            {
                "timestamp": f"2024-0{1 + index}-0{1 + offset}",
                "split": split,
                "horizon": factor_explorer.PRIMARY_HORIZON,
                "highMinusLow": value,
            }
            for index, (split, series) in enumerate(values.items())
            for offset, value in enumerate(series)
        ]

    def test_undeclared_keeps_the_original_basis_and_null_fields(self):
        summary = _spread_summary("cross-sectional", self.rows())
        self.assertIsNone(summary["periodsPerYear"])
        self.assertIn(
            "not annualized because no verified periods-per-year is available",
            summary["basis"],
        )
        for item in summary["splits"]:
            for field in SPREAD_FIELDS:
                self.assertIsNone(item[field])

    def test_declared_scales_per_bar_figures_for_each_horizon(self):
        for horizon, periods in ((1, 252), (5, 8760)):
            with patch.object(factor_explorer, "PRIMARY_HORIZON", horizon):
                plain = _spread_summary("cross-sectional", self.rows())
                summary = _spread_summary("cross-sectional", self.rows(), periods)
            self.assertEqual(summary["periodsPerYear"], periods)
            self.assertIn(f"P = {periods} bars per year", summary["basis"])
            self.assertNotIn("not annualized", summary["basis"])
            validation = summary["splits"][1]
            series = [0.01, 0.02, -0.005]
            mean, deviation = float(np.mean(series)), float(np.std(series, ddof=1))
            scale = periods / horizon
            self.assertAlmostEqual(validation["annualizedReturn"], mean * scale)
            self.assertAlmostEqual(
                validation["annualizedVolatility"], deviation * math.sqrt(scale)
            )
            self.assertAlmostEqual(
                validation["annualizedSharpe"],
                validation["sharpePerBar"] * math.sqrt(scale),
            )
            for before, after in zip(plain["splits"], summary["splits"]):
                for field in PER_BAR_FIELDS:
                    self.assertEqual(before[field], after[field])
            test = summary["splits"][2]
            self.assertEqual(test["observations"], 0)
            for field in SPREAD_FIELDS:
                self.assertIsNone(test[field])

    def test_non_return_outcome_and_temporal_modes_publish_no_scaled_value(self):
        summary = _spread_summary(
            "cross-sectional", self.rows(), 252, return_outcome=False
        )
        self.assertEqual(summary["periodsPerYear"], 252)
        for item in summary["splits"]:
            for field in SPREAD_FIELDS:
                self.assertIsNone(item[field])
        temporal = _spread_summary("single-asset-temporal", [], 252)
        self.assertEqual(temporal["status"], "protocol-unavailable")
        self.assertEqual(temporal["periodsPerYear"], 252)
        self.assertEqual(temporal["splits"], [])

    def test_the_frozen_study_is_the_only_source_and_is_checked(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            run = SimpleNamespace(root_dir=root)
            with self.assertRaises(AutoQuantValidationError) as missing:
                factor_explorer._frozen_periods_per_year(run)
            self.assertEqual(missing.exception.issues[0].code, "factor.frozen-study")
            (root / "inputs").mkdir()
            study = root / "inputs/study.json"
            for judge, expected in (({}, None), ({"periods_per_year": 365}, 365)):
                study.write_text(json.dumps({"judge": judge}), encoding="utf-8")
                self.assertEqual(
                    factor_explorer._frozen_periods_per_year(run), expected
                )
            for bad in (0, "252", True, 525601):
                study.write_text(
                    json.dumps({"judge": {"periods_per_year": bad}}), encoding="utf-8"
                )
                with self.assertRaises(AutoQuantValidationError) as refused:
                    factor_explorer._frozen_periods_per_year(run)
                self.assertEqual(
                    refused.exception.issues[0].code, "factor.periods-per-year"
                )


class DeclaredRunTests(unittest.TestCase):
    """Same Factor fixture with and without a frozen annualization basis."""

    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        root = Path(cls.directory.name)
        request, package = write_intake_inputs(root)
        prepared = prepare_project_intake(request, package, "ohlcv-factor-lab")
        cls.runs = {}
        for name, periods in (("plain", None), ("declared", 252)):
            workspace = initialize_workspace(root / f"{name}-workspace").root_dir
            project = create_project(
                workspace,
                name,
                template=prepared.template,
                template_intake=prepared,
            )
            # A generic Study can still have no basis, just like a historical
            # intake. Do not depend on the current default for new intakes.
            base = load_study(project, OHLCV_STUDY_ID).definition
            study = create_study(
                project,
                replace(
                    base,
                    id="annualization-fixture",
                    judge=replace(base.judge, periods_per_year=periods),
                ),
            )
            run = execute_study(project, study.definition.id)
            cls.runs[name] = (
                workspace,
                project,
                run,
                load_factor_diagnostics(project, run.result["id"]),
            )

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def test_frozen_study_identity(self):
        plain = self.runs["plain"][2]
        declared = self.runs["declared"][2]
        plain_study = json.loads(
            (plain.root_dir / "inputs/study.json").read_text(encoding="utf-8")
        )
        declared_study = json.loads(
            (declared.root_dir / "inputs/study.json").read_text(encoding="utf-8")
        )
        self.assertNotIn("periods_per_year", plain_study["judge"])
        self.assertEqual(declared_study["judge"]["periods_per_year"], 252)
        self.assertEqual(
            {**plain_study["judge"], "periods_per_year": 252}, declared_study["judge"]
        )
        self.assertNotEqual(
            plain.result["study"]["hash"], declared.result["study"]["hash"]
        )

    def test_diagnostics_publish_annualized_values_only_when_declared(self):
        plain = self.runs["plain"][3]
        declared = self.runs["declared"][3]
        for diagnostics in (plain, declared):
            jsonschema.validate(diagnostics, FACTOR_DIAGNOSTICS_JSON_SCHEMA)
        self.assertIsNone(plain["protocol"]["periodsPerYear"])
        self.assertEqual(declared["protocol"]["periodsPerYear"], 252)
        horizon = declared["protocol"]["primaryHorizon"]
        scale = 252 / horizon
        self.assertEqual(declared["spreadSummary"]["periodsPerYear"], 252)
        for before, after in zip(
            plain["spreadSummary"]["splits"], declared["spreadSummary"]["splits"]
        ):
            for field in PER_BAR_FIELDS:
                self.assertEqual(before[field], after[field])
            for field in SPREAD_FIELDS:
                self.assertIsNone(before[field])
            self.assertAlmostEqual(
                after["annualizedReturn"], after["meanPerBar"] * scale
            )
            self.assertAlmostEqual(
                after["annualizedVolatility"],
                after["volatilityPerBar"] * math.sqrt(scale),
            )
            self.assertAlmostEqual(
                after["annualizedSharpe"], after["sharpePerBar"] * math.sqrt(scale)
            )
        for name, diagnostics in (("plain", plain), ("declared", declared)):
            sheet = diagnostics["tearSheet"]
            self.assertEqual(sheet["status"], "available")
            for split in sheet["splits"].values():
                derived = split["derived"]
                if name == "plain":
                    self.assertIsNone(derived["periodsPerYear"])
                    self.assertEqual(derived["basis"], GROUP_BASIS)
                    self.assertIsNone(derived["spread"]["gross"]["annualized"])
                    continue
                self.assertEqual(derived["periodsPerYear"], 252)
                for group in derived["groups"]:
                    self.assertAlmostEqual(
                        group["annualized"]["return"], group["meanPerBar"] * scale
                    )
                    excess = group["excess"]
                    self.assertAlmostEqual(
                        excess["annualized"]["volatility"],
                        excess["volatilityPerBar"] * math.sqrt(scale),
                    )
        self.assertNotIn("annualized", json.dumps(plain["summary"]))

    def test_run_factor_text_adds_one_line_only_when_declared(self):
        lines = {}
        for name, (workspace, project, run, _) in self.runs.items():
            shown = run_cli(
                "run", "factor", str(project.root_dir), "--run", run.result["id"]
            )
            self.assertEqual(shown.returncode, 0, shown.stdout + shown.stderr)
            lines[name] = [
                line
                for line in shown.stdout.splitlines()
                if line.startswith("Selection long-short annualized")
            ]
        self.assertEqual(lines["plain"], [])
        self.assertEqual(len(lines["declared"]), 1)
        self.assertIn("declared 252 bars per year", lines["declared"][0])


if __name__ == "__main__":
    unittest.main()
