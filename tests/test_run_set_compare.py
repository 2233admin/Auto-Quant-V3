from __future__ import annotations

from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import urlopen

from autoquant.evidence.run_compare import (
    FIELDS,
    compare_protocol_set,
    compare_protocols,
    compare_runs,
    protocol_of,
)
from autoquant.evidence.run_history import history_row
from autoquant.evidence.run_set_compare import KIND, run_set_comparison
from autoquant.core.runs import execute_study
from autoquant.core.studies import create_study
from autoquant.studio.studio import create_studio_server
from autoquant.studio.studio_compare import comparison_payload
from tests.study_helpers import make_project, study_definition
from tests.test_run_compare import example_run
from tests.test_run_history import snapshot

REPOSITORY = Path(__file__).resolve().parents[1]


def row(run_id, **metrics):
    run = example_run()
    run.result["id"] = run_id
    run.result["subject"]["sourceHash"] = "source-" + run_id
    run.result["metrics"].update(metrics)
    return history_row(run)


def strategy_row(run_id, sharpe, headline, direction="maximize"):
    run = example_run()
    run.result["id"] = run_id
    run.result["subject"]["kind"] = "strategy"
    run.result["objective"] = {
        "metric": "validation_net_sharpe",
        "direction": direction,
    }
    run.result["metrics"]["validation_net_sharpe"] = sharpe
    run.result["metrics"]["portfolio_mandate"] = {
        "implementationPolicy": {"costModel": "linear", "baseCostBps": 5}
    }
    run.result["metrics"]["portfolio"] = {"validation": {"net": headline}}
    return history_row(run)


def explorer(ic, role="visible-diagnostic", audit=None, test_spread=1.5):
    return {
        "protocol": {"testRole": role},
        "summary": {
            "validation": {
                "meanRankIc": ic,
                "rankIcir": ic * 2,
                "hacTStatistic": ic * 10,
                "hacNormalPValue": 0.5 - ic,
                "rankHitRate": 0.5 + ic,
                "observations": 80,
            },
            "testAudit": audit,
        },
        "quantilePath": {
            "cumulative": {
                "points": [
                    {"split": "validation", "spread": 1 + ic},
                    {"split": "test", "spread": test_spread},
                ]
            }
        },
    }


class ProtocolSetTests(unittest.TestCase):
    def test_two_run_set_repeats_the_two_run_reasons_exactly(self):
        a = protocol_of(example_run())
        for field in FIELDS:
            with self.subTest(field=field):
                b = {**deepcopy(a), field: "changed"}
                pair = compare_protocols(a, b)
                pair_set = compare_protocol_set([a, b])
                self.assertEqual(pair_set["status"], pair["status"])
                self.assertEqual(
                    pair_set["runDifferences"],
                    [{"run": 1, "differences": pair["differences"]}],
                )
                self.assertEqual(
                    pair_set["differences"],
                    [
                        {
                            "field": field,
                            "reason": pair["differences"][0]["reason"],
                            "values": [a[field], "changed"],
                            "runs": [1],
                        }
                    ],
                )

    def test_three_and_four_runs_with_one_authority_are_comparable(self):
        protocol = protocol_of(example_run())
        for count in (3, 4):
            with self.subTest(count=count):
                decision = compare_protocol_set([deepcopy(protocol)] * count)
                self.assertEqual(decision["status"], "comparable")
                self.assertEqual(decision["differences"], [])
                self.assertEqual(
                    decision["runDifferences"],
                    [{"run": i, "differences": []} for i in range(1, count)],
                )

    def test_mixed_authority_refuses_and_lists_exact_fields_per_run(self):
        a = protocol_of(example_run())
        b = deepcopy(a)
        c = {**deepcopy(a), "datasetHash": "other-bytes", "objective": "other"}
        d = {**deepcopy(a), "horizon": None}
        decision = compare_protocol_set([a, b, c, d])
        self.assertEqual(decision["status"], "not-comparable")
        self.assertEqual(
            [
                (item["run"], [(x["field"], x["reason"]) for x in item["differences"]])
                for item in decision["runDifferences"]
            ],
            [
                (1, []),
                (2, [("datasetHash", "different"), ("objective", "different")]),
                (3, [("horizon", "missing")]),
            ],
        )
        self.assertEqual(
            [(x["field"], x["reason"], x["runs"]) for x in decision["differences"]],
            [
                ("datasetHash", "different", [2]),
                ("horizon", "missing", [3]),
                ("objective", "different", [2]),
            ],
        )
        self.assertEqual(
            decision["differences"][0]["values"],
            ["bytes", "bytes", "other-bytes", "bytes"],
        )

    def test_missing_reference_authority_names_the_reference(self):
        a = {**protocol_of(example_run()), "splitWindows": None}
        decision = compare_protocol_set([a, deepcopy(a), protocol_of(example_run())])
        self.assertEqual(decision["status"], "not-comparable")
        self.assertEqual(decision["differences"][0]["field"], "splitWindows")
        self.assertEqual(decision["differences"][0]["reason"], "missing")
        # Runs 0 and 1 lack authority; run 2 differs from the reference value.
        self.assertEqual(decision["differences"][0]["runs"], [0, 1, 2])

    def test_one_and_five_runs_are_rejected(self):
        protocol = protocol_of(example_run())
        for count in (0, 1, 5):
            with self.subTest(count=count):
                with self.assertRaisesRegex(ValueError, "between 2 and 4 Runs"):
                    compare_protocol_set([protocol] * count)

    def test_repeated_run_is_refused_as_same_run(self):
        protocol = protocol_of(example_run())
        identities = [("p", "run-a"), ("p", "run-b"), ("p", "run-a")]
        decision = compare_protocol_set([protocol] * 3, identities)
        self.assertEqual(decision["status"], "not-comparable")
        self.assertEqual(
            decision["runDifferences"][1]["differences"],
            [{"field": "runId", "reason": "same-run", "a": "run-a", "b": "run-a"}],
        )
        self.assertEqual(decision["differences"][0]["runs"], [2])


class RunSetPayloadTests(unittest.TestCase):
    def test_metric_rows_declare_direction_and_display_only_marks(self):
        rows = [
            strategy_row(
                "a",
                0.5,
                {
                    "total_return": 0.1,
                    "maximum_drawdown": -0.2,
                    "annual_volatility": 0.1,
                },
            ),
            strategy_row(
                "b",
                0.9,
                {
                    "total_return": 0.3,
                    "maximum_drawdown": -0.05,
                    "annual_volatility": 0.3,
                },
            ),
            strategy_row(
                "c",
                0.9,
                {
                    "total_return": 0.2,
                    "maximum_drawdown": -0.1,
                    "annual_volatility": 0.2,
                },
            ),
        ]
        payload = run_set_comparison(rows)
        self.assertEqual(payload["kind"], KIND)
        self.assertEqual(payload["status"], "comparable")
        self.assertEqual(payload["markAuthority"], "display-only")
        metrics = {m["metric"]: m for m in payload["metrics"]}
        self.assertEqual(
            list(metrics),
            [
                "validation_net_sharpe",
                "netTotalReturn",
                "maxDrawdown",
                "annualVolatility",
            ],
        )
        objective = metrics["validation_net_sharpe"]
        self.assertEqual(objective["direction"], "higher")
        self.assertEqual((objective["best"], objective["worst"]), ([1, 2], [0]))
        self.assertTrue(objective["focal"])
        self.assertEqual(metrics["netTotalReturn"]["values"], [0.1, 0.3, 0.2])
        self.assertEqual(
            (metrics["maxDrawdown"]["best"], metrics["maxDrawdown"]["worst"]),
            ([1], [0]),
        )
        volatility = metrics["annualVolatility"]
        self.assertIsNone(volatility["direction"])
        self.assertEqual((volatility["best"], volatility["worst"]), ([], []))
        text = json.dumps(payload).lower()
        for word in ("winner", "score", 'rank"'):
            self.assertNotIn(word, text)

    def test_minimized_objective_marks_the_lowest_value_best(self):
        rows = [strategy_row(i, v, {}, "minimize") for i, v in (("a", 0.4), ("b", 0.1))]
        objective = run_set_comparison(rows)["metrics"][0]
        self.assertEqual(objective["direction"], "lower")
        self.assertEqual((objective["best"], objective["worst"]), ([1], [0]))

    def test_equal_or_single_values_are_not_marked(self):
        rows = [
            strategy_row(i, v, {}) for i, v in (("a", 0.4), ("b", 0.4), ("c", None))
        ]
        objective = run_set_comparison(rows)["metrics"][0]
        self.assertEqual(objective["values"], [0.4, 0.4, None])
        self.assertEqual((objective["best"], objective["worst"]), ([], []))

    def test_factor_rows_gate_test_audit_and_never_mark_it(self):
        rows = [row("a"), row("b"), row("c")]
        audits = {
            "a": {"meanRankIc": 0.3},
            "b": {"meanRankIc": 0.1},
            "c": {"meanRankIc": 0.2},
        }
        ics = {"a": 0.02, "b": 0.05, "c": 0.01}
        payload = run_set_comparison(
            rows, factor_loader=lambda r: explorer(ics[r["id"]], audit=audits[r["id"]])
        )
        self.assertEqual(len(payload["factors"]), 3)
        validation = [m for m in payload["metrics"] if m["scope"] == "validation"]
        audit = [m for m in payload["metrics"] if m["scope"] == "test-audit"]
        self.assertEqual(len(validation), 6)
        ic = validation[0]
        self.assertEqual(
            (ic["metric"], ic["best"], ic["worst"], ic["focal"]),
            ("meanRankIc", [1], [2], True),
        )
        # A two-sided p-value would mark a strongly negative IC "best".
        p_value = next(m for m in validation if m["metric"] == "hacNormalPValue")
        self.assertEqual((p_value["direction"], p_value["best"]), (None, []))
        observations = next(m for m in validation if m["metric"] == "observations")
        self.assertEqual((observations["direction"], observations["best"]), (None, []))
        self.assertEqual(audit[0]["values"], [0.3, 0.1, 0.2])
        self.assertTrue(all(m["best"] == [] and m["worst"] == [] for m in audit))

    def test_one_hidden_audit_hides_every_test_row_and_point(self):
        rows = [row("a"), row("b"), row("c")]
        payload = run_set_comparison(
            rows,
            factor_loader=lambda r: explorer(
                0.02,
                role="hidden" if r["id"] == "c" else "visible-diagnostic",
                audit={"meanRankIc": 987654.321}
                if r["id"] == "c"
                else {"meanRankIc": 0.1},
                test_spread=987654.321 if r["id"] == "c" else 1.5,
            ),
        )
        self.assertFalse(any(m["scope"] == "test-audit" for m in payload["metrics"]))
        self.assertNotIn("987654.321", json.dumps(payload))
        self.assertEqual(
            [p["split"] for p in payload["factors"][2]["points"]], ["validation"]
        )

    def test_refusal_publishes_reasons_without_metrics_or_factor_reads(self):
        rows = [row("a"), row("b"), row("c")]
        rows[2]["protocol"]["datasetHash"] = "other-bytes"

        def never(_):
            raise AssertionError("refused comparisons never read Factor diagnostics")

        payload = run_set_comparison(rows, factor_loader=never)
        self.assertEqual(payload["status"], "not-comparable")
        self.assertEqual(payload["metrics"], [])
        self.assertNotIn("factors", payload)
        self.assertEqual(
            payload["runDifferences"][1]["differences"][0]["field"], "datasetHash"
        )

    def test_trial_families_group_runs_and_list_unresolved_runs(self):
        rows = [row("a"), row("b"), row("c")]
        states = {
            "a": {
                "id": "tf-1",
                "deskTrialCount": 7,
                "memberProjects": ["p", "q"],
                "trialCountAssumption": "x",
            },
            "b": {
                "id": "tf-1",
                "deskTrialCount": 7,
                "memberProjects": ["p", "q"],
                "trialCountAssumption": "x",
            },
            "c": None,
        }
        payload = run_set_comparison(rows, family_of=lambda r: states[r["id"]])
        self.assertEqual(
            payload["trialFamilies"],
            {
                "families": [
                    {
                        "id": "tf-1",
                        "deskTrialCount": 7,
                        "memberProjects": ["p", "q"],
                        "countAssumption": "x",
                        "runs": [0, 1],
                    }
                ],
                "unresolvedRuns": [2],
            },
        )


class BackwardCompatibilityTests(unittest.TestCase):
    def test_two_run_python_api_is_unchanged(self):
        a = example_run()
        b = deepcopy(a)
        b.result["dataset"]["hash"] = "other"
        self.assertEqual(
            compare_runs(a, b),
            {
                "status": "not-comparable",
                "differences": [
                    {
                        "field": "datasetHash",
                        "reason": "different",
                        "a": "bytes",
                        "b": "other",
                    }
                ],
            },
        )

    def test_two_run_endpoint_payload_keeps_its_exact_shape(self):
        a = history_row(example_run())
        b = deepcopy(a)
        b["id"] = "run-b"
        b["protocol"]["datasetId"] = "other-data"
        a["declaredProtocol"] = {"judge.quantiles": 5}
        b["declaredProtocol"] = {"judge.quantiles": 10}
        payload = comparison_payload(
            snapshot([a, b]),
            {"project": ["p"], "a": [a["id"]], "b": [b["id"]]},
            ".",
            None,
        )
        self.assertEqual(
            set(payload),
            {"kind", "status", "differences", "protocolDifferences", "a", "b"},
        )
        self.assertEqual(
            payload["protocolDifferences"],
            [{"path": "judge.quantiles", "a": 5, "b": 10}],
        )
        c = deepcopy(b)
        c["id"] = "run-c"
        c["declaredProtocol"] = None
        self.assertEqual(
            run_set_comparison([a, b, c])["protocolDifferences"],
            [payload["protocolDifferences"], None],
        )
        self.assertEqual(payload["kind"], "autoquant-run-comparison")
        self.assertEqual(
            payload["differences"],
            [
                {
                    "field": "datasetId",
                    "reason": "different",
                    "a": "dataset",
                    "b": "other-data",
                }
            ],
        )
        same = comparison_payload(
            snapshot([a]), {"project": ["p"], "a": [a["id"]], "b": [a["id"]]}, ".", None
        )
        self.assertEqual(
            same["differences"],
            [{"field": "runId", "reason": "same-run", "a": a["id"], "b": a["id"]}],
        )


def run_cli(*arguments):
    return subprocess.run(
        [sys.executable, "-X", "utf8", "-m", "autoquant", *arguments],
        cwd=REPOSITORY,
        capture_output=True,
        check=False,
        text=True,
        encoding="utf-8",
    )


class RunSetSurfaceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        cls.workspace, cls.project = make_project(cls.directory.name)
        create_study(cls.project, study_definition())
        cls.runs = []
        for score in ("1.25", "1.5", "1.75"):
            (cls.project.root_dir / "factors" / "candidate.py").write_text(
                f"SCORE = {score}\n", encoding="utf-8"
            )
            cls.runs.append(execute_study(cls.project, "factor-quality").result["id"])

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def test_cli_json_and_studio_read_one_core_payload(self):
        result = run_cli(
            "run",
            "compare",
            str(self.workspace.root_dir),
            "--project",
            "factor-project",
            *[arg for run in self.runs for arg in ("--run", run)],
            "--json",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        cli = json.loads(result.stdout)["data"]
        self.assertEqual(cli["kind"], KIND)
        # The synthetic Study records no split or horizon authority.
        self.assertEqual(cli["status"], "not-comparable")
        self.assertEqual(
            [
                [d["field"] for d in item["differences"]]
                for item in cli["runDifferences"]
            ],
            [["splitWindows", "horizon"], ["splitWindows", "horizon"]],
        )
        self.assertEqual(cli["metrics"], [])
        family = cli["trialFamilies"]["families"][0]
        self.assertEqual((family["deskTrialCount"], family["runs"]), (3, [0, 1, 2]))

        server = create_studio_server(self.workspace.root_dir, port=0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_address[1]}/api/v1/run-compare?project=factor-project"
        try:
            with urlopen(base + "".join(f"&run={r}" for r in self.runs)) as response:
                studio = json.load(response)
            self.assertEqual(studio, cli)
            with urlopen(base + f"&a={self.runs[0]}&b={self.runs[1]}") as response:
                legacy = json.load(response)
            self.assertEqual(legacy["kind"], "autoquant-run-comparison")
            self.assertEqual(legacy["protocolDifferences"], [])
            self.assertEqual(cli["protocolDifferences"], [[], []])
            for count in (1, 5):
                with self.subTest(count=count):
                    with self.assertRaises(HTTPError) as error:
                        urlopen(base + f"&run={self.runs[0]}" * count)
                    self.assertEqual(error.exception.code, 422)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()

    def test_cli_rejects_one_and_five_runs_as_usage_errors(self):
        for count in (1, 5):
            with self.subTest(count=count):
                result = run_cli(
                    "run",
                    "compare",
                    str(self.workspace.root_dir),
                    *["--run", self.runs[0]] * count,
                    "--json",
                )
                self.assertEqual(result.returncode, 2, result.stdout)
                error = json.loads(result.stdout)["error"]
                self.assertIn("2 to 4", error["message"])

    def test_cli_text_lists_refused_fields_per_run(self):
        result = run_cli(
            "run",
            "compare",
            str(self.workspace.root_dir),
            "--run",
            self.runs[0],
            "--run",
            f"factor-project/{self.runs[1]}",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Run comparison: not-comparable · 2 Runs", result.stdout)
        self.assertIn(
            "B vs A: splitWindows (missing), horizon (missing)", result.stdout
        )
        self.assertIn("Desk trial family", result.stdout)


if __name__ == "__main__":
    unittest.main()
