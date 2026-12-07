"""Declared Runs can earn positive Factor evidence without opening Portfolio."""

from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

import jsonschema

from autoquant.factor_explorer import (
    FACTOR_DIAGNOSTICS_JSON_SCHEMA,
    load_factor_diagnostics,
)
from autoquant.factor_redundancy import evaluation_basis, load_factor_redundancy
from autoquant.handoff import RESEARCH_HANDOFF_JSON_SCHEMA, build_handoff, write_handoff
from autoquant.research_agenda import factor_research_agenda
from autoquant.research_program import (
    CANONICAL_LANES,
    _factor_to_portfolio_gate,
    _lane_state,
)
from autoquant.run_reports import publish_run_report
from tests.test_factor_conversion import ASSETS, build_transfer_sources
from tests.test_run_reports import analysis


POSITIVE_STAGE = "decision-signal-positive"
PORTFOLIO_MOVE = "factor-freeze-and-external-holdout"
REASONS = {
    "control": None,
    "mask": "declared-population-not-carried-to-portfolio",
    "clip": "declared-value-transform-not-carried-to-portfolio",
}


class PortfolioHandoffClosedTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixture = tempfile.TemporaryDirectory()
        cls.addClassCleanup(fixture.cleanup)
        cls.workspace, cls.sources = build_transfer_sources(
            Path(fixture.name), include_peer=True
        )

    def test_positive_factor_stage_and_qualification_are_distinct(self):
        for source, reason in REASONS.items():
            with self.subTest(source=source):
                project, run = self.sources[source]
                diagnostics = load_factor_diagnostics(project, run.result["id"])
                jsonschema.validate(diagnostics, FACTOR_DIAGNOSTICS_JSON_SCHEMA)
                diagnosis = diagnostics["factorQualification"]["diagnosis"]
                self.assertEqual(diagnosis["stage"], POSITIVE_STAGE)
                self.assertIs(diagnosis["qualifiesForPortfolio"], reason is None)
                if reason is None:
                    self.assertEqual(
                        diagnostics["crossSection"], {"status": "not-declared"}
                    )
                    self.assertEqual(
                        diagnostics["portfolioHandoff"], {"blocked": False}
                    )
                else:
                    self.assertEqual(diagnostics["crossSection"]["status"], "available")
                    self.assertEqual(
                        diagnostics["portfolioHandoff"],
                        {"blocked": True, "reason": reason},
                    )

                agenda = factor_research_agenda(diagnostics, ["factors/**"])
                move_ids = [move["id"] for move in agenda["moves"]]
                if reason is None:
                    self.assertEqual(agenda["status"], "no-further-in-sample-tuning")
                    self.assertEqual(move_ids, [PORTFOLIO_MOVE])
                else:
                    self.assertNotIn(PORTFOLIO_MOVE, move_ids)

    def test_report_and_program_gate_use_transfer_eligibility_not_the_positive_stage(
        self,
    ):
        # A standalone Factor Lab has no three-lane program manifest. Apply the
        # program's actual Factor lane reader and gate to its current published Report.
        lane_contract = next(lane for lane in CANONICAL_LANES if lane["id"] == "factor")
        for source, reason in REASONS.items():
            with self.subTest(source=source):
                project, run = self.sources[source]
                run_id = run.result["id"]
                published = publish_run_report(
                    project, lane_contract["studyId"], run_id, analysis(run_id)
                )
                lane = _lane_state(
                    project,
                    lane_contract,
                    request_path=project.root_dir / "request.json",
                )
                (report,) = lane["reports"]
                self.assertEqual(report["id"], published.report["id"])
                self.assertIs(
                    report["selectionIntegrity"]["selectionAdjustment"]["passes"], True
                )
                support = report["leaderDecisionSupport"]["factor"]
                self.assertEqual(support["stage"], POSITIVE_STAGE)
                self.assertIs(support["qualifiesForPortfolio"], reason is None)
                gate = _factor_to_portfolio_gate(project, lane)
                self.assertEqual(gate["id"], "factor-to-portfolio")
                self.assertEqual(gate["runId"], run_id)
                self.assertEqual(gate["diagnosisStage"], POSITIVE_STAGE)
                self.assertEqual(
                    gate["status"],
                    "passed" if reason is None else "blocked-upstream-evidence",
                )

    def test_written_handoff_preserves_the_earned_verdict_and_discloses_the_declaration(
        self,
    ):
        for source, reason in REASONS.items():
            with self.subTest(source=source):
                project, run = self.sources[source]
                run_id = run.result["id"]
                path = write_handoff(
                    build_handoff(
                        project,
                        kind="run",
                        subject_id=run_id,
                        valid_from="2025-01-01",
                        valid_until="2025-02-01",
                        review_date="2025-01-15",
                        assumptions=["Synthetic decision-signal fixture."],
                        unsupported_claims=["No claim about live returns."],
                    )
                )
                self.assertEqual(path.name, "handoff.json")
                handoff = json.loads(path.read_text(encoding="utf-8"))
                jsonschema.validate(handoff, RESEARCH_HANDOFF_JSON_SCHEMA)
                (verdict,) = handoff["verdicts"]
                self.assertEqual(verdict["runId"], run_id)
                self.assertEqual(verdict["qualificationStage"], POSITIVE_STAGE)
                self.assertEqual(verdict["word"], "Supported")
                reasons = [POSITIVE_STAGE, "selection-adjustment-passes"]
                if reason is not None:
                    reasons.append("evaluated-under-declared-cross-section")
                self.assertCountEqual(verdict["reasons"], reasons)

    def test_only_matching_undeclared_runs_are_numerical_peers(self):
        control = self.sources["control"][1].result
        metrics = control["metrics"]
        # Pre-declaration numerical protocol. Run and Project IDs, Study hash
        # and candidate provenance have never belonged in this basis.
        expected = {
            "objectKind": "factor",
            "lane": "Factor",
            "study": {"judgeHash": control["judge"]["hash"]},
            "datasetId": control["dataset"]["id"],
            "datasetHash": control["dataset"]["hash"],
            "splitWindows": {
                split: {key: window[key] for key in ("start", "end")}
                for split, window in metrics["split_protocol"]["splits"].items()
            },
            "horizon": {
                key: metrics["research_horizon"][key]
                for key in (
                    "primaryForwardBars",
                    "diagnosticForwardBars",
                    "targetSemantics",
                )
            },
            "costModel": None,
            "objective": control["objective"],
            "predictionUniverse": {
                "prediction_assets": list(ASSETS),
                "evaluation_mode": "cross-sectional",
                "relative_value_pair": None,
            },
            "outcome": metrics["factor_outcome"],
            "purge": metrics["split_protocol"],
        }
        peer_for = {"control": "control-peer", "control-peer": "control"}
        for source, (project, run) in self.sources.items():
            with self.subTest(source=source):
                self.assertEqual(
                    run.result["subject"]["sourceHash"],
                    control["subject"]["sourceHash"],
                )
                basis = evaluation_basis(run)
                if source in peer_for:
                    self.assertEqual(basis, expected)
                else:
                    declaration = run.result["metrics"]["factor_cross_section"][
                        "declared"
                    ]
                    self.assertEqual(basis, {**expected, "crossSection": declaration})
                overlap = load_factor_redundancy(
                    project, run, workspace_root=self.workspace.root_dir
                )
                self.assertEqual(overlap["excluded"], [])
                if source in peer_for:
                    peer_source = peer_for[source]
                    self.assertEqual(overlap["status"], "available", overlap)
                    (peer,) = overlap["peers"]
                    self.assertEqual(peer["projectId"], peer_source)
                    self.assertEqual(
                        peer["runId"], self.sources[peer_source][1].result["id"]
                    )
                    self.assertAlmostEqual(peer["correlation"], 1.0)
                else:
                    self.assertEqual(overlap["status"], "no-comparable-peers", overlap)
                    self.assertEqual(overlap["peers"], [])
