"""Studio parses the latest Factor Run eagerly, without losing older history."""

import json
import shutil
import threading
from unittest.mock import Mock, patch
from urllib.request import urlopen

import pytest

from autoquant import factor_explorer
from autoquant.run_history import history_row
from autoquant.runs import list_runs, load_run
from autoquant.studio import build_studio_snapshot, create_studio_server
from autoquant.studio_compare import serve_history
from autoquant.workspace import AutoQuantValidationError, load_project
from tests.test_factor_conversion import SOURCE, build_source
from tests.test_factor_explorer import rehash_run


@pytest.fixture(scope="module")
def factor_workspace(tmp_path_factory):
    # Executes the same Study with two different momentum lookbacks.
    return build_source(tmp_path_factory.mktemp("factor-runs"), runs=2)


@pytest.fixture
def desk(factor_workspace, tmp_path):
    # Fresh Run paths keep the verified-read caches cold, regardless of test order.
    root = shutil.copytree(factor_workspace, tmp_path / "workspace")
    project = load_project(root / "projects" / SOURCE)
    older, latest = sorted(list_runs(project), key=lambda r: (r.started_at, r.id))
    assert older.status == latest.status == "succeeded"
    return root, project, older.id, latest.id


def older_history_page(root):
    with create_studio_server(root, port=0) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/api/v1/runs?offset=1&limit=1"
            with urlopen(url, timeout=30) as response:
                assert response.status == 200
                page = json.load(response)
        finally:
            server.shutdown()
            thread.join()
    assert (page["total"], page["offset"], page["limit"]) == (2, 1, 1)
    return page


def test_cold_snapshot_parses_only_the_latest_factor_run(desk):
    root, _, older, latest = desk
    with patch.object(
        factor_explorer,
        "_load_factor_diagnostics_unlocked",
        wraps=factor_explorer._load_factor_diagnostics_unlocked,
    ) as parse:
        (project,) = build_studio_snapshot(root)["projects"]

    assert {r["id"] for r in project["runs"]} == {older, latest}
    assert project["factorExplorer"]["run"]["id"] == latest
    assert [call.args[0].result["id"] for call in parse.call_args_list] == [latest]


def test_older_history_page_carries_that_runs_exact_curve_and_spread(desk):
    root, project, older, _ = desk
    (row,) = older_history_page(root)["rows"]
    assert row["id"] == older

    # Compare to the older Run's full published evidence, not the latest card
    # or another call to the history projection under test.
    evidence = factor_explorer.factor_run_evidence(load_run(project, older))
    points = evidence["quantilePath"]["cumulative"]["points"]
    if not (
        evidence["protocol"]["testRole"] == "visible-diagnostic"
        and evidence["summary"]["testAudit"]
    ):
        points = [p for p in points if p["split"] != "test"]
    assert len(points) > 60
    sampled = [points[i * (len(points) - 1) // 59] for i in range(60)]
    assert row["curveKind"] == "long-short-growth"
    assert row["points"] == [
        {"timestamp": p["timestamp"], "split": p["split"], "value": p["spread"]}
        for p in sampled
    ]

    spread = evidence["spreadSummary"]
    assert spread["status"] == "available"
    validation = next(s for s in spread["splits"] if s["split"] == "validation")
    assert validation["observations"] > 0
    assert row["validationSpread"] == {
        key: validation[key]
        for key in (
            "meanPerBar",
            "sharpePerBar",
            "observations",
            "totalReturn",
            "maximumDrawdown",
            "annualizedReturn",
            "annualizedSharpe",
        )
        if validation[key] is not None
    }


def test_rejected_older_evidence_leaves_no_curve_or_factor_card_diagnostic(desk):
    root, project, older, latest = desk
    run_root = load_run(project, older).root_dir
    daily = run_root / "artifacts" / "daily-factor-evidence.csv"
    lines = daily.read_bytes().splitlines(keepends=True)
    daily.write_bytes(b"".join(lines[:-1]))
    rehash_run(run_root)
    verified = load_run(project, older)
    with pytest.raises(AutoQuantValidationError):
        factor_explorer.factor_run_evidence(verified)

    (snapshot,) = build_studio_snapshot(root)["projects"]
    assert snapshot["factorExplorer"]["run"]["id"] == latest
    page = older_history_page(root)
    (row,) = page["rows"]
    assert (row["id"], row["status"]) == (older, "succeeded")
    assert not row.get("points")
    assert row.get("validationSpread") is None
    for diagnostics in (snapshot["diagnostics"], page["diagnostics"]):
        assert f"factor-card:{older}" not in [d["category"] for d in diagnostics]


def test_unexpected_historical_reader_error_is_local_to_its_row(desk, monkeypatch):
    root, project, older, latest = desk
    # Base rows, as for older history not already enriched in the snapshot.
    snapshot = {
        "diagnostics": [],
        "projects": [
            {
                "diagnostics": [],
                "sessions": [],
                "runs": [
                    {"history": history_row(load_run(project, rid))}
                    for rid in (older, latest)
                ],
            }
        ],
    }
    original = factor_explorer.factor_run_evidence

    def odd_reader(run, *args, **kwargs):
        if run.result["id"] == latest:
            raise RuntimeError("legacy evidence is unreadable")
        return original(run, *args, **kwargs)

    monkeypatch.setattr(factor_explorer, "factor_run_evidence", odd_reader)
    handler = Mock(path="/api/v1/runs")
    serve_history(handler, "/api/v1/runs", root, None, lambda: snapshot, False)
    status, page = handler._json.call_args.args
    assert status == 200
    odd, healthy = page["rows"]
    assert (odd["id"], odd["status"]) == (latest, "succeeded")
    assert not odd.get("points") and "curveKind" not in odd
    assert healthy["id"] == older
    assert healthy["curveKind"] == "long-short-growth" and healthy["points"]
