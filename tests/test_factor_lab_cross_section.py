"""Factor Judge wiring (Package P cases 21–23); only the template starter is used."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from autoquant.data.cross_section_contract import TABLE_PATH, canonical_table_bytes
from autoquant.core.runs import execute_study
from autoquant.core.studies import load_study
from autoquant.core.templates import OHLCV_STUDY_ID
from tests.test_factor_lab import make_factor_lab


LEGACY_KINDS = {
    "factor-report",
    "factor-daily",
    "factor-quantiles",
    "factor-availability",
    "factor-qualification",
    "factor-components",
    "factor-validation-pairs",
    "factor-tear-sheet",
}
SECTORS = (("ALPHA", "BRAVO", "CHARLIE"), ("DELTA", "ECHO", "FOXTROT"))


def closes_for(project):
    sources = sorted((project.root_dir / "data" / "ohlcv").glob("*.csv"))
    return pd.DataFrame(
        {p.stem: pd.read_csv(p, index_col="timestamp")["close"] for p in sources}
    )


def raw_panels(closes):
    # The daily-only starter has one materialized component. It centres the factor
    # across ALL dataset names before the Judge applies any eligibility rules.
    momentum = closes / closes.shift(10) - 1.0
    return momentum, momentum.sub(momentum.mean(axis=1), axis=0)


def split_ic(factor, closes, horizon, split, *, rank):
    n = len(closes)
    train_end, validation_end = int(n * 0.60), int(n * 0.80)
    start, stop = {
        "train": (0, train_end),
        "validation": (train_end, validation_end),
        "test": (validation_end, n),
    }[split]
    # Slice BEFORE shifting: neither the split's last signal nor any other
    # signal may take its exit close from the following split.
    prices = closes.iloc[start:stop]
    target = prices.shift(-horizon) / prices - 1.0
    left = factor.iloc[start:stop].where(target.notna())
    right = target.where(left.notna())
    if rank:
        left, right = left.rank(axis=1), right.rank(axis=1)
    return left.corrwith(right, axis=1).where(left.count(axis=1) >= 4).dropna()


class LegacyFactorLabTests(unittest.TestCase):
    def test_default_artifact_kinds_and_legacy_metrics(self):
        with tempfile.TemporaryDirectory() as directory:
            _, project = make_factor_lab(directory)
            closes = closes_for(project)
            _, factor = raw_panels(closes)
            run = execute_study(project, OHLCV_STUDY_ID)
            self.assertEqual(run.result["status"], "succeeded", run.result["errors"])
            self.assertCountEqual(
                [artifact["kind"] for artifact in run.result["artifacts"]], LEGACY_KINDS
            )
            metrics = run.result["metrics"]
            self.assertNotIn("factor_cross_section", metrics)
            self.assertAlmostEqual(metrics["validation_mean_ic"], 0.0766439909297052)
            for horizon in (1, 5, 10):
                for split in ("train", "validation", "test"):
                    row = metrics["horizon_quality"][str(horizon)][split]
                    for rank, summary in ((True, row), (False, row["pearson_ic"])):
                        with self.subTest(horizon=horizon, split=split, rank=rank):
                            daily = split_ic(factor, closes, horizon, split, rank=rank)
                            self.assertEqual(summary["observations"], len(daily))
                            self.assertAlmostEqual(summary["mean_ic"], daily.mean(), 12)


# The production artifacts publish component summaries, not individual cells.
# Observe the panels at the diagnostics consumer in the real Judge subprocess;
# neither the starter, the panels, nor the returned evidence are replaced.
OBSERVING_JUDGE = """\
import sys
from pathlib import Path
from judges import ohlcv_factor as judge

original = judge._component_evidence

def observe(declarations, component_panels, factor_panel, *args, **kwargs):
    destination = Path(sys.argv[1])
    for key, frame in {"factor": factor_panel, **component_panels}.items():
        frame.to_csv(destination / (key + ".csv"), date_format="%Y-%m-%d", float_format="%.17g")
    return original(declarations, component_panels, factor_panel, *args, **kwargs)

judge._component_evidence = observe
judge.main()
"""


def declare_study(project, closes, label_start, capture):
    study = load_study(project, OHLCV_STUDY_ID)
    definition = study.definition.to_dict()
    start, end = closes.index[0], closes.index[-1]
    data = canonical_table_bytes(
        {
            "schemaVersion": 1,
            "kind": "autoquant-factor-cross-section-table",
            "name": "Synthetic sector labels",
            "source": {
                "name": "test",
                "retrievedAt": end,
                "sourceUri": "urn:test:sectors",
                "terms": "synthetic",
            },
            "coverage": {"start": start, "end": end},
            "groups": {
                "sector": {
                    "labels": [
                        {
                            "asset": asset,
                            "from": label_start if asset == "FOXTROT" else start,
                            "to": end,
                            "label": f"group-{i}",
                        }
                        for i, group in enumerate(SECTORS)
                        for asset in group
                    ]
                }
            },
        }
    )
    path = project.root_dir / TABLE_PATH
    path.parent.mkdir(exist_ok=True)
    path.write_bytes(data)
    observer = "judges/observe_components.py"
    (project.root_dir / observer).write_text(OBSERVING_JUDGE, encoding="utf-8")
    definition["judge"].update(
        cross_section={
            "method": "declared-cross-section-v1",
            "table": {"path": TABLE_PATH, "sha256": hashlib.sha256(data).hexdigest()},
            "neutralize": {"groups": "sector"},
        },
        entrypoint=observer,
        arguments=[str(capture)],
    )
    definition["judge"]["paths"].append(observer)
    definition["dependencies"]["paths"].append(TABLE_PATH)
    study.manifest_path.write_text(json.dumps(definition), encoding="utf-8")


class DeclaredFactorLabTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        _, project = make_factor_lab(temp.name)
        cls.closes = closes_for(project)
        cls.component, cls.raw = raw_panels(cls.closes)
        # A label first becomes known halfway through validation. The same asset
        # must disappear and reappear without losing its prior candidate history.
        label_start = cls.closes.index[7 * len(cls.closes) // 10]
        cls.masked = cls.raw.copy()
        cls.masked.loc[cls.masked.index < label_start, "FOXTROT"] = np.nan
        cls.expected = cls.masked.copy()
        for names in SECTORS:
            group = cls.masked[list(names)]
            cls.expected[list(names)] = group.sub(group.mean(axis=1), axis=0)
        cls.capture = Path(temp.name) / "diagnostic-inputs"
        cls.capture.mkdir()
        declare_study(project, cls.closes, label_start, cls.capture)
        cls.run_result = execute_study(project, OHLCV_STUDY_ID).result

    def test_declared_validation_ic_uses_masked_and_transformed_scores(self):
        result = self.run_result
        self.assertEqual(result["status"], "succeeded", result["errors"])
        self.assertCountEqual(
            [a["kind"] for a in result["artifacts"]],
            LEGACY_KINDS | {"factor-cross-section"},
        )
        expected = split_ic(
            self.expected, self.closes, 1, "validation", rank=True
        ).mean()
        for bypass in (self.raw, self.masked):
            control = split_ic(bypass, self.closes, 1, "validation", rank=True).mean()
            self.assertNotAlmostEqual(control, expected, places=8)
        self.assertAlmostEqual(
            result["metrics"]["validation_mean_ic"], expected, places=12
        )

    def test_actual_starter_components_are_raw_on_exact_declared_cells(self):
        result = self.run_result
        self.assertEqual(result["status"], "succeeded", result["errors"])
        self.assertEqual(
            result["metrics"]["factor_cross_section"]["components"],
            "eligibility-mask-only-raw-values",
        )
        self.assertEqual(
            {p.name for p in self.capture.iterdir()},
            {"factor.csv", "base_momentum_10.csv"},
        )

        def captured(name):
            return pd.read_csv(
                self.capture / f"{name}.csv",
                index_col="timestamp",
                float_precision="round_trip",
            )

        factor = captured("factor")
        component = captured("base_momentum_10")
        pd.testing.assert_frame_equal(factor.isna(), self.expected.isna())
        pd.testing.assert_frame_equal(component.isna(), factor.isna())
        pd.testing.assert_frame_equal(
            component, self.component.where(self.expected.notna()), check_exact=True
        )
        pd.testing.assert_frame_equal(factor, self.expected, rtol=1e-12, atol=1e-15)
