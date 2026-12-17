"""Server-composed Studio copy must have a Chinese catalogue entry.

Studio translates server sentences on the client through ``uiValue``: an exact
catalogue key, or a ``{0}`` template for f-strings. A new research-agenda
title, hypothesis or rationale written in Python therefore shows up in English
in the Chinese UI unless ``studio-app/src/locales/zh-CN.json`` gains the same
key. This test reads the Python source, so adding copy without the entry fails
here with the exact key to add.
"""

from __future__ import annotations

import ast
import itertools
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "studio-app" / "src" / "locales" / "zh-CN.json"

# Python modules whose keyword arguments of these names reach the Studio UI.
SOURCES = {
    "autoquant/desk/research_agenda.py": {"title", "hypothesis", "rationale"},
    "autoquant/studio/studio_ideas.py": {"writes"},
}
# Single server sentences that Studio renders through uiValue.
SENTENCES = [
    "Canonical candidate is read-only after retained Runs; start a Session to edit.",
    "Selected validation mean IC survives the 95% family-wise HAC threshold.",
    "Selected validation mean IC does not survive the 95% family-wise HAC threshold.",
    "{0} later candidate source iteration(s) followed a completed candidate "
    "test audit. Use a new external holdout before a fresh production-grade "
    "claim; Core records timing, not whether visible evidence guided the edit.",
]


def _templates(node: ast.AST) -> list[str]:
    """Every catalogue key a str / f-string / ``+`` expression can produce."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return [node.value]
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        return [a + b for a in _templates(node.left) for b in _templates(node.right)]
    if not isinstance(node, ast.JoinedStr):
        return []
    parts: list[list[str | None]] = []
    for value in node.values:
        if isinstance(value, ast.Constant):
            parts.append([value.value])
        elif (
            isinstance(value, ast.FormattedValue)
            and isinstance(value.value, ast.IfExp)
            and isinstance(value.value.body, ast.Constant)
            and isinstance(value.value.orelse, ast.Constant)
        ):
            parts.append([value.value.body.value, value.value.orelse.value])
        else:
            parts.append([None])
    keys = []
    for combo in itertools.product(*parts):
        text, index = "", 0
        for part in combo:
            if part is None:
                text += "{%d}" % index
                index += 1
            else:
                text += part
        keys.append(text)
    return keys


def server_copy() -> dict[str, str]:
    """Catalogue key -> the source file it comes from."""
    found: dict[str, str] = {}
    for relative, names in SOURCES.items():
        tree = ast.parse((ROOT / relative).read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            value = None
            if isinstance(node, ast.keyword) and node.arg in names:
                value = node.value
            elif (
                isinstance(node, ast.Assign)
                and len(node.targets) == 1
                and isinstance(node.targets[0], ast.Name)
                and node.targets[0].id in names
            ):
                value = node.value
            for key in _templates(value) if value is not None else []:
                if len(key) > 3:
                    found.setdefault(key, relative)
    for sentence in SENTENCES:
        found.setdefault(sentence, "SENTENCES")
    return found


class ServerCopyHasChineseTests(unittest.TestCase):
    def test_every_server_sentence_has_a_catalogue_entry(self) -> None:
        catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
        copy = server_copy()
        self.assertGreater(len(copy), 50, "the source scan found almost nothing")
        missing = sorted(
            f"{where}: {key}" for key, where in copy.items() if key not in catalog
        )
        self.assertEqual(
            missing,
            [],
            "add these keys to studio-app/src/locales/zh-CN.json "
            "(f-string placeholders become {0}, {1}, ...):\n" + "\n".join(missing),
        )


if __name__ == "__main__":
    unittest.main()
