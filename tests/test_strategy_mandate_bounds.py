"""Studio's strategy-mandate form mirrors Core's bounds; this fails when Core moves.

Core publishes no bounds payload for ``autoquant-strategy-mandate``, so
``studio-app/src/actions/strategyMandateBounds.json`` mirrors them for the
build-strategy dialog's inline validation. Every mirrored value is probed
here against the validators the conversion path runs: the structural mandate
check, the strict research-request check of the composed desk request, and
the derived Portfolio Mandate.
"""

from __future__ import annotations

import copy
import json
import unittest
from pathlib import Path
from types import SimpleNamespace

import autoquant.desk.briefs as briefs
from autoquant.factor.factor_conversion import (
    MANDATE_KEYS,
    compose_request,
    validate_strategy_mandate,
)
from autoquant.core.mandates import DEFAULT_PORTFOLIO_POLICY, build_portfolio_mandate
from autoquant.studio.studio_strategy import NEW_ID
from autoquant.core.workspace import AutoQuantValidationError

BOUNDS = json.loads(
    (
        Path(__file__).resolve().parents[1]
        / "studio-app/src/actions/strategyMandateBounds.json"
    ).read_text(encoding="utf-8")
)
ASSETS = ("AAPL", "MSFT", "SPY")
SOURCE = SimpleNamespace(manifest=SimpleNamespace(id="source-factor"))
SOURCE_REQUEST = {
    "schemaVersion": 1,
    "kind": "autoquant-research-request",
    "title": "Bounds probe",
    "question": "Does the probe factor rank forward returns?",
    "decisionContext": "Bounds probe only.",
    "assets": [
        {"symbol": symbol, "assetClass": "equity", "venue": "US-COMPOSITE"}
        for symbol in ASSETS
    ],
    "direction": "long",
    "horizon": "one week",
    "hypotheses": ["Probe."],
    "constraints": ["No live trading authority."],
    "deliverables": ["Probe."],
    "source": {
        "system": "local",
        "workspaceId": None,
        "sessionId": None,
        "artifactPath": None,
        "artifactRevision": None,
    },
}


def mandate(policy=None, roles=None, benchmark=None, question=None):
    roles = roles or {symbol: "long-only" for symbol in ASSETS}
    long = any(role in {"long-only", "two-sided"} for role in roles.values())
    short = any(role in {"short-only", "two-sided"} for role in roles.values())
    base = {
        "grossLimit": 1.0,
        "maxAbsWeight": 0.3,
        "assetMaxAbsWeights": {},
        "annualizedVolatilityCeiling": 0.15,
        "baseCostBps": 10.0,
        "noTradeOneWay": 0.05,
        "referenceNav": 1_000_000.0,
        "decisionSchedule": {
            "kind": "every-bars",
            "bars": 1,
            "anchor": "dataset-start",
        },
    }
    return {
        "schemaVersion": 1,
        "kind": "autoquant-strategy-mandate",
        "question": question or "Does the probe survive costed construction?",
        "direction": "long-short" if long and short else "long" if long else "short",
        "positionRoles": roles,
        "benchmarkPolicy": benchmark or {"kind": "cash", "symbol": None},
        "portfolioPolicy": {**base, **(policy or {})},
        "callerConfirmed": True,
    }


def core_accepts(value) -> bool:
    try:
        validate_strategy_mandate(value, SOURCE_REQUEST)
        request = compose_request(SOURCE, copy.deepcopy(SOURCE_REQUEST), value)
        build_portfolio_mandate(briefs.validate_research_request(request), list(ASSETS))
    except (AutoQuantValidationError, ValueError):
        return False
    return True


def above(value: float) -> float:
    return value + max(abs(value) * 1e-6, 1e-6)


class StrategyMandateBoundsMirror(unittest.TestCase):
    def test_baseline_mandate_is_accepted(self):
        self.assertTrue(core_accepts(mandate()))

    def test_policy_bounds_match_core(self):
        for key, bound in BOUNDS["policy"].items():
            with self.subTest(key=key):
                # A field capped by grossLimit is probed with the widest gross budget.
                wide = {"grossLimit": 2} if bound.get("maxOf") == "grossLimit" else {}

                def probe(value, key=key, wide=wide):
                    if key == "bars":
                        schedule = {
                            "kind": "every-bars",
                            "bars": value,
                            "anchor": "dataset-start",
                        }
                        return core_accepts(mandate({"decisionSchedule": schedule}))
                    if key == "grossLimit" and value > 0:
                        # Keep the per-asset cap inside the probed gross budget.
                        wide = {"maxAbsWeight": min(0.3, value)}
                    return core_accepts(mandate({**wide, key: value}))

                self.assertTrue(probe(bound["max"]), "max must be accepted")
                self.assertFalse(
                    probe(
                        above(bound["max"])
                        if not bound.get("integer")
                        else bound["max"] + 1
                    )
                )
                self.assertEqual(probe(bound["min"]), bound["minInclusive"])
                if bound.get("integer"):
                    self.assertFalse(probe(bound["min"] - 1))
                    self.assertFalse(probe(bound["min"] + 0.5), "integers only")
                else:
                    self.assertTrue(probe(above(bound["min"])))

    def test_max_abs_weight_side_budget_matches_core(self):
        bound = BOUNDS["policy"]["maxAbsWeight"]
        self.assertEqual(bound["maxOf"], "grossLimit")
        one_side = {symbol: "long-only" for symbol in ASSETS}
        self.assertTrue(core_accepts(mandate({"maxAbsWeight": 1.0}, one_side)))
        self.assertFalse(core_accepts(mandate({"maxAbsWeight": above(1.0)}, one_side)))
        short = {symbol: "short-only" for symbol in ASSETS}
        self.assertTrue(core_accepts(mandate({"maxAbsWeight": 1.0}, short)))
        both = {"AAPL": "long-only", "MSFT": "short-only", "SPY": "context-only"}
        half = bound["bothSidesFactor"]
        self.assertTrue(core_accepts(mandate({"maxAbsWeight": half}, both)))
        self.assertFalse(core_accepts(mandate({"maxAbsWeight": above(half)}, both)))
        two_sided = {"AAPL": "two-sided", "MSFT": "context-only", "SPY": "context-only"}
        self.assertFalse(
            core_accepts(mandate({"maxAbsWeight": above(half)}, two_sided))
        )

    def test_asset_cap_bounds_match_core(self):
        bound = BOUNDS["assetCap"]
        self.assertEqual(bound["maxOf"], "maxAbsWeight")
        self.assertFalse(bound["minInclusive"])

        def caps(value, roles=None):
            return core_accepts(mandate({"assetMaxAbsWeights": value}, roles))

        self.assertTrue(caps({"AAPL": 0.3}))
        self.assertTrue(caps({"AAPL": above(0.0), "MSFT": 0.1}))
        self.assertFalse(caps({"AAPL": above(0.3)}))
        self.assertFalse(caps({"AAPL": 0.0}))
        context = {"AAPL": "long-only", "MSFT": "long-only", "SPY": "context-only"}
        self.assertFalse(caps({"SPY": 0.1}, context), "context-only takes no cap")
        self.assertTrue(caps({"MSFT": 0.1}, context))

    def test_benchmark_weight_bounds_match_core(self):
        bound = BOUNDS["benchmarkWeight"]

        def weights(value):
            return core_accepts(
                mandate(benchmark={"kind": "fixed-weights", "weights": value})
            )

        self.assertTrue(weights({"AAPL": bound["max"]}))
        self.assertFalse(weights({"AAPL": above(bound["max"])}))
        self.assertFalse(weights({"AAPL": bound["min"], "SPY": 1.0}))
        self.assertTrue(weights({"AAPL": 0.25, "SPY": 0.75}))
        tolerance = bound["sumTolerance"]
        self.assertTrue(weights({"AAPL": 0.5, "SPY": 0.5 - tolerance / 2}))
        self.assertFalse(weights({"AAPL": 0.5, "SPY": 0.5 - tolerance * 10}))
        self.assertFalse(weights({}))
        # A context-only asset may still be the benchmark.
        context = {"AAPL": "long-only", "MSFT": "long-only", "SPY": "context-only"}
        self.assertTrue(
            core_accepts(
                mandate(
                    roles=context,
                    benchmark={"kind": "fixed-weights", "weights": {"SPY": 1.0}},
                )
            )
        )
        self.assertTrue(
            core_accepts(mandate(benchmark={"kind": "asset", "symbol": "SPY"}))
        )

    def test_question_bounds_match_core(self):
        bound = BOUNDS["question"]
        for length, accepted in (
            (bound["minLength"], True),
            (bound["minLength"] - 1, False),
            (bound["maxLength"], True),
            (bound["maxLength"] + 1, False),
        ):
            with self.subTest(length=length):
                text = "q" * length
                self.assertEqual(
                    core_accepts(mandate(question=text)) if text else False, accepted
                )
        self.assertFalse(core_accepts(mandate(question="Line one\nline two")))

    def test_question_characters_match_core(self):
        """Every code point: Core refuses exactly the mirrored controls anywhere
        and the mirrored stripped characters at either end, nothing else."""
        bound = BOUNDS["question"]
        controls = {
            code
            for low, high in bound["controlCodePoints"]
            for code in range(low, high + 1)
        }
        stripped = set(bound["strippedCodePoints"])
        probe = mandate()

        def accepts(question):
            probe["question"] = question
            try:
                validate_strategy_mandate(probe, SOURCE_REQUEST)
            except AutoQuantValidationError:
                return False
            return True

        inside, start, end = set(), set(), set()
        for code in range(0x110000):
            char = chr(code)
            if accepts(f"{char}Plain {char} question{char}"):
                continue
            if not accepts(f"Plain {char} question"):
                inside.add(code)
            if not accepts(f"{char}Plain question"):
                start.add(code)
            if not accepts(f"Plain question{char}"):
                end.add(code)
        self.assertEqual(inside, controls)
        self.assertEqual(start, controls | stripped)
        self.assertEqual(end, controls | stripped)
        # The reported case through the whole conversion path: a trailing NEL.
        self.assertFalse(core_accepts(mandate(question="Does it survive costs?\x85")))
        self.assertTrue(core_accepts(mandate(question="Does it\x85survive costs?")))

    def test_form_reaches_every_core_mandate_field(self):
        self.assertEqual(BOUNDS["mandateKeys"], sorted(MANDATE_KEYS))
        self.assertEqual(
            BOUNDS["portfolioPolicyKeys"], sorted(DEFAULT_PORTFOLIO_POLICY)
        )
        self.assertEqual(
            set(BOUNDS["policy"]) - {"bars"}
            | {"assetMaxAbsWeights", "decisionSchedule"},
            set(DEFAULT_PORTFOLIO_POLICY),
        )

    def test_vocabularies_and_project_pattern_match_core(self):
        self.assertEqual(BOUNDS["newProjectPattern"], NEW_ID.pattern)
        self.assertEqual(set(BOUNDS["decisionAnchors"]), briefs.DECISION_ANCHORS)
        self.assertEqual(
            set(BOUNDS["decisionScheduleKinds"]), briefs.DECISION_SCHEDULE_KINDS
        )
        for anchor in BOUNDS["decisionAnchors"]:
            schedule = {"kind": "every-bars", "bars": 5, "anchor": anchor}
            self.assertTrue(core_accepts(mandate({"decisionSchedule": schedule})))
        self.assertTrue(
            core_accepts(mandate({"decisionSchedule": {"kind": "calendar-month-end"}}))
        )


if __name__ == "__main__":
    unittest.main()
