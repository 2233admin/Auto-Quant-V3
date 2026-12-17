"""Katana A-share factor gpt_failed_breakout, AQV3 recompute. GPT F19.012: wick beyond prior-20 high/low (excl. current) with close back inside."""
from __future__ import annotations

import pandas as pd


FACTOR_COMPONENTS = {
    "gpt_failed_breakout": {
        "label": "Katana gpt_failed_breakout",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Higher gpt_failed_breakout predicts higher forward 20-bar returns (registry sign left to validation).",
    },
}

AVAILABLE_FEATURE_INTERVALS = []



def compute_factor(panel: pd.DataFrame) -> pd.Series:
    asset = panel["asset"]
    past_hi = panel["high"].groupby(asset, sort=False).transform(
        lambda s: s.shift(1).rolling(20, min_periods=20).max()
    )
    past_lo = panel["low"].groupby(asset, sort=False).transform(
        lambda s: s.shift(1).rolling(20, min_periods=20).min()
    )
    failed_up = (panel["high"] > past_hi) & (panel["close"] <= past_hi)
    failed_dn = (panel["low"] < past_lo) & (panel["close"] >= past_lo)
    val = failed_up.astype(float) - failed_dn.astype(float)
    val = val.where(past_hi.notna() & past_lo.notna())
    return val.rename("gpt_failed_breakout")


def compute_factor_components(panel: pd.DataFrame) -> pd.DataFrame:
    return pd.DataFrame({"gpt_failed_breakout": compute_factor(panel)}, index=panel.index)
