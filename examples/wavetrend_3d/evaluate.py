"""Bounded single-asset rank-IC comparison of WaveTrend 3D against baselines.

Usage (read-only on the data; writes one JSON file)::

    uv run python -X utf8 examples/wavetrend_3d/evaluate.py \
        --data staging/market-data/crypto-binance-1h-aligned-v1/BTC.csv \
        --asset BTC --output D:/tmp/wt3d-eval/btc-1h.json

The protocol mirrors the Factor Lab Judge's temporal mode without creating a
Project or Run: the dataset-fixed chronological 60/20/20 split, rows whose
forward target crosses a split boundary purged, the forward simple return
``close[t+h] / close[t] - 1``, within-split rank correlation, and Newey-West
inference on the per-bar contributions with lag ``h``. Every variant in
``candidate.VARIANTS`` is one counted trial; component ICs are diagnostics.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import math
import sys
from pathlib import Path
from types import ModuleType

import numpy as np
import pandas as pd

from autoquant.factor.factor_runtime import build_factor_panel, evaluate_factor
from autoquant.project_templates.ohlcv_factor_lab.factor_diagnostics import (
    forward_return_panels,
    hac_inference,
    purged_split_masks,
)


HERE = Path(__file__).resolve().parent
SPLITS = ("train", "validation", "test")


def _load(name: str, variant: str | None = None) -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        f"wt3d_eval_{name}_{(variant or 'default').replace('-', '_')}",
        HERE / f"{name}.py",
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if variant is not None:
        module.VARIANT = variant
    return module


def _contributions(factor: pd.Series, target: pd.Series, mask: pd.Series) -> pd.Series:
    selected = pd.DataFrame(
        {"factor": factor[mask.to_numpy()], "target": target[mask.to_numpy()]}
    ).dropna()
    if len(selected) < 3:
        return pd.Series(dtype=float)
    ranked = selected.rank(method="average", pct=True)
    left = ranked["factor"] - ranked["factor"].mean()
    right = ranked["target"] - ranked["target"].mean()
    denominator = math.sqrt(float((left**2).mean()) * float((right**2).mean()))
    if denominator <= 1e-12:
        return pd.Series(dtype=float)
    return left * right / denominator


def _split_ic(
    factor: pd.Series,
    target: pd.Series,
    masks: dict[str, pd.Series],
    horizon: int,
) -> dict[str, dict[str, float | int | None]]:
    result = {}
    for split in SPLITS:
        values = _contributions(factor, target, masks[split])
        hac = hac_inference(values, maximum_lag=horizon)
        result[split] = {
            "rank_ic": float(values.mean()) if len(values) else None,
            "observations": int(len(values)),
            "hac_t": hac["t_statistic"],
        }
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--asset", default="BTC")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--horizons", default="1,5,10,24")
    args = parser.parse_args()
    horizons = tuple(int(item) for item in args.horizons.split(","))

    raw = args.data.read_bytes()
    frame = pd.read_csv(args.data)
    frame["timestamp"] = pd.to_datetime(frame["timestamp"], utc=True)
    panel = build_factor_panel({args.asset: frame})
    index = pd.DatetimeIndex(panel["timestamp"])
    close = panel["close"].to_numpy(dtype=float)
    masks, protocol, _labels = purged_split_masks(index, horizons)
    closes = pd.DataFrame({args.asset: close}, index=index)
    targets = {
        horizon: values[args.asset].reset_index(drop=True)
        for horizon, values in forward_return_panels(closes, horizons).items()
    }
    masks = {
        horizon: {
            split: mask.reset_index(drop=True) for split, mask in by_split.items()
        }
        for horizon, by_split in masks.items()
    }

    reference = _load("pine_reference").reference_wavetrend_3d(close.tolist())
    candidate = _load("candidate")
    vectorised = candidate.wavetrend_3d(close)
    parity = {}
    for name, values in reference.items():
        expected = np.array([math.nan if v is None else v for v in values])
        actual = vectorised[name]
        same_mask = bool(np.array_equal(np.isnan(expected), np.isnan(actual)))
        finite = ~np.isnan(expected)
        parity[name] = {
            "missingMaskEqual": same_mask,
            "maxAbsDifference": float(
                np.max(np.abs(actual[finite] - expected[finite]))
            ),
        }

    trials = {}
    for variant in candidate.VARIANTS:
        evaluation = evaluate_factor(_load("candidate", variant), panel)
        factor = evaluation.values.reset_index(drop=True)
        trials[variant] = {
            "causalityCuts": list(evaluation.causality_cuts),
            "horizons": {
                str(h): _split_ic(factor, targets[h], masks[h], h) for h in horizons
            },
        }

    components = candidate.compute_factor_components(panel).reset_index(drop=True)
    diagnostics = {
        name: {
            str(h): {
                split: values["rank_ic"]
                for split, values in _split_ic(
                    components[name], targets[h], masks[h], h
                ).items()
            }
            for h in horizons
        }
        for name in components.columns
    }

    report = {
        "data": {
            "path": str(args.data),
            "sha256": hashlib.sha256(raw).hexdigest(),
            "rows": int(len(panel)),
            "first": index[0].isoformat(),
            "last": index[-1].isoformat(),
        },
        "protocol": {
            "splits": protocol["splits"],
            "target": "forward simple return close[t+h]/close[t]-1",
            "association": "within-split temporal Spearman (rank Pearson)",
            "inference": "Newey-West Bartlett, lag = horizon",
        },
        "countedTrials": len(trials),
        "trials": trials,
        "componentDiagnostics": diagnostics,
        "pineParity": parity,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    print(f"data sha256={report['data']['sha256']} rows={report['data']['rows']}")
    print(
        "pine parity max |diff| = "
        f"{max(item['maxAbsDifference'] for item in parity.values()):.3e}, "
        f"masks equal = {all(item['missingMaskEqual'] for item in parity.values())}"
    )
    print(f"counted trials = {len(trials)}")
    print("variant            h   train_ic  valid_ic   valid_t   test_ic    test_t")
    for variant, trial in trials.items():
        for horizon, splits in trial["horizons"].items():
            print(
                f"{variant:17s} {horizon:>3s} "
                f"{splits['train']['rank_ic']:+9.4f} "
                f"{splits['validation']['rank_ic']:+9.4f} "
                f"{splits['validation']['hac_t'] or float('nan'):+9.2f} "
                f"{splits['test']['rank_ic']:+9.4f} "
                f"{splits['test']['hac_t'] or float('nan'):+9.2f}"
            )
    return 0


if __name__ == "__main__":
    sys.exit(main())
