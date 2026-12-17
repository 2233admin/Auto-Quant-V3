from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import unittest
from pathlib import Path

import jsonschema
import numpy as np
import pandas as pd

import autoquant.factor.analogs as analogs
from autoquant.cli.cli import main
from autoquant.factor.factor_runtime import build_factor_panel, evaluate_factor
from autoquant.core.workspace import AutoQuantValidationError


ROOT = Path(__file__).resolve().parents[1]
CANDIDATE = ROOT / "examples" / "similar_pattern_analogs" / "candidate.py"


def random_walk(bars: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return 100 * np.exp(np.cumsum(rng.normal(0.0, 0.01, bars)))


def planted(
    bars: int, window: int, starts: list[int], noise: float, seed: int
) -> np.ndarray:
    rng = np.random.default_rng(seed)
    steps = rng.normal(0.0, 0.01, bars)
    motif = rng.normal(0.0, 0.01, window - 1)
    for start in starts:
        scale = rng.uniform(0.5, 2.0)
        steps[start + 1 : start + window] = scale * (
            motif + rng.normal(0.0, noise * 0.01, window - 1)
        )
    return 100 * np.exp(np.cumsum(steps))


def load_candidate(variant: str):
    spec = importlib.util.spec_from_file_location(
        f"analog_candidate_{variant}", CANDIDATE
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.VARIANT = variant
    return module


class AnalogSearchTests(unittest.TestCase):
    def test_search_is_deterministic(self) -> None:
        close = random_walk(3000, seed=1)
        first = analogs.search_analogs(close, 2500, 2531, k=8, forward_bars=12)
        second = analogs.search_analogs(close.copy(), 2500, 2531, k=8, forward_bars=12)
        self.assertEqual(
            json.dumps(first, sort_keys=True), json.dumps(second, sort_keys=True)
        )

    def test_no_match_uses_a_bar_at_or_after_selection_start(self) -> None:
        rng = np.random.default_rng(7)
        close = random_walk(4000, seed=2)
        for _ in range(120):
            window = int(rng.integers(3, 80))
            start = int(rng.integers(window, len(close) - window))
            end = start + window - 1
            k = int(rng.integers(1, 20))
            horizon = int(rng.integers(1, 120))
            distance = str(rng.choice(sorted(analogs.ROW_DISTANCES)))
            result = analogs.search_analogs(
                close, start, end, k=k, forward_bars=horizon, distance=distance
            )
            ends = [item["endIndex"] for item in result["matches"]]
            excluded = 0
            for item in result["matches"]:
                self.assertLess(item["endIndex"], start)
                self.assertEqual(item["endIndex"] - item["startIndex"] + 1, window)
                if item["forward"]["status"] == "included":
                    self.assertLess(item["endIndex"] + horizon, start)
                    self.assertEqual(len(item["forward"]["path"]), horizon + 1)
                    self.assertEqual(item["forward"]["path"][0], 1.0)
                else:
                    self.assertGreaterEqual(item["endIndex"] + horizon, start)
                    excluded += 1
            for left in range(len(ends)):
                for right in range(left + 1, len(ends)):
                    self.assertGreaterEqual(abs(ends[left] - ends[right]), window)
            distances = [item["distance"] for item in result["matches"]]
            self.assertEqual(distances, sorted(distances))
            self.assertEqual(result["forward"]["excludedReachesSelection"], excluded)
            future = close.copy()
            future[end + 1 :] = rng.uniform(1, 1000, len(close) - end - 1)
            future[start : end + 1] = close[start : end + 1]
            replayed = analogs.search_analogs(
                future, start, end, k=k, forward_bars=horizon, distance=distance
            )
            self.assertEqual(replayed, result)

    def test_planted_repeats_rank_first(self) -> None:
        window, starts = 32, [400, 1300, 2100, 2900, 3800]
        close = planted(4000, window, starts, noise=0.05, seed=3)
        for distance in sorted(analogs.ROW_DISTANCES):
            result = analogs.search_analogs(
                close,
                starts[-1],
                starts[-1] + window - 1,
                k=4,
                forward_bars=5,
                distance=distance,
            )
            found = sorted(item["endIndex"] for item in result["matches"])
            self.assertEqual(
                found, [start + window - 1 for start in starts[:-1]], distance
            )

    def test_ties_break_by_earlier_end_bar(self) -> None:
        period = 20
        close = 100 + np.tile(
            np.sin(np.linspace(0, 2 * np.pi, period, endpoint=False)), 30
        )
        result = analogs.search_analogs(close, 500, 519, k=3, forward_bars=1)
        self.assertEqual([item["endIndex"] for item in result["matches"]], [19, 39, 59])

    def test_forward_summary_band_and_hit_rate(self) -> None:
        matches = [
            {"forward": {"status": "included", "path": [1.0, 1.1, 1.2]}},
            {"forward": {"status": "included", "path": [1.0, 0.9, 0.8]}},
            {"forward": {"status": "included", "path": [1.0, 1.0, 1.4]}},
            {"forward": {"status": "excluded-reaches-selection", "path": None}},
        ]
        summary = analogs.forward_summary(matches, 2)
        self.assertEqual(summary["includedMatches"], 3)
        self.assertEqual(summary["excludedReachesSelection"], 1)
        self.assertEqual(summary["median"], [1.0, 1.0, 1.2])
        self.assertAlmostEqual(summary["q25"][2], 1.0)
        self.assertAlmostEqual(summary["q75"][2], 1.3)
        self.assertAlmostEqual(summary["hitRate"], 2 / 3)

    def test_refuses_invalid_requests(self) -> None:
        close = random_walk(500, seed=4)
        flat = close.copy()
        flat[300:320] = 50.0
        cases = [
            (flat, 300, 319, {}, "analogs.flat-selection"),
            (close, 300, 301, {}, "analogs.window"),
            (close, 300, 320, {"k": 0}, "analogs.k"),
            (close, 300, 320, {"forward_bars": 0}, "analogs.forwardBars"),
            (close, 300, 320, {"distance": "dtw"}, "analogs.distance"),
            (close, 490, 520, {}, "analogs.selection"),
        ]
        for series, start, end, options, code in cases:
            with self.assertRaises(AutoQuantValidationError) as caught:
                analogs.search_analogs(series, start, end, **options)
            self.assertEqual(caught.exception.issues[0].code, code)

    def test_cli_returns_matches_and_forward_summary(self) -> None:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = main(
                [
                    "analogs",
                    str(ROOT),
                    "--project",
                    "sample-research-desk",
                    "--asset",
                    "ALPHA",
                    "--start",
                    "2025-03-03",
                    "--end",
                    "2025-03-28",
                    "--k",
                    "3",
                    "--forward-bars",
                    "5",
                    "--json",
                ]
            )
        self.assertEqual(code, 0)
        envelope = json.loads(output.getvalue())
        self.assertTrue(envelope["ok"])
        data = envelope["data"]
        self.assertEqual(data["kind"], analogs.ANALOG_SEARCH_KIND)
        self.assertEqual(data["asset"], "ALPHA")
        self.assertEqual(len(data["matches"]), 3)
        start = data["selection"]["startTime"]
        for item in data["matches"]:
            self.assertLess(item["endTime"], start)
        self.assertEqual(len(data["forward"]["median"]), 6)
        self.assertEqual(data["authority"]["trading"], "none")
        jsonschema.validate(data, analogs.ANALOG_SEARCH_JSON_SCHEMA)
        # A search whose every match reaches the selection has null summaries.
        empty = dict(data, matches=[], forward=analogs.forward_summary([], 5))
        jsonschema.validate(empty, analogs.ANALOG_SEARCH_JSON_SCHEMA)
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(main(["schema", "analog-search", "--json"]), 0)
        schema = json.loads(output.getvalue())["data"]["schema"]
        self.assertEqual(
            schema, json.loads(json.dumps(analogs.ANALOG_SEARCH_JSON_SCHEMA))
        )

    def test_studio_route_serves_the_cli_payload(self) -> None:
        import threading
        from urllib.parse import urlencode
        from urllib.request import urlopen

        from autoquant.studio.studio import create_studio_server

        run = "run-20260802T024637192531Z-c704a397cdb5"
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = main(
                [
                    "analogs",
                    str(ROOT),
                    "--project",
                    "sample-research-desk",
                    "--run",
                    run,
                    "--asset",
                    "BRAVO",
                    "--start",
                    "2025-03-03",
                    "--end",
                    "2025-03-28",
                    "--k",
                    "4",
                    "--forward-bars",
                    "7",
                    "--distance",
                    "lorentzian",
                    "--json",
                ]
            )
        self.assertEqual(code, 0)
        cli = json.loads(output.getvalue())["data"]
        server = create_studio_server(ROOT, port=0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            query = urlencode(
                {
                    "project": "sample-research-desk",
                    "id": run,
                    "asset": "BRAVO",
                    "start": "2025-03-03",
                    "end": "2025-03-28",
                    "k": 4,
                    "forwardBars": 7,
                    "distance": "lorentzian",
                }
            )
            url = f"http://127.0.0.1:{server.server_port}/api/v1/run-analogs?{query}"
            with urlopen(url, timeout=60) as response:
                self.assertEqual(json.loads(response.read()), cli)
        finally:
            server.shutdown()
            server.server_close()
        self.assertEqual(cli["source"]["kind"], "run")
        self.assertEqual(cli["parameters"]["distance"], "lorentzian")
        self.assertEqual([item["rank"] for item in cli["matches"]], [1, 2, 3, 4])


class AnalogFactorCandidateTests(unittest.TestCase):
    def panel(self) -> pd.DataFrame:
        close = random_walk(1500, seed=5)
        frame = pd.DataFrame(
            {
                "timestamp": pd.date_range(
                    "2024-01-01", periods=len(close), freq="h", tz="UTC"
                ),
                "open": close,
                "high": close * 1.001,
                "low": close * 0.999,
                "close": close,
                "volume": 1.0,
            }
        )
        return build_factor_panel({"BTC": frame})

    def test_analog_and_placebo_pass_prefix_audit(self) -> None:
        panel = self.panel()
        for variant in ("analog", "shuffled-history-placebo"):
            module = load_candidate(variant)
            evaluation = evaluate_factor(module, panel)
            self.assertEqual(len(evaluation.causality_cuts), 3)
            self.assertEqual(len(evaluation.components.values.columns), 4)
            self.assertGreater(int(evaluation.values.notna().sum()), 1000)

    def test_factor_uses_only_completed_labels(self) -> None:
        module = load_candidate("analog")
        close = random_walk(900, seed=6)
        full = module.analog_arrays(close)
        changed = close.copy()
        changed[700:] = changed[700:] * np.linspace(1.0, 3.0, 200)
        prefix = module.analog_arrays(changed)
        for name in full:
            np.testing.assert_array_equal(full[name][:700], prefix[name][:700])

    def test_banded_engine_matches_brute_force_search(self) -> None:
        module = load_candidate("analog")
        module.LOOKBACK_BARS = 200
        close = random_walk(700, seed=8)
        fast = module.analog_arrays(close)["analog_forecast_mean"]
        window, gap, stride = module.WINDOW_BARS, 24, module.CANDIDATE_STRIDE
        z, usable = module._znormalize(close, window)
        labels = np.full(len(close), np.nan)
        labels[:-24] = np.log(close[24:]) - np.log(close[:-24])
        by_window = labels[window - 1 :]
        for query in range(len(z)):
            pool = [
                c
                for c in range(0, len(z), stride)
                if query - gap - module.LOOKBACK_BARS + 1 <= c <= query - gap
                and usable[c]
            ]
            picks: list[int] = []
            for _score, c in sorted((-(z[query] @ z[c]), c) for c in pool):
                if all(abs(c - other) >= window for other in picks):
                    picks.append(c)
                if len(picks) == module.NEIGHBOURS:
                    break
            expected = (
                np.mean(by_window[picks])
                if len(picks) >= module.MIN_MATCHES
                else np.nan
            )
            actual = fast[query + window - 1]
            if np.isnan(expected):
                self.assertTrue(np.isnan(actual), query)
            else:
                self.assertAlmostEqual(actual, expected, places=12, msg=str(query))

    def test_placebo_labels_come_from_earlier_bars(self) -> None:
        module = load_candidate("shuffled-history-placebo")
        ends = np.arange(50_000)
        sigma = module._placebo_index(ends)
        self.assertTrue(np.all(sigma >= 0))
        self.assertTrue(np.all(sigma <= ends))
        self.assertGreater(len(np.unique(sigma[-1000:])), 900)


if __name__ == "__main__":
    unittest.main()
