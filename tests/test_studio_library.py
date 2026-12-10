"""Factor library projection: Run-bound dataset and per-bar validation spread.

Synthetic payloads and the deterministic intake fixture (tests.intake_helpers) exercise the read model only; they are not
research evidence.
"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from autoquant.intake import prepare_project_intake
from autoquant.runs import execute_study
from autoquant.studio import build_studio_snapshot
from autoquant.studio_library import library_projection
from autoquant.workspace import (
    AutoQuantValidationError,
    create_project,
    initialize_workspace,
)
from tests.intake_helpers import write_intake_inputs

SNAPSHOT_HASH = "a" * 64
RUN_ID = "run-latest"


def spread_split(split, mean, sharpe, count):
    return {
        "split": split,
        "role": split,
        "observations": count,
        "meanPerBar": mean,
        "volatilityPerBar": 0.01,
        "sharpePerBar": sharpe,
        "totalReturn": 0.05,
        "maximumDrawdown": -0.02,
        "hitRate": 0.55,
    }


def spread_summary(status="available"):
    return {
        "status": status,
        "evaluationMode": "cross-sectional",
        "horizon": 1,
        "basis": "per-bar statistics are not annualized",
        "reasonCode": None,
        "authority": "diagnostic-only",
        "splits": []
        if status != "available"
        else [
            spread_split("train", 0.0101, 0.501, 140),
            spread_split("validation", 0.0012, 0.08, 61),
            spread_split("test", 0.0303, 0.909, 59),
        ],
    }


def run_dataset(**extra):
    return {
        "id": "us-equities",
        "version": "2024-v1",
        "hash": "c" * 64,
        "universe": ["AAPL", "MSFT"],
        "sourceHashes": {
            "ohlcv/AAPL.csv": "b" * 64,
            "ohlcv/snapshot.json": SNAPSHOT_HASH,
        },
        **extra,
    }


def intake(frequency="1d", snapshot_hash=SNAPSHOT_HASH, **dataset):
    return {
        "manifest": {"datasetSnapshotHash": snapshot_hash},
        "dataset": {"id": "us-equities", "frequency": frequency, **dataset},
    }


class LibraryDatasetAndSpreadTests(unittest.TestCase):
    def factor(self, *, dataset=None, observed=None, runs=True, load_error=None):
        """Project one factor library row with Core's Run loaders mocked to return `dataset` as the Run's block."""
        observed = {} if observed is None else observed
        with tempfile.TemporaryDirectory() as directory:
            project = SimpleNamespace(
                root_dir=Path(directory),
                manifest=SimpleNamespace(
                    id="fixture",
                    description="Frozen question",
                    directories={"factors": "factors"},
                ),
            )
            snapshot = {
                "studies": [
                    {"id": "factor", "primaryMetric": "validation_mean_ic"},
                ],
                "runs": [
                    {
                        "id": RUN_ID,
                        "studyId": "factor",
                        "startedAt": "2026-11-01T00:00:00Z",
                        "history": {"endedAt": "2026-11-01T00:00:03Z"},
                        "status": "succeeded",
                    }
                ]
                if runs
                else [],
                "factorExplorer": {
                    "run": {"id": RUN_ID},
                    "summary": {"validation": {"meanRankIc": 0.04}},
                    "spreadSummary": spread_summary(),
                },
                **observed,
            }
            run = SimpleNamespace(result={"dataset": dataset or run_dataset()})
            with (
                mock.patch(
                    "autoquant.studio_library.load_run",
                    return_value=run,
                    side_effect=load_error,
                ),
                mock.patch(
                    "autoquant.studio_library.build_research_family",
                    return_value=SimpleNamespace(projection={"totalExecutions": 1}),
                ),
                mock.patch(
                    "autoquant.studio_library.build_selection_adjustment",
                    return_value={"passes": True},
                ),
            ):
                factor = library_projection(project, snapshot, directory)["factors"][0]
        # The library payload is strict JSON.
        json.dumps(factor, allow_nan=False)
        return factor

    def test_factor_card_uses_run_completion_not_start(self):
        self.assertEqual(self.factor()["updatedAt"], "2026-11-01T00:00:03Z")
        self.assertIsNone(self.factor(runs=False)["updatedAt"])

    def test_legacy_spread_is_tagged_and_not_annualized_from_frequency(self):
        factor = self.factor(observed={"intake": intake()})
        self.assertEqual(
            factor["dataset"],
            {"id": "us-equities", "version": "2024-v1", "frequency": "1d"},
        )
        # Read the validation row, never the larger test figures.
        self.assertEqual(
            factor["validationSpread"],
            {
                "meanPerBar": 0.0012,
                "sharpePerBar": 0.08,
                "observations": 61,
                "totalReturn": 0.05,
                "maximumDrawdown": -0.02,
                "groups": 3,
                "long": "Q3",
                "short": "Q1",
                "annualizedReturn": None,
                "annualizedSharpe": None,
                "annualization": {"status": "not-declared"},
            },
        )
        # Existing fields are unchanged.
        self.assertEqual(factor["validation"], {"meanRankIc": 0.04})
        self.assertEqual(factor["evidence"]["runId"], RUN_ID)

    def test_frequency_is_null_unless_the_run_bound_the_published_snapshot(self):
        cases = {
            "intake snapshot replaced after the Run": {
                "intake": intake(snapshot_hash="d" * 64)
            },
            "no Project intake": {},
            "intake without a frequency": {"intake": intake(frequency=None)},
        }
        for name, observed in cases.items():
            with self.subTest(name):
                self.assertEqual(
                    self.factor(observed=observed)["dataset"],
                    {"id": "us-equities", "version": "2024-v1", "frequency": None},
                )
        # A Run that bound plain OHLCV files and no snapshot (older Projects, the sample desk) publishes no frequency.
        plain = run_dataset(sourceHashes={"ohlcv/AAPL.csv": SNAPSHOT_HASH})
        self.assertIsNone(
            self.factor(dataset=plain, observed={"intake": intake()})["dataset"][
                "frequency"
            ]
        )
        # Two bound snapshots are ambiguous: nothing is chosen.
        two = run_dataset(
            sourceHashes={
                "ohlcv/snapshot.json": SNAPSHOT_HASH,
                "studies/other/ohlcv/snapshot.json": SNAPSHOT_HASH,
            }
        )
        self.assertIsNone(
            self.factor(dataset=two, observed={"intake": intake()})["dataset"][
                "frequency"
            ]
        )
        # Never derived from names: an id that reads like a frequency publishes none.
        named = run_dataset(id="crypto-1h-bars", version="5m")
        self.assertEqual(
            self.factor(dataset=named)["dataset"],
            {"id": "crypto-1h-bars", "version": "5m", "frequency": None},
        )
        # Unpublished or malformed identity values are null, not guessed.
        self.assertEqual(
            self.factor(dataset={"id": 7, "sourceHashes": "x"})["dataset"],
            {"id": None, "version": None, "frequency": None},
        )

    def test_multi_interval_run_publishes_its_own_base_interval(self):
        surface = {"baseInterval": "5m", "featureIntervals": ["1h"]}
        factor = self.factor(
            dataset=run_dataset(intervalSurface=surface),
            observed={"intake": intake(frequency=None)},
        )
        self.assertEqual(factor["dataset"]["frequency"], "5m")

    def test_spread_is_null_without_an_available_validation_block(self):
        cases = {
            "temporal or relative-value Run": {
                "spreadSummary": spread_summary("protocol-unavailable")
            },
            "explorer payload without a spread summary": {"spreadSummary": None},
            "no validation split": {
                "spreadSummary": {
                    **spread_summary(),
                    "splits": [spread_split("train", 0.1, 0.2, 3)],
                }
            },
        }
        for name, change in cases.items():
            with self.subTest(name):
                explorer = {
                    "run": {"id": RUN_ID},
                    "summary": {"validation": {"meanRankIc": 0.04}},
                    "spreadSummary": spread_summary(),
                    **change,
                }
                self.assertIsNone(
                    self.factor(observed={"factorExplorer": explorer})[
                        "validationSpread"
                    ]
                )
        # The explorer describes an older Run than the latest: neither its validation nor its spread is borrowed.
        older = {
            "run": {"id": "run-older"},
            "summary": {"validation": {"meanRankIc": 0.9}},
            "spreadSummary": spread_summary(),
        }
        factor = self.factor(observed={"factorExplorer": older})
        self.assertIsNone(factor["validation"])
        self.assertIsNone(factor["validationSpread"])
        self.assertEqual(factor["dataset"]["id"], "us-equities")

    def test_no_run_or_an_unreadable_run_publishes_null(self):
        factor = self.factor(runs=False)
        self.assertIsNone(factor["dataset"])
        self.assertIsNone(factor["validationSpread"])
        factor = self.factor(
            load_error=AutoQuantValidationError([]),
            observed={"intake": intake()},
        )
        self.assertIsNone(factor["dataset"])
        self.assertIsNone(factor["validationSpread"])


class LibraryDatasetEndToEndTests(unittest.TestCase):
    def test_intake_card_and_history_use_the_published_five_group_spread(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = initialize_workspace(Path(directory) / "workspace")
            staging = workspace.root_dir / "staging" / "pkg"
            staging.mkdir(parents=True)
            request, package = write_intake_inputs(
                staging,
                request_assets=("AAPL", "MSFT", "NVDA", "QQQ", "SPY"),
                horizon_policy={
                    "primaryForwardBars": 1,
                    "diagnosticForwardBars": [1, 5, 10],
                },
                factor_policy={
                    "claim": "decision-signal",
                    "knownStyle": None,
                    "outcome": "forward-return",
                },
            )
            project = create_project(
                workspace.root_dir,
                "momentum-factor",
                template="ohlcv-factor-lab",
                template_intake=prepare_project_intake(
                    request,
                    package,
                    "ohlcv-factor-lab",
                    quantiles=5,
                    periods_per_year=252,
                ),
            )
            # At this lookback, the five- and three-group validation means
            # have opposite signs on the deterministic intake bars.
            (project.root_dir / "factors/candidate.py").write_text(
                "import pandas as pd\n\ndef compute_factor(panel: pd.DataFrame) -> pd.Series:\n"
                '    return (panel.groupby("asset")["close"].pct_change(25, fill_method=None)).rename("idea_factor")\n',
                encoding="utf-8",
            )
            execute_study(project, "ohlcv-factor-quality")
            observed = build_studio_snapshot(workspace.root_dir)["projects"][0]
        factor = observed["library"]["factors"][0]
        self.assertEqual(
            factor["dataset"],
            {"id": "bounded-us-equities", "version": "2024-v1", "frequency": "1d"},
        )
        explorer = observed["factorExplorer"]
        sheet = explorer["tearSheet"]
        self.assertEqual(sheet["quantiles"], 5)
        validation = sheet["splits"]["validation"]
        gross = validation["derived"]["spread"]["gross"]
        tertiles = next(
            s
            for s in explorer["quantileSummary"]
            if s["split"] == "validation" and s["horizon"] == sheet["primaryHorizon"]
        )
        self.assertEqual(tertiles["groups"], 3)
        self.assertLess(tertiles["highMinusLow"], 0)
        self.assertGreater(gross["meanPerBar"], 0)
        header = explorer["spreadSummary"]
        self.assertEqual(header["groups"], 5)
        header_validation = next(
            s for s in header["splits"] if s["split"] == "validation"
        )
        self.assertEqual(header_validation["meanPerBar"], gross["meanPerBar"])
        expected = {
            "observations": gross["observations"],
            "meanPerBar": gross["meanPerBar"],
            "sharpePerBar": gross["sharpePerBar"],
            "totalReturn": gross["totalReturn"],
            "maximumDrawdown": gross["maximumDrawdown"],
            "groups": 5,
            "long": "Q5",
            "short": "Q1",
            "annualization": {"status": "declared", "periodsPerYear": 252},
            "annualizedReturn": gross["annualized"]["return"],
            "annualizedSharpe": gross["annualized"]["sharpe"],
        }
        for name, card in (
            ("library", factor),
            ("history", observed["runs"][0]["history"]),
        ):
            with self.subTest(surface=name):
                self.assertEqual(card["validationSpread"], expected)
                self.assertEqual(card["groups"], 5)
                end = [p for p in card["points"] if p["split"] == "validation"][-1]
                self.assertEqual(end["timestamp"], validation["path"][-1]["timestamp"])
                self.assertEqual(
                    end["value"], validation["path"][-1]["grossCumulative"]
                )

    def test_checked_in_sample_runs_stay_readable_without_a_frequency(self):
        root = Path(__file__).resolve().parents[1] / "projects/sample-research-desk"
        observed = build_studio_snapshot(root)["projects"][0]
        factor = observed["library"]["factors"][0]
        self.assertEqual(
            factor["dataset"],
            {
                "id": "synthetic-ohlcv-research-desk-fixture",
                "version": "v1",
                "frequency": None,
            },
        )
        explorer = observed["factorExplorer"]
        self.assertEqual(explorer["tearSheet"]["status"], "not-published")
        for payload in (explorer["spreadSummary"], factor["validationSpread"], factor):
            self.assertEqual(
                (payload["groups"], payload["long"], payload["short"]), (3, "Q3", "Q1")
            )
        self.assertEqual(explorer["quantilePath"]["cumulative"]["groups"], 3)
        spread = factor["validationSpread"]
        self.assertEqual(spread["annualization"], {"status": "not-declared"})
        self.assertIsNone(spread["annualizedReturn"])
        self.assertIsNone(spread["annualizedSharpe"])
        self.assertGreater(spread["observations"], 0)
        horizon = explorer["protocol"]["primaryHorizon"]
        published = next(
            s
            for s in explorer["quantileSummary"]
            if s["split"] == "validation" and s["horizon"] == horizon
        )
        self.assertAlmostEqual(spread["meanPerBar"], published["highMinusLow"])


def study_run(run_id, study, started, status="succeeded"):
    return {
        "id": run_id,
        "studyId": study,
        "startedAt": started,
        "status": status,
        "history": {"endedAt": started},
    }


def factor_explorer(run_id, mean_rank_ic):
    return {
        "run": {"id": run_id},
        "summary": {"validation": {"meanRankIc": mean_rank_ic}},
    }


class LibraryPerStudyTests(unittest.TestCase):
    """The libraries list research lines: one card per Factor Study and one per Portfolio Study, in every Project."""

    def test_a_desk_with_both_lanes_has_a_factor_card_and_a_strategy_card(self):
        root = Path(__file__).resolve().parents[1] / "projects/sample-research-desk"
        observed = build_studio_snapshot(root)["projects"][0]
        factors, strategies = (
            observed["library"]["factors"],
            observed["library"]["strategies"],
        )
        # The governed RL Study belongs to neither library.
        self.assertEqual([c["studyId"] for c in factors], ["ohlcv-factor-quality"])
        self.assertEqual(
            [c["studyId"] for c in strategies], ["ohlcv-portfolio-quality"]
        )
        factor, strategy = factors[0], strategies[0]
        self.assertEqual(factor["studyName"], "OHLCV Factor Quality")
        self.assertEqual(strategy["studyName"], "OHLCV Portfolio Quality")
        explorer = observed["factorExplorer"]
        self.assertEqual(factor["runId"], explorer["run"]["id"])
        self.assertEqual(
            factor["validation"]["meanRankIc"],
            explorer["summary"]["validation"]["meanRankIc"],
        )
        portfolio = observed["portfolioExplorer"]
        self.assertEqual(strategy["evidence"]["runId"], portfolio["run"]["id"])
        self.assertEqual(
            strategy["net"], portfolio["strategyViability"]["validation"]["net"]
        )
        self.assertEqual(strategy["state"], "Backtested")

    def cards(self, snapshot, loaded):
        """Project the library with Core's Run loaders mocked; `loaded` maps a Run id to its Factor diagnostics."""
        with tempfile.TemporaryDirectory() as directory:
            project = SimpleNamespace(
                root_dir=Path(directory),
                manifest=SimpleNamespace(
                    id="fixture",
                    description="Frozen question",
                    directories={"factors": "factors"},
                ),
            )
            with (
                mock.patch(
                    "autoquant.studio_library.load_run",
                    return_value=SimpleNamespace(result={}),
                ),
                mock.patch(
                    "autoquant.studio_library.build_research_family",
                    return_value=SimpleNamespace(projection={"totalExecutions": 1}),
                ),
                mock.patch(
                    "autoquant.studio_library.build_selection_adjustment",
                    return_value={"passes": True},
                ),
                mock.patch(
                    "autoquant.factor_explorer.load_factor_diagnostics",
                    side_effect=lambda _project, run_id, **_: loaded[run_id],
                ) as load,
            ):
                library = library_projection(project, snapshot, directory)
        json.dumps(library, allow_nan=False)
        return library, [call.args[1] for call in load.call_args_list]

    def snapshot(self, **extra):
        # Without a research program the Project snapshot shows the newest succeeded Factor Run, here Reversal's.
        return {
            "studies": [
                {
                    "id": "momentum",
                    "name": "Momentum",
                    "primaryMetric": "validation_mean_ic",
                },
                {
                    "id": "book",
                    "name": "Book",
                    "primaryMetric": "validation_net_sharpe",
                },
                {
                    "id": "reversal",
                    "name": "Reversal",
                    "primaryMetric": "validation_mean_ic",
                },
            ],
            "runs": [
                study_run("m-1", "momentum", "2026-11-01T00:00:00Z"),
                study_run("r-1", "reversal", "2026-11-02T00:00:00Z"),
            ],
            "factorExplorer": factor_explorer("r-1", 0.05),
            **extra,
        }

    def test_each_factor_study_card_reads_its_own_run(self):
        library, loads = self.cards(
            self.snapshot(), {"m-1": factor_explorer("m-1", 0.02)}
        )
        self.assertEqual(
            [(c["studyId"], c["studyName"], c["runId"]) for c in library["factors"]],
            [("momentum", "Momentum", "m-1"), ("reversal", "Reversal", "r-1")],
        )
        self.assertEqual(
            [c["validation"]["meanRankIc"] for c in library["factors"]], [0.02, 0.05]
        )
        # Only the Study the Project snapshot does not show reads its own diagnostics.
        self.assertEqual(loads, ["m-1"])
        (strategy,) = library["strategies"]
        self.assertEqual((strategy["studyId"], strategy["state"]), ("book", "Defined"))

    def test_a_program_lane_without_a_current_run_reads_no_other_evidence(self):
        program = {"lanes": [{"id": "factor", "studyId": "momentum"}]}
        library, loads = self.cards(
            self.snapshot(researchProgramStatus=program),
            {"m-1": factor_explorer("m-1", 0.02)},
        )
        momentum, reversal = library["factors"]
        self.assertEqual(momentum["runId"], "m-1")
        self.assertIsNone(momentum["validation"])
        self.assertEqual(reversal["validation"]["meanRankIc"], 0.05)
        self.assertEqual(loads, [])


if __name__ == "__main__":
    unittest.main()
