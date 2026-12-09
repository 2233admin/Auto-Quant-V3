import json
from dataclasses import replace
from pathlib import Path
import tempfile
import unittest

from autoquant.evidence.run_history import history_page, history_row
from autoquant.core.runs import load_run
from autoquant.core.workspace import load_project
from tests.test_run_compare import example_run
from tests.test_run_history import SAMPLE, snapshot

FIELD = "annualizedOneWayTurnover"
METRIC = "annualized_one_way_turnover"


def portfolio_run():
    run = example_run()
    run.result["objective"]["metric"] = "validation_net_sharpe"
    run.result["metrics"].update(
        implementation={"validation": {METRIC: 12.5}, "test": {METRIC: 123456}},
        portfolio={
            "validation": {"net": {"annualization_periods": 8760}},
            "test": {"net": {"annualization_periods": 252}},
        },
    )
    return run


class RunHistoryTurnoverTests(unittest.TestCase):
    def test_checked_in_portfolio_run_validation_figure_reaches_history_page(self):
        run = load_run(load_project(SAMPLE), "run-20260731T162132298210Z-e541f48086ba")
        row = history_page(snapshot([history_row(run)]))["rows"][0]
        self.assertEqual(row[FIELD], 61.16201553054912)

    def test_portfolio_copies_published_number_including_zero(self):
        run = portfolio_run()
        split = run.result["metrics"]["implementation"]["validation"]
        split["mean_one_way_turnover"] = 1.0  # Not a source for reconstruction.
        for value in (12.5, 0.0):
            with self.subTest(value=value):
                split[METRIC] = value
                self.assertEqual(history_row(run)[FIELD], value)
        del split[METRIC]
        self.assertNotIn(
            FIELD, history_row(run)
        )  # Even when the test audit is visible.

    def test_portfolio_requires_validation_basis_and_valid_figure(self):
        run = portfolio_run()
        metrics = run.result["metrics"]
        net = metrics["portfolio"]["validation"]["net"]
        del net["annualization_periods"]
        self.assertNotIn(FIELD, history_row(run))
        for invalid in (None, False, 0, -1, "8760"):
            with self.subTest(basis=invalid):
                net["annualization_periods"] = invalid
                self.assertNotIn(FIELD, history_row(run))
        net["annualization_periods"] = 8760
        for invalid in (None, True, "12.5", -1, float("nan"), float("inf")):
            with self.subTest(figure=invalid):
                metrics["implementation"]["validation"][METRIC] = invalid
                self.assertNotIn(FIELD, history_row(run))
        del metrics["implementation"]["validation"]
        self.assertNotIn(FIELD, history_row(run))

    def test_factor_needs_explicit_validation_figure_and_frozen_study_basis(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        run = replace(example_run(), root_dir=root / "runs" / "run-example")
        study = {"dataset": {"time_range": {"start": "s", "end": "e"}}, "judge": {}}
        frozen = run.root_dir / "inputs" / "study.json"
        frozen.parent.mkdir(parents=True)
        frozen.write_text(json.dumps(study), encoding="utf-8")
        live = root / "studies" / "s" / "study.json"
        live.parent.mkdir(parents=True)
        study["judge"]["periods_per_year"] = 8760
        live.write_text(json.dumps(study), encoding="utf-8")

        metrics = run.result["metrics"]
        metrics["validation"] = {METRIC: 0}
        self.assertNotIn(FIELD, history_row(run))  # Live declaration is irrelevant.
        frozen.write_text(json.dumps(study), encoding="utf-8")
        self.assertEqual(history_row(run)[FIELD], 0)
        metrics["validation"][METRIC] = 3.25
        self.assertEqual(history_row(run)[FIELD], 3.25)
        metrics["test"][METRIC] = 123456
        metrics["mean_rank_turnover"] = 0.2
        del metrics["validation"][METRIC]
        self.assertNotIn(FIELD, history_row(run))

    def test_other_lanes_do_not_borrow_portfolio_turnover(self):
        run = portfolio_run()
        run.result["objective"]["metric"] = "validation_mean_net_sharpe"
        self.assertNotIn(FIELD, history_row(run))
