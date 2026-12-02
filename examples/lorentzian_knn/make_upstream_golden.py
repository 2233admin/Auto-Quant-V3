"""Regenerate the upstream Lorentzian Classification golden fixture.

The fixture pins the outputs of the MIT-licensed upstream Python port
(``artificial-intelligence-edge/lorentzian-classification``, ``ports/python``)
on a deterministic synthetic OHLC series, so the repository differential test
does not need the upstream checkout. Treat the checkout as untrusted input and
run this script in isolated mode from outside it:

    python -I -X utf8 examples/lorentzian_knn/make_upstream_golden.py \
        --upstream D:/tmp/lc-upstream/ports/python \
        --output tests/fixtures/lorentzian_knn_upstream_golden.csv
"""

from __future__ import annotations

import argparse
import csv
import math
import sys
from pathlib import Path

import numpy as np


BARS = 400
SEED = 7
COLUMNS = (
    "open",
    "high",
    "low",
    "close",
    "f1",
    "f2",
    "f3",
    "f4",
    "f5",
    "yhat1",
    "yhat2",
    "prediction",
    "direction",
    "buy",
    "sell",
    "volatility",
    "regime",
)


def synthetic_ohlc(bars: int = BARS, seed: int = SEED) -> tuple[np.ndarray, ...]:
    """Deterministic fat-tailed random walk with slow volatility regimes."""

    state = np.random.RandomState(seed)
    steps = np.arange(bars)
    volatility = 0.004 + 0.012 * np.sin(steps / 150.0) ** 2
    drift = 0.0008 * np.sin(steps / 400.0)
    returns = drift + volatility * state.standard_t(4, size=bars) / math.sqrt(2.0)
    close = 100.0 * np.exp(np.cumsum(returns))
    open_ = np.concatenate(([100.0], close[:-1])) * np.exp(
        state.normal(0, 0.0005, bars)
    )
    span = np.abs(state.normal(0, 1, bars)) * volatility * close * 0.6
    high = np.maximum(open_, close) + span * state.uniform(0.1, 1.0, bars)
    low = np.minimum(open_, close) - span * state.uniform(0.1, 1.0, bars)
    return tuple(np.round(values, 2) for values in (open_, high, low, close))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--upstream", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    sys.path.insert(0, str(args.upstream.resolve()))
    from lorentzian_classification.core import (  # type: ignore[import-not-found]
        Bar,
        calc_atr,
        calc_regime_filter,
        calculate,
        kernel_gaussian,
    )
    from lorentzian_classification.settings import Settings  # type: ignore[import-not-found]

    open_, high, low, close = (values.tolist() for values in synthetic_ohlc())
    bars = [Bar(str(i), open_[i], high[i], low[i], close[i]) for i in range(len(close))]
    settings = Settings()
    rows = calculate(bars, settings, price_scale=0.0)
    ohlc4 = [(open_[i] + high[i] + low[i] + close[i]) / 4.0 for i in range(len(close))]
    atr1, atr10 = calc_atr(high, low, close, 1), calc_atr(high, low, close, 10)
    slope, average = calc_regime_filter(ohlc4, high, low)
    lag = max(settings.kernel_h - settings.kernel_lag, 1)
    with args.output.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(COLUMNS)
        for i, row in enumerate(rows):
            volatility = (
                atr1[i] > atr10[i]
                if not (math.isnan(atr1[i]) or math.isnan(atr10[i]))
                else True
            )
            regime = (
                (slope[i] - average[i]) / average[i] >= settings.regime_threshold
                if average[i] != 0
                else True
            )
            values = [
                open_[i],
                high[i],
                low[i],
                close[i],
                row.f1,
                row.f2,
                row.f3,
                row.f4,
                row.f5,
                row.kernel,
                kernel_gaussian(close, i, lag, settings.kernel_x),
            ]
            writer.writerow(
                ["" if math.isnan(value) else repr(float(value)) for value in values]
                + [
                    row.prediction,
                    row.direction,
                    int(row.buy),
                    int(row.sell),
                    int(volatility),
                    int(regime),
                ]
            )


if __name__ == "__main__":
    main()
