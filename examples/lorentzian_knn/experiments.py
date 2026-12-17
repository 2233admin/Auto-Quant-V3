"""Method experiments for the Lorentzian KNN candidate (plan issue #53).

Read-only diagnostics, not Judge evidence and not counted trials. They use the
train split (first 60% of bars, the Factor Lab's fixed boundary) whenever a
forward return is involved, so validation and test stay unseen.

    python -X utf8 examples/lorentzian_knn/experiments.py kernel BTC.csv
    python -X utf8 examples/lorentzian_knn/experiments.py search BTC.csv
    python -X utf8 examples/lorentzian_knn/experiments.py synthetic-runtime
    python -X utf8 examples/lorentzian_knn/experiments.py canary
    python -X utf8 examples/lorentzian_knn/experiments.py costs BTC.csv         --splits <run>/artifacts/daily-factor-evidence.csv [--include-test]

CSV inputs need ``open``, ``high``, ``low`` and ``close`` columns in time order.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import time
import types
from collections import deque
from pathlib import Path

import numpy as np
import pandas as pd


HERE = Path(__file__).resolve().parent
TRAIN_SHARE = 0.6
HORIZONS = (1, 4, 12, 24)


def load_candidate() -> types.ModuleType:
    spec = importlib.util.spec_from_file_location(
        "lorentzian_candidate", HERE / "candidate.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


LC = load_candidate()


def read_ohlc(path: Path) -> tuple[np.ndarray, ...]:
    frame = pd.read_csv(path)
    return tuple(
        frame[column].to_numpy(dtype=float)
        for column in ("open", "high", "low", "close")
    )


def rank_ic(values: np.ndarray, close: np.ndarray, horizon: int, stop: int) -> float:
    forward = pd.Series(close).shift(-horizon) / pd.Series(close) - 1.0
    frame = (
        pd.DataFrame({"score": values, "forward": forward})
        .iloc[: stop - horizon]
        .dropna()
    )
    return round(float(frame["score"].rank().corr(frame["forward"].rank())), 4)


def centred_kernel(
    src: np.ndarray, start_at_bar: int = LC.KERNEL_REGRESSION_LEVEL
) -> np.ndarray:
    """Symmetric rational-quadratic smoother: reads up to 26 future bars."""

    denominator = float(LC.KERNEL_LOOKBACK**2) * 2.0 * LC.KERNEL_RELATIVE_WEIGHT
    current = np.zeros(src.shape)
    cumulative = np.zeros(src.shape)
    for lag in range(-(start_at_bar + 1), start_at_bar + 2):
        weight = (1.0 + lag**2 / denominator) ** (-LC.KERNEL_RELATIVE_WEIGHT)
        if lag >= 0:
            current[lag:] += src[: len(src) - lag] * weight
            cumulative[lag:] += weight
        else:
            current[:lag] += src[-lag:] * weight
            cumulative[:lag] += weight
    return current / cumulative


def kernel_experiment(ohlc: tuple[np.ndarray, ...]) -> dict:
    close = ohlc[3]
    stop = int(len(close) * TRAIN_SHARE)
    model = LC.lorentzian_frame(*ohlc)
    direction = np.where(
        np.isnan(model["features"]).any(axis=1), np.nan, model["direction"]
    )
    result = {"bars": len(close), "train_bars": stop, "horizons": list(HORIZONS)}
    for name, estimate in (
        ("endpoint", model["yhat1"]),
        ("centred", centred_kernel(close)),
    ):
        slope = np.full(len(close), np.nan)
        slope[1:] = np.sign(estimate[1:] - estimate[:-1])
        gated = np.where(direction == slope, direction, 0.0)
        result[name] = {
            "kernel_slope_rank_ic": [rank_ic(slope, close, h, stop) for h in HORIZONS],
            "direction_gated_by_kernel_rank_ic": [
                rank_ic(gated, close, h, stop) for h in HORIZONS
            ],
        }
    result["inflation_kernel_slope"] = [
        round(c - e, 4)
        for c, e in zip(
            result["centred"]["kernel_slope_rank_ic"],
            result["endpoint"]["kernel_slope_rank_ic"],
        )
    ]
    result["inflation_gated_direction"] = [
        round(c - e, 4)
        for c, e in zip(
            result["centred"]["direction_gated_by_kernel_rank_ic"],
            result["endpoint"]["direction_gated_by_kernel_rank_ic"],
        )
    ]
    result["prefix_audit_first_3000_bars"] = {
        f"{name}-{kind}": _audit(ohlc, 3000, kernel, kind)
        for name, kernel in (
            ("endpoint", LC.rational_quadratic_kernel),
            ("centred", centred_kernel),
        )
        for kind in ("rate", "sign")
    }
    return result


def _audit(ohlc: tuple[np.ndarray, ...], bars: int, kernel, kind: str) -> str:
    from autoquant.factor.factor_runtime import FactorRuntimeError, evaluate_factor

    def compute_factor(panel: pd.DataFrame) -> pd.Series:
        estimate = kernel(panel["close"].to_numpy(dtype=float))
        slope = np.full(len(estimate), np.nan)
        if kind == "rate":
            slope[1:] = estimate[1:] / estimate[:-1] - 1.0
        else:
            slope[1:] = np.sign(estimate[1:] - estimate[:-1])
        return pd.Series(slope, index=panel.index)

    panel = pd.DataFrame(
        {
            "asset": "X",
            "timestamp": pd.date_range("2024-01-01", periods=bars, freq="h", tz="UTC"),
            "open": ohlc[0][:bars],
            "high": ohlc[1][:bars],
            "low": ohlc[2][:bars],
            "close": ohlc[3][:bars],
            "volume": 1.0,
        }
    )
    module = types.ModuleType("kernel_probe")
    module.compute_factor = compute_factor
    try:
        evaluate_factor(module, panel)
    except FactorRuntimeError as error:
        return error.code
    return "passed"


def queue_distance_percentile(ohlc: tuple[np.ndarray, ...], every: int = 97) -> float:
    """Mean within-window distance percentile of upstream's final queue."""

    features = LC.feature_matrix(*ohlc[1:])
    eligible = ~np.isnan(features).any(axis=1) & (
        np.arange(len(features)) % LC.SCAN_STRIDE != 0
    )
    queue: deque[float] = deque()
    percentiles = []
    for t, window in enumerate(LC._windows(len(features), LC.MAX_BARS_BACK, 0, False)):
        if np.isnan(features[t]).any():
            continue
        candidates = LC._distances(features, t, window)[eligible[window]]
        threshold, position = -1.0, 0
        while position < candidates.size:
            hits = candidates[position:] >= threshold
            offset = int(hits.argmax())
            if not hits[offset]:
                break
            position += offset
            threshold = float(candidates[position])
            queue.append(threshold)
            if len(queue) > LC.NEIGHBORS:
                threshold = queue[round(LC.NEIGHBORS * 0.75)]
                queue.popleft()
            position += 1
        if t > LC.MAX_BARS_BACK and t % every == 0:
            ordered = np.sort(candidates)
            percentiles.append(
                np.mean(np.searchsorted(ordered, list(queue)) / ordered.size)
            )
    return round(float(np.mean(percentiles)), 4)


def search_experiment(ohlc: tuple[np.ndarray, ...]) -> dict:
    close = ohlc[3]
    stop = int(len(close) * TRAIN_SHARE)
    timings = {}
    votes = {}
    for search in ("approximate", "exact"):
        started = time.perf_counter()
        model = LC.lorentzian_frame(*ohlc, search=search)
        timings[search] = round(time.perf_counter() - started, 2)
        votes[search] = np.where(model["ready"], model["prediction"], np.nan)
    both = ~np.isnan(votes["approximate"]) & ~np.isnan(votes["exact"])
    approximate, exact = votes["approximate"][both], votes["exact"][both]
    nonzero = (approximate != 0) & (exact != 0)
    return {
        "bars": len(close),
        "seconds": timings,
        "sign_agreement_all_bars": round(
            float((np.sign(approximate) == np.sign(exact)).mean()), 4
        ),
        "sign_agreement_nonzero": round(
            float((np.sign(approximate[nonzero]) == np.sign(exact[nonzero])).mean()), 4
        ),
        "vote_rank_correlation": round(
            float(pd.Series(approximate).rank().corr(pd.Series(exact).rank())), 4
        ),
        "approximate_queue_distance_percentile": queue_distance_percentile(ohlc),
        "train_rank_ic_h4": {
            name: rank_ic(values, close, 4, stop) for name, values in votes.items()
        },
        "train_rank_ic_by_horizon": {
            name: [rank_ic(values, close, h, stop) for h in HORIZONS]
            for name, values in votes.items()
        },
    }


def synthetic_walk(
    bars: int, seed: int, persistence: float = 0.0
) -> tuple[np.ndarray, ...]:
    state = np.random.RandomState(seed)
    shocks = state.standard_t(5, bars) * 0.008
    returns = np.zeros(bars)
    for i in range(bars):
        returns[i] = persistence * returns[max(0, i - 4) : i].sum() + shocks[i]
    close = 100.0 * np.exp(np.cumsum(returns))
    open_ = np.concatenate(([100.0], close[:-1]))
    span = np.abs(state.normal(0, 1, bars)) * 0.004 * close
    return (
        open_,
        np.maximum(open_, close) + span,
        np.minimum(open_, close) - span,
        close,
    )


def synthetic_runtime(bars: int = 35_000) -> dict:
    from autoquant.factor.factor_runtime import evaluate_factor

    ohlc = synthetic_walk(bars, 9)
    result = {
        "bars": bars,
        "lorentzian_frame_seconds": {},
        "evaluate_factor_seconds": {},
    }
    for search in ("approximate", "exact"):
        started = time.perf_counter()
        LC.lorentzian_frame(*ohlc, search=search)
        result["lorentzian_frame_seconds"][search] = round(
            time.perf_counter() - started, 2
        )
    panel = pd.DataFrame(
        {
            "asset": "SYN",
            "timestamp": pd.date_range("2022-01-01", periods=bars, freq="h", tz="UTC"),
            "open": ohlc[0],
            "high": ohlc[1],
            "low": ohlc[2],
            "close": ohlc[3],
            "volume": 1.0,
        }
    )
    for variant in ("lorentzian-vote", "exact-knn-vote"):
        module = load_candidate()
        module.VARIANT = variant
        started = time.perf_counter()
        evaluate_factor(module, panel)
        result["evaluate_factor_seconds"][variant] = round(
            time.perf_counter() - started, 1
        )
    return result


def canary(bars: int = 1200, seeds: tuple[int, ...] = (1, 2, 3)) -> dict:
    """In-sample IC and prefix-audit detection for labels shifted into the future."""

    from autoquant.factor.factor_runtime import FactorRuntimeError, evaluate_factor

    result = {}
    for search in ("exact", "approximate"):
        for shift in (0, 1, 2, 4):
            ics, audits = [], []
            for seed in seeds:
                ohlc = synthetic_walk(bars, seed)
                options = {
                    "label_mode": "forward",
                    "search": search,
                    "label_shift": shift,
                }
                model = LC.lorentzian_frame(*ohlc, **options)
                values = np.where(model["ready"], model["prediction"], np.nan)
                ics.append(rank_ic(values, ohlc[3], 4, bars))

                def compute_factor(panel, options=options):
                    frame = LC.lorentzian_frame(
                        *(
                            panel[c].to_numpy(dtype=float)
                            for c in ("open", "high", "low", "close")
                        ),
                        **options,
                    )
                    return pd.Series(
                        np.where(frame["ready"], frame["prediction"], np.nan),
                        index=panel.index,
                    )

                module = types.ModuleType("canary_probe")
                module.compute_factor = compute_factor
                panel = pd.DataFrame(
                    {
                        "asset": "SYN",
                        "timestamp": pd.date_range(
                            "2024-01-01", periods=bars, freq="h", tz="UTC"
                        ),
                        "open": ohlc[0],
                        "high": ohlc[1],
                        "low": ohlc[2],
                        "close": ohlc[3],
                        "volume": 1.0,
                    }
                )
                try:
                    evaluate_factor(module, panel)
                    audits.append("passed")
                except FactorRuntimeError as error:
                    audits.append(error.code)
            result[f"{search}-shift{shift}"] = {
                "rank_ic_h4_by_seed": ics,
                "mean_rank_ic_h4": round(float(np.mean(ics)), 4),
                "evaluate_factor": audits,
            }
    return result


COST_BPS = (0.0, 2.0, 5.0, 10.0)
COMPARED_VARIANTS = (
    "lorentzian-vote",
    "exact-knn-vote",
    "momentum-sign-4",
    "rsi-threshold",
    "random-feature-knn",
    "shuffle-label-placebo",
)


def cost_sensitivity(
    ohlc: tuple[np.ndarray, ...], splits: Path, include_test: bool
) -> dict:
    """Agent-computed one-bar timing proxy: position = score clipped to [-1, 1].

    Uses the Run's own split labels; test rows are skipped unless requested.
    Returns mean net return per bar (bps), annualised Sharpe and turnover.
    """

    labels = pd.read_csv(splits)["split"].to_numpy()
    close = ohlc[3]
    if len(labels) != len(close):
        raise ValueError("split labels do not match the price series")
    forward = np.full(len(close), np.nan)
    forward[:-1] = close[1:] / close[:-1] - 1.0
    wanted = (
        ("train", "validation", "test") if include_test else ("train", "validation")
    )
    result = {"cost_bps": list(COST_BPS), "holding_bars": 1}
    for variant in COMPARED_VARIANTS:
        LC.VARIANT = variant
        frame = pd.DataFrame(
            {
                "open": ohlc[0],
                "high": ohlc[1],
                "low": ohlc[2],
                "close": close,
                "asset": "X",
            }
        )
        position = np.clip(
            np.nan_to_num(LC.compute_factor(frame).to_numpy()), -1.0, 1.0
        )
        turnover = np.abs(np.diff(position, prepend=0.0))
        rows = {}
        for split in wanted:
            mask = (labels == split) & ~np.isnan(forward)
            gross = position[mask] * forward[mask]
            rows[split] = {
                "mean_turnover": round(float(turnover[mask].mean()), 4),
                "mean_abs_position": round(float(np.abs(position[mask]).mean()), 4),
                "net_bps_per_bar": [
                    round(float((gross - cost / 1e4 * turnover[mask]).mean() * 1e4), 3)
                    for cost in COST_BPS
                ],
                "net_sharpe_annualised": [
                    round(float(_sharpe(gross - cost / 1e4 * turnover[mask])), 3)
                    for cost in COST_BPS
                ],
            }
        result[variant] = rows
    LC.VARIANT = "lorentzian-vote"
    return result


def _sharpe(returns: np.ndarray) -> float:
    deviation = returns.std(ddof=1)
    return (
        float(returns.mean() / deviation * np.sqrt(24 * 365)) if deviation > 0 else 0.0
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "experiment",
        choices=("kernel", "search", "synthetic-runtime", "canary", "costs"),
    )
    parser.add_argument("csv", nargs="?", type=Path)
    parser.add_argument(
        "--splits", type=Path, help="Run artifacts/daily-factor-evidence.csv"
    )
    parser.add_argument("--include-test", action="store_true")
    args = parser.parse_args()
    if args.experiment in ("kernel", "search", "costs") and args.csv is None:
        parser.error("kernel, search and costs need a CSV path")
    if args.experiment == "costs" and args.splits is None:
        parser.error("costs needs --splits")
    sys.path.insert(0, str(HERE.parents[1]))
    output = {
        "kernel": lambda: kernel_experiment(read_ohlc(args.csv)),
        "search": lambda: search_experiment(read_ohlc(args.csv)),
        "synthetic-runtime": synthetic_runtime,
        "canary": canary,
        "costs": lambda: cost_sensitivity(
            read_ohlc(args.csv), args.splits, args.include_test
        ),
    }[args.experiment]()
    print(json.dumps(output, indent=1))


if __name__ == "__main__":
    main()
