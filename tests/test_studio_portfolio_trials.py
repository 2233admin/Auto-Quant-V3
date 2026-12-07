"""Portfolio trial rows against the sample desk's immutable Run evidence."""

import csv
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from autoquant import studio_trials
from autoquant.runs import load_run, run_read_memo
from autoquant.workspace import load_project

SAMPLE = Path(__file__).resolve().parents[1] / "projects" / "sample-research-desk"
RUN_ID = "run-20260802T024637192531Z-c704a397cdb5"


@pytest.fixture
def portfolio_baseline(monkeypatch):
    project = load_project(SAMPLE)
    with run_read_memo():
        run = load_run(project, RUN_ID)
        # The desk publishes Runs but no Sessions. Supply only a baseline pointer;
        # the trial row, Portfolio explorer and their artifact reads are real.
        session = SimpleNamespace(
            baseline_run=run,
            manifest={
                "studyId": run.result["study"]["id"],
                "baseline": {"value": run.result["metrics"]["validation_net_sharpe"]},
            },
        )
        monkeypatch.setattr(studio_trials, "load_session", lambda *_: session)
        monkeypatch.setattr(studio_trials, "list_experiments", lambda *_: [])
        yield project, run


def assert_portfolio_row(project, run):
    (row,) = studio_trials.session_trials(project, "sample-session")["trials"]
    assert row["trial"]["run"] == RUN_ID
    assert row["curveKind"] == "portfolio-net-growth"

    artifacts = run.root_dir / "artifacts"
    report = json.loads((artifacts / "portfolio-report.json").read_bytes())
    net = report["metrics"]["portfolio"]["validation"]["net"]
    assert row["validationNet"] == pytest.approx(
        {
            "totalReturn": net["total_return"],
            "sharpe": net["sharpe"],
            "maximumDrawdown": net["maximum_drawdown"],
            "sortino": net["sortino"],
        },
        rel=0,
        abs=1e-9,
    )

    splits = report["splitProtocol"]["splits"]
    growth = 1.0
    growth_by_date = {}
    with (artifacts / "daily-portfolio.csv").open(encoding="utf-8", newline="") as f:
        for bar in csv.DictReader(f):
            growth *= 1 + float(bar["net_return"])
            growth_by_date[bar["timestamp"]] = growth
    assert splits["test"]["start"] in growth_by_date  # Test points exist to withhold.
    assert {p["split"] for p in row["points"]} == {"train", "validation"}
    for point in row["points"]:
        window = splits[point["split"]]
        date = point["timestamp"]
        assert window["start"] <= date <= window["end"]
        assert point["value"] == pytest.approx(growth_by_date[date], rel=1e-12)


def test_portfolio_trial_matches_validation_net_and_withholds_hidden_test(
    portfolio_baseline,
):
    project, run = portfolio_baseline
    run.result["metrics"]["research_integrity"]["test_role"] = "hidden"
    assert_portfolio_row(project, run)


def test_portfolio_trial_withholds_test_even_with_visible_run_audit(portfolio_baseline):
    project, run = portfolio_baseline
    metrics = run.result["metrics"]
    assert metrics["research_integrity"]["test_role"] == "visible-diagnostic"
    assert metrics["portfolio"]["test"]["net"]
    assert_portfolio_row(project, run)
