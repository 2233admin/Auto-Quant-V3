from copy import deepcopy
from dataclasses import replace
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from autoquant.core.protocol_diff import declared_protocol, protocol_differences
from autoquant.evidence.run_history import history_row
from tests.test_run_compare import example_run


class FrozenProtocolTests(unittest.TestCase):
    def test_named_parameters_come_from_the_frozen_study_and_primary_horizon(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            frozen = root / "inputs/study.json"
            frozen.parent.mkdir()
            block = {
                "method": "declared-cross-section-v1",
                "table": {
                    "path": "strategies/factor-cross-section.json",
                    "sha256": "a" * 64,
                },
                "universe": {
                    "name": "index",
                    "coverage": "complete",
                    "membership": "changes-in-window",
                },
                "exclude": ["suspended"],
                "neutralize": {"groups": "industry"},
            }
            study = {
                "dataset": {"time_range": {"start": "2020-01-01", "end": "2022-12-31"}},
                "judge": {
                    "quantiles": 3,
                    "periods_per_year": 252,
                    "cross_section": block,
                },
            }
            run = replace(example_run(), root_dir=root)
            frozen.write_text(json.dumps(study), encoding="utf-8")
            a = history_row(run)["declaredProtocol"]
            self.assertEqual(a["judge.cross_section.neutralize.groups"], "industry")
            self.assertEqual(a["judge.cross_section.exclude"], ["suspended"])
            run.result["metrics"]["research_horizon"]["diagnosticForwardBars"] = [10]
            self.assertEqual(protocol_differences(a, declared_protocol(run)), [])

            changed = deepcopy(study)
            changed["judge"]["cross_section"].update(winsorize_tail_bps=250)
            changed["judge"]["cross_section"]["table"]["sha256"] = "b" * 64
            changed["judge"].update(quantiles=5, periods_per_year=365)
            changed["dataset"]["time_range"]["start"] = "2021-01-01"
            frozen.write_text(json.dumps(changed), encoding="utf-8")
            run.result["metrics"]["research_horizon"]["primaryForwardBars"] = 5
            self.assertEqual(
                protocol_differences(a, declared_protocol(run)),
                [
                    {
                        "path": "dataset.time_range.start",
                        "a": "2020-01-01",
                        "b": "2021-01-01",
                    },
                    {
                        "path": "judge.cross_section.table.sha256",
                        "a": "a" * 64,
                        "b": "b" * 64,
                    },
                    {
                        "path": "judge.cross_section.winsorize_tail_bps",
                        "a": None,
                        "b": 250,
                    },
                    {"path": "judge.periods_per_year", "a": 252, "b": 365},
                    {"path": "judge.quantiles", "a": 3, "b": 5},
                    {"path": "research_horizon.primaryForwardBars", "a": 1, "b": 5},
                ],
            )
            frozen.write_text("{", encoding="utf-8")
            self.assertIsNone(declared_protocol(run))
            self.assertIsNone(protocol_differences(a, declared_protocol(run)))
