"""Katana A-share factor gpt_liquidity_sweep, AQV3 recompute. GPT F19.011: wick beyond confirmed swing high/low with close back inside."""
from __future__ import annotations

import pandas as pd


FACTOR_COMPONENTS = {
    "gpt_liquidity_sweep": {
        "label": "Katana gpt_liquidity_sweep",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Higher gpt_liquidity_sweep predicts higher forward 20-bar returns (registry sign left to validation).",
    },
}

AVAILABLE_FEATURE_INTERVALS = []


def _confirmed_swings(panel, k=3):
    """Last confirmed fractal swing high/low per asset (causal).

    Swing high at bar i: high[i] equals max(high[i-k..i+k]); it becomes
    usable at bar i+k (confirmation). Forward-filled per asset.
    """
    high = panel["high"]
    low = panel["low"]
    centered_hi = (
        high.groupby(panel["asset"], sort=False)
        .transform(lambda s: s.rolling(2 * k + 1, center=True, min_periods=2 * k + 1).max())
    )
    centered_lo = (
        low.groupby(panel["asset"], sort=False)
        .transform(lambda s: s.rolling(2 * k + 1, center=True, min_periods=2 * k + 1).min())
    )
    asset = panel["asset"]
    swing_hi = high.where(high >= centered_hi)
    swing_lo = low.where(low <= centered_lo)
    conf_hi = swing_hi.groupby(asset, sort=False).shift(k)
    conf_lo = swing_lo.groupby(asset, sort=False).shift(k)
    last_hi = conf_hi.groupby(asset, sort=False).ffill()
    last_lo = conf_lo.groupby(asset, sort=False).ffill()
    return last_hi, last_lo


def _bos_events(panel):
    last_hi, last_lo = _confirmed_swings(panel)
    close = panel["close"]
    asset = panel["asset"]
    prev_close = close.groupby(asset, sort=False).shift(1)
    prev_hi = last_hi.groupby(asset, sort=False).shift(1)
    prev_lo = last_lo.groupby(asset, sort=False).shift(1)
    up = (close > last_hi) & (prev_close <= prev_hi)
    down = (close < last_lo) & (prev_close >= prev_lo)
    bos = up.astype(float) - down.astype(float)
    bos = bos.where(last_hi.notna() & last_lo.notna() & prev_close.notna())
    return bos


def compute_factor(panel: pd.DataFrame) -> pd.Series:
    last_hi, last_lo = _confirmed_swings(panel)
    up_sweep = (panel["high"] > last_hi) & (panel["close"] < last_hi)
    down_sweep = (panel["low"] < last_lo) & (panel["close"] > last_lo)
    val = up_sweep.astype(float) - down_sweep.astype(float)
    val = val.where(last_hi.notna() & last_lo.notna())
    return val.rename("gpt_liquidity_sweep")


def compute_factor_components(panel: pd.DataFrame) -> pd.DataFrame:
    return pd.DataFrame({"gpt_liquidity_sweep": compute_factor(panel)}, index=panel.index)
