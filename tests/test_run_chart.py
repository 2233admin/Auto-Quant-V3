"""Run price chart projection: one Core payload for CLI, Studio and Agent."""

from __future__ import annotations

import csv
import io
import json
import shutil
import tempfile
import threading
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock
from urllib.request import urlopen

from autoquant.cli.cli import main
from autoquant.evidence.run_chart import (
    base_bars_key,
    build_run_chart,
    build_run_chart_pair,
)
from autoquant.evidence.run_compare import compare_protocols, protocol_of
from autoquant.core.runs import load_run
from autoquant.studio.studio import create_studio_server
from autoquant.core.workspace import AutoQuantValidationError, load_project

SAMPLE = Path(__file__).resolve().parents[1] / "projects" / "sample-research-desk"
PORTFOLIO = "run-20260731T162132298210Z-e541f48086ba"
PORTFOLIO_TWIN = "run-20260731T172357866325Z-4f640b413ddf"
FACTOR = "run-20260801T145000180368Z-1fd810b3fe0e"


def _rows(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


class RunChartTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls._tmp.name) / "sample-research-desk"
        shutil.copytree(SAMPLE, cls.root, ignore=shutil.ignore_patterns("__pycache__"))
        cls.project = load_project(cls.root)

    @classmethod
    def tearDownClass(cls) -> None:
        cls._tmp.cleanup()

    def test_bars_are_the_frozen_dataset_values_exactly(self) -> None:
        chart = build_run_chart(self.project, PORTFOLIO, asset="CHARLIE")
        rows = _rows(self.root / "data" / "ohlcv" / "CHARLIE.csv")
        self.assertEqual(chart["window"]["totalBars"], len(rows))
        self.assertEqual(chart["dataset"]["path"], "ohlcv/CHARLIE.csv")
        self.assertEqual(chart["dataset"]["timeBasis"], "date")
        for column in ("open", "high", "low", "close", "volume"):
            self.assertEqual(chart["bars"][column], [float(r[column]) for r in rows])

    def test_portfolio_layers_match_published_artifacts(self) -> None:
        chart = build_run_chart(self.project, PORTFOLIO, asset="ALPHA")
        self.assertEqual(chart["lane"], "Portfolio")
        artifacts = self.root / "runs" / PORTFOLIO / "artifacts"
        decisions = [
            r
            for r in _rows(artifacts / "portfolio-decisions.csv")
            if r["asset"] == "ALPHA"
        ]
        index = {t: i for i, t in enumerate(chart["bars"]["time"])}
        by_day = {r["timestamp"]: r for r in decisions}
        for day, row in by_day.items():
            position = index[_ms(day)]
            self.assertEqual(
                chart["signal"]["state"][position], int(row["signal_state"])
            )
            self.assertEqual(
                chart["signal"]["executedWeight"][position],
                float(row["executed_weight"]),
            )
        episodes = [
            r
            for r in _rows(artifacts / "position-episodes.csv")
            if r["asset"] == "ALPHA"
        ]
        expected = sum(r["left_censored"] != "True" for r in episodes) + sum(
            bool(r["exit_timestamp"]) for r in episodes
        )
        self.assertEqual(len(chart["markers"]["items"]), expected)
        self.assertTrue(
            all(m["kind"] in {"entry", "exit"} for m in chart["markers"]["items"])
        )
        # Equity compounds the published net return exactly as the Portfolio
        # explorer's netGrowth does.
        growth, expected_path = 1.0, []
        for row in _rows(artifacts / "daily-portfolio.csv"):
            growth *= 1.0 + float(row["net_return"])
            expected_path.append((_ms(row["timestamp"]), growth))
        self.assertEqual(
            list(zip(chart["equity"]["time"], chart["equity"]["value"])), expected_path
        )

    def test_factor_run_reports_unpublished_layers_without_filling_them(self) -> None:
        chart = build_run_chart(self.project, FACTOR)
        self.assertEqual(chart["lane"], "Factor")
        for layer in ("signal", "markers", "equity"):
            self.assertEqual(chart[layer]["status"], "not-published")
            self.assertTrue(chart[layer]["reason"])
        self.assertIsNone(chart["signal"]["factor"])
        components = json.loads(
            (
                self.root / "runs" / FACTOR / "artifacts" / "factor-components.json"
            ).read_text(encoding="utf-8")
        )
        self.assertEqual(
            [c["id"] for c in chart["components"]["declared"]],
            [c["id"] for c in components["evidence"]["components"]],
        )

    def test_factor_run_draws_published_validation_factor_values(self) -> None:
        import autoquant.evidence.run_chart as run_chart

        original = run_chart._artifact
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "factor-validation-pairs.json"
            rows = [
                {
                    "timestamp": "2024-12-20",
                    "asset": "ALPHA",
                    "factor": 1.0,
                    "outcome": 0.01,
                },
                {
                    "timestamp": "2024-12-23",
                    "asset": "ALPHA",
                    "factor": -1.0,
                    "outcome": 0.0,
                },
                {
                    "timestamp": "2024-12-23",
                    "asset": "BRAVO",
                    "factor": 0.0,
                    "outcome": 0.0,
                },
            ]
            path.write_text(
                json.dumps(
                    {
                        "schemaVersion": 1,
                        "split": "validation",
                        "horizon": 1,
                        "rows": rows,
                    }
                ),
                encoding="utf-8",
            )
            item = {
                "kind": "factor-validation-pairs",
                "path": "artifacts/factor-validation-pairs.json",
                "sha256": "0" * 64,
                "file": path,
            }

            def artifact(run, kind):
                return (
                    item if kind == "factor-validation-pairs" else original(run, kind)
                )

            with mock.patch(
                "autoquant.evidence.run_chart._artifact", side_effect=artifact
            ):
                chart = build_run_chart(self.project, FACTOR, asset="ALPHA")
        signal = chart["signal"]
        self.assertEqual(signal["status"], "published")
        self.assertEqual(signal["stateBasis"], "factor-direction")
        published = {
            t: v
            for t, v in zip(chart["bars"]["time"], signal["factor"])
            if v is not None
        }
        self.assertEqual(published, {_ms("2024-12-20"): 1.0, _ms("2024-12-23"): -1.0})
        self.assertEqual([s for s in signal["state"] if s is not None], [1, -1])

    def test_hidden_test_audit_withholds_test_split_evidence(self) -> None:
        with mock.patch(
            "autoquant.evidence.run_chart.test_audit_visible", return_value=False
        ):
            chart = build_run_chart(self.project, PORTFOLIO, asset="ALPHA")
        self.assertFalse(chart["testVisible"])
        self.assertNotIn("test", [s["name"] for s in chart["splits"]])
        start = build_run_chart(self.project, PORTFOLIO)["splits"][2]["start"]
        late = [i for i, t in enumerate(chart["bars"]["time"]) if t >= start]
        self.assertTrue(late)
        self.assertTrue(all(chart["signal"]["state"][i] is None for i in late))
        self.assertTrue(all(t < start for t in chart["equity"]["time"]))
        self.assertTrue(all(m["split"] != "test" for m in chart["markers"]["items"]))

    def test_changed_dataset_is_refused(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "sample-research-desk"
            shutil.copytree(self.root, root)
            path = root / "data" / "ohlcv" / "ALPHA.csv"
            path.write_text(path.read_text(encoding="utf-8") + "\n", encoding="utf-8")
            with self.assertRaises(AutoQuantValidationError) as raised:
                build_run_chart(load_project(root), PORTFOLIO, asset="ALPHA")
            self.assertEqual(
                raised.exception.issues[0].code, "run-chart.dataset-changed"
            )

    def test_window_keeps_latest_bars_and_rejects_unknown_asset(self) -> None:
        chart = build_run_chart(self.project, PORTFOLIO, max_bars=100)
        self.assertEqual(chart["window"]["returnedBars"], 100)
        self.assertTrue(chart["window"]["truncated"])
        self.assertEqual(len(chart["signal"]["state"]), 100)
        with self.assertRaises(AutoQuantValidationError):
            build_run_chart(self.project, PORTFOLIO, asset="ZULU")

    def test_pair_uses_same_authority_compare_and_lists_differences(self) -> None:
        refused = build_run_chart_pair(self.project, PORTFOLIO, self.project, FACTOR)
        expected = compare_protocols(
            protocol_of(load_run(self.project, PORTFOLIO)),
            protocol_of(load_run(self.project, FACTOR)),
        )
        self.assertEqual(refused["status"], "not-comparable")
        self.assertEqual(refused["differences"], expected["differences"])
        self.assertNotIn("bars", refused["a"])
        same = build_run_chart_pair(self.project, PORTFOLIO, self.project, PORTFOLIO)
        self.assertEqual(same["differences"][0]["reason"], "same-run")
        paired = build_run_chart_pair(
            self.project, PORTFOLIO, self.project, PORTFOLIO_TWIN, asset="DELTA"
        )
        self.assertEqual(paired["status"], "comparable")
        self.assertEqual(paired["a"]["asset"], paired["b"]["asset"])
        self.assertEqual(paired["a"]["bars"], paired["b"]["bars"])

    def test_cli_and_studio_emit_the_same_payload(self) -> None:
        direct = json.loads(
            json.dumps(build_run_chart(self.project, PORTFOLIO, asset="ECHO"))
        )
        out = io.StringIO()
        with redirect_stdout(out):
            code = main(
                [
                    "run",
                    "chart",
                    str(self.root),
                    "--run",
                    PORTFOLIO,
                    "--asset",
                    "ECHO",
                    "--json",
                ]
            )
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out.getvalue())["data"], direct)
        server = create_studio_server(self.root, port=0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base = f"http://127.0.0.1:{server.server_port}"
            url = f"{base}/api/v1/run-chart?project=sample-research-desk&id={PORTFOLIO}&asset=ECHO"
            with urlopen(url, timeout=30) as response:
                self.assertEqual(json.loads(response.read()), direct)
            url = f"{base}/api/v1/run-chart?project=sample-research-desk&id={PORTFOLIO}&b={FACTOR}"
            with urlopen(url, timeout=30) as response:
                self.assertEqual(
                    json.loads(response.read())["status"], "not-comparable"
                )
        finally:
            server.shutdown()
            server.server_close()


def _ms(day: str) -> int:
    from datetime import datetime, timezone

    return int(
        datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp() * 1000
    )


class BaseBarsKeyTests(unittest.TestCase):
    def test_study_owned_multi_interval_dataset_resolves_base_interval(self) -> None:
        keys = [
            "studies/s1/ohlcv/snapshot.json",
            "studies/s1/ohlcv/1h/BTC.csv",
            "studies/s1/ohlcv/4h/BTC.csv",
        ]
        self.assertEqual(
            base_bars_key(keys, "BTC", "1h"), "studies/s1/ohlcv/1h/BTC.csv"
        )

    def test_project_root_dataset_still_resolves(self) -> None:
        keys = ["ohlcv/snapshot.json", "ohlcv/1h/BTC.csv", "ohlcv/4h/BTC.csv"]
        self.assertEqual(base_bars_key(keys, "BTC", "4h"), "ohlcv/4h/BTC.csv")
        self.assertEqual(base_bars_key(["ohlcv/BTC.csv"], "BTC", None), "ohlcv/BTC.csv")

    def test_ambiguous_without_base_interval_is_unresolved(self) -> None:
        keys = ["studies/s1/ohlcv/1h/BTC.csv", "studies/s1/ohlcv/4h/BTC.csv"]
        self.assertIsNone(base_bars_key(keys, "BTC", None))


if __name__ == "__main__":
    unittest.main()
