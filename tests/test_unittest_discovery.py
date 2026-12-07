"""Keep the regression suite runnable by the default unittest discovery command."""

import ast
import tempfile
import unittest
from importlib.util import resolve_name
from pathlib import Path


class _Definitions(ast.NodeVisitor):
    """Index named bases without importing test files (including helper modules)."""

    def __init__(self, module, package, path, bases, candidates, errors):
        self.scope = module
        self.module = module
        self.package = package
        self.path = path
        self.bases = bases
        self.candidates = candidates
        self.errors = errors
        self.names = {}

    def _bind_import(self, node, alias, target):
        if target.split(".")[0] == "pytest":
            self.errors.append(f"{self.path}:{node.lineno}: imports {target}")
        self.names[alias] = target

    def visit_Import(self, node):
        for alias in node.names:
            root = alias.name.split(".")[0]
            self._bind_import(
                node, alias.asname or root, alias.name if alias.asname else root
            )

    def visit_ImportFrom(self, node):
        module = resolve_name("." * node.level + (node.module or ""), self.package)
        for alias in node.names:
            self._bind_import(
                node, alias.asname or alias.name, f"{module}.{alias.name}"
            )

    def _visit_scope(self, node):
        scope, names = self.scope, self.names
        self.scope = f"{scope}.{node.name}"
        self.names = names.copy()
        self.generic_visit(node)
        self.scope, self.names = scope, names

    def visit_FunctionDef(self, node):
        if self.scope == self.module and node.name.startswith("test_"):
            self.errors.append(f"{self.path}:{node.lineno}: module-level {node.name}")
        self._visit_scope(node)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_ClassDef(self, node):
        name = f"{self.scope}.{node.name}"
        parents = set()
        for base in node.bases:
            first, dot, rest = ast.unparse(base).partition(".")
            parents.add(self.names.get(first, first) + dot + rest)
        self.bases[name] = parents
        self.names[node.name] = name
        if node.name.startswith("Test"):
            self.candidates.append((name, f"{self.path}:{node.lineno}: {node.name}"))
        self._visit_scope(node)


def discovery_errors(root):
    errors, bases, candidates = [], {}, []
    for path in sorted(root.rglob("*.py")):
        if path.is_relative_to(root / "shinka_research"):
            continue
        relative = path.relative_to(root.parent)
        module = ".".join(relative.with_suffix("").parts)
        package = module.rpartition(".")[0]
        visitor = _Definitions(
            module.removesuffix(".__init__"),
            package,
            relative.as_posix(),
            bases,
            candidates,
            errors,
        )
        visitor.visit(ast.parse(path.read_bytes(), filename=str(path)))

    # Follow inherited TestCase bases, including those in another test helper.
    cases = {
        "unittest.TestCase",
        "unittest.case.TestCase",
        "unittest.FunctionTestCase",
        "unittest.IsolatedAsyncioTestCase",
    }
    while more := {name for name, parents in bases.items() if parents & cases} - cases:
        cases.update(more)
    errors.extend(
        f"{location} is not a TestCase"
        for name, location in candidates
        if name not in cases
    )
    return sorted(errors)


class UnittestDiscoveryTests(unittest.TestCase):
    def test_regression_tests_use_unittest(self):
        errors = discovery_errors(Path(__file__).resolve().parent)
        if errors:
            self.fail(
                "this suite runs under unittest discover; write a unittest.TestCase\n"
                + "\n".join(errors)
            )

    def test_guard_checks_helpers_without_importing_them(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())) / "tests"
        helpers = root / "helpers"
        helpers.mkdir(parents=True)
        (helpers / "base.py").write_text(
            "from unittest import TestCase as Case\nclass Base(Case): pass\n",
            encoding="utf-8",
        )
        (helpers / "example.py").write_text(
            "from .base import Base\n"
            "class TestValid(Base):\n"
            "    def test_method(self): pass\n"
            "def helper():\n"
            "    from pytest import raises\n"
            "import pytest as pt\n"
            "if True:\n"
            "    async def test_free(): pass\n"
            "class TestPlain: pass\n",
            encoding="utf-8",
        )
        exempt = root / "shinka_research"
        exempt.mkdir()
        (exempt / "example.py").write_text("import pytest\n", encoding="utf-8")
        self.assertEqual(
            discovery_errors(root),
            [
                "tests/helpers/example.py:5: imports pytest.raises",
                "tests/helpers/example.py:6: imports pytest",
                "tests/helpers/example.py:8: module-level test_free",
                "tests/helpers/example.py:9: TestPlain is not a TestCase",
            ],
        )
