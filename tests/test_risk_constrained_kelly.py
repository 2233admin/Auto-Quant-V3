from __future__ import annotations

import json
import math
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

import numpy as np

from autoquant.risk_constrained_kelly import (
    LIMITATIONS,
    read_scenarios,
    risk_budget,
    solve_report,
    solve_risk_constrained_kelly,
)
from autoquant.workspace import AutoQuantValidationError, initialize_workspace

PROJECT_DIR = Path(__file__).resolve().parents[1]
LIMIT_CODES = [item["code"] for item in LIMITATIONS]


def run_cli(*arguments: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "autoquant", *arguments],
        cwd=PROJECT_DIR,
        capture_output=True,
        check=False,
        text=True,
    )


def table_one_like(seed: int = 0) -> np.ndarray:
    """19 risky assets, 100 equally likely scenarios, one common factor."""

    rng = np.random.default_rng(seed)
    n, k = 19, 100
    mu = rng.uniform(0.0, 0.04, n)
    loading = rng.uniform(0.5, 1.5, n)
    factor = rng.normal(0.0, 0.12, (k, 1))
    noise = rng.normal(0.0, 0.08, (k, n))
    drift = mu - 0.5 * (loading**2 * 0.12**2 + 0.08**2)
    return np.exp(drift + loading * factor + noise) - 1.0


class RiskBudgetTests(unittest.TestCase):
    def test_caller_numbers_for_alpha_point_eight_beta_five_percent(self) -> None:
        payload = risk_budget(0.8, 0.05, [0.10, 0.15, 0.20, 0.30, 0.50])
        self.assertAlmostEqual(payload["budget"]["lambda"], 13.425, places=3)
        bounds = [round(row["probabilityBound"] * 100, 3) for row in payload["bounds"]]
        self.assertEqual(bounds, [24.305, 11.283, 5.0, 0.833, 0.009])
        # At the budget's own loss the bound equals beta exactly.
        self.assertAlmostEqual(
            payload["bounds"][2]["probabilityBound"], 0.05, places=12
        )
        self.assertEqual(payload["tradingAuthority"], "none")
        self.assertFalse(payload["trialCounted"])
        self.assertEqual(payload["lossDefinition"], "1 - min_t W_t / W_0")
        self.assertEqual(
            [item["code"] for item in payload["limitations"]],
            ["loss-is-from-initial-wealth", "iid-assumption", "optimal-is-not-correct"],
        )

    def test_paper_lambda_for_thirty_percent_loss_at_ten_percent(self) -> None:
        payload = risk_budget(0.7, 0.1, [0.3])
        self.assertAlmostEqual(payload["budget"]["lambda"], 6.456, places=3)

    def test_out_of_range_inputs_are_refused(self) -> None:
        for alpha, beta, losses in (
            (0.0, 0.05, None),
            (1.0, 0.05, None),
            (0.8, 0.0, None),
            (0.8, 1.0, None),
            (0.8, -0.1, None),
            (float("nan"), 0.05, None),
            (True, 0.05, None),
            (0.8, 0.05, [0.0]),
            (0.8, 0.05, [1.0]),
            (0.8, 0.05, []),
        ):
            with self.subTest(alpha=alpha, beta=beta, losses=losses):
                with self.assertRaises(AutoQuantValidationError):
                    risk_budget(alpha, beta, losses)


class RiskConstrainedKellySolverTests(unittest.TestCase):
    def test_binary_bet_matches_closed_form_kelly_and_scalar_rck_root(self) -> None:
        # Even-money bet won with probability 0.6: Kelly fraction p - q = 0.2.
        solution = solve_risk_constrained_kelly(
            ["bet"], [[1.0], [-1.0]], [0.6, 0.4], alpha=0.7, beta=0.1
        )
        self.assertAlmostEqual(solution["kelly"]["weights"]["bet"], 0.2, places=6)
        lam = solution["lambda"]
        low, high = 0.0, 0.2
        for _ in range(200):
            middle = (low + high) / 2
            value = 0.6 * (1 + middle) ** -lam + 0.4 * (1 - middle) ** -lam
            low, high = (middle, high) if value <= 1 else (low, middle)
        self.assertEqual(solution["status"], "constraint-active")
        self.assertAlmostEqual(
            solution["riskConstrainedKelly"]["weights"]["bet"], low, places=7
        )
        self.assertLessEqual(
            solution["riskConstrainedKelly"]["riskConstraintValue"], 1.0 + 1e-9
        )
        self.assertAlmostEqual(
            sum(solution["riskConstrainedKelly"]["weights"].values()), 1.0, places=12
        )

    def test_loose_budget_leaves_kelly_unchanged(self) -> None:
        solution = solve_risk_constrained_kelly(
            ["bet"], [[1.0], [-1.0]], [0.6, 0.4], alpha=0.01, beta=0.99
        )
        self.assertEqual(solution["status"], "constraint-inactive")
        self.assertEqual(
            solution["kelly"]["weights"], solution["riskConstrainedKelly"]["weights"]
        )

    def test_losing_asset_keeps_everything_in_cash(self) -> None:
        solution = solve_risk_constrained_kelly(
            ["bad"], [[0.1], [-0.2]], None, alpha=0.8, beta=0.05
        )
        self.assertAlmostEqual(solution["kelly"]["weights"]["cash"], 1.0, places=6)
        self.assertAlmostEqual(
            solution["riskConstrainedKelly"]["weights"]["cash"], 1.0, places=6
        )

    def test_small_edge_beside_a_losing_asset_is_not_forced_to_cash(self) -> None:
        # Every uniform mixture here loses money in expectation, but a small
        # Kelly-direction position is strictly feasible and grows.
        solution = solve_risk_constrained_kelly(
            ["edge", "loser"], [[0.1, -0.5], [-0.099, -0.5]], None, alpha=0.8, beta=0.05
        )
        self.assertAlmostEqual(solution["kelly"]["weights"]["edge"], 0.050505, places=5)
        rck = solution["riskConstrainedKelly"]
        self.assertEqual(solution["status"], "constraint-active")
        self.assertGreater(rck["weights"]["edge"], 0.0)
        self.assertGreater(rck["expectedLogGrowth"], 0.0)
        self.assertLessEqual(rck["riskConstraintValue"], 1.0 + 1e-9)

    def test_reserved_and_duplicate_asset_names_are_refused(self) -> None:
        for assets in (["cash"], ["Cash"], ["A", "A"], [""], ["probability"]):
            with self.subTest(assets=assets):
                with self.assertRaises(AutoQuantValidationError):
                    solve_report(
                        assets,
                        [[0.1] * len(assets)],
                        alpha=0.8,
                        beta=0.05,
                        paths=10,
                    )

    def test_cleanup_keeps_a_tiny_weight_that_keeps_a_scenario_alive(self) -> None:
        # The optimal cash weight is about 2e-11; dropping it would make the
        # loss scenario wipe out wealth.
        solution = solve_risk_constrained_kelly(
            ["bet"],
            [[1.0], [-1.0]],
            [0.99999999999, 0.00000000001],
            alpha=0.8,
            beta=0.05,
        )
        for key in ("kelly", "riskConstrainedKelly"):
            book = solution[key]
            self.assertIsNotNone(book["expectedLogGrowth"], key)
            self.assertTrue(math.isfinite(book["expectedLogGrowth"]), key)
            self.assertGreater(book["weights"]["cash"], 0.0, key)
        self.assertLessEqual(
            solution["riskConstrainedKelly"]["riskConstraintValue"], 1.0 + 1e-9
        )

    def test_overflowed_kelly_risk_is_null_and_json_is_strict(self) -> None:
        payload = solve_report(
            ["bet"],
            [[1.0], [-0.2]],
            [0.6, 0.4],
            alpha=0.9999,
            beta=0.05,
            paths=50,
        )
        self.assertIsNone(payload["kelly"]["riskConstraintValue"])
        text = json.dumps(payload, allow_nan=False)
        self.assertNotIn("Infinity", text)
        self.assertTrue(
            math.isfinite(payload["riskConstrainedKelly"]["riskConstraintValue"])
        )

    def test_zero_probability_scenarios_are_ignored(self) -> None:
        solution = solve_risk_constrained_kelly(
            ["bet"], [[1.0], [-1.0]], [1.0, 0.0], alpha=0.8, beta=0.05
        )
        rck = solution["riskConstrainedKelly"]
        self.assertEqual(solution["status"], "constraint-inactive")
        self.assertAlmostEqual(rck["weights"]["bet"], 1.0, places=6)
        self.assertAlmostEqual(rck["expectedLogGrowth"], math.log(2.0), places=6)
        self.assertTrue(math.isfinite(rck["riskConstraintValue"]))
        self.assertLess(rck["riskConstraintValue"], 1.0)

    def test_table_one_shape_rck_meets_budget_where_kelly_does_not(self) -> None:
        returns = table_one_like(seed=0)
        payload = solve_report(
            [f"a{i}" for i in range(returns.shape[1])],
            returns,
            alpha=0.7,
            beta=0.1,
            losses=[0.3],
            periods=100,
            paths=10_000,
            seed=0,
        )
        self.assertEqual(payload["status"], "constraint-active")
        kelly = payload["kelly"]
        rck = payload["riskConstrainedKelly"]
        kelly_hit = kelly["simulation"]["lossFrequency"][0]["frequency"]
        rck_hit = rck["simulation"]["lossFrequency"][0]["frequency"]
        self.assertGreater(kelly["riskConstraintValue"], 1.0)
        self.assertLessEqual(rck["riskConstraintValue"], 1.0 + 1e-9)
        self.assertGreater(kelly_hit, 0.10)
        self.assertLessEqual(rck_hit, 0.10)
        # Lower risk costs growth, as in the paper's Table 1.
        self.assertLess(rck["expectedLogGrowth"], kelly["expectedLogGrowth"])
        self.assertGreater(rck["expectedLogGrowth"], 0.0)
        self.assertEqual(payload["tradingAuthority"], "none")
        self.assertEqual([item["code"] for item in payload["limitations"]], LIMIT_CODES)

    def test_scenario_csv_validation(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            good = root / "good.csv"
            good.write_text(
                "A,B,probability\n0.1,-0.05,0.5\n-0.08,0.04,0.5\n", encoding="utf-8"
            )
            assets, returns, probabilities = read_scenarios(good)
            self.assertEqual(assets, ["A", "B"])
            self.assertEqual(returns.shape, (2, 2))
            self.assertEqual(list(probabilities), [0.5, 0.5])
            cash = root / "cash.csv"
            cash.write_text("A,cash\n0.1,0\n", encoding="utf-8")
            with self.assertRaises(AutoQuantValidationError):
                read_scenarios(cash)
            below = root / "below.csv"
            below.write_text("A\n-1.5\n", encoding="utf-8")
            assets, returns, probabilities = read_scenarios(below)
            with self.assertRaises(AutoQuantValidationError):
                solve_risk_constrained_kelly(
                    assets, returns, probabilities, alpha=0.8, beta=0.05
                )
            weights = root / "weights.csv"
            weights.write_text("A,probability\n0.1,0.7\n-0.1,0.7\n", encoding="utf-8")
            assets, returns, probabilities = read_scenarios(weights)
            with self.assertRaises(AutoQuantValidationError):
                solve_risk_constrained_kelly(
                    assets, returns, probabilities, alpha=0.8, beta=0.05
                )


class RiskConstrainedKellySurfaceTests(unittest.TestCase):
    def test_cli_budget_and_solve_envelopes(self) -> None:
        result = run_cli(
            "rck",
            "budget",
            "--alpha",
            "0.8",
            "--beta",
            "0.05",
            "--loss",
            "0.1",
            "--loss",
            "0.3",
            "--json",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        envelope = json.loads(result.stdout)
        self.assertTrue(envelope["ok"])
        self.assertEqual(envelope["command"], "rck.budget")
        self.assertEqual(envelope["data"], risk_budget(0.8, 0.05, [0.1, 0.3]))

        refused = run_cli("rck", "budget", "--alpha", "1.2", "--beta", "0.05", "--json")
        self.assertNotEqual(refused.returncode, 0)
        self.assertFalse(json.loads(refused.stdout)["ok"])

        with tempfile.TemporaryDirectory() as directory:
            scenarios = Path(directory) / "scenarios.csv"
            scenarios.write_text(
                "bet,probability\n1.0,0.6\n-1.0,0.4\n", encoding="utf-8"
            )
            result = run_cli(
                "rck",
                "solve",
                "--scenarios",
                str(scenarios),
                "--alpha",
                "0.7",
                "--beta",
                "0.1",
                "--paths",
                "200",
                "--json",
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            data = json.loads(result.stdout)["data"]
            self.assertEqual(data["kind"], "autoquant-rck-solution")
            self.assertAlmostEqual(data["kelly"]["weights"]["bet"], 0.2, places=6)
            self.assertEqual(data["tradingAuthority"], "none")
            human = run_cli(
                "rck",
                "solve",
                "--scenarios",
                str(scenarios),
                "--alpha",
                "0.7",
                "--beta",
                "0.1",
                "--paths",
                "200",
            )
            self.assertEqual(human.returncode, 0, human.stderr)
            self.assertIn("Trading authority: none", human.stdout)

    def test_studio_route_serves_the_core_budget(self) -> None:
        from autoquant.studio import create_studio_server

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "desk"
            initialize_workspace(root)
            server = create_studio_server(root, port=0)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = f"http://127.0.0.1:{server.server_port}/api/v1/rck-budget"
            try:
                with urlopen(
                    f"{base}?alpha=0.8&beta=0.05&loss=0.2", timeout=5
                ) as response:
                    payload = json.loads(response.read())
                self.assertEqual(payload, risk_budget(0.8, 0.05, [0.2]))
                self.assertTrue(
                    math.isclose(payload["bounds"][0]["probabilityBound"], 0.05)
                )
                with self.assertRaises(HTTPError) as refused:
                    urlopen(f"{base}?alpha=2&beta=0.05", timeout=5)
                self.assertEqual(refused.exception.code, 422)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
