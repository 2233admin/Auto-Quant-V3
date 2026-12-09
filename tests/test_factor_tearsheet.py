"""Independent formula parity with jqfactor_analyzer / Alphalens conventions.

No third-party analyzer dependency or copied source. Reference formulas below
use per-date equal means, entrants/current names, rank-vector autocorrelation
and per-horizon Spearman. Unlike their default demeaning/annualization, Core
uses raw outcomes, independent split purges and its original ordinal bins.
"""

from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np
import pandas as pd
import jsonschema

from autoquant.factor_tearsheet import (
    SPLITS,
    compute_tearsheet,
    group_path,
    published_cost_model,
    quantile_count,
    summary_of,
)
from autoquant.factor_tearsheet_reader import _validate_cross_section, load_tearsheet
from autoquant.factor_explorer import (
    load_factor_diagnostics,
    FACTOR_DIAGNOSTICS_JSON_SCHEMA,
)
from autoquant.runs import load_run
from autoquant.studies import parse_study_definition, STUDY_JSON_SCHEMA
from autoquant.workspace import AutoQuantValidationError
from tests.test_factor_explorer import make_lab, rehash_run


def panel(rows=120, width=20):
    rng = np.random.default_rng(9083)
    index = pd.date_range("2020-01-01", periods=rows)
    assets = [f"A{i:02}" for i in range(width)]
    factors = pd.DataFrame(rng.normal(size=(rows, width)), index=index, columns=assets)
    closes = pd.DataFrame(
        100 * np.exp(np.cumsum(rng.normal(0, 0.01, size=(rows, width)), axis=0)),
        index=index,
        columns=assets,
    )
    return factors, closes


SPLIT_ROWS = [("train", 0, 72), ("validation", 72, 96), ("test", 96, 120)]


def tear(factors, closes, count=3, primary=1, maximum=5, mode="cross-sectional"):
    return compute_tearsheet(
        {"judge": {"quantiles": count}},
        factors,
        closes,
        {"primaryForwardBars": primary, "diagnosticForwardBars": [primary, maximum]},
        "forward-return",
        mode,
    )


def reference_cross_section(row, count):
    """Stable ascending order (ties by column), explicit leading-larger sizes."""
    columns = list(row.index)
    row = row.dropna()
    ordered = sorted(row.index, key=lambda a: (row[a], columns.index(a)))
    n = len(ordered)
    group = dict.fromkeys(ordered)
    if n >= count and row.nunique() >= count:
        position = 0
        for g in range(count):
            size = n // count + (1 if g < n % count else 0)
            for asset in ordered[position : position + size]:
                group[asset] = g + 1
            position += size
    return [
        {"asset": a, "factor": float(row[a]), "rank": n - p, "group": group[a]}
        for p, a in enumerate(ordered)
    ][::-1]


class TearSheetFormulaTests(unittest.TestCase):
    def test_reference_formula_parity_all_splits_and_lags(self):
        factors, closes = panel()
        hmax = 5
        for count in (5, 10):
            evidence = compute_tearsheet(
                {"judge": {"quantiles": count}},
                factors,
                closes,
                {"primaryForwardBars": 1, "diagnosticForwardBars": [1, hmax]},
                "forward-return",
                "cross-sectional",
            )
            for split, start, stop in [
                ("train", 0, 72),
                ("validation", 72, 96),
                ("test", 96, 120),
            ]:
                data = evidence["splits"][split]
                previous = None
                expected_returns, expected_turnover = [], []
                for i in range(start, stop - 1):
                    # qcut on distinct ordinal ranks is the straightforward
                    # reference binning; equal-sized, no ties in this panel.
                    groups = pd.qcut(
                        factors.iloc[i].rank(method="first"), count, labels=False
                    )
                    ret = closes.iloc[i + 1] / closes.iloc[i] - 1
                    means = ret.groupby(groups).mean().tolist()
                    expected_returns.append(means)
                    names = [set(groups.index[groups == q]) for q in range(count)]
                    if previous is not None:
                        expected_turnover.append(
                            [
                                len(now.difference(old)) / len(now)
                                for now, old in zip(names, previous)
                            ]
                        )
                    previous = names
                np.testing.assert_allclose(
                    [s["value"] for s in data["quantileMeans"]],
                    np.mean(expected_returns, axis=0),
                    atol=1e-9,
                    rtol=0,
                )
                np.testing.assert_allclose(
                    [s["value"] for s in data["meanTurnover"]],
                    np.mean(expected_turnover, axis=0),
                    atol=1e-9,
                    rtol=0,
                )
                for lag in range(1, hmax + 1):
                    rank_pairs = [
                        factors.iloc[i].rank().corr(factors.iloc[i - lag].rank())
                        for i in range(start + lag, stop)
                    ]
                    decay = [
                        factors.iloc[i]
                        .rank()
                        .corr((closes.iloc[i + lag] / closes.iloc[i] - 1).rank())
                        for i in range(start, stop - lag)
                    ]
                    self.assertAlmostEqual(
                        data["autocorrelation"][lag - 1]["value"],
                        np.mean(rank_pairs),
                        delta=1e-9,
                    )
                    self.assertAlmostEqual(
                        data["icDecay"][lag - 1]["value"], np.mean(decay), delta=1e-9
                    )
                    self.assertEqual(
                        data["icDecay"][lag - 1]["observations"], stop - start - lag
                    )
                expected = np.cumprod(1 + np.array(expected_returns), axis=0)
                np.testing.assert_allclose(
                    [r["groupCumulative"] for r in data["path"]],
                    expected,
                    atol=1e-9,
                    rtol=0,
                )
                self.assertIsNone(data["longShortNet"]["value"])

    def test_ties_sparse_refusal_and_short_sample(self):
        factors, closes = panel()
        factors.iloc[74] = 1
        factors.iloc[75, :17] = np.nan
        evidence = compute_tearsheet(
            {"judge": {"quantiles": 5}},
            factors,
            closes,
            {"primaryForwardBars": 1, "diagnosticForwardBars": [1, 5]},
            "forward-return",
            "cross-sectional",
        )
        validation = evidence["splits"]["validation"]
        self.assertEqual(validation["refusedBars"], 2)
        self.assertEqual(
            validation["path"][2]["timestamp"], factors.index[76].isoformat()
        )
        self.assertEqual(validation["path"][2]["turnover"], [None] * 5)
        self.assertTrue(validation["icDecay"][-1]["shortSample"])
        # Full-bar ranks followed by common-name Pearson, not re-ranking
        # after intersecting changing populations.
        ranks = factors.iloc[72:96].rank(axis=1)
        expected = [
            ranks.iloc[i].corr(ranks.iloc[i - 1])
            for i in range(1, len(ranks))
            if (ranks.iloc[i].notna() & ranks.iloc[i - 1].notna()).sum() >= 4
        ]
        self.assertAlmostEqual(
            validation["autocorrelation"][0]["value"],
            pd.Series(expected).mean(),
            delta=1e-9,
        )

    def test_cost_absence_zero_cost_and_opening_target_changes(self):
        factors, closes = panel()
        f = factors.iloc[:3]
        outcomes = (closes.shift(-1) / closes - 1).iloc[:3]
        cost = {"baseCostBps": 10, "model": "linear-traded-notional-v1"}
        rows, _ = group_path(f, outcomes, 5, cost)
        self.assertEqual(rows[0]["tradedNotional"], 2)
        self.assertAlmostEqual(rows[0]["net"], rows[0]["gross"] - 0.002)
        previous = {}
        for i, row in enumerate(rows):
            ordered = f.iloc[i].sort_values(kind="mergesort").index
            current = {a: -0.25 for a in ordered[:4]} | {a: 0.25 for a in ordered[-4:]}
            turnover = sum(
                abs(current.get(a, 0) - previous.get(a, 0))
                for a in current.keys() | previous.keys()
            )
            self.assertAlmostEqual(
                row["net"], row["gross"] - turnover * 0.001, delta=1e-12
            )
            previous = current
        self.assertIsNone(group_path(f, outcomes, 5)[0][0]["net"])
        self.assertEqual(
            group_path(f, outcomes, 5, {"baseCostBps": 0})[0][0]["net"],
            rows[0]["gross"],
        )
        self.assertIsNone(
            published_cost_model({"dependencies": {"paths": []}}, Path("."))
        )
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "strategies").mkdir()
            (root / "strategies/portfolio-mandate.json").write_text(
                json.dumps(
                    {
                        "implementationPolicy": {
                            "baseCostBps": 7,
                            "costModel": "linear-traded-notional-v1",
                        }
                    }
                )
            )
            model = published_cost_model(
                {"dependencies": {"paths": ["strategies/portfolio-mandate.json"]}}, root
            )
            self.assertEqual(model["baseCostBps"], 7)
            (root / "request.json").write_text(
                json.dumps({"portfolioPolicy": {"baseCostBps": 3}})
            )
            request_study = {
                "dependencies": {"paths": ["request.json"]},
                "research_request": {"path": "request.json"},
            }
            self.assertEqual(
                published_cost_model(request_study, root)["baseCostBps"], 3
            )

    def test_default_ordinal_bins_and_temporal_boundary(self):
        self.assertEqual(quantile_count({"judge": {}}), 3)
        for invalid in (True, 4, "5", None):
            with self.assertRaises(ValueError):
                quantile_count({"judge": {"quantiles": invalid}})
        f, c = panel()
        e = compute_tearsheet(
            {"judge": {}},
            f,
            c,
            {"primaryForwardBars": 1, "diagnosticForwardBars": [1]},
            "forward-return",
            "single-asset-temporal",
        )
        self.assertEqual(e["status"], "protocol-unavailable")
        with self.assertRaisesRegex(ValueError, "10 quantiles require"):
            compute_tearsheet(
                {"judge": {"quantiles": 10}},
                f.iloc[:, :5],
                c.iloc[:, :5],
                {"primaryForwardBars": 1, "diagnosticForwardBars": [1]},
                "forward-return",
                "cross-sectional",
            )
        # Intentional difference from qcut: first groups receive the extra name.
        rows, _ = group_path(f.iloc[:1, :7], (c.shift(-1) / c - 1).iloc[:1, :7], 3)
        self.assertEqual(rows[0]["groupSizes"], [3, 2, 2])


class SignalDelayAndCrossSectionTests(unittest.TestCase):
    def test_signal_delay_reference_parity_and_delay_zero_identity(self):
        factors, closes = panel()
        for count in (3, 5, 10):
            for primary, maximum in ((1, 5), (2, 6)):
                evidence = tear(factors, closes, count, primary, maximum)
                self.assertEqual(evidence["schemaVersion"], 3)
                for split, start, stop in SPLIT_ROWS:
                    data = evidence["splits"][split]
                    delays = data["signalDelay"]
                    self.assertEqual(
                        [d["delay"] for d in delays], list(range(maximum + 1))
                    )
                    for k, entry in enumerate(delays):
                        # Factor k rows earlier vs the primary outcome now;
                        # both bars inside the split's primary-purged window.
                        reference = [
                            factors.iloc[i - k]
                            .rank()
                            .corr(
                                (closes.iloc[i + primary] / closes.iloc[i] - 1).rank()
                            )
                            for i in range(start + k, stop - primary)
                        ]
                        self.assertEqual(entry["observations"], len(reference))
                        self.assertEqual(len(reference), stop - start - primary - k)
                        self.assertAlmostEqual(
                            entry["value"], np.mean(reference), delta=1e-9
                        )
                    same = data["icDecay"][primary - 1]
                    self.assertEqual(same["horizon"], primary)
                    self.assertEqual(
                        {k: v for k, v in delays[0].items() if k != "delay"},
                        {k: v for k, v in same.items() if k != "horizon"},
                    )

    def test_signal_delay_never_reads_another_split(self):
        factors, closes = panel()
        rng = np.random.default_rng(17)
        before = tear(factors, closes)["splits"]
        for rows, untouched, touched in (
            (slice(64, 72), ("validation", "test"), "train"),
            (slice(88, 96), ("test",), "validation"),
        ):
            changed = factors.copy()
            changed.iloc[rows] = rng.normal(size=changed.iloc[rows].shape)
            after = tear(changed, closes)["splits"]
            for split in untouched:
                self.assertEqual(
                    after[split]["signalDelay"], before[split]["signalDelay"]
                )
            self.assertNotEqual(
                after[touched]["signalDelay"], before[touched]["signalDelay"]
            )

    def test_latest_cross_section_ranks_groups_and_ties(self):
        factors, closes = panel()
        factors.iloc[-3:] = np.nan
        factors.iloc[116, :2] = np.nan
        factors.iloc[116, [3, 7, 12]] = 0.25
        factors.iloc[116, [5, 9]] = -0.5
        outcome = pd.DataFrame(
            [np.arange(20, dtype=float)],
            index=factors.index[[116]],
            columns=factors.columns,
        )
        for count in (3, 5, 10):
            cross = tear(factors, closes, count)["latestCrossSection"]
            self.assertEqual(cross["timestamp"], factors.index[116].isoformat())
            self.assertEqual(cross["split"], "test")
            self.assertEqual(
                (cross["quantiles"], cross["total"], cross["ranked"]), (count, 18, 18)
            )
            self.assertEqual(
                cross["assets"], reference_cross_section(factors.iloc[116], count)
            )
            self.assertEqual(
                [r["asset"] for r in cross["assets"] if r["factor"] == 0.25],
                ["A12", "A07", "A03"],
            )
            self.assertNotIn("outcome", json.dumps(cross))
            # Same members as group_path would form on that bar.
            rows, refused = group_path(factors.iloc[[116]], outcome, count)
            self.assertEqual(refused, 0)
            members = [
                [int(r["asset"][1:]) for r in cross["assets"] if r["group"] == g]
                for g in range(1, count + 1)
            ]
            self.assertEqual(rows[0]["groupSizes"], [len(m) for m in members])
            self.assertEqual(
                rows[0]["groupReturns"], [float(np.mean(m)) for m in members]
            )

    def test_latest_cross_section_refused_cap_and_unavailable(self):
        factors, closes = panel()
        factors.iloc[119] = [1.0] * 10 + [2.0] * 10
        cross = tear(factors, closes, 3)["latestCrossSection"]
        self.assertIsNone(cross["split"])  # the last bar is purged
        self.assertEqual([r["rank"] for r in cross["assets"]], list(range(1, 21)))
        self.assertEqual({r["group"] for r in cross["assets"]}, {None})
        self.assertEqual(cross["assets"], reference_cross_section(factors.iloc[119], 3))
        factors.iloc[119, 2:] = np.nan
        cross = tear(factors, closes, 3)["latestCrossSection"]
        self.assertEqual((cross["total"], cross["ranked"]), (2, 2))
        self.assertEqual([r["group"] for r in cross["assets"]], [None, None])
        unavailable = tear(factors, closes, mode="single-asset-temporal")
        self.assertIsNone(unavailable["latestCrossSection"])
        with self.assertRaisesRegex(ValueError, "no finite value"):
            tear(factors * np.nan, closes)
        wide, wide_closes = panel(rows=30, width=300)
        cross = tear(wide, wide_closes, 10, maximum=2)["latestCrossSection"]
        full = reference_cross_section(wide.iloc[-1], 10)
        # The 256 highest of 300 ranked names are listed; both counts published.
        self.assertEqual((cross["total"], cross["ranked"]), (256, 300))
        self.assertEqual(cross["assets"], full[:256])

    def test_cross_section_validator_size_and_ranked_bounds(self):
        names = [f"N{i:03}" for i in range(300)]
        window = {"signalStart": "2021-01-01", "signalEnd": "2021-01-02"}
        metrics = {
            "prediction_universe": {"prediction_assets": names},
            "split_protocol": {
                "splits": {
                    "train": {"start": "2020-01-01"},
                    "test": {"end": "2020-12-31"},
                },
                "horizons": {"1": dict.fromkeys(SPLITS, window)},
            },
        }

        def cross(listed, **extra):
            return {
                "timestamp": "2020-06-01T00:00:00",
                "split": None,
                "quantiles": 3,
                "total": listed,
                "assets": [
                    {
                        "asset": names[i],
                        "factor": -float(i),
                        "rank": i + 1,
                        "group": None,
                    }
                    for i in range(listed)
                ],
                **extra,
            }

        # A capped list, a complete one, and an earlier version 2 header.
        for valid in (cross(256, ranked=300), cross(40, ranked=40), cross(40)):
            _validate_cross_section(valid, 3, metrics, 1)
        with self.assertRaisesRegex(ValueError, "Invalid cross-section size"):
            _validate_cross_section(cross(257), 3, metrics, 1)
        for invalid in (
            cross(256, ranked=255),  # fewer ranked than listed
            cross(255, ranked=300),  # a capped list lists the full cap
            cross(40, ranked=41),  # an uncapped list lists every ranked name
            cross(256, ranked=301),  # more ranked than the prediction universe
            cross(40, ranked=40.0),
            cross(1, ranked=True),
        ):
            with self.subTest(ranked=invalid["ranked"], listed=invalid["total"]):
                with self.assertRaisesRegex(ValueError, "Invalid ranked count"):
                    _validate_cross_section(invalid, 3, metrics, 1)


class TearSheetRunTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        cls.workspace, cls.project, cls.run_context = make_lab(Path(cls.directory.name))

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def test_new_run_published_and_full_history_reconciled_before_sampling(self):
        run = load_run(self.project, self.run_context.result["id"])
        evidence = load_tearsheet(run, point_limit=40)
        self.assertEqual(evidence["quantiles"], 3)
        self.assertEqual(evidence["status"], "available")
        self.assertLessEqual(len(evidence["splits"]["train"]["path"]), 40)
        diagnostics = load_factor_diagnostics(self.project, run.result["id"])
        jsonschema.validate(diagnostics, FACTOR_DIAGNOSTICS_JSON_SCHEMA)
        self.assertEqual(diagnostics["tearSheet"]["status"], "available")

    def test_study_parameter_validation_and_absent_serialization(self):
        raw = json.loads((self.run_context.root_dir / "inputs/study.json").read_text())
        definition = parse_study_definition(raw, Path("study.json"))
        self.assertEqual(definition.to_dict(), raw)
        self.assertIsNone(definition.judge.quantiles)
        for invalid in (True, 4, 10, "5", None):
            changed = deepcopy(raw)
            changed["judge"]["quantiles"] = invalid
            # The six-asset teaching population also refuses deciles.
            with self.assertRaises(AutoQuantValidationError):
                parse_study_definition(changed, Path("study.json"))
        changed = deepcopy(raw)
        changed["judge"]["quantiles"] = 5
        jsonschema.validate(changed, STUDY_JSON_SCHEMA)
        self.assertEqual(
            parse_study_definition(changed, Path("study.json")).judge.quantiles, 5
        )

    def test_missing_pair_and_legacy_are_distinct(self):
        run = deepcopy(self.run_context)
        run.result["artifacts"] = [
            a for a in run.result["artifacts"] if a["kind"] != "factor-tear-sheet"
        ]
        with self.assertRaises(AutoQuantValidationError):
            load_tearsheet(run)
        run.result["metrics"].pop("factor_tear_sheet")
        self.assertEqual(load_tearsheet(run)["status"], "not-published")

    def test_rehashed_semantic_tampering_rejected(self):
        # Work on a copy; never mutate the shared immutable Run fixture.
        import shutil
        from dataclasses import replace

        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "run"
            shutil.copytree(self.run_context.root_dir, target)
            run = replace(self.run_context, root_dir=target)
            artifact = target / "artifacts/factor-tear-sheet.json"
            payload = json.loads(artifact.read_text())
            payload["evidence"]["splits"]["validation"]["path"][0][
                "grossCumulative"
            ] += 0.1
            artifact.write_text(json.dumps(payload))
            rehash_run(target)
            run = replace(
                run, manifest=json.loads((target / "manifest.json").read_text())
            )
            with self.assertRaisesRegex(
                AutoQuantValidationError, "Cumulative path mismatch"
            ):
                load_tearsheet(run)

    def tampered(self, mutate):
        """Copy the Run, mutate its artifact, re-reconcile the metric, rehash."""
        import shutil
        from dataclasses import replace

        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        target = Path(directory.name) / "run"
        shutil.copytree(self.run_context.root_dir, target)
        artifact = target / "artifacts/factor-tear-sheet.json"
        payload = json.loads(artifact.read_text())
        mutate(payload, payload["evidence"])
        artifact.write_text(json.dumps(payload))
        result = json.loads((target / "result.json").read_text())
        result["metrics"]["factor_tear_sheet"] = summary_of(payload["evidence"])
        (target / "result.json").write_text(json.dumps(result))
        rehash_run(target)
        manifest = json.loads((target / "manifest.json").read_text())
        return replace(
            self.run_context, root_dir=target, result=result, manifest=manifest
        )

    def test_new_run_publishes_version_three_signal_delay_and_cross_section(self):
        payload = json.loads(
            (self.run_context.root_dir / "artifacts/factor-tear-sheet.json").read_text()
        )
        self.assertEqual(payload["schemaVersion"], 3)
        self.assertEqual(payload["evidence"]["schemaVersion"], 3)
        summary = self.run_context.result["metrics"]["factor_tear_sheet"]
        self.assertEqual(summary["schemaVersion"], 3)
        self.assertIn("delayHalfLife", summary["splits"]["validation"])
        self.assertNotIn("assets", summary["latestCrossSection"])
        self.assertIn("signalDelay", summary["splits"]["validation"])
        evidence = load_tearsheet(load_run(self.project, self.run_context.result["id"]))
        primary, maximum = evidence["primaryHorizon"], evidence["maximumLag"]
        universe = self.run_context.result["metrics"]["prediction_universe"]
        for data in evidence["splits"].values():
            self.assertEqual(len(data["signalDelay"]), maximum + 1)
            self.assertEqual(
                data["signalDelay"][0]["value"], data["icDecay"][primary - 1]["value"]
            )
        cross = evidence["latestCrossSection"]
        self.assertEqual(cross["quantiles"], 3)
        self.assertLessEqual(
            {r["asset"] for r in cross["assets"]}, set(universe["prediction_assets"])
        )
        self.assertNotIn(None, [r["group"] for r in cross["assets"]])
        self.assertEqual(cross["ranked"], cross["total"])
        self.assertEqual(summary["latestCrossSection"]["ranked"], cross["ranked"])

    def test_version_two_without_ranked_count_stays_readable(self):
        def earlier(payload, evidence):
            del evidence["latestCrossSection"]["ranked"]

        cross = load_tearsheet(self.tampered(earlier))["latestCrossSection"]
        self.assertNotIn("ranked", cross)
        self.assertEqual(cross["total"], len(cross["assets"]))

    def frozen_judge(self, **judge):
        """Copy the Run with `judge` merged into its frozen Study, rehashed."""
        import shutil
        from dataclasses import replace

        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        target = Path(directory.name) / "run"
        shutil.copytree(self.run_context.root_dir, target)
        path = target / "inputs/study.json"
        study = json.loads(path.read_text())
        study["judge"].update(judge)
        path.write_text(json.dumps(study))
        rehash_run(target)
        manifest = json.loads((target / "manifest.json").read_text())
        return replace(self.run_context, root_dir=target, manifest=manifest)

    def test_frozen_bars_per_year_is_checked_like_the_study(self):
        study = json.loads(
            (self.run_context.root_dir / "inputs/study.json").read_text()
        )
        self.assertNotIn("periods_per_year", study["judge"])
        for data in load_tearsheet(self.run_context)["splits"].values():
            self.assertIsNone(data["derived"]["periodsPerYear"])
        declared = load_tearsheet(self.frozen_judge(periods_per_year=252))
        for data in declared["splits"].values():
            self.assertEqual(data["derived"]["periodsPerYear"], 252)
        for bad in (0, 525601, "252", True, None, float("nan")):
            with self.subTest(periods_per_year=bad):
                with self.assertRaises(AutoQuantValidationError) as refused:
                    load_tearsheet(self.frozen_judge(periods_per_year=bad))
                issue = refused.exception.issues[0]
                self.assertEqual(issue.code, "factor.periods-per-year")
                self.assertTrue(issue.path.endswith("study.json"), issue.path)

    def test_version_one_artifact_reads_with_null_new_fields(self):
        def downgrade(payload, evidence):
            payload["schemaVersion"] = evidence["schemaVersion"] = 1
            del evidence["latestCrossSection"]
            for data in evidence["splits"].values():
                del data["signalDelay"]
                del data["delayHalfLife"]

        old = load_tearsheet(self.tampered(downgrade))
        new = load_tearsheet(self.run_context)
        self.assertEqual(old["schemaVersion"], 1)
        self.assertIsNone(old["latestCrossSection"])
        self.assertEqual(
            {s: d["signalDelay"] for s, d in old["splits"].items()},
            dict.fromkeys(("train", "validation", "test")),
        )
        drop = ("schemaVersion", "latestCrossSection", "artifact")
        for read in (old, new):
            for key in drop:
                read.pop(key)
            for data in read["splits"].values():
                data.pop("signalDelay")
                data.pop("delayHalfLife")
        self.assertEqual(old, new)

    def test_version_two_artifact_reads_with_null_half_life(self):
        def downgrade(payload, evidence):
            payload["schemaVersion"] = evidence["schemaVersion"] = 2
            for data in evidence["splits"].values():
                del data["delayHalfLife"]

        old = load_tearsheet(self.tampered(downgrade))
        new = load_tearsheet(self.run_context)
        self.assertEqual(old["schemaVersion"], 2)
        for split, data in old["splits"].items():
            self.assertIsNone(data["delayHalfLife"])
            self.assertEqual(data["signalDelay"], new["splits"][split]["signalDelay"])

    def test_tampered_version_three_evidence_rejected(self):
        def at(split, key):
            return lambda p, e: e["splits"][split][key]

        def cross(e):
            return e["latestCrossSection"]

        rows = cross(
            json.loads(
                (
                    self.run_context.root_dir / "artifacts/factor-tear-sheet.json"
                ).read_text()
            )["evidence"]
        )["assets"]
        self.assertNotIn(None, [r["group"] for r in rows])
        self.assertNotEqual(rows[0]["group"], rows[-1]["group"])
        self.assertGreater(rows[0]["factor"], rows[1]["factor"])

        def swap_groups(p, e):
            first, last = cross(e)["assets"][0], cross(e)["assets"][-1]
            first["group"], last["group"] = last["group"], first["group"]

        def over_population(p, e):
            # The last delay, so the delay-0 identity is untouched; the entry
            # stays a valid statistic, only above its split's bound.
            entry = e["splits"]["validation"]["signalDelay"][-1]
            entry.update(observations=100_000, shortSample=False)
            if entry["value"] is None:
                entry["value"] = 0.1

        def swap_ranks(p, e):
            first, second = cross(e)["assets"][:2]
            first["rank"], second["rank"] = 2, 1

        def swap_factors(p, e):
            first, second = cross(e)["assets"][:2]
            first["factor"], second["factor"] = second["factor"], first["factor"]

        def flip_delay_zero(p, e):
            entry = e["splits"]["validation"]["signalDelay"][0]
            entry["value"] = -entry["value"] if entry["value"] else 0.5

        cases = {
            "Invalid signal-delay entry": [
                lambda p, e: at("validation", "signalDelay")(p, e)[0].update(
                    delay=False
                ),
                lambda p, e: at("validation", "signalDelay")(p, e)[1].update(
                    delay=True
                ),
                lambda p, e: at("train", "signalDelay")(p, e)[1].update(delay=1.0),
                lambda p, e: at("test", "signalDelay")(p, e)[0].update(pValue=0.01),
                lambda p, e: at("test", "signalDelay")(p, e)[1].pop("shortSample"),
            ],
            "Incomplete signal-delay axis": [
                lambda p, e: at("validation", "signalDelay")(p, e).pop(),
                lambda p, e: at("test", "signalDelay")(p, e).pop(0),
            ],
            "Signal delay 0 differs from primary-horizon IC": [flip_delay_zero],
            "Correlation out of bounds": [
                lambda p, e: at("train", "signalDelay")(p, e)[1].update(value=1.5)
            ],
            "Statistic exceeds split population": [over_population],
            "Cross-section rank order mismatch": [swap_ranks, swap_factors],
            "Foreign or duplicate cross-section asset": [
                lambda p, e: cross(e)["assets"][0].update(asset="ZZZ"),
                lambda p, e: cross(e)["assets"][1].update(
                    asset=cross(e)["assets"][0]["asset"]
                ),
            ],
            "Invalid cross-section groups": [
                lambda p, e: cross(e)["assets"][0].update(group=4),
                lambda p, e: cross(e)["assets"][-1].update(group=0),
                lambda p, e: cross(e)["assets"][0].update(group=None),
                swap_groups,
            ],
            "Invalid latest cross-section": [
                lambda p, e: cross(e).update(extra=1),
                lambda p, e: cross(e).pop("split"),
                lambda p, e: cross(e).update(timestamp=20240101),
            ],
            "Invalid cross-section row": [
                lambda p, e: cross(e)["assets"][0].update(extra=1),
            ],
            "Nonfinite tear-sheet number": [
                lambda p, e: cross(e)["assets"][0].update(factor=float("inf")),
                lambda p, e: cross(e)["assets"][0].update(factor="1"),
            ],
            "Invalid cross-section size": [
                lambda p, e: cross(e).update(total=cross(e)["total"] + 1),
                lambda p, e: cross(e).update(assets=[], total=0),
            ],
            "Invalid ranked count": [
                lambda p, e: cross(e).update(ranked=cross(e)["ranked"] + 1),
                lambda p, e: cross(e).update(ranked=cross(e)["ranked"] - 1),
                lambda p, e: cross(e).update(ranked=float(cross(e)["ranked"])),
            ],
            "Cross-section outside the panel": [
                lambda p, e: cross(e).update(timestamp="1900-01-01T00:00:00"),
            ],
            "Cross-section quantiles differ": [
                lambda p, e: cross(e).update(quantiles=5)
            ],
            "Cross-section split mismatch": [
                lambda p, e: cross(e).update(
                    split="train" if cross(e)["split"] != "train" else "test"
                )
            ],
            "Artifact input/version mismatch": [
                lambda p, e: e.update(schemaVersion=1),
                lambda p, e: (p.update(schemaVersion=4), e.update(schemaVersion=4)),
                lambda p, e: (p.update(schemaVersion=True), e.update(schemaVersion=1)),
            ],
            "Version/keys mismatch": [
                lambda p, e: e.pop("latestCrossSection"),
                lambda p, e: e["splits"]["train"].pop("signalDelay"),
                lambda p, e: e["splits"]["test"].pop("delayHalfLife"),
                lambda p, e: (p.update(schemaVersion=1), e.update(schemaVersion=1)),
                lambda p, e: (p.update(schemaVersion=2), e.update(schemaVersion=2)),
            ],
            "Invalid half-life record": [
                lambda p, e: e["splits"]["validation"]["delayHalfLife"].update(extra=1),
            ],
            "Unknown half-life shape": [
                lambda p, e: e["splits"]["validation"]["delayHalfLife"].update(
                    shape="trending"
                ),
            ],
            "Incomplete half-life interval axis": [
                lambda p, e: e["splits"]["validation"]["delayHalfLife"][
                    "intervals"
                ].pop(),
            ],
        }
        for message, mutations in cases.items():
            for mutate in mutations:
                with self.subTest(message=message):
                    with self.assertRaisesRegex(AutoQuantValidationError, message):
                        load_tearsheet(self.tampered(mutate))

    def test_sample_existing_studies_keep_absent_serialization(self):
        root = Path(__file__).resolve().parents[1]
        for path in (root / "projects/sample-research-desk/studies").glob(
            "*/study.json"
        ):
            raw = json.loads(path.read_text())
            self.assertEqual(quantile_count(raw), 3)
            self.assertNotIn("quantiles", raw["judge"])
            self.assertEqual(parse_study_definition(raw, path).to_dict(), raw)
