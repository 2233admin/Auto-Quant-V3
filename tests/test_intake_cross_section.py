"""Package P case 32b: declared cross-sections through the public intake CLI."""

import hashlib
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import autoquant.data.cross_section_contract as cs
import autoquant.data.intake as intake
import autoquant.core.templates as templates
from autoquant.cli.cli import main
from autoquant.core.studies import load_study
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import initialize_workspace, load_project
from tests.intake_helpers import (
    INTAKE_ASSETS,
    write_intake_inputs,
    write_multi_interval_inputs,
)


TABLE_PATH = "strategies/factor-cross-section.json"
START, END = "2024-01-01", "2024-12-31"


def interval(asset, start=START, end=END, **extra):
    return {"asset": asset, "from": start, "to": end, **extra}


def caller_table():
    return {
        "schemaVersion": 1,
        "kind": "autoquant-factor-cross-section-table",
        "name": "Dated membership – caller copy",
        "source": {
            "name": "research desk",
            "retrievedAt": "2025-01-01",
            "sourceUri": "urn:test:dated-membership",
            "terms": "fixture only",
        },
        "coverage": {"start": START, "end": END},
        "universes": {
            "index": {
                "members": [
                    interval(a, "2024-01-04" if a == "AAPL" else START)
                    for a in INTAKE_ASSETS
                ]
            }
        },
        "status": {
            "suspended": {"intervals": [interval("MSFT", "2024-01-05", "2024-01-05")]}
        },
        "listed": dict.fromkeys(INTAKE_ASSETS, "2000-01-01"),
        "groups": {
            "industry": {"labels": [interval(a, label="sector") for a in INTAKE_ASSETS]}
        },
    }


def expected_wire(table):
    # Fixture intervals are already in asset/start order. Do not reuse the writer
    # under test to compute the expected canonical bytes or their digest.
    text = json.dumps(table, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return (text + "\n").encode("utf-8")


def cli(*argv):
    out = io.StringIO()
    with redirect_stdout(out):
        status = main([*(str(arg) for arg in argv), "--json"])
    return status, json.loads(out.getvalue())


class DeclaredIntakeTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.request, self.package = write_intake_inputs(root)
        self.workspace = initialize_workspace(root / "workspace").root_dir
        self.project_dir = self.workspace / "projects" / "desk"
        self.caller = root / "caller.json"
        self.table = caller_table()
        self.write_table()
        self.judge = root / "fixture_judge.py"
        self.judge.write_text(
            "import autoquant.factor.factor_cross_section\n", encoding="utf-8"
        )
        judge_source = patch.object(intake, "FACTOR_JUDGE_SOURCE", self.judge)
        judge_source.start()
        self.addCleanup(judge_source.stop)
        original_template = templates._template_text

        def template_text(relative, *, template="ohlcv_factor_lab"):
            if template == "ohlcv_factor_lab" and relative == "judge.py":
                return self.judge.read_text(encoding="utf-8")
            return original_template(relative, template=template)

        installed = patch.object(templates, "_template_text", template_text)
        installed.start()
        self.addCleanup(installed.stop)
        self.base = (
            "project",
            "intake",
            self.workspace,
            "desk",
            "--request",
            self.request,
            "--dataset",
            self.package,
            "--template",
            "ohlcv-factor-lab",
        )
        self.universe = (
            "--cross-section-table",
            self.caller,
            "--universe",
            "index",
            "--universe-coverage",
            "complete",
        )

    def write_table(self):
        # Escaped Unicode, whitespace and CRLF distinguish source bytes from the copy.
        source = (json.dumps(self.table, indent=2) + "\n").replace("\n", "\r\n")
        self.caller.write_bytes(source.encode("ascii"))

    def set_policy(self, policy):
        request = json.loads(self.request.read_bytes())
        request["factorPolicy"] = policy
        self.request.write_text(json.dumps(request), encoding="utf-8")

    def success(self, *args):
        status, response = cli(*args)
        self.assertEqual(status, 0, response)
        self.assertTrue(response["ok"], response)
        return response

    def refusal(self, suffix, *flags):
        status, response = cli(*self.base, *flags)
        self.assertEqual(status, 1, response)
        self.assertFalse(response["ok"])
        self.assertEqual(response["command"], "project.intake")
        self.assertEqual(response["error"]["code"], "validation.failed", response)
        code = "intake.cross-section-" + suffix
        issues = [i for i in response["error"]["issues"] if i["code"] == code]
        self.assertEqual(len(issues), 1, response)
        self.assertTrue(issues[0]["path"])
        self.assertFalse(
            self.project_dir.exists(), "refused intake published a Project"
        )
        return issues[0]

    def test_preview_canonical_dependency_and_study_round_trip(self):
        original = self.caller.read_bytes()
        wire = expected_wire(self.table)
        digest = hashlib.sha256(wire).hexdigest()
        self.assertNotEqual(original, wire)
        checked = self.success(
            "data", "table", "check", self.caller, "--dataset", self.package
        )["data"]
        for key in ("source", "name", "coverage"):
            self.assertEqual(checked["table"][key], self.table[key])
        self.assertEqual(checked["table"]["sha256"], digest)
        self.assertEqual(self.caller.read_bytes(), original)

        data = self.success(
            *self.base,
            *self.universe,
            "--exclude",
            "suspended",
            "--exclude",
            "one-price-bar",
            "--exclude",
            "newly-listed",
            "--min-listed-days",
            "30",
            "--winsorize-tail-bps",
            "250",
            "--neutralize-groups",
            "industry",
        )["data"]
        for origin, preview in (
            ("table check", checked["preview"]),
            ("intake", data["crossSectionPreview"]),
        ):
            with self.subTest(origin=origin):
                index = preview["universes"]["index"]
                self.assertEqual(index["intervals"], 5)
                self.assertEqual(index["matchedAssets"], list(INTAKE_ASSETS))
                self.assertEqual(index["changesInWindow"], 1)
                self.assertEqual(index["observedCellsRemoved"], 2)  # AAPL, Jan 2 and 3
                self.assertEqual(index["missingMembers"], {})
                self.assertEqual(index["shortMembers"], {})
                self.assertEqual(preview["exclusions"]["suspended"], 1)  # MSFT, Jan 5
                self.assertEqual(preview["exclusions"]["one-price-bar"], 0)
                self.assertEqual(
                    preview["groups"]["industry"]["observedCellsRemoved"], 0
                )
        self.assertEqual(data["crossSectionPreview"]["exclusions"]["newly-listed"], 0)
        self.assertEqual(self.caller.read_bytes(), original)
        self.assertEqual((self.project_dir / TABLE_PATH).read_bytes(), wire)
        self.assertEqual(
            (self.project_dir / "judges/ohlcv_factor.py").read_text(encoding="utf-8"),
            self.judge.read_text(encoding="utf-8"),
        )

        project = load_project(self.project_dir)
        study = load_study(project, OHLCV_STUDY_ID)
        frozen = json.loads(study.manifest_path.read_bytes())
        self.assertEqual(
            frozen["judge"]["cross_section"],
            {
                "method": "declared-cross-section-v1",
                "table": {"path": TABLE_PATH, "sha256": digest},
                "universe": {
                    "name": "index",
                    "coverage": "complete",
                    "membership": "changes-in-window",
                },
                "exclude": ["newly-listed", "one-price-bar", "suspended"],
                "min_listed_days": 30,
                "winsorize_tail_bps": 250,
                "neutralize": {"groups": "industry"},
            },
        )
        self.assertEqual(frozen["dependencies"]["paths"].count(TABLE_PATH), 1)
        self.assertEqual(study.dependency_hashes[TABLE_PATH], digest)
        self.assertEqual(study.definition.to_dict(), frozen)
        self.assertEqual(
            intake.load_project_intake(project)["manifest"]["studyHash"],
            study.study_hash,
        )

    def test_preview_distinguishes_absent_from_short_member_days(self):
        self.table["universes"]["index"]["members"].append(interval("ZZZ"))
        self.write_table()
        original = self.caller.read_bytes()
        data = self.success(
            "data",
            "table",
            "check",
            self.caller,
            "--dataset",
            self.package,
            "--start",
            "2024-01-02",
            "--end",
            "2024-01-04",
        )["data"]
        index = data["preview"]["universes"]["index"]
        self.assertEqual(index["missingMembers"], {"ZZZ": 3})
        self.assertEqual(
            index["shortMembers"], {a: 1 if a == "AAPL" else 3 for a in INTAKE_ASSETS}
        )
        self.assertEqual(self.caller.read_bytes(), original)

    def test_window_refusals_do_not_publish_a_project(self):
        _, hourly = write_multi_interval_inputs(self.caller.parent)
        for code, flags in (
            ("intake.window-date", ("--start", "2024-13-01")),
            ("intake.window-order", ("--start", END, "--end", START)),
            ("intake.window-timestamp", ("--dataset", hourly, "--start", START)),
        ):
            with self.subTest(code=code):
                status, result = cli(*self.base, *flags)
                self.assertEqual(status, 1, result)
                self.assertIn(code, [i["code"] for i in result["error"]["issues"]])
                self.assertFalse(self.project_dir.exists())

    def test_reader_rejects_requested_window_narrower_than_snapshot(self):
        self.success(*self.base, "--start", START)
        path = self.project_dir / "intake.json"
        manifest = json.loads(path.read_bytes())
        manifest["requestedWindow"]["start"] = "2024-01-03"
        path.write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaises(intake.AutoQuantValidationError) as raised:
            intake.load_project_intake(load_project(self.project_dir))
        self.assertIn("intake.window-range", [i.code for i in raised.exception.issues])

    def test_preview_uses_retained_dates_and_refuses_empty_window(self):
        for row in self.table["universes"]["index"]["members"]:
            row["from"] = "2024-01-02"
        self.write_table()
        check = ("data", "table", "check", self.caller, "--dataset", self.package)
        data = self.success(*check, "--start", START, "--end", END)["data"]
        created = self.success(
            *self.base,
            *self.universe,
            "--allow-static-universe",
            "--start",
            START,
            "--end",
            END,
        )["data"]
        self.assertEqual(data["window"], created["effectiveWindow"])
        self.assertEqual(data["requestedWindow"], created["requestedWindow"])
        self.assertEqual(data["preview"], created["crossSectionPreview"])
        self.assertEqual(data["preview"]["universes"]["index"]["changesInWindow"], 0)
        status, result = cli(*check, "--end", START)
        self.assertEqual(status, 1)
        self.assertIn(
            "intake.window-empty", [i["code"] for i in result["error"]["issues"]]
        )

    def test_preview_refuses_hourly_data_and_missing_asset_source(self):
        _, hourly = write_multi_interval_inputs(self.caller.parent)
        missing = self.package.parent / "MSFT.csv"
        missing.rename(missing.with_suffix(".absent"))
        for package, flags, code in (
            (hourly, (), "study.cross-section-daily"),
            (hourly, ("--start", START), "intake.window-unsupported"),
            (self.package, (), "dataset.source-missing"),
        ):
            with self.subTest(code=code):
                status, result = cli(
                    "data", "table", "check", self.caller, "--dataset", package, *flags
                )
                self.assertEqual(status, 1)
                self.assertIn(code, [i["code"] for i in result["error"]["issues"]])

    def test_manual_daily_input_refuses_bad_column_and_impossible_date(self):
        self.success(*self.base)
        root = self.project_dir / "data/custom/ohlcv"
        root.mkdir(parents=True)
        for symbol in INTAKE_ASSETS:
            (root / f"{symbol}.csv").write_bytes(
                (self.project_dir / f"data/ohlcv/{symbol}.csv").read_bytes()
            )
        for header, day in (("date", "2024-02-29"), ("timestamp", "2024-02-30")):
            with self.subTest(header=header):
                (root / "AAPL.csv").write_text(
                    f"{header},high,low\n{day},2,1\n", encoding="utf-8"
                )
                status, result = cli(
                    "study",
                    "create",
                    self.project_dir,
                    "bad-bars",
                    "--subject-kind",
                    "factor",
                    "--no-editable",
                    "--judge",
                    "judges/ohlcv_factor.py",
                    "--dataset-id",
                    "custom",
                    "--dataset-path",
                    "custom/**",
                    "--asset-class",
                    "equity",
                    "--start",
                    START,
                    "--end",
                    END,
                    "--exclude",
                    "one-price-bar",
                    *(v for a in INTAKE_ASSETS for v in ("--asset", a)),
                )
                self.assertEqual(status, 1, result)
                self.assertIn(
                    "study.cross-section-daily",
                    [i["code"] for i in result["error"]["issues"]],
                )

    def test_owned_study_compares_effective_authorities_before_materializing(self):
        original = json.loads(self.request.read_bytes())
        self.set_policy({"claim": "known-style-validation", "knownStyle": "reversal_5"})
        self.success(*self.base)
        self.request.write_text(json.dumps(original), encoding="utf-8")
        create = (
            "study",
            "create",
            self.project_dir,
            "owned",
            "--subject-kind",
            "factor",
            "--no-editable",
            "--judge",
            "judges/ohlcv_factor.py",
            "--request",
            self.request,
            "--dataset",
            self.package,
            *self.universe,
        )
        status, result = cli(*create, "--winsorize-tail-bps", "100")
        self.assertEqual(status, 1, result)
        self.assertIn(
            "intake.cross-section-claim", [i["code"] for i in result["error"]["issues"]]
        )
        for path in (
            "studies/owned",
            "data/studies/owned",
            "strategies/owned",
            TABLE_PATH,
        ):
            self.assertFalse((self.project_dir / path).exists(), path)
        original["question"] += " (Independent request.)"
        self.request.write_text(json.dumps(original), encoding="utf-8")
        self.set_policy({"claim": "known-style-validation", "knownStyle": "reversal_5"})
        self.success(*create)
        study = load_study(load_project(self.project_dir), "owned")
        for path in (
            "strategies/factor-claim.json",
            "strategies/factor-population.json",
            "strategies/research-horizon.json",
        ):
            self.assertEqual(
                study.dependency_hashes[path],
                hashlib.sha256((self.project_dir / path).read_bytes()).hexdigest(),
            )

    def test_creation_text_reports_requested_retained_and_declared_protocol(self):
        for args in (
            self.base,
            (
                "study",
                "create",
                self.project_dir,
                "owned",
                "--subject-kind",
                "factor",
                "--judge",
                "judges/ohlcv_factor.py",
                "--no-editable",
                "--request",
                self.request,
                "--dataset",
                self.package,
            ),
        ):
            self.table["universes"]["index"]["members"][0]["from"] = START
            self.write_table()
            out = io.StringIO()
            with redirect_stdout(out):
                status = main(
                    [
                        str(v)
                        for v in (
                            *args,
                            *self.universe,
                            "--allow-static-universe",
                            "--start",
                            START,
                            "--end",
                            END,
                            "--exclude",
                            "suspended",
                        )
                    ]
                )
            with self.subTest(command=args[:2]):
                self.assertEqual(status, 0, out.getvalue())
                for value in (
                    f"Requested window: {START}..{END}",
                    "Retained window: 2024-01-02..2024-12-30",
                    "index",
                    "complete",
                    "constant-in-window",
                    "suspended",
                    hashlib.sha256(expected_wire(self.table)).hexdigest(),
                ):
                    self.assertIn(value, out.getvalue())

    def test_missing_declared_section(self):
        self.refusal("table", *self.universe, "--exclude", "limit-locked")

    def test_selected_section_must_cover_window(self):
        self.table["status"]["suspended"]["coverage"] = {
            "start": "2024-01-05",
            "end": END,
        }
        self.write_table()
        self.refusal("window", *self.universe, "--exclude", "suspended")

    def test_complete_coverage_names_absent_member(self):
        self.table["universes"]["index"]["members"].append(interval("ZZZ"))
        self.write_table()
        self.assertIn("ZZZ", self.refusal("coverage", *self.universe)["message"])

    def test_constant_membership_requires_explicit_consent(self):
        self.table["universes"]["index"]["members"][0]["from"] = START
        self.write_table()
        self.refusal("static", *self.universe)
        self.success(*self.base, *self.universe, "--allow-static-universe")
        study = load_study(load_project(self.project_dir), OHLCV_STUDY_ID)
        self.assertEqual(
            study.definition.judge.cross_section["universe"]["membership"],
            "constant-in-window",
        )

    def test_status_without_matching_dataset_symbol(self):
        self.table["status"]["suspended"]["intervals"][0]["asset"] = "NOT-IN-PACKAGE"
        self.write_table()
        self.refusal("symbols", *self.universe, "--exclude", "suspended")

    def test_known_style_claim_cannot_transform_scores(self):
        self.set_policy({"claim": "known-style-validation", "knownStyle": "reversal_5"})
        self.refusal("claim", "--winsorize-tail-bps", "100")

    def test_temporal_mode_cannot_declare_cross_section(self):
        self.set_policy(
            {
                "claim": "decision-signal",
                "knownStyle": None,
                "predictionAssets": ["AAPL"],
            }
        )
        self.refusal("mode", "--exclude", "one-price-bar")

    def test_insufficient_test_split_breadth(self):
        self.table["status"]["suspended"]["intervals"] = [
            interval(a, "2024-11-01") for a in INTAKE_ASSETS
        ]
        self.write_table()
        issue = self.refusal("breadth", *self.universe, "--exclude", "suspended")
        self.assertIn("test:", issue["message"])
        self.assertIn("judge.population", issue["message"])

    def test_judge_requires_an_actual_import(self):
        self.judge.write_text(
            "# import autoquant.factor.factor_cross_section\n", encoding="utf-8"
        )
        self.assertIn(
            "current template", self.refusal("judge", *self.universe)["message"]
        )

    def test_real_binder_rejects_mismatched_derivations(self):
        real_bind = cs.binding_issues
        wire = expected_wire(self.table)
        expected_digest = hashlib.sha256(wire).hexdigest()
        for suffix in ("hash", "membership"):
            with self.subTest(suffix=suffix):

                def inject(declaration, table, *args, **kwargs):
                    # _read_table returns (json.loads(canonical), canonical). Intake
                    # hashes that second value and passes the same bytes to binding_issues.
                    self.assertEqual(table, wire)
                    self.assertEqual(declaration["table"]["sha256"], expected_digest)
                    self.assertEqual(
                        declaration["universe"]["membership"], "changes-in-window"
                    )
                    # Neither derived field can be set by CLI flags. Introduce the
                    # mismatch here without changing the caller file or faking an issue.
                    if suffix == "hash":
                        fault = {"table": {**declaration["table"], "sha256": "0" * 64}}
                    else:
                        fault = {
                            "universe": {
                                **declaration["universe"],
                                "membership": "constant-in-window",
                            }
                        }
                    return real_bind(declaration | fault, table, *args, **kwargs)

                with patch.object(cs, "binding_issues", new=inject):
                    self.refusal(suffix, *self.universe)

    def test_both_study_forms_bind_the_pinned_judge_and_preserve_shared_table(self):
        self.success(*self.base)
        project = load_project(self.project_dir)
        pinned = self.project_dir / "judges" / "custom.py"
        pinned.write_text("# legacy Judge\n", encoding="utf-8")
        common = (
            "--subject-kind",
            "factor",
            "--judge",
            "judges/custom.py",
            "--metric",
            "validation_mean_ic",
            "--no-editable",
            *self.universe,
        )
        manual = (
            "--dataset-id",
            "bounded-us-equities",
            "--dataset-version",
            "2024-v1",
            "--dataset-path",
            "ohlcv/**",
            "--asset-class",
            "equity",
            "--start",
            "2024-01-02",
            "--end",
            "2024-12-30",
            *(v for a in INTAKE_ASSETS for v in ("--asset", a)),
        )
        create = ("study", "create", self.project_dir)
        status, refusal = cli(*create, "legacy", *common, *manual)
        self.assertEqual(status, 1, refusal)
        self.assertIn(
            "intake.cross-section-judge",
            [i["code"] for i in refusal["error"]["issues"]],
        )
        self.assertFalse((self.project_dir / TABLE_PATH).exists())
        pinned.write_bytes(self.judge.read_bytes())
        for study_id, flags in (
            ("manual", manual),
            ("owned", ("--request", self.request, "--dataset", self.package)),
        ):
            result = self.success(*create, study_id, *common, *flags)["data"]
            study = load_study(project, study_id)
            self.assertEqual(
                result["crossSection"], study.definition.judge.cross_section
            )
            self.assertEqual(
                study.dependency_hashes[TABLE_PATH], result["table"]["sha256"]
            )
        original = (self.project_dir / TABLE_PATH).read_bytes()
        self.table["name"] = "different evidence"
        self.write_table()
        status, refusal = cli(*create, "conflict", *common, *manual)
        self.assertEqual(status, 1, refusal)
        self.assertIn(
            "intake.cross-section-hash", [i["code"] for i in refusal["error"]["issues"]]
        )
        self.assertEqual((self.project_dir / TABLE_PATH).read_bytes(), original)
        self.assertFalse((self.project_dir / "studies/conflict").exists())

    def test_no_declaration_preserves_next_action_argv_and_uses_no_table(self):
        self.judge.write_text("# legacy Judge\n", encoding="utf-8")
        response = self.success(*self.base)
        project = load_project(self.project_dir)
        study = load_study(project, OHLCV_STUDY_ID)
        self.assertNotIn("crossSectionPreview", response["data"])
        self.assertNotIn(
            "cross_section", json.loads(study.manifest_path.read_bytes())["judge"]
        )
        self.assertNotIn(TABLE_PATH, study.dependency_hashes)
        self.assertFalse((project.root_dir / TABLE_PATH).exists())
        root, study_id = str(project.root_dir), OHLCV_STUDY_ID
        self.assertEqual(
            [action["argv"] for action in response["nextActions"]],
            [
                ["aq", "study", "inspect", root, "--study", study_id, "--json"],
                ["aq", "run", "execute", root, "--study", study_id, "--json"],
                [
                    "aq",
                    "session",
                    "start",
                    root,
                    "--study",
                    study_id,
                    "--request",
                    str(project.root_dir / "request.json"),
                    "--json",
                ],
            ],
        )


if __name__ == "__main__":
    unittest.main()
