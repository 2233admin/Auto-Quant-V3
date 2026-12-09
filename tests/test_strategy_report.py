"""Strategy report: reference-checked metrics and Run reconciliation.

Every reference below is an independent straightforward implementation over
the raw immutable artifact bytes; none imports the code under test.
"""

from __future__ import annotations

import csv
import json
import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import autoquant.portfolio.strategy_report_metrics as metrics
from autoquant.desk.local_research import LocalResearchPlan, campaign_report_summary
from autoquant.desk.research import run_campaign
from autoquant.core.runs import load_run
from autoquant.core.selection import ResearchFamily
from autoquant.core.sessions import start_session
import jsonschema

from autoquant.cli.cli import main
from autoquant.portfolio.strategy_report import (
    STRATEGY_REPORT_JSON_SCHEMA,
    build_strategy_report,
    deflated_sharpe_block,
    report_summary,
)
from autoquant.core.studies import create_study, hash_file
from autoquant.core.workspace import AutoQuantValidationError, load_project
from tests.study_helpers import SUCCESS_JUDGE, make_project, study_definition

ROOT = Path(__file__).resolve().parents[1]
DESK = ROOT / "projects" / "sample-research-desk"
TOLERANCE = 1e-9
EULER = 0.5772156649015329


def portfolio_run_ids() -> list[str]:
    ids = []
    for result in sorted((DESK / "runs").glob("*/result.json")):
        data = json.loads(result.read_text(encoding="utf-8"))
        if data["objective"]["metric"] == "validation_net_sharpe":
            ids.append(data["id"])
    return ids


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def split_daily(run_root: Path, split: str) -> list[dict[str, str]]:
    result = json.loads((run_root / "result.json").read_text(encoding="utf-8"))
    bounds = result["metrics"]["split_protocol"]["splits"][split]
    return [
        row
        for row in read_csv(run_root / "artifacts" / "daily-portfolio.csv")
        if bounds["start"] <= row["timestamp"] <= bounds["signalEnd"]
    ]


def reference_cdf(value: float) -> float:
    return 0.5 * math.erfc(-value / math.sqrt(2.0))


def reference_inverse_cdf(probability: float) -> float:
    low, high = -40.0, 40.0
    for _ in range(300):
        middle = (low + high) / 2.0
        if reference_cdf(middle) < probability:
            low = middle
        else:
            high = middle
    return (low + high) / 2.0


def reference_dsr(
    sharpe: float,
    observations: int,
    skewness: float,
    kurtosis: float,
    trial_sharpes: list[float],
    trials: int,
) -> float:
    """Bailey and Lopez de Prado (2014), equations for PSR and E[max SR]."""

    mean = sum(trial_sharpes) / len(trial_sharpes)
    sigma = math.sqrt(sum((x - mean) ** 2 for x in trial_sharpes) / len(trial_sharpes))
    expected_max = 0.0
    if trials > 1 and sigma > 1e-15:
        expected_max = sigma * (
            (1.0 - EULER) * reference_inverse_cdf(1.0 - 1.0 / trials)
            + EULER * reference_inverse_cdf(1.0 - 1.0 / (trials * math.e))
        )
    denominator = math.sqrt(
        1.0 - skewness * sharpe + (kurtosis - 1.0) / 4.0 * sharpe**2
    )
    return reference_cdf(
        (sharpe - expected_max) * math.sqrt(observations - 1) / denominator
    )


def reference_drawdown(returns: list[float]) -> tuple[float, float]:
    growth, peak, worst = 1.0, None, 0.0
    for value in returns:
        growth *= 1.0 + value
        peak = growth if peak is None else max(peak, growth)
        worst = min(worst, growth / peak - 1.0)
    return growth - 1.0, worst


def reference_trades(rows: list[dict[str, str]]) -> dict[str, float | None]:
    values = [
        float(row["net_contribution"])
        for row in rows
        if row["complete"] == "True" and int(row["decision_bars"]) > 0
    ]
    profit = sum(value for value in values if value > 1e-10)
    loss = -sum(value for value in values if value < -1e-10)
    return {
        "profitFactor": profit / loss if profit > 0 and loss > 0 else 0.0,
        "expectancy": sum(values) / len(values) if values else None,
    }


class StrategyReportSampleDeskTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.project = load_project(DESK)
        cls.run_ids = portfolio_run_ids()
        cls.run_id = cls.run_ids[-1]
        cls.root = DESK / "runs" / cls.run_id
        cls.before = {
            path: hash_file(path)
            for path in sorted(cls.root.rglob("*"))
            if path.is_file()
        }
        cls.report = build_strategy_report(cls.project, cls.run_id)

    def test_run_bytes_are_unchanged(self) -> None:
        after = {
            path: hash_file(path)
            for path in sorted(self.root.rglob("*"))
            if path.is_file()
        }
        self.assertEqual(after, self.before)

    def test_legacy_runs_are_refused_by_the_shared_explorer_gate(self) -> None:
        # Three older checked-in Runs predate the Factor Population projection;
        # `aq run portfolio` refuses them too, so the report never guesses.
        self.assertEqual(len(self.run_ids), 4)
        for run_id in self.run_ids[:-1]:
            with self.subTest(run_id=run_id):
                with self.assertRaisesRegex(
                    AutoQuantValidationError, "complete Factor Population projection"
                ):
                    build_strategy_report(self.project, run_id)

    def test_current_portfolio_run_reconciles_with_raw_artifacts(self) -> None:
        for run_id in self.run_ids[-1:]:
            with self.subTest(run_id=run_id):
                report = self.report
                self.assertTrue(report["reconciliation"]["passed"])
                self.assertEqual(len(report["reconciliation"]["checks"]), 63)
                root = DESK / "runs" / run_id
                result = json.loads((root / "result.json").read_text(encoding="utf-8"))
                episodes = read_csv(root / "artifacts" / "position-episodes.csv")
                forward = {
                    (row["timestamp"], row["asset"]): float(row["asset_forward_return"])
                    for row in read_csv(root / "artifacts" / "portfolio-decisions.csv")
                }
                weights = report["benchmark"]["weights"]
                for split in ("train", "validation", "test"):
                    daily = split_daily(root, split)
                    split_episodes = [row for row in episodes if row["split"] == split]
                    daily_cost = sum(float(row["cost"]) for row in daily)
                    self.assertAlmostEqual(
                        daily_cost,
                        sum(float(row["total_cost"]) for row in split_episodes),
                        delta=TOLERANCE,
                    )
                    self.assertAlmostEqual(
                        daily_cost,
                        result["metrics"]["implementation"][split]["total_cost_drag"],
                        delta=TOLERANCE,
                    )
                    # Additive episode contributions sum to the split's
                    # arithmetic per-bar net return.
                    self.assertAlmostEqual(
                        sum(float(row["net_contribution"]) for row in split_episodes),
                        sum(float(row["net_return"]) for row in daily),
                        delta=TOLERANCE,
                    )
                    growth = 1.0
                    for row in daily:
                        expected = sum(
                            weight * forward[(row["timestamp"], asset)]
                            for asset, weight in weights.items()
                        )
                        self.assertAlmostEqual(
                            float(row["benchmark_return"]), expected, delta=1e-15
                        )
                        growth *= 1.0 + float(row["benchmark_return"])
                    self.assertAlmostEqual(
                        report["splits"][split]["benchmark"]["totalReturn"],
                        growth - 1.0,
                        delta=TOLERANCE,
                    )

    def test_omega_calmar_recovery_match_independent_references(self) -> None:
        for split in ("train", "validation", "test"):
            with self.subTest(split=split):
                returns = [
                    float(row["net_return"]) for row in split_daily(self.root, split)
                ]
                values = self.report["splits"][split]["metrics"]
                gains = sum(max(value, 0.0) for value in returns)
                losses = sum(max(-value, 0.0) for value in returns)
                self.assertAlmostEqual(
                    values["omega"]["value"], gains / losses, delta=TOLERANCE
                )
                total, drawdown = reference_drawdown(returns)
                annual = (1.0 + total) ** (252 / len(returns)) - 1.0
                self.assertAlmostEqual(
                    values["calmar"]["value"], annual / abs(drawdown), delta=TOLERANCE
                )
                self.assertAlmostEqual(
                    values["recoveryFactor"]["value"],
                    total / abs(drawdown),
                    delta=TOLERANCE,
                )
                self.assertAlmostEqual(
                    self.report["splits"][split]["drawdowns"]["maximumDepth"],
                    drawdown,
                    delta=TOLERANCE,
                )

    def test_profit_factor_expectancy_and_excursions_match_references(self) -> None:
        episodes = read_csv(self.root / "artifacts" / "position-episodes.csv")
        for split in ("train", "validation", "test"):
            columns = self.report["splits"][split]["tradeAnalysis"]["columns"]
            for side in ("all", "long", "short"):
                with self.subTest(split=split, side=side):
                    rows = [
                        row
                        for row in episodes
                        if row["split"] == split and side in {"all", row["side"]}
                    ]
                    expected = reference_trades(rows)
                    self.assertAlmostEqual(
                        columns[side]["profitFactor"],
                        expected["profitFactor"],
                        delta=TOLERANCE,
                    )
                    self.assertAlmostEqual(
                        columns[side]["expectancy"],
                        expected["expectancy"],
                        delta=TOLERANCE,
                    )
            excursion = self.report["splits"][split]["metrics"]["excursion"]
            self.assertEqual(excursion["resolution"], "decision-bar")
            self.assertEqual(excursion["intrabarPrice"]["status"], "unavailable")

    def test_deflated_sharpe_matches_reference_on_the_sample_run(self) -> None:
        net = load_run(self.project, self.run_id).result["metrics"]["portfolio"][
            "validation"
        ]["net"]
        block = self.report["splits"]["validation"]["metrics"]["deflatedSharpe"]
        family = block["family"]
        self.assertEqual(family["effectiveTrials"], 1)
        expected = reference_dsr(
            net["period_sharpe"],
            net["observations"],
            net["return_skewness"],
            net["return_kurtosis"],
            [net["period_sharpe"]],
            family["effectiveTrials"],
        )
        self.assertAlmostEqual(
            block["statistics"]["deflatedSharpeProbability"], expected, delta=TOLERANCE
        )
        self.assertEqual(
            self.report["splits"]["test"]["metrics"]["deflatedSharpe"]["status"],
            "not-applicable",
        )

    def test_deflated_sharpe_uses_the_desk_trial_count(self) -> None:
        run = load_run(self.project, self.run_id)
        net = run.result["metrics"]["portfolio"]["validation"]["net"]
        annual_trials = [-1.2, 0.4, 1.1, -2.6561200041391655]
        family = ResearchFamily(
            {
                "id": "family-test",
                "ledgerHash": "0" * 64,
                "uniqueSourceTrials": 4,
                "deskInheritedTrials": 33,
                "effectiveSourceTrials": 37,
                "reproducible": True,
                "trialCountAssumption": "unique-source-upper-bound",
            },
            tuple(annual_trials),
        )
        block = deflated_sharpe_block(run, family)
        self.assertEqual(block["family"]["effectiveTrials"], 37)
        self.assertEqual(block["family"]["deskInheritedTrials"], 33)
        expected = reference_dsr(
            net["period_sharpe"],
            net["observations"],
            net["return_skewness"],
            net["return_kurtosis"],
            [value / math.sqrt(252) for value in annual_trials],
            37,
        )
        self.assertAlmostEqual(
            block["statistics"]["deflatedSharpeProbability"], expected, delta=TOLERANCE
        )
        self.assertLess(
            block["statistics"]["deflatedSharpeProbability"],
            block["statistics"]["probabilisticSharpeProbability"],
        )

    def test_paging_and_episode_csv_export(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "episodes.csv"
            report = build_strategy_report(
                self.project,
                self.run_id,
                page=2,
                page_size=10,
                split="test",
                episodes_csv=target,
            )
            raw = [
                row
                for row in read_csv(self.root / "artifacts" / "position-episodes.csv")
                if row["split"] == "test"
            ]
            self.assertEqual(read_csv(target), raw)
            self.assertEqual(report["export"]["rows"], len(raw))
            jsonschema.validate(report, STRATEGY_REPORT_JSON_SCHEMA)
            page = report["episodes"]
            self.assertEqual((page["page"], page["totalRows"]), (2, len(raw)))
            self.assertEqual(
                [row["id"] for row in page["rows"]],
                [row["episode_id"] for row in raw[10:20]],
            )
            with self.assertRaisesRegex(AutoQuantValidationError, "new episode CSV"):
                build_strategy_report(self.project, self.run_id, episodes_csv=target)
        with self.assertRaisesRegex(AutoQuantValidationError, "inside the Run"):
            build_strategy_report(
                self.project, self.run_id, episodes_csv=self.root / "copy.csv"
            )
        with self.assertRaisesRegex(AutoQuantValidationError, "page must be"):
            build_strategy_report(self.project, self.run_id, page=99)

    def test_report_matches_the_published_json_schema(self) -> None:
        import contextlib
        import copy
        import io

        jsonschema.validate(self.report, STRATEGY_REPORT_JSON_SCHEMA)
        # The no-value shapes Core publishes: a legacy Run without episodes and
        # selection adjustment that the evidence cannot support.
        legacy = copy.deepcopy(self.report)
        reason = "legacy-run-without-position-episodes"
        legacy["episodes"] = {"status": "unavailable", "reason": reason}
        for split in legacy["splits"].values():
            split["tradeAnalysis"] = {"status": "unavailable", "reason": reason}
            split["metrics"]["profitFactor"]["value"] = None
            split["metrics"]["expectancy"]["value"] = None
        validation = legacy["splits"]["validation"]["metrics"]["deflatedSharpe"]
        validation.update(
            status="unsupported",
            reason="non-reproducible-research-family",
            method=None,
            passes=None,
            statistics=None,
        )
        legacy["summary"] = report_summary(legacy)
        jsonschema.validate(legacy, STRATEGY_REPORT_JSON_SCHEMA)
        tampered = copy.deepcopy(self.report)
        tampered["tradingAuthority"] = "advisory"
        with self.assertRaises(jsonschema.ValidationError):
            jsonschema.validate(tampered, STRATEGY_REPORT_JSON_SCHEMA)
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(main(["schema", "strategy-report", "--json"]), 0)
        self.assertEqual(
            json.loads(output.getvalue())["data"]["schema"],
            json.loads(json.dumps(STRATEGY_REPORT_JSON_SCHEMA)),
        )

    def test_fabricated_benchmark_fails_closed(self) -> None:
        import autoquant.portfolio.strategy_report as strategy_report

        original = strategy_report.load_portfolio_diagnostics

        def tampered(*args, **kwargs):
            value = original(*args, **kwargs)
            weights = value["mandate"]["benchmark"]["weights"]
            first = next(iter(weights))
            weights[first] += 0.01
            return value

        with patch.object(strategy_report, "load_portfolio_diagnostics", tampered):
            with self.assertRaises(AutoQuantValidationError) as caught:
                build_strategy_report(self.project, self.run_id)
        self.assertEqual(
            caught.exception.issues[0].code, "strategy-report.reconciliation"
        )

    def test_campaign_summary_equals_report_summary(self) -> None:
        summary = campaign_report_summary(self.project, self.run_id)
        self.assertEqual(summary, {"status": "available", **self.report["summary"]})
        self.assertLess(len(json.dumps(summary)), 2500)
        factor_run = next(
            data["id"]
            for data in (
                json.loads(path.read_text(encoding="utf-8"))
                for path in sorted((DESK / "runs").glob("*/result.json"))
            )
            if data["objective"]["metric"] == "validation_mean_ic"
        )
        self.assertEqual(
            campaign_report_summary(self.project, factor_run),
            {"status": "unavailable", "reason": "portfolio.run-kind"},
        )

    def test_studio_route_serves_the_cli_report_and_csv_bytes(self) -> None:
        import io
        import threading
        from contextlib import redirect_stdout
        from urllib.parse import urlencode
        from urllib.request import urlopen

        from autoquant.cli.cli import main
        from autoquant.studio.studio import create_studio_server

        out = io.StringIO()
        with redirect_stdout(out), tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "episodes.csv"
            code = main(
                [
                    "run",
                    "report",
                    str(DESK),
                    "--run",
                    self.run_id,
                    "--split",
                    "validation",
                    "--page",
                    "2",
                    "--page-size",
                    "20",
                    "--points",
                    "60",
                    "--json",
                ]
            )
            self.assertEqual(code, 0)
            build_strategy_report(
                self.project, self.run_id, split="test", episodes_csv=target
            )
            exported = target.read_bytes()
        cli = json.loads(out.getvalue())["data"]
        server = create_studio_server(ROOT, port=0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base = f"http://127.0.0.1:{server.server_port}"
            query = urlencode(
                {
                    "project": "sample-research-desk",
                    "id": self.run_id,
                    "split": "validation",
                    "page": 2,
                    "pageSize": 20,
                    "points": 60,
                }
            )
            with urlopen(f"{base}/api/v1/run-report?{query}", timeout=120) as response:
                self.assertEqual(json.loads(response.read()), cli)
            query = urlencode(
                {"project": "sample-research-desk", "id": self.run_id, "split": "test"}
            )
            url = f"{base}/api/v1/run-report/episodes.csv?{query}"
            with urlopen(url, timeout=120) as response:
                self.assertTrue(response.headers["Content-Type"].startswith("text/csv"))
                self.assertEqual(response.read(), exported)
        finally:
            server.shutdown()
            server.server_close()
        self.assertEqual(cli["episodes"]["split"], "validation")
        self.assertEqual(cli["episodes"]["page"], 2)
        self.assertEqual(cli["splits"]["validation"]["curve"]["pointLimit"], 60)


class StrategyReportMetricTests(unittest.TestCase):
    def test_omega_recovery_and_trade_conventions(self) -> None:
        self.assertAlmostEqual(metrics.omega_ratio([0.01, -0.02, 0.03]), 2.0)
        self.assertIsNone(metrics.omega_ratio([0.01, 0.0]))
        self.assertIsNone(metrics.recovery_factor(0.1, 0.0))
        stats = metrics.trade_statistics([0.03, -0.01, 0.0, 0.02])
        self.assertEqual((stats["wins"], stats["losses"], stats["flats"]), (2, 1, 1))
        self.assertAlmostEqual(stats["profitFactor"], 5.0)
        self.assertAlmostEqual(stats["expectancy"], 0.01)
        self.assertEqual(metrics.trade_statistics([0.01])["profitFactor"], 0.0)

    def test_streaks_histogram_and_calendar(self) -> None:
        streak = metrics.streaks([0.1, 0.2, -0.1, -0.1, -0.1, 0.0, 0.3])
        self.assertEqual(
            (streak["longestWinStreak"], streak["longestLossStreak"]), (2, 3)
        )
        self.assertEqual(streak["currentStreak"], {"outcome": "win", "length": 1})
        histogram = metrics.return_histogram([0.0, 1.0, 2.0, 2.0], bins=2)
        self.assertEqual([item["count"] for item in histogram["bins"]], [1, 3])
        tables = metrics.calendar_tables(
            [("2026-01-05T14:30:00Z", 0.1), ("2026-01-06T09:00:00Z", -0.1)]
        )
        self.assertEqual([row["bucket"] for row in tables["hour"]["rows"]], [9, 14])
        self.assertEqual(
            [row["bucket"] for row in tables["weekday"]], ["Monday", "Tuesday"]
        )
        self.assertEqual(
            metrics.calendar_tables([("2026-01-05", 0.1)])["hour"]["status"],
            "unavailable",
        )

    def test_drawdown_and_runup_episodes(self) -> None:
        stamps = ["d0", "d1", "d2", "d3", "d4", "d5"]
        growth = [1.0, 1.1, 0.99, 1.05, 1.12, 1.0]
        drawdowns = metrics.excursion_episodes(stamps, growth, "drawdown")
        self.assertEqual(drawdowns["count"], 2)
        first = min(drawdowns["rows"], key=lambda row: row["startTimestamp"])
        self.assertEqual(
            (first["startTimestamp"], first["extremeTimestamp"], first["endTimestamp"]),
            ("d1", "d2", "d4"),
        )
        self.assertAlmostEqual(first["depth"], 0.99 / 1.1 - 1.0)
        self.assertEqual((first["barsToExtreme"], first["barsToRecovery"]), (1, 2))
        runups = metrics.excursion_episodes(stamps, growth, "runup")
        self.assertAlmostEqual(runups["maximumDepth"], 1.12 / 0.99 - 1.0)

    def test_period_keys(self) -> None:
        self.assertEqual(metrics.period_key("2024-12-30", "week"), "2025-W01")
        self.assertEqual(metrics.period_key("2025-08-11", "quarter"), "2025-Q3")
        result = metrics.periodic_returns(
            ["2025-01-30", "2025-01-31", "2025-02-03"],
            [0.1, 0.1, -0.5],
            [0.0, 0.0, 0.0],
            "month",
        )
        self.assertAlmostEqual(result["rows"][0]["return"], 0.21)
        self.assertEqual(result["worst"]["period"], "2025-02")


class CampaignFeedbackTests(unittest.TestCase):
    def test_local_campaign_feedback_carries_the_report_summary(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            _, project = make_project(root)
            target = "factors/parameters.json"
            (project.root_dir / target).write_text('{"score": 1.25}', encoding="utf-8")
            (project.root_dir / "judges/evaluate.py").write_text(
                SUCCESS_JUDGE.replace(
                    "from factors.candidate import SCORE",
                    f'SCORE = json.loads(Path("{target}").read_text())["score"]',
                ),
                encoding="utf-8",
            )
            create_study(project, study_definition(editable=[target]))
            session_id = start_session(project, "factor-quality").manifest["id"]
            plan_path = root / "plan.json"
            plan_path.write_text(
                json.dumps(
                    {
                        "schemaVersion": 1,
                        "model": "test-research:v1",
                        "modelDigest": "1" * 64,
                        "candidatePath": target,
                        "options": {
                            "up": {"description": "higher", "values": {"score": 2.0}},
                            "down": {"description": "lower", "values": {"score": 0.5}},
                        },
                    }
                ),
                encoding="utf-8",
            )
            prompts = []

            def respond(model, digest, messages, schema, timeout):
                prompts.append(json.loads(messages[1]["content"]))
                preset = "up" if len(prompts) == 1 else "down"
                return json.dumps(
                    dict(preset=preset, hypothesis="h", expected_effect="e")
                ), "1" * 64

            with patch(
                "autoquant.desk.local_research._model_json", side_effect=respond
            ):
                run_campaign(
                    project,
                    session_id,
                    LocalResearchPlan.load(plan_path),
                    max_turns=2,
                    max_wall_seconds=60,
                    turn_timeout_seconds=15,
                )
        (feedback,) = prompts[1]["measuredHistory"]
        self.assertEqual(
            feedback["reportSummary"],
            {"status": "unavailable", "reason": "portfolio.run-kind"},
        )


if __name__ == "__main__":
    unittest.main()
