"""Study wire identity, refusals and import boundary for a declared cross-section."""

import ast
import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

import jsonschema

from autoquant.core.studies import (
    STUDY_JSON_SCHEMA,
    create_study,
    hash_json,
    load_study,
    parse_study_definition,
)
from autoquant.core.workspace import AutoQuantValidationError
from tests.study_helpers import make_project

ROOT = Path(__file__).resolve().parents[1]
METHOD = "declared-cross-section-v1"
TABLE_PATH = "strategies/factor-cross-section.json"
TABLE = {"path": TABLE_PATH, "sha256": "a" * 64}
MANIFEST = Path("studies/factor-quality/study.json")

# Captured from create_study before the declaration existed. The manifest writer
# uses native line endings, whereas study_hash uses compact sorted JSON.
LEGACY = b"""{
  "dataset": {
    "asset_class": "equity",
    "id": "synthetic-bars",
    "time_range": {
      "end": "2026-01-31",
      "start": "2026-01-01"
    },
    "universe": [
      "AAA/USD"
    ],
    "version": "v1"
  },
  "description": "Measure one synthetic factor without market data",
  "editable": {
    "paths": [
      "factors/**"
    ]
  },
  "id": "factor-quality",
  "judge": {
    "arguments": [],
    "entrypoint": "judges/evaluate.py",
    "kind": "python",
    "paths": [
      "judges/**"
    ],
    "timeout_seconds": 10
  },
  "name": "Factor Quality",
  "objective": {
    "direction": "maximize",
    "metric": "score",
    "minimum_improvement": 0.01
  },
  "program": "program.md",
  "schema_version": 1,
  "subject": {
    "kind": "factor",
    "name": "candidate-factor",
    "version": "working"
  }
}
"""


def declared(**fields):
    return {"method": METHOD, **fields}


class StudyCrossSectionTests(unittest.TestCase):
    def test_absent_key_preserves_golden_file_and_study_hash(self):
        with tempfile.TemporaryDirectory() as directory:
            _, project = make_project(directory)
            definition = parse_study_definition(json.loads(LEGACY), MANIFEST)
            study = create_study(project, definition)
            self.assertEqual(
                study.manifest_path.read_bytes(),
                LEGACY.replace(b"\n", os.linesep.encode()),
            )
            self.assertEqual(
                study.study_hash,
                "f5bc713a8cd6593e919a1f56a809d2f673d6e3446dc734119926a5bc2839c6a1",
            )

    def test_every_sample_study_round_trips_without_the_key(self):
        manifests = sorted(
            (ROOT / "projects/sample-research-desk/studies").glob("*/study.json")
        )
        self.assertTrue(manifests)
        for manifest in manifests:
            with self.subTest(manifest=manifest):
                raw = json.loads(manifest.read_bytes())
                self.assertNotIn("cross_section", raw["judge"])
                self.assertEqual(parse_study_definition(raw, manifest).to_dict(), raw)

    def assert_refused(self, raw, code, field):
        with self.assertRaises(AutoQuantValidationError) as caught:
            parse_study_definition(raw, MANIFEST)
        self.assertIn(
            (code, f"{MANIFEST}/{field}"),
            [(i.code, i.path) for i in caught.exception.issues],
        )

    def test_declaration_shape_refusals(self):
        field = "judge/cross_section"
        cases = [
            *((v, "schema.choice", "") for v in (False, None, 0, {}, "none")),
            (declared(winsorize_tail_bps=300), "schema.choice", "/winsorize_tail_bps"),
            *(
                (
                    declared(exclude=["newly-listed"], min_listed_days=v, table=TABLE),
                    "schema.choice",
                    "/min_listed_days",
                )
                for v in (45, 60.0, True, "60")
            ),
            (
                declared(exclude=["suspended", "one-price-bar"], table=TABLE),
                "schema.choice",
                "/exclude",
            ),
            (declared(exclude=["one-price-bar"] * 2), "schema.choice", "/exclude"),
            (declared(z_score=True), "schema.unknown", "/z_score"),
            (
                declared(
                    universe={"name": "members", "coverage": "complete"}, table=TABLE
                ),
                "schema.missing",
                "/universe/membership",
            ),
            (declared(), "study.cross-section-empty", ""),
            (declared(table=TABLE), "study.cross-section-empty", ""),
            (declared(exclude=["suspended"]), "study.cross-section-table", "/table"),
            (
                declared(exclude=["one-price-bar"], table=TABLE),
                "study.cross-section-table",
                "/table",
            ),
            (
                declared(exclude=["newly-listed"], table=TABLE),
                "study.cross-section-listed-days",
                "/min_listed_days",
            ),
            (
                declared(winsorize_tail_bps=250, min_listed_days=60),
                "study.cross-section-listed-days",
                "/min_listed_days",
            ),
        ]
        for block, code, suffix in cases:
            with self.subTest(block=block):
                raw = json.loads(LEGACY)
                raw["judge"]["cross_section"] = block
                if isinstance(block, dict) and "table" in block:
                    raw["dependencies"] = {"paths": [TABLE_PATH]}
                self.assert_refused(raw, code, field + suffix)

    def test_exact_dependency_required_in_both_directions(self):
        raw = json.loads(LEGACY)
        raw["judge"]["cross_section"] = declared(
            table=TABLE, neutralize={"groups": "industry"}
        )
        for paths in (None, ["strategies/**"]):
            with self.subTest(paths=paths):
                if paths:
                    raw["dependencies"] = {"paths": paths}
                self.assert_refused(
                    raw, "study.cross-section-dependency", "dependencies/paths"
                )
        raw["dependencies"] = {"paths": [TABLE_PATH]}
        del raw["judge"]["cross_section"]
        self.assert_refused(raw, "study.cross-section-dependency", "dependencies/paths")
        raw["judge"]["cross_section"] = declared(exclude=["one-price-bar"])
        self.assert_refused(raw, "study.cross-section-dependency", "dependencies/paths")

    def test_only_declared_studies_require_factor_subject_daily_bounds_and_asset_cap(
        self,
    ):
        for section, key, value, code in (
            ("subject", "kind", "strategy", "subject"),
            (
                "dataset",
                "time_range",
                {"start": "2026-01-01T00:00:00Z", "end": "2026-01-31T00:00:00Z"},
                "daily",
            ),
            ("dataset", "universe", [str(i) for i in range(257)], "universe"),
        ):
            with self.subTest(key=key):
                raw = json.loads(LEGACY)
                raw[section][key] = value
                self.assertEqual(parse_study_definition(raw, MANIFEST).to_dict(), raw)
                raw["judge"]["cross_section"] = declared(winsorize_tail_bps=100)
                self.assert_refused(
                    raw, "study.cross-section-" + code, f"{section}/{key}"
                )
        raw = json.loads(LEGACY)
        raw["dataset"]["universe"] = [str(i) for i in range(256)]
        raw["judge"]["cross_section"] = declared(exclude=["one-price-bar"])
        self.assertEqual(parse_study_definition(raw, MANIFEST).to_dict(), raw)

    def test_declared_identity_and_actual_dependency_bytes_are_independent(self):
        raw = json.loads(LEGACY)
        raw["dataset"]["universe"] = ["A", "B", "C", "D", "E"]
        raw["judge"].update(quantiles=5, periods_per_year=252)
        absent_hash = hash_json(parse_study_definition(raw, MANIFEST).to_dict())
        raw["judge"]["cross_section"] = declared(winsorize_tail_bps=250)
        parsed = parse_study_definition(raw, MANIFEST)
        self.assertEqual(parsed.to_dict(), raw)
        self.assertNotEqual(hash_json(parsed.to_dict()), absent_hash)
        raw["dependencies"] = {"paths": [TABLE_PATH]}
        with tempfile.TemporaryDirectory() as directory:
            _, project = make_project(directory)
            table = project.root_dir / TABLE_PATH
            table.write_bytes(b"{}\n")  # Opaque to the Study parser and source hasher.
            digest = hashlib.sha256(table.read_bytes()).hexdigest()
            raw["judge"]["cross_section"].update(
                table={"path": TABLE_PATH, "sha256": digest},
                neutralize={"groups": "industry"},
            )
            parsed = parse_study_definition(raw, MANIFEST)
            jsonschema.validate(raw, STUDY_JSON_SCHEMA)
            self.assertEqual(parsed.to_dict(), raw)
            first = create_study(project, parsed)
            table.write_bytes(b"{} ")
            changed = load_study(project, parsed.id)
            self.assertNotEqual(changed.dependency_hash, first.dependency_hash)
            self.assertEqual(changed.study_hash, first.study_hash)
            raw["judge"]["cross_section"]["table"]["sha256"] = hashlib.sha256(
                table.read_bytes()
            ).hexdigest()
            self.assertNotEqual(
                hash_json(parse_study_definition(raw, MANIFEST).to_dict()),
                first.study_hash,
            )

    def test_study_and_contract_module_level_imports(self):
        for name in ("studies", "cross_section_contract", "cross_section_table"):
            path = next((ROOT / "autoquant").glob(f"*/{name}.py"))
            for node in ast.parse(path.read_bytes()).body:
                with self.subTest(module=name, line=node.lineno):
                    if isinstance(node, ast.Import):
                        for alias in node.names:
                            self.assertIn(
                                alias.name.split(".")[0], sys.stdlib_module_names
                            )
                    elif isinstance(node, ast.ImportFrom):
                        if node.module.startswith("autoquant."):
                            self.assertEqual(
                                (name, node.module),
                                ("studies", "autoquant.core.workspace"),
                            )
                        else:
                            self.assertIn(
                                node.module.split(".")[0], sys.stdlib_module_names
                            )
