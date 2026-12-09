"""Package P cases 9, 9b and 10–19, at the Judge-facing API boundary."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from time import perf_counter

import numpy as np
import pandas as pd

from autoquant.data.cross_section_contract import (
    METHOD,
    TABLE_PATH,
    canonical_table_bytes,
)
from autoquant.factor.factor_claims import build_factor_claim
from autoquant.factor.factor_cross_section import (
    declare_cross_section,
    mask_components,
    publish_cross_section,
    winsor_bounds,
)
from autoquant.factor.factor_runtime import FactorRuntimeError
from autoquant.factor.factor_tearsheet import compute_tearsheet


MODE = "cross-sectional"
CLAIM = build_factor_claim(None)
INPUT_HASH = "ab" * 32
SPLITS = ("train", "validation", "test")
REMOVALS = (
    "notMember",
    "suspended",
    "specialTreatment",
    "limitLocked",
    "newlyListed",
    "onePriceBar",
    "candidateMissing",
    "unlabelled",
    "smallGroup",
    "belowMinimum",
)
BAR_COLUMNS = (
    "timestamp",
    "split",
    "observed",
    *REMOVALS,
    "evaluated",
    "paired",
    "tableMembers",
    "coveredMembers",
    "clippedLow",
    "clippedHigh",
    "tied",
    "tieCut",
    "zeroed",
    "exitBarFlagged",
)
NEUTRALIZE = {"neutralize": {"groups": "industry"}}


def panel(values, names=None):
    array = np.array(values, dtype=float)
    if array.ndim == 1:
        array = np.tile(array, (20, 1))
    dates = pd.date_range("2024-02-26", periods=len(array), name="timestamp")
    if names is None:
        names = [f"s{i:03}" for i in range(array.shape[1])]
    return pd.DataFrame(array, index=dates, columns=list(names))


def prices_and_frames(raw):
    rng = np.random.default_rng(963)
    prices = raw.copy()
    prices.iloc[:, :] = 100 * np.exp(rng.normal(0, 0.01, raw.shape).cumsum(axis=0))
    frames = {
        a: pd.DataFrame(
            {
                "timestamp": raw.index,
                "open": close,
                "high": close + 1,
                "low": close - 1,
                "close": close,
                "volume": 10_000 + 10 * close,
            }
        )
        for a, close in ((a, prices[a].to_numpy()) for a in raw)
    }
    return prices, frames


def day(raw, position):
    return raw.index[position].date().isoformat()


def interval(raw, asset, first=0, last=-1, **extra):
    return {"asset": asset, "from": day(raw, first), "to": day(raw, last), **extra}


def table(raw, **sections):
    return {
        "schemaVersion": 1,
        "kind": "autoquant-factor-cross-section-table",
        "name": "Dated test records",
        "source": {
            "name": "caller",
            "retrievedAt": day(raw, -1),
            "sourceUri": "urn:test:dated-records",
            "terms": "internal",
        },
        "coverage": {"start": day(raw, 0), "end": day(raw, -1)},
        **sections,
    }


def industries(raw, labels):
    return {
        "industry": {
            "labels": [
                interval(raw, a, label=g) for a, g in zip(raw, labels, strict=True) if g
            ]
        }
    }


def full_protocol(raw):
    names = raw.columns
    universe = {
        "name": "index",
        "coverage": "complete",
        "membership": "changes-in-window",
    }
    status = {
        r: {"intervals": [interval(raw, names[i], 4, 8)]}
        for i, r in enumerate(("suspended", "special-treatment", "limit-locked"), 1)
    }
    records = table(
        raw,
        universes={
            "index": {
                "members": [
                    interval(raw, a, 3 if i == 0 else 0) for i, a in enumerate(names)
                ]
            }
        },
        status=status,
        listed={
            a: day(raw, 0) if i == 4 else "2000-01-01" for i, a in enumerate(names)
        },
        groups=industries(raw, [f"sector{i // 8}" for i in range(len(names))]),
    )
    fields = {
        "universe": universe,
        "exclude": [
            "limit-locked",
            "newly-listed",
            "one-price-bar",
            "special-treatment",
            "suspended",
        ],
        "min_listed_days": 30,
        "winsorize_tail_bps": 500,
        **NEUTRALIZE,
    }
    return records, fields


def split_masks(raw, horizon=1):
    n = len(raw)
    cuts = (0, int(n * 0.6), int(n * 0.8), n)
    positions = np.arange(n)
    return {
        split: pd.Series(
            (positions >= lo) & (positions + horizon < hi), index=raw.index
        )
        for split, lo, hi in zip(SPLITS, cuts[:-1], cuts[1:], strict=True)
    }


def strict_constant(token):
    raise ValueError(f"Non-JSON numeric constant in published evidence: {token}")


class FactorCrossSectionTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.artifacts = self.root / "artifacts"
        self.artifacts.mkdir()

    def study(self, raw, fields, records=None, quantiles=3):
        declaration = {"method": METHOD, **fields}
        if records is not None:
            data = canonical_table_bytes(records)
            target = self.root / TABLE_PATH
            target.parent.mkdir(exist_ok=True)
            target.write_bytes(data)
            declaration["table"] = {
                "path": TABLE_PATH,
                "sha256": hashlib.sha256(data).hexdigest(),
            }
        return {
            "judge": {"cross_section": declaration, "quantiles": quantiles},
            "dataset": {
                "universe": list(raw),
                "time_range": {"start": day(raw, 0), "end": day(raw, -1)},
            },
            "subject": {"kind": "factor"},
            "dependencies": {"paths": [TABLE_PATH] if records is not None else []},
        }

    def evidence(self, study, summary, evaluated, outcomes, masks):
        artifact = self.artifacts / "factor-cross-section.json"
        self.assertLessEqual(artifact.stat().st_size, 8 * 1024 * 1024)
        payload = json.loads(
            artifact.read_text(encoding="utf-8"), parse_constant=strict_constant
        )
        self.assertEqual(payload["schemaVersion"], 1)
        self.assertEqual(payload["inputHash"], INPUT_HASH)
        evidence = payload["evidence"]
        self.assertEqual(
            summary,
            {k: v for k, v in evidence.items() if k not in ("barColumns", "bars")},
        )
        self.assertEqual(summary["declared"], study["judge"]["cross_section"])
        self.assertEqual(summary["method"], METHOD)
        self.assertEqual(
            summary["authority"], "protocol-accounting; counts are diagnostic-only"
        )
        self.assertEqual(
            summary["statusBar"], "signal-bar-equals-entry-bar-close-to-close"
        )
        self.assertEqual(
            summary["constants"],
            {
                "minimumNames": 4,
                "minimumGroupNames": 2,
                "relativeZeroTolerance": 1e-12,
            },
        )
        self.assertEqual(
            summary["tieAccounting"], "primary-horizon-undelayed-paired-set"
        )
        self.assertEqual(summary["components"], "eligibility-mask-only-raw-values")
        self.assertEqual(evidence["barColumns"], list(BAR_COLUMNS))
        bars = pd.DataFrame(evidence["bars"], columns=evidence["barColumns"])
        self.assertEqual(
            bars.timestamp.tolist(), evaluated.index.strftime("%Y-%m-%d").tolist()
        )
        labels = np.full(len(bars), "purged", dtype=object)
        evaluated_cells = evaluated.notna()
        np.testing.assert_array_equal(bars.evaluated, evaluated_cells.sum(axis=1))
        np.testing.assert_array_equal(
            bars.paired, (evaluated_cells & outcomes.notna()).sum(axis=1)
        )
        np.testing.assert_array_equal(
            bars.observed, bars[list(REMOVALS)].sum(axis=1) + bars.evaluated
        )
        for split, mask in masks.items():
            selected = mask.to_numpy()
            labels[selected] = split
            rows = bars.loc[selected]
            stats = summary["splits"][split]
            self.assertEqual(stats["bars"], len(rows))
            self.assertEqual(stats["barsEvaluated"], (rows.evaluated > 0).sum())
            self.assertEqual(stats["observedCells"], rows.observed.sum())
            self.assertEqual(stats["evaluatedCells"], rows.evaluated.sum())
            self.assertEqual(stats["pairedCells"], rows.paired.sum())
            if stats["observedCells"]:
                self.assertAlmostEqual(
                    stats["lossShare"],
                    1 - stats["evaluatedCells"] / stats["observedCells"],
                )
            self.assertEqual(stats["removed"], rows[list(REMOVALS)].sum().to_dict())
            for field in (
                "clippedLow",
                "clippedHigh",
                "zeroed",
                "tied",
                "exitBarFlagged",
            ):
                self.assertEqual(stats[field], rows[field].sum())
            self.assertEqual(stats["tieCutBars"], rows.tieCut.sum())
        np.testing.assert_array_equal(bars.split, labels)
        return bars

    def evaluate(self, raw, study, frames=None, outcomes=None, masks=None, horizon=1):
        if frames is None:
            _, frames = prices_and_frames(raw)
        if outcomes is None:
            closes = pd.DataFrame(
                {a: f.set_index("timestamp").close for a, f in frames.items()}
            ).reindex_like(raw)
            outcomes = closes.shift(-horizon) / closes - 1
        if masks is None:
            masks = split_masks(raw, horizon)
        evaluated, state = declare_cross_section(
            study, raw, frames, MODE, CLAIM, self.root
        )
        summary = publish_cross_section(
            state, evaluated, outcomes, masks, horizon, INPUT_HASH, self.artifacts
        )
        bars = self.evidence(study, summary, evaluated, outcomes, masks)
        return evaluated, bars, summary

    def test_09_worked_mask_counts_first_removal_on_observed_rows_only(self):
        raw = panel([0.8, -0.2, 1.5, 0.1, 0.4, -0.9, np.nan, np.nan], "ABCDEFGH")
        t = 7  # 2024-03-04; C's membership ended on February 29.
        _, frames = prices_and_frames(raw)
        frames["H"] = frames["H"].drop(index=t)
        frames["E"].loc[t, "low"] = frames["E"].loc[t, "high"]
        records = table(
            raw,
            universes={
                "index": {
                    "members": [
                        interval(raw, a, last=3 if a == "C" else -1) for a in raw
                    ]
                }
            },
            status={
                "suspended": {"intervals": [interval(raw, a, t, t + 1) for a in "CD"]}
            },
            listed={a: "2024-02-01" if a == "F" else "2000-01-01" for a in raw},
        )
        study = self.study(
            raw,
            {
                "universe": {
                    "name": "index",
                    "coverage": "partial",
                    "membership": "changes-in-window",
                },
                "exclude": ["newly-listed", "one-price-bar", "suspended"],
                "min_listed_days": 60,
            },
            records,
        )
        out, bars, summary = self.evaluate(raw, study, frames)
        expected = dict.fromkeys(REMOVALS, 0)
        expected.update(
            notMember=1,
            suspended=1,
            newlyListed=1,
            onePriceBar=1,
            candidateMissing=1,
            belowMinimum=2,
        )
        self.assertEqual(bars.loc[t, list(REMOVALS)].to_dict(), expected)
        self.assertEqual(
            bars.loc[t, ["observed", "evaluated", "paired"]].tolist(), [7, 0, 0]
        )
        self.assertTrue(out.iloc[t].isna().all())
        self.assertEqual(summary["table"]["source"], records["source"])
        self.assertEqual(summary["table"]["coverage"], records["coverage"])
        self.assertEqual(
            summary["table"]["sha256"],
            study["judge"]["cross_section"]["table"]["sha256"],
        )
        self.assertIs(summary["table"]["authenticated"], False)
        self.assertIn("partial-universe-coverage", summary["limits"])
        self.assertIn("suspended-rule-needs-observed-rows", summary["limits"])

    def test_09_worked_percentiles_and_group_centres(self):
        raw = panel([-9, -1.2, -0.8, -0.5, -0.1, 0, 0.3, 0.4, 0.9, 1.1, 6])
        for tail, lo, hi in [
            (500, -5.1, 3.55),
            (250, -7.05, 4.775),
            (100, -8.22, 5.51),
        ]:
            with self.subTest(tail=tail):
                out, bars, summary = self.evaluate(
                    raw, self.study(raw, {"winsorize_tail_bps": tail})
                )
                np.testing.assert_allclose(out, raw.clip(lo, hi), rtol=0, atol=1e-14)
                self.assertTrue(bars[["clippedLow", "clippedHigh"]].eq(1).all().all())
                self.assertIsNone(summary["table"])
        for values, labels, fields, expected in [
            ([1, 3, 2, 10, 14], "aaabb", NEUTRALIZE, [-1, 1, 0, -2, 2]),
            ([0.1, 0.1, 0.1, 10, 14], "aaabb", NEUTRALIZE, [0, 0, 0, -2, 2]),
            (
                [1, 3, 2, 40, 10, 14, 12, 11, 5, 6, 4, -30],
                "aaaabbbbcccc",
                {**NEUTRALIZE, "winsorize_tail_bps": 500},
                [
                    -6.925,
                    -4.925,
                    -5.925,
                    17.451875,
                    -1.75,
                    2.25,
                    0.25,
                    -0.75,
                    4.4875,
                    5.4875,
                    3.4875,
                    -17.539375,
                ],
            ),
        ]:
            with self.subTest(values=values):
                raw = panel(values)
                study = self.study(
                    raw, fields, table(raw, groups=industries(raw, labels))
                )
                out, bars, _ = self.evaluate(raw, study)
                np.testing.assert_allclose(
                    out, np.tile(expected, (len(raw), 1)), rtol=0, atol=1e-14
                )
                if values[0] == 0.1:
                    self.assertTrue(out.iloc[:, :3].eq(0).all().all())
                    self.assertTrue(bars.zeroed.eq(3).all())

    def test_09b_relative_tolerance_is_scale_invariant_in_values_and_evidence(self):
        raw = panel(np.random.default_rng(119).normal(size=(32, 12)))
        raw.iloc[0, :3] = [1e-13, 3e-13, 2e-13]
        raw.iloc[1, :3] = 0.1
        records = table(raw, groups=industries(raw, "aaabbbcccddd"))
        for clip in ({}, {"winsorize_tail_bps": 250}):
            with self.subTest(clip=clip):
                study = self.study(raw, NEUTRALIZE | clip, records)
                out, bars, summary = self.evaluate(raw, study)
                scaled, scaled_bars, scaled_summary = self.evaluate(raw * 2**-40, study)
                self.assertEqual(
                    scaled.to_numpy().tobytes(), (out * 2**-40).to_numpy().tobytes()
                )
                np.testing.assert_array_equal(out.iloc[0, :3] != 0, [True, True, False])
                pd.testing.assert_frame_equal(bars, scaled_bars, check_exact=True)
                self.assertEqual(summary, scaled_summary)

    def test_10_each_bar_fits_its_own_transform(self):
        raw = panel(np.random.default_rng(28).normal(size=(24, 12)))
        study = self.study(
            raw,
            NEUTRALIZE | {"winsorize_tail_bps": 500},
            table(raw, groups=industries(raw, "aaaabbbbcccc")),
        )
        changed = -1000 * raw
        t = 10
        changed.iloc[t] = raw.iloc[t]
        out, _, _ = self.evaluate(raw, study)
        after, _, _ = self.evaluate(changed, study)
        self.assertEqual(
            out.iloc[t].to_numpy().tobytes(), after.iloc[t].to_numpy().tobytes()
        )
        self.assertFalse(out.iloc[t + 1].equals(after.iloc[t + 1]))

    def test_11_test_only_changes_preserve_validation_with_every_subkey(self):
        raw = panel(np.random.default_rng(72).normal(size=(180, 24)))
        records, fields = full_protocol(raw)
        study = self.study(raw, fields, records)
        prices, frames = prices_and_frames(raw)
        frames[raw.columns[5]].loc[4, "low"] = frames[raw.columns[5]].loc[4, "high"]
        first_test = int(len(raw) * 0.8)
        changed = raw.copy()
        changed.iloc[first_test:] *= -1
        changed_prices = prices.copy()
        scales = np.linspace(0.7, 1.4, len(raw.columns))
        changed_prices.iloc[first_test:] *= scales
        changed_frames = {a: f.copy() for a, f in frames.items()}
        for i, a in enumerate(raw):
            changed_frames[a].loc[first_test:, ["open", "high", "low", "close"]] *= (
                scales[i]
            )
        horizon = {"primaryForwardBars": 1, "diagnosticForwardBars": [1, 5, 10]}
        before, _, before_summary = self.evaluate(
            raw, study, frames, prices.shift(-1) / prices - 1
        )
        after, _, after_summary = self.evaluate(
            changed,
            study,
            changed_frames,
            changed_prices.shift(-1) / changed_prices - 1,
        )
        self.assertEqual(
            before_summary["splits"]["validation"],
            after_summary["splits"]["validation"],
        )
        # The complete pre-test factor history and all validation pairs used by
        # the Judge must agree, not just an average that could hide offsetting errors.
        pd.testing.assert_frame_equal(
            before.iloc[:first_test], after.iloc[:first_test], check_exact=True
        )
        for h in horizon["diagnosticForwardBars"]:
            selected = split_masks(raw, h)["validation"]
            pd.testing.assert_frame_equal(
                (prices.shift(-h) / prices - 1).loc[selected],
                (changed_prices.shift(-h) / changed_prices - 1).loc[selected],
                check_exact=True,
            )
        sheets = [
            compute_tearsheet(study, factor, close, horizon, "forward-return", MODE)
            for factor, close in ((before, prices), (after, changed_prices))
        ]
        validation = sheets[0]["splits"]["validation"]
        self.assertGreater(len(validation["path"]), 20)
        self.assertTrue(
            all(item["observations"] >= 20 for item in validation["icDecay"])
        )
        self.assertEqual(validation, sheets[1]["splits"]["validation"])
        self.assertNotEqual(
            sheets[0]["splits"]["test"]["icDecay"],
            sheets[1]["splits"]["test"]["icDecay"],
        )

    def test_12_mask_before_fit_and_components_keep_raw_values(self):
        raw = panel(np.random.default_rng(990).normal(size=(20, 12)))
        a, b, *_ = raw.columns
        records = table(
            raw,
            groups=industries(raw, "aaaabbbbcccc"),
            universes={
                "index": {
                    "members": [interval(raw, s, 5 if s == a else 0) for s in raw]
                }
            },
            status={"suspended": {"intervals": [interval(raw, b, 0, 4)]}},
        )
        study = self.study(
            raw,
            {
                "universe": {
                    "name": "index",
                    "coverage": "partial",
                    "membership": "changes-in-window",
                },
                "exclude": ["suspended"],
                "winsorize_tail_bps": 500,
                **NEUTRALIZE,
            },
            records,
        )
        _, frames = prices_and_frames(raw)
        before, state = declare_cross_section(
            study, raw, frames, MODE, CLAIM, self.root
        )
        changed = raw.copy()
        changed.loc[raw.index[:5], [a, b]] = [1e100, -1e100]
        after, _ = declare_cross_section(study, changed, frames, MODE, CLAIM, self.root)
        self.assertTrue(before.iloc[:5, :2].isna().all().all())
        self.assertTrue(before.iloc[:5, 2:].notna().all().all())
        self.assertEqual(before.to_numpy().tobytes(), after.to_numpy().tobytes())
        components = {"volume": 100 * raw + 5, "reversal": -raw}
        masked = mask_components(components, state)
        self.assertEqual(set(masked), set(components))
        for name, values in components.items():
            pd.testing.assert_frame_equal(
                masked[name], values.where(before.notna()), check_exact=True
            )

    def test_13_asset_order_changes_neither_centres_nor_evidence(self):
        raw = panel(np.random.default_rng(12).normal(size=(30, 16)))
        # Ordinary sequential summation can drop the unit between opposite extremes.
        raw.iloc[0, :4] = [1e16, 1, -1e16, 4e6]
        records = table(raw, groups=industries(raw, "aaaabbbbccccdddd"))
        order = np.random.default_rng(93).permutation(raw.columns)
        _, frames = prices_and_frames(raw)
        for clip in ({}, {"winsorize_tail_bps": 500}):
            with self.subTest(clip=clip):
                study = self.study(raw, NEUTRALIZE | clip, records)
                out, bars, summary = self.evaluate(raw, study, frames)
                if not clip:
                    self.assertEqual(out.iloc[0, 3], 2_999_999.75)
                reordered, other_bars, other_summary = self.evaluate(
                    raw[order], study, frames
                )
                self.assertEqual(
                    out.to_numpy().tobytes(),
                    reordered[raw.columns].to_numpy().tobytes(),
                )
                pd.testing.assert_frame_equal(bars, other_bars, check_exact=True)
                self.assertEqual(summary, other_summary)

    def test_14_status_masks_only_signal_date_not_exit_price(self):
        raw = panel([1, 2, 3, 4, 5, 6], "ABCDEF")
        h, t = 2, 5
        prices, frames = prices_and_frames(raw)
        returns = prices.shift(-h) / prices - 1
        original_returns = returns.copy()
        baseline, baseline_rows, _ = self.evaluate(
            raw,
            self.study(raw, {"exclude": ["one-price-bar"]}),
            frames,
            returns,
            horizon=h,
        )
        for flagged in (t, t + h):
            study = self.study(
                raw,
                {"exclude": ["suspended"]},
                table(
                    raw,
                    status={
                        "suspended": {
                            "intervals": [interval(raw, "A", flagged, flagged)]
                        }
                    },
                ),
            )
            out, bars, _ = self.evaluate(raw, study, frames, returns, horizon=h)
            expected = raw.copy()
            expected.iloc[flagged, 0] = np.nan
            pd.testing.assert_frame_equal(out, expected, check_exact=True)
            if flagged == t + h:
                pd.testing.assert_series_equal(
                    out.iloc[t], baseline.iloc[t], check_exact=True
                )
                self.assertEqual(bars.loc[t, "paired"], baseline_rows.loc[t, "paired"])
                self.assertEqual(baseline_rows.loc[t, "exitBarFlagged"], 0)
            self.assertEqual(bars.loc[flagged, "suspended"], 1)
            self.assertEqual(
                bars.loc[flagged - h, ["paired", "exitBarFlagged"]].tolist(), [6, 1]
            )
            self.assertEqual(bars.loc[t - h, "paired"], 6)
            pd.testing.assert_frame_equal(returns, original_returns, check_exact=True)
            for a in prices:
                np.testing.assert_array_equal(frames[a].close, prices[a])

    def test_15_one_price_on_next_bar_does_not_mask_today(self):
        raw = panel([1, 2, 3, 4, 5, 6], "ABCDEF")
        _, frames = prices_and_frames(raw)
        study = self.study(raw, {"exclude": ["one-price-bar"]})
        t = 8
        before, _, _ = self.evaluate(raw, study, frames)
        frames["B"].loc[t + 1, ["high", "low"]] = frames["B"].loc[t + 1, "close"]
        after, bars, _ = self.evaluate(raw, study, frames)
        self.assertEqual(
            before.iloc[t].to_numpy().tobytes(), after.iloc[t].to_numpy().tobytes()
        )
        self.assertTrue(np.isnan(after.iloc[t + 1]["B"]))
        self.assertEqual(
            bars.loc[t, ["paired", "onePriceBar", "exitBarFlagged"]].tolist(), [6, 0, 1]
        )
        self.assertEqual(bars.loc[t + 1, ["paired", "onePriceBar"]].tolist(), [5, 1])

    def test_16a_tail_bound_for_every_fully_paired_size(self):
        cases = 0
        for n in range(4, 257):
            values = np.arange(n, dtype=float)
            for tail in (100, 250, 500):
                tied_at_bound = tail * (n - 1) // 10_000 + 1
                lo, hi = winsor_bounds(values, tail)
                clipped = np.clip(values, lo, hi)
                self.assertEqual(np.count_nonzero(clipped == lo), tied_at_bound)
                self.assertEqual(np.count_nonzero(clipped == hi), tied_at_bound)
                for groups in (3, 5, 10):
                    if n >= groups:
                        self.assertLessEqual(
                            tied_at_bound, n // groups, (n, tail, groups)
                        )
                        cases += 1
        self.assertEqual(cases, 2256)

    def test_16bcd_ties_use_actual_paired_names_and_stable_group_edges(self):
        rng = np.random.default_rng(878)
        raw = panel(rng.normal(size=(64, 21)))
        raw.iloc[0] = np.arange(21)
        study = self.study(raw, {"winsorize_tail_bps": 500}, quantiles=10)
        outcomes = panel(rng.normal(size=raw.shape))
        _, full, _ = self.evaluate(raw, study, outcomes=outcomes)
        self.assertTrue(full.tieCut.eq(0).all())
        self.assertTrue(full.tied.eq(4).all())
        sparse = outcomes.mask(rng.uniform(size=raw.shape) < 0.15)
        sparse.iloc[0] = outcomes.iloc[0]
        sparse.iloc[0, [5, 11]] = (
            np.nan
        )  # 19 pairs: the highest group's only place splits a tie.
        # A refused bar can still contain tied names, but has no group edges.
        raw.iloc[1] = np.arange(21) % 4
        sparse.iloc[1] = outcomes.iloc[1]
        masks = split_masks(raw)
        masks["train"].iloc[5] = False  # A supplied gap, not a 60/20/20 boundary.
        out, rows, summary = self.evaluate(raw, study, outcomes=sparse, masks=masks)
        self.assertEqual(rows.loc[1, ["tied", "tieCut"]].tolist(), [21, 0])
        self.assertEqual(rows.loc[5, "split"], "purged")
        self.assertGreater(rows.loc[5, "paired"], 0)
        self.assertEqual(
            rows.loc[0, ["evaluated", "paired", "tied", "tieCut"]].tolist(),
            [21, 19, 4, 1],
        )
        expected_cuts = []
        for i in range(len(raw)):
            paired = (
                out.iloc[i]
                .where(sparse.iloc[i].notna())
                .dropna()
                .sort_values(kind="stable")
            )
            groups = np.array_split(paired.to_numpy(), 10)
            cut = int(
                paired.nunique() >= 10
                and any(a[-1] == b[0] for a, b in zip(groups, groups[1:]))
            )
            expected_cuts.append(cut)
            self.assertEqual(rows.loc[i, "tied"], paired.duplicated(keep=False).sum())
            self.assertEqual(rows.loc[i, "tieCut"], cut)
        train = rows.split.eq("train")
        self.assertGreater(summary["splits"]["train"]["tieCutBars"], 0)
        self.assertEqual(
            summary["splits"]["train"]["tieCutBars"],
            np.asarray(expected_cuts)[train].sum(),
        )

    def test_16e_demeaned_rank_ties_can_cross_an_interior_edge(self):
        raw = panel(range(1, 9))
        study = self.study(
            raw, NEUTRALIZE, table(raw, groups=industries(raw, "abcabcdd"))
        )
        out, rows, _ = self.evaluate(raw, study, outcomes=raw)
        np.testing.assert_array_equal(
            out.iloc[0], [-1.5, -1.5, -1.5, 1.5, 1.5, 1.5, -0.5, 0.5]
        )
        self.assertTrue(rows.tied.eq(6).all())
        self.assertTrue(rows.tieCut.eq(1).all())

    def test_17_three_survivors_singleton_unlabelled_and_unknown_age(self):
        raw = panel([1, 2, 3, 4, 5, 6, 7], "ABCDEFG")
        records = table(
            raw,
            groups=industries(
                raw, ["bank", "bank", "bank", "solo", None, "bank", "bank"]
            ),
            listed={a: "2020-01-01" for a in "ABCDEG"},
        )
        # G is old enough on this date, but the candidate cannot score it.
        raw.iloc[5, -1] = np.nan
        study = self.study(
            raw,
            {**NEUTRALIZE, "exclude": ["newly-listed"], "min_listed_days": 60},
            records,
        )
        out, bars, summary = self.evaluate(raw, study)
        self.assertEqual(
            bars.loc[
                5,
                [
                    "newlyListed",
                    "unlabelled",
                    "smallGroup",
                    "candidateMissing",
                    "belowMinimum",
                    "evaluated",
                ],
            ].tolist(),
            [1, 1, 1, 1, 3, 0],
        )
        self.assertTrue(out.iloc[5].isna().all())
        self.assertEqual(out.iloc[4].dropna().index.tolist(), list("ABCG"))
        self.assertEqual(summary["splits"]["train"]["barsBelowMinimum"], 1)

    def test_18_absent_key_returns_same_object_and_creates_nothing(self):
        raw = panel(range(6))
        _, frames = prices_and_frames(raw)
        study = self.study(raw, {})
        del study["judge"]["cross_section"]
        before = set(self.root.rglob("*"))
        out, state = declare_cross_section(study, raw, frames, MODE, CLAIM, self.root)
        self.assertIs(out, raw)
        self.assertIsNone(state)
        self.assertEqual(set(self.root.rglob("*")), before)

    def test_19_full_declaration_and_publication_within_six_seconds(self):
        raw = panel(np.random.default_rng(914).normal(size=(2500, 256)))
        prices, frames = prices_and_frames(raw)
        raw.iloc[5, 10] = np.nan
        frames[raw.columns[5]].loc[5, "low"] = frames[raw.columns[5]].loc[5, "high"]
        records, fields = full_protocol(raw)
        study = self.study(raw, fields, records, quantiles=10)
        outcomes = prices.shift(-1) / prices - 1
        masks = split_masks(raw)
        start = perf_counter()
        evaluated, state = declare_cross_section(
            study, raw, frames, MODE, CLAIM, self.root
        )
        summary = publish_cross_section(
            state, evaluated, outcomes, masks, 1, INPUT_HASH, self.artifacts
        )
        elapsed = perf_counter() - start
        # Fixture generation and verification are outside the clock; disk publication is inside.
        rows = self.evidence(study, summary, evaluated, outcomes, masks)
        self.assertEqual(rows.shape[0], 2500)
        self.assertEqual(rows.observed.sum(), 640_000)
        self.assertEqual(
            summary["population"], {"datasetAssets": 256, "predictionAssets": 256}
        )
        np.testing.assert_array_equal(
            rows.tableMembers, np.where(np.arange(2500) < 3, 255, 256)
        )
        np.testing.assert_array_equal(rows.coveredMembers, rows.tableMembers)
        self.assertEqual(summary["table"]["universe"]["changesInWindow"], 1)
        self.assertEqual(summary["table"]["groups"]["changesInWindow"], 0)
        self.assertIn("group-labels-constant-in-window", summary["limits"])
        self.assertEqual(rows.evaluated.sum(), 640_000 - (3 + 3 * 5 + 30 + 1 + 1))
        self.assertEqual(
            rows.loc[
                5,
                [
                    "suspended",
                    "specialTreatment",
                    "limitLocked",
                    "newlyListed",
                    "onePriceBar",
                    "candidateMissing",
                ],
            ].tolist(),
            [1] * 6,
        )
        self.assertGreater(rows.clippedLow.sum(), len(rows))
        self.assertGreater(rows.clippedHigh.sum(), len(rows))
        self.assertFalse(evaluated.iloc[-1].equals(raw.iloc[-1]))
        self.assertEqual(rows.iloc[-1].paired, 0)
        self.assertLessEqual(
            elapsed, 6.0, f"declare + publish took {elapsed:.3f}s on 256 × 2,500"
        )

    def test_declared_cross_section_refuses_non_daily_bars(self):
        raw = panel(range(4))
        days = raw.index
        status = {"limit-locked": {"intervals": [interval(raw, raw.columns[0])]}}
        study = self.study(
            raw, {"exclude": ["limit-locked"]}, table(raw, status=status)
        )
        for case, index in (
            (
                "hourly UTC",
                pd.date_range(days[0], periods=len(days), freq="h", tz="UTC"),
            ),
            ("midnight UTC", days.tz_localize("UTC")),
            ("non-midnight", days + pd.Timedelta(hours=1)),
            ("duplicate date", days[:-1].insert(1, days[0])),
        ):
            with self.subTest(case=case):
                raw.index = index
                _, frames = prices_and_frames(raw)
                with self.assertRaisesRegex(
                    FactorRuntimeError, r"study\.cross-section-daily"
                ) as failure:
                    declare_cross_section(study, raw, frames, MODE, CLAIM, self.root)
                self.assertEqual(failure.exception.code, "factor.cross-section-binding")

    def test_binding_rechecks_exact_file_bytes_and_claim_at_execution(self):
        raw = panel(range(8))
        _, frames = prices_and_frames(raw)
        study = self.study(
            raw, NEUTRALIZE, table(raw, groups=industries(raw, "aaaabbbb"))
        )
        with self.assertRaises(FactorRuntimeError) as failure:
            declare_cross_section(
                study, raw, frames, MODE, {"claim": "known-style-validation"}, self.root
            )
        self.assertEqual(failure.exception.code, "factor.cross-section-binding")
        path = self.root / TABLE_PATH
        path.write_bytes(
            path.read_bytes() + b"\n"
        )  # Equivalent JSON is not the declared file.
        with self.assertRaises(FactorRuntimeError) as failure:
            declare_cross_section(study, raw, frames, MODE, CLAIM, self.root)
        self.assertEqual(failure.exception.code, "factor.cross-section-binding")
        self.assertEqual(list(self.artifacts.iterdir()), [])
