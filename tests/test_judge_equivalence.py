import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "judge_equivalence.py"
spec = importlib.util.spec_from_file_location("judge_equivalence", SCRIPT)
equivalence = importlib.util.module_from_spec(spec)
spec.loader.exec_module(equivalence)


def doc(value):
    return {"engine": {}, "templates": {"ohlcv-factor-lab": {"q": value}}}


class JudgeEquivalenceTests(unittest.TestCase):
    def test_statistics_pass_within_relative_tolerance_and_nan_matches_nan(self):
        base = doc({"metrics": {"ic": 0.123456789012345, "missing": float("nan")}})
        near = doc({"metrics": {"ic": 0.123456789012345 * (1 + 5e-13), "missing": float("nan")}})
        self.assertEqual(equivalence.compare(base, near), {})

    def test_statistics_beyond_tolerance_differ(self):
        report = equivalence.compare(doc({"metrics": {"ic": 0.1}}), doc({"metrics": {"ic": 0.1 + 1e-9}}))
        self.assertIn("ohlcv-factor-lab", report)
        self.assertIn("/q/metrics/ic", report["ohlcv-factor-lab"][0])

    def test_integers_strings_and_shapes_must_match_exactly(self):
        for base, other in [
            ({"rank": 3}, {"rank": 4}),
            ({"decision": "KEEP"}, {"decision": "REVERT"}),
            ({"groups": [1, 2]}, {"groups": [1, 2, 3]}),
            ({"a": 1}, {"b": 1}),
        ]:
            self.assertTrue(equivalence.compare(doc(base), doc(other)), (base, other))

    def test_scrub_drops_identity_fields_but_keeps_figures(self):
        scrubbed = equivalence._scrub({"id": "run-1", "sourceHash": "x", "startedAt": "t", "path": "p", "ic": 0.5, "nested": [{"runId": "r", "value": 2}]})
        self.assertEqual(scrubbed, {"ic": 0.5, "nested": [{"value": 2}]})

    def test_csv_cells_are_parsed_as_numbers(self):
        self.assertEqual([equivalence._cell(c) for c in ["3", "-2", "0.25", "1e-3", "BTC"]], [3, -2, 0.25, 0.001, "BTC"])


if __name__ == "__main__":
    unittest.main()
