"""Compact Portfolio history and library use the permitted path of the exact Run."""

import csv
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from autoquant.portfolio_explorer import _parse_daily
from autoquant.portfolio_performance import _path_projection
from autoquant.portfolio_explorer import load_portfolio_diagnostics
from autoquant.run_history import history_row
from autoquant.runs import load_run, run_read_memo
from autoquant.studio_compare import serve_history
from autoquant.studio_library import library_projection
from autoquant.workspace import load_project

SAMPLE = Path(__file__).resolve().parents[1] / "projects/sample-research-desk"
RUN_ID = "run-20260802T024637192531Z-c704a397cdb5"


def test_portfolio_history_and_card_use_exact_permitted_net_growth():
    project = load_project(SAMPLE)
    with run_read_memo():
        run = load_run(project, RUN_ID)
        r = run.result
        explorer = load_portfolio_diagnostics(project, RUN_ID)
        snapshot = {
            "id": project.manifest.id,
            "diagnostics": [],
            "sessions": [],
            "studies": [
                {"id": r["study"]["id"], "primaryMetric": r["objective"]["metric"]}
            ],
            "runs": [
                {
                    "id": RUN_ID,
                    "history": history_row(run),
                    "studyId": r["study"]["id"],
                    "status": r["status"],
                    "startedAt": r["startedAt"],
                }
            ],
            "portfolioExplorer": explorer,
        }
        card = library_projection(project, snapshot, SAMPLE)["strategy"]
        handler = SimpleNamespace(path="/api/v1/runs?limit=1", _json=Mock())
        serve_history(
            handler,
            "/api/v1/runs",
            SAMPLE,
            None,
            lambda: {"projects": [snapshot], "diagnostics": []},
            False,
        )
        status, page = handler._json.call_args.args
        assert status == 200
        (row,) = page["rows"]

    path = explorer["path"]["points"]
    assert r["metrics"]["research_integrity"]["test_role"] == "visible-diagnostic"
    assert any(p["split"] == "test" for p in path)
    # The chart's full-history sample is anchored on drawdown/turnover extrema,
    # including test. Derive the expected development sample from the ledger.
    splits = r["metrics"]["split_protocol"]["splits"]
    growth = 1.0
    visible = []
    with (run.root_dir / "artifacts/daily-portfolio.csv").open(
        encoding="utf-8", newline=""
    ) as f:
        for bar in csv.DictReader(f):
            timestamp = bar["timestamp"]
            if timestamp >= splits["test"]["start"]:
                break
            split = "train" if timestamp <= splits["train"]["end"] else "validation"
            growth *= 1 + float(bar["net_return"])
            visible.append({"timestamp": timestamp, "split": split, "value": growth})
    assert len(visible) > 60
    expected = [visible[i * (len(visible) - 1) // 59] for i in range(60)]
    assert row["endedAt"] == card["updatedAt"] == r["completedAt"]
    for item in (row, card):
        assert item["curveKind"] == "portfolio-net-growth"
        assert item["points"] == expected
        assert item["sharpe"] == pytest.approx(
            r["metrics"]["portfolio"]["validation"]["net"]["sharpe"]
        )


def test_strategy_without_a_run_has_no_evidence_or_completion():
    project = load_project(SAMPLE)
    snapshot = {
        "studies": [{"id": "portfolio", "primaryMetric": "validation_net_sharpe"}],
        "runs": [],
    }
    card = library_projection(project, snapshot, SAMPLE)["strategy"]
    assert (card["points"], card["sharpe"], card["updatedAt"]) == ([], None, None)
    assert "curveKind" not in card


def test_hidden_drawdown_and_turnover_do_not_select_development_dates():
    artifacts = SAMPLE / "runs" / RUN_ID / "artifacts"
    daily = _parse_daily(artifacts / "daily-portfolio.csv")
    splits = json.loads((artifacts / "portfolio-report.json").read_bytes())[
        "splitProtocol"
    ]["splits"]
    weights = dict.fromkeys(daily.dates, {})

    def path():
        return _path_projection(
            daily, weights, splits, ["train", "validation", "test"], 64
        )

    before = path()
    test = [r for r in daily.rows if r["timestamp"] >= splits["test"]["start"]]
    for row in test:
        row.update(net_return=0.0, one_way_turnover=0.0)
    test[2].update(net_return=-0.9999, one_way_turnover=999.0)
    after = path()
    for field in ("maximumDrawdownAt", "maximumOneWayTurnoverAt"):
        assert before["summary"][field] != after["summary"][field]
        assert after["summary"][field] == test[2]["timestamp"]
    assert len(before["developmentPoints"]) == 60
    assert after["developmentPoints"] == before["developmentPoints"]
