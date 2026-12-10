import importlib.util
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "check_ui_owner_review.py"
spec = importlib.util.spec_from_file_location("check_ui_owner_review", SCRIPT)
check = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = check
spec.loader.exec_module(check)

ENTRY = [
    "### 2026-12-10 · strategy table min column width",
    "- Served: `aq studio serve . --port 8796` at `abf444ca`",
    "- Widths: 1440, 1280, 900, 800, 390",
    '- Owner: "可以，策略名不再竖排了"',
]
QA = "\n# qa.md\n\n## Critique\n\nold\n\n## Owner reviews\n\n" + "\n".join(ENTRY) + "\n"
UI = ["studio-app/src/pages/strategy/strategy.css"]


class CheckUiOwnerReviewTests(unittest.TestCase):
    def test_change_without_ui_files_passes(self):
        verdict = check.evaluate(
            ["autoquant/cli.py", "studio-app/tests/a.test.tsx"], set(), [], QA
        )
        self.assertTrue(verdict.ok)

    def test_ui_change_with_owner_entry_passes(self):
        verdict = check.evaluate(UI, set(), ENTRY, QA)
        self.assertTrue(verdict.ok, verdict.message)

    def test_ui_change_without_qa_entry_fails_with_fix(self):
        verdict = check.evaluate(UI + ["studio-app/index.html"], set(), [], QA)
        self.assertFalse(verdict.ok)
        self.assertIn("## Owner reviews", verdict.message)
        self.assertIn("ui-review:not-visual", verdict.message)

    def test_entry_without_owner_quote_fails(self):
        verdict = check.evaluate(UI, set(), ENTRY[:3], QA)
        self.assertFalse(verdict.ok)
        self.assertIn("Owner", verdict.message)

    def test_entry_without_served_line_fails(self):
        verdict = check.evaluate(UI, set(), [ENTRY[0], ENTRY[3]], QA)
        self.assertFalse(verdict.ok)
        self.assertIn("Served", verdict.message)

    def test_entry_outside_owner_reviews_section_fails(self):
        misplaced = "\n# qa.md\n\n" + "\n".join(ENTRY) + "\n\n## Owner reviews\n\n"
        verdict = check.evaluate(UI, set(), ENTRY, misplaced)
        self.assertFalse(verdict.ok)
        self.assertIn("not under", verdict.message)

    def test_not_visual_label_exempts(self):
        verdict = check.evaluate(UI, {"ui-review:not-visual"}, [], QA)
        self.assertTrue(verdict.ok)


if __name__ == "__main__":
    unittest.main()
