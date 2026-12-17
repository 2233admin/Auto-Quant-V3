"""A Factor library card selects a Run by Session pointer, not by score."""

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from autoquant.factor.factor_run_roles import identify_factor_history
from autoquant.studio.studio_library import library_projection


def explorer(run_id, mean):
    return {
        "run": {"id": run_id},
        "protocol": {"testRole": "visible-diagnostic"},
        "summary": {"validation": {"meanRankIc": mean}, "testAudit": {"x": 1}},
        "factorQualification": {
            "available": True,
            "claim": {"claim": "decision-signal", "outcome": "forward-return"},
            "diagnosis": {"stage": "decision-signal-positive"},
        },
        "quantilePath": {
            "cumulative": {
                "points": [
                    {"split": "validation", "spread": 1 + mean},
                    {"split": "test", "spread": 999},
                ]
            }
        },
    }


class RunIdentityTests(unittest.TestCase):
    def test_leader_card_and_latest_verdict_use_their_own_evidence(self):
        with tempfile.TemporaryDirectory() as directory:
            project = SimpleNamespace(
                root_dir=Path(directory),
                manifest=SimpleNamespace(
                    id="p", description="Question", directories={"factors": "factors"}
                ),
            )
            runs = [
                {
                    "id": rid,
                    "studyId": "factor",
                    "primaryMetric": "validation_mean_ic",
                    "startedAt": str(i),
                    "status": "succeeded",
                    "history": {"endedAt": str(i), "testAuditVisible": rid == "latest"},
                }
                for i, rid in enumerate(("baseline", "old-revert", "leader", "latest"))
            ]
            session = {
                "session": {
                    "studyId": "factor",
                    "baseline": {"runId": "baseline"},
                    "leader": {"runId": "leader"},
                },
                "experiments": [
                    {"runId": "old-revert", "verdict": "REVERT"},
                    {"runId": "leader", "verdict": "KEEP"},
                    {"runId": "latest", "verdict": "REVERT"},
                ],
                "selectionIntegrity": {
                    "researchFamily": {"totalExecutions": 4},
                    "selectionAdjustment": {"passes": True},
                },
            }
            foreign = {
                "session": {
                    "studyId": "another-study",
                    "baseline": {"runId": "other"},
                    "leader": {"runId": "other"},
                },
                "experiments": [],
            }
            snapshot = {
                "runs": runs,
                "sessions": [session, foreign],
                "studies": [{"id": "factor", "primaryMetric": "validation_mean_ic"}],
                "factorExplorer": explorer("latest", 0.5),
            }
            with (
                patch(
                    "autoquant.studio.studio_library.load_run",
                    return_value=SimpleNamespace(result={}),
                ),
                patch(
                    "autoquant.studio.studio_library.build_research_family",
                    return_value=SimpleNamespace(projection={"totalExecutions": 4}),
                ),
                patch(
                    "autoquant.studio.studio_library.build_selection_adjustment",
                    return_value={"passes": False},
                ),
                patch(
                    "autoquant.factor.factor_explorer.load_factor_diagnostics",
                    return_value=explorer("leader", -0.25),
                ),
                patch(
                    "autoquant.studio.studio_strategy.observed_strategy_route",
                    return_value={},
                ),
            ):
                card = library_projection(project, snapshot, directory)["factor"]
            self.assertEqual(
                (card["runId"], card["role"], card["verdict"]),
                ("leader", "leader", "Supported"),
            )
            self.assertEqual(
                (card["latestRunId"], card["latestVerdict"]), ("latest", "Inconclusive")
            )
            self.assertEqual(card["validation"], {"meanRankIc": -0.25})
            self.assertEqual(card["points"], [{"split": "validation", "value": 0.75}])
            self.assertEqual(
                (card["evidence"]["runId"], card["updatedAt"], card["testAudit"]),
                ("leader", "2", False),
            )
            identify_factor_history(runs, snapshot["sessions"])
            self.assertEqual(
                [r["history"]["role"] for r in runs],
                ["baseline", "latest", "leader", "latest"],
            )
            self.assertEqual(
                [r["history"]["currentRole"] for r in runs],
                ["baseline", None, "leader", "latest"],
            )
