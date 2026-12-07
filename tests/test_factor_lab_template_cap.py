from pathlib import Path
import unittest


class FactorJudgeTemplateTests(unittest.TestCase):
    def test_packaged_judge_stays_within_line_budget(self):
        template = (
            Path(__file__).resolve().parents[1]
            / "autoquant/project_templates/ohlcv_factor_lab/judge.py"
        )
        self.assertLessEqual(len(template.read_bytes().splitlines()), 2657)
