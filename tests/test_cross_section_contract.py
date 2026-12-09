"""Package P cases 6, 7, 7b and 8 at the public contract boundary."""

import copy
import hashlib
import json
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

import autoquant.data.cross_section_contract as contract


WINDOW = {"start": "2024-01-01", "end": "2024-12-31"}
ASSETS = "ABCD"


def row(asset, start=WINDOW["start"], end=WINDOW["end"], **extra):
    return {"asset": asset, "from": start, "to": end, **extra}


def table():
    return {
        "schemaVersion": 1,
        "kind": "autoquant-factor-cross-section-table",
        "name": "Caller 名称",
        "source": {
            "name": "caller",
            "retrievedAt": "2025-01-01",
            "sourceUri": "urn:test:history",
            "terms": "internal",
        },
        "coverage": dict(WINDOW),
        "universes": {"index": {"members": [row(a) for a in ASSETS]}},
    }


def declaration(payload, **fields):
    return {
        "method": contract.METHOD,
        "table": {
            "path": contract.TABLE_PATH,
            "sha256": hashlib.sha256(payload).hexdigest(),
        },
        **fields,
    }


def universe(coverage="complete", membership="constant-in-window"):
    return {"name": "index", "coverage": coverage, "membership": membership}


def bind(decl, payload, **opts):
    args = dict(
        window=WINDOW,
        dataset_assets=dict.fromkeys(ASSETS, 120),
        prediction_assets=list(ASSETS),
        claim="decision-signal",
        mode="cross-sectional",
    )
    return contract.binding_issues(decl, payload, **(args | opts))


class TableTests(unittest.TestCase):
    def test_canonical_order_and_exact_bytes(self):
        source = table()
        canonical = contract.canonical_table_bytes(source)
        expected = (
            json.dumps(
                source, sort_keys=True, ensure_ascii=False, separators=(",", ":")
            )
            + "\n"
        ).encode("utf-8")
        self.assertEqual(canonical, expected)
        source["universes"]["index"]["members"].reverse()
        self.assertEqual(
            contract.table_issues(source)[0].code, "intake.cross-section-table"
        )
        self.assertEqual(contract.canonical_table_bytes(source), canonical)
        self.assertEqual(source["universes"]["index"]["members"][0]["asset"], "D")
        self.assertEqual(contract.canonical_table_bytes(canonical), canonical)
        self.assertEqual(contract.table_issues(canonical), [])
        invalid = json.dumps(table() | {"name": "\ud800"}).encode("ascii")
        self.assertEqual(
            contract.table_issues(invalid)[0].code, "intake.cross-section-table"
        )
        with self.assertRaises(ValueError):
            contract.canonical_table_bytes(invalid)

    def test_strict_table_and_section_shapes(self):
        for patch in (
            {"schemaVersion": True},
            {"schemaVersion": 1.0},
            {"kind": "other"},
            {"name": 12},
            {"source": {"name": "x"}},
            {"other": {}},
            {"listed": {"A": "20240101"}},
            {"coverage": {"start": "2024-02-30", "end": "2024-12-31"}},
            {"coverage": {"start": "2024-02-01", "end": "2024-01-31"}},
            {"status": {"other": {"intervals": [row("A")]}}},
            {"status": {"suspended": {}}},
            {"status": {"suspended": {"intervals": []}}},
            {"status": {"suspended": {"intervals": [row("A", weight=0.3)]}}},
            {"groups": {"industry": {"labels": [row("A", label="bad label")]}}},
            {"groups": {"industry": {"labels": [row("A", label=0.25)]}}},
            {"universes": {"INVALID": {"members": []}}},
            {
                "universes": {
                    "index": {"members": [{"asset": "A", "from": "2024-01-01"}]}
                }
            },
            {"universes": {"index": {"members": [row("A")], "history": "dynamic"}}},
            {
                "universes": {
                    "index": {"members": [row("A", "2024-07-02", "2024-07-01")]}
                }
            },
            {"universes": {"index": {"members": [row("A", "2023-12-31")]}}},
            {
                "universes": {
                    "index": {
                        "members": [],
                        "coverage": {"start": "2023-12-31", "end": "2024-12-31"},
                    }
                }
            },
            {
                "groups": {
                    "style": {
                        "coverage": {"start": "2024-02-01", "end": "2024-12-31"},
                        "labels": [row("A", label="s")],
                    }
                }
            },
        ):
            with self.subTest(patch=patch):
                self.assertEqual(
                    contract.table_issues(table() | patch)[0].code,
                    "intake.cross-section-table",
                )
        header = table()
        del header["universes"]
        self.assertEqual(
            contract.table_issues(header)[0].code, "intake.cross-section-table"
        )

    def test_limits_apply_to_source_bytes_and_sum_of_sections(self):
        encoded = contract.canonical_table_bytes(table())
        at_limit = encoded.ljust(8 * 1024 * 1024, b" ")
        self.assertEqual(contract.table_issues(at_limit), [])
        self.assertEqual(
            contract.table_issues(at_limit + b" ")[0].code, "intake.cross-section-table"
        )
        # Neither section on its own reaches the aggregate limit.
        many = [row(str(i).zfill(5)) for i in range(50_001)]
        data = table() | {
            "universes": {"one": {"members": many}, "two": {"members": many}}
        }
        self.assertIn("100,000", contract.table_issues(data)[0].message)

    def test_duplicate_key_in_otherwise_valid_table(self):
        draft = '{"name": "first",' + json.dumps(table())[1:]
        issues = contract.table_issues(draft.encode("utf-8"))
        self.assertEqual(
            [issue.code for issue in issues], ["intake.cross-section-table"]
        )
        self.assertIn("Duplicate JSON object key", issues[0].message)

    def test_overlaps_adjacency_order_and_inclusive_lookup(self):
        for kind, name, key in [
            ("universes", "index", "members"),
            ("status", "suspended", "intervals"),
            ("groups", "industry", "labels"),
        ]:
            extra = {"label": "x"} if kind == "groups" else {}
            for start in ("2024-02-28", "2024-02-29", "2024-03-01"):
                with self.subTest(kind=kind, start=start):
                    rows = [
                        row("A", end="2024-02-29", **extra),
                        row("A", start=start, **extra),
                    ]
                    self.assertTrue(
                        contract.table_issues(table() | {kind: {name: {key: rows}}})
                    )
            rows = [
                row("A", end="2024-02-29", **extra),
                row("A", start="2024-03-02", **extra),
            ]
            data = table() | {kind: {name: {key: rows}}}
            self.assertEqual(contract.table_issues(data), [])
            index = contract.interval_index(data)
            self.assertEqual(
                [
                    index.lookup(kind, name, "A", d)
                    for d in ("2024-02-29", "2024-03-01", "2024-03-02")
                ],
                [extra.get("label", True), None, extra.get("label", True)],
            )

    def test_group_reclassification_keeps_both_boundary_dates(self):
        rows = [
            row("A", end="2024-06-30", label="bank"),
            row("A", start="2024-07-01", label="tech"),
        ]
        data = table() | {"groups": {"industry": {"labels": rows}}}
        self.assertEqual(contract.table_issues(data), [])
        index = contract.interval_index(
            json.loads(contract.canonical_table_bytes(data))
        )
        self.assertEqual(index.lookup("groups", "industry", "A", "2024-06-30"), "bank")
        self.assertEqual(index.lookup("groups", "industry", "A", "2024-07-01"), "tech")
        rows[1]["from"] = "2024-06-30"
        (issue,) = contract.table_issues(data)
        self.assertEqual(issue.path, "table/groups/industry/labels/1")

    def test_snapshot_boundaries_and_no_backfill(self):
        section = {
            "snapshotDates": ["2024-04-01", "2024-07-01"],
            "members": [row("A", "2024-04-01", "2024-06-30"), row("B", "2024-04-01")],
        }

        def check(patch):
            return contract.table_issues(
                table() | {"universes": {"index": section | patch}}
            )

        self.assertEqual(check({}), [])
        for patch in (
            {"snapshotDates": []},
            {"snapshotDates": ["2024-07-01", "2024-04-01"]},
            {"members": [row("A", "2024-03-31")]},
            {"members": [row("A", "2024-04-02")]},
            {"members": [row("A", "2024-04-01", "2024-07-01")]},
            {"coverage": {"start": "2024-04-02", "end": "2024-12-31"}},
        ):
            with self.subTest(patch=patch):
                self.assertTrue(check(patch))
        for dates in (
            ["2023-12-31", *section["snapshotDates"]],
            [*section["snapshotDates"], "2025-01-01"],
        ):
            with self.subTest(dates=dates):
                self.assertEqual(
                    [issue.path for issue in check({"snapshotDates": dates})],
                    ["table/universes/index/snapshotDates"],
                )


class BindingTests(unittest.TestCase):
    def test_shape_and_table_free_bindings(self):
        method = {"method": contract.METHOD}
        for value, code in [
            (False, "schema.choice"),
            (None, "schema.choice"),
            (method, "study.cross-section-empty"),
            (method | {"exclude": ["suspended"]}, "study.cross-section-table"),
            (
                method | {"exclude": ["one-price-bar"], "min_listed_days": 60},
                "study.cross-section-listed-days",
            ),
            (method | {"winsorize_tail_bps": 100.0}, "schema.choice"),
            (method | {"winsorize_tail_bps": True}, "schema.choice"),
            (method | {"unknown": 1}, "schema.unknown"),
            (
                method | {"universe": {"name": "x", "coverage": "partial"}},
                "schema.missing",
            ),
            (method | {"exclude": ["suspended", "one-price-bar"]}, "schema.choice"),
        ]:
            with self.subTest(value=value):
                self.assertEqual(contract.declaration_issues(value)[0].code, code)
        score = method | {"winsorize_tail_bps": 250}
        self.assertEqual(bind(score, None), [])
        self.assertEqual(
            bind(score, None, claim="known-style-validation")[0].code,
            "intake.cross-section-claim",
        )
        for opts in (
            {"mode": "single-asset-temporal"},
            {"prediction_assets": ["A", "B", "C"]},
        ):
            self.assertEqual(
                bind(score, None, **opts)[0].code, "intake.cross-section-mode"
            )

    def test_choice_message_names_permitted_listing_ages(self):
        block = declaration(b"", exclude=["newly-listed"], min_listed_days=45)
        (issue,) = contract.declaration_issues(block)
        self.assertEqual(issue.path, "judge/cross_section/min_listed_days")
        self.assertEqual(issue.code, "schema.choice")
        for days in (30, 60, 90, 180, 365):
            self.assertIn(str(days), issue.message)

    def test_only_canonical_draft_bytes_can_be_bound(self):
        draft = json.dumps(table(), indent=2).encode("utf-8")
        self.assertEqual(contract.table_issues(draft), [])
        issues = bind(declaration(draft, universe=universe()), draft)
        self.assertEqual(
            [issue.code for issue in issues], ["intake.cross-section-table"]
        )
        self.assertIn("canonical", issues[0].message)

    def test_exact_dependency_bytes_and_short_or_missing_members(self):
        payload = contract.canonical_table_bytes(table())
        decl = declaration(payload, universe=universe())
        self.assertEqual(
            bind(decl, payload + b" ")[0].code, "intake.cross-section-hash"
        )
        self.assertEqual(bind(decl, payload, claim="known-style-validation"), [])
        (issue,) = bind(decl, payload, dataset_assets={"A": 120, "B": 190, "C": 119})
        self.assertEqual(issue.code, "intake.cross-section-coverage")
        self.assertIn("1 missing members ['D']", issue.message)
        self.assertIn("1 under 120 in-window rows ['C']", issue.message)
        extra = table()
        extra["universes"]["index"]["members"].append(row("X"))
        subset = contract.canonical_table_bytes(extra)
        self.assertEqual(
            bind(declaration(subset, universe=universe("partial")), subset), []
        )
        self.assertEqual(
            bind(decl, payload, prediction_assets=["A", "B", "C", "X"])[0].code,
            "intake.cross-section-symbols",
        )
        bad = b"{}"
        self.assertEqual(
            bind(declaration(bad, universe=universe()), bad)[0].code,
            "intake.cross-section-table",
        )

    def test_all_selected_sections_need_coverage_and_matching_symbols(self):
        inner = {"start": "2024-03-01", "end": "2024-03-31"}
        for kind, name, key, fields in [
            ("universes", "index", "members", {"universe": universe()}),
            ("status", "suspended", "intervals", {"exclude": ["suspended"]}),
            ("groups", "industry", "labels", {"neutralize": {"groups": "industry"}}),
        ]:
            extra = {"label": "x"} if kind == "groups" else {}
            src = table() | {
                kind: {
                    name: {
                        key: [row("X", inner["start"], inner["end"], **extra)],
                        "coverage": inner,
                    }
                }
            }
            payload = contract.canonical_table_bytes(src)
            decl = declaration(payload, **fields)
            self.assertEqual(bind(decl, payload)[0].code, "intake.cross-section-window")
            self.assertEqual(
                bind(decl, payload, window=inner)[0].code,
                "intake.cross-section-symbols",
            )
            del src[kind][name]
            payload = contract.canonical_table_bytes(src)
            self.assertEqual(
                bind(declaration(payload, **fields), payload)[0].code,
                "intake.cross-section-table",
            )
        fields = {"exclude": ["newly-listed"], "min_listed_days": 30}
        for patch, expected in [
            ({}, "intake.cross-section-table"),
            ({"listed": {"X": "2000-01-01"}}, "intake.cross-section-symbols"),
        ]:
            payload = contract.canonical_table_bytes(table() | patch)
            self.assertEqual(
                bind(declaration(payload, **fields), payload)[0].code, expected
            )

    def test_static_consent_membership_and_boundary_counts(self):
        data = table()
        data["name"] = "Caller claims historical changes"
        window = {"start": "2024-02-01", "end": "2024-06-01"}
        data["universes"]["index"]["members"].append(
            row("X", "2024-01-01", "2024-01-31")
        )
        self.assertEqual(
            contract.derived_membership(data, "index", window), "constant-in-window"
        )
        payload = contract.canonical_table_bytes(data)
        decl = declaration(payload, universe=universe())
        self.assertEqual(
            bind(decl, payload, window=window, allow_static_universe=False)[0].code,
            "intake.cross-section-static",
        )
        self.assertEqual(
            bind(decl, payload, window=window, allow_static_universe=True), []
        )
        data["universes"]["index"]["members"][0]["from"] = window["end"]
        payload = contract.canonical_table_bytes(data)
        self.assertEqual(
            contract.derived_membership(data, "index", window), "changes-in-window"
        )
        self.assertEqual(
            bind(declaration(payload, universe=universe()), payload, window=window)[
                0
            ].code,
            "intake.cross-section-membership",
        )
        self.assertEqual(
            bind(
                declaration(payload, universe=universe(membership="changes-in-window")),
                payload,
                window=window,
                allow_static_universe=False,
            ),
            [],
        )
        info = contract.preview_counts(
            data, window, {"A": [window["start"], window["end"]]}
        )["universes"]["index"]
        self.assertEqual(info["changesInWindow"], 0)
        self.assertEqual(info["observedCellsRemoved"], 1)
        self.assertEqual(info["missingMembers"], dict.fromkeys("BCD", 2))
        self.assertEqual(info["shortMembers"], {"A": 1})

    def test_preview_counts_only_observed_flat_bars_and_uses_calendar_age(self):
        src = table() | {"listed": {"A": "2024-01-01"}}
        dates = {"A": ["2024-01-30", "2024-01-31"], "B": ["2024-02-01"]}
        flat = {"A": ["2024-01-31"], "B": ["2024-01-30"]}
        counts = contract.preview_counts(
            src, WINDOW, dates, min_listed_days=30, one_price_dates=flat
        )
        self.assertEqual(counts["exclusions"], {"newly-listed": 2, "one-price-bar": 1})
        self.assertNotIn(
            "one-price-bar", contract.preview_counts(None, WINDOW, dates)["exclusions"]
        )
        self.assertEqual(
            contract.preview_counts(None, WINDOW, dates, one_price_dates={})[
                "exclusions"
            ]["one-price-bar"],
            0,
        )

    def test_judge_support_is_an_import_not_matching_text(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "judge.py"
            for source, expected in [
                (
                    "'from autoquant.factor.factor_cross_section import declare_cross_section'",
                    False,
                ),
                ("import autoquant.factor_cross_section_extra", False),
                (
                    "from autoquant.factor.factor_cross_section import declare_cross_section",
                    True,
                ),
                ("broken(", False),
            ]:
                path.write_text(source, encoding="utf-8")
                self.assertEqual(contract.judge_supports(path), expected)

    def test_freeze_and_symmetric_echo(self):
        block = {"method": contract.METHOD, "winsorize_tail_bps": 250}
        first = {
            "judge": {"cross_section": block},
            "dataset": {"time_range": dict(WINDOW)},
        }
        other = copy.deepcopy(first)
        other["judge"]["timeout_seconds"] = 45
        self.assertIsNone(contract.protocol_freeze_issue(first, other))
        del other["judge"]["cross_section"]
        self.assertEqual(
            contract.protocol_freeze_issue(first, other).code,
            "run.study-protocol-changed",
        )
        second = copy.deepcopy(other)
        second["dataset"]["time_range"]["end"] = "2024-12-30"
        self.assertEqual(
            contract.protocol_freeze_issue(other, second).code,
            "run.study-protocol-changed",
        )
        output = {
            "status": "succeeded",
            "metrics": {"factor_cross_section": {"declared": block}},
            "artifacts": [
                {"kind": "factor-cross-section", "path": "factor-cross-section.json"}
            ],
        }
        self.assertIsNone(contract.echo_issue(block, output))
        self.assertEqual(
            contract.echo_issue(block, output | {"artifacts": []}).code,
            "judge.cross-section-not-applied",
        )
        self.assertEqual(
            contract.echo_issue(None, output | {"metrics": {}}).code,
            "judge.cross-section-unexpected",
        )
        for declared in (block | {"winsorize_tail_bps": 250.0}, {"method": "\ud800"}):
            with self.subTest(declared=declared):
                self.assertEqual(
                    contract.echo_issue(
                        block,
                        output
                        | {"metrics": {"factor_cross_section": {"declared": declared}}},
                    ).code,
                    "judge.cross-section-not-applied",
                )
        self.assertEqual(
            contract.echo_issue(
                None,
                output | {"metrics": {"factor_cross_section": None}, "artifacts": []},
            ).code,
            "judge.cross-section-unexpected",
        )
        self.assertIsNone(
            contract.echo_issue(
                block, {"status": "failed", "metrics": {}, "artifacts": []}
            )
        )


class BreadthTests(unittest.TestCase):
    def test_each_block_purges_its_own_last_twenty_dates(self):
        days = [(date(2024, 1, 1) + timedelta(days=i)).isoformat() for i in range(300)]
        observed = dict.fromkeys("ABCDE", days)
        data = table() | {
            "groups": {
                "industry": {
                    "labels": [
                        row(a, label="xy" if a in "AB" else "z") for a in "ABCDE"
                    ]
                }
            },
            "status": {"suspended": {"intervals": [row("B", days[240], days[240])]}},
        }
        block = declaration(
            contract.canonical_table_bytes(data),
            exclude=["suspended"],
            neutralize={"groups": "industry"},
        )

        def check():
            return contract.breadth_issue(
                block, data, WINDOW, observed, "ABCDE", 5, [1, 20]
            )

        issue = check()
        self.assertEqual(issue.code, "intake.cross-section-breadth")
        self.assertIn("test: 39 qualifying bars", issue.message)
        for required in (
            "20",
            "40",
            "test",
            "rank",
            "Pearson",
            "every diagnostic horizon",
        ):
            self.assertIn(required, issue.message)
        data["status"]["suspended"]["intervals"] = [row("B", days[280], days[280])]
        self.assertIsNone(check())
        data["status"]["suspended"]["intervals"] = [row("B", days[180], days[180])]
        self.assertIn("validation: 39 qualifying bars", check().message)

    def test_context_only_bar_keeps_its_split_position(self):
        days = [(date(2024, 1, 1) + timedelta(days=i)).isoformat() for i in range(300)]
        observed = dict.fromkeys(ASSETS, days[:240] + days[241:]) | {
            "context": [days[240]]
        }
        block = {"method": contract.METHOD, "exclude": ["one-price-bar"]}
        self.assertIn(
            "test: 39 qualifying bars",
            contract.breadth_issue(
                block, None, WINDOW, observed, ASSETS, 3, [20]
            ).message,
        )

    def test_groups_count_only_surviving_names_and_unknown_age_excludes(self):
        days = [(date(2024, 1, 1) + timedelta(days=i)).isoformat() for i in range(300)]
        src = table() | {
            "listed": dict.fromkeys("ACDE", "2000-01-01"),
            "groups": {
                "industry": {
                    "labels": [
                        row(a, label="xy" if a in "AB" else "z") for a in "ABCDE"
                    ]
                }
            },
        }
        decl = declaration(
            contract.canonical_table_bytes(src),
            exclude=["newly-listed"],
            min_listed_days=30,
            neutralize={"groups": "industry"},
        )
        observed = dict.fromkeys("ABCDE", days)
        # B's age is unknown; A then loses its only group mate. Just C,D,E remain.
        self.assertIn(
            "train: 0 qualifying bars",
            contract.breadth_issue(
                decl, src, WINDOW, observed, "ABCDE", 3, [20]
            ).message,
        )
        src["listed"]["B"] = "2000-01-01"
        self.assertIsNone(
            contract.breadth_issue(decl, src, WINDOW, observed, "ABCDE", 3, [20])
        )
