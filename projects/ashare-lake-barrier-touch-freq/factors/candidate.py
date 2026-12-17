"""lake_barrier_touch_freq candidate for the OHLCV Factor Lab.

Registry definition (katana-lab): trailing-126d fraction of days with
close <= 0.8 * rolling highest point ("deep-water frequency").
Interpretation recorded: rolling highest point = max of daily high over
the trailing 126 bars including current bar; both windows require the
full 126 observations, otherwise missing (no partial windows).
"""

from __future__ import annotations

import pandas as pd


AVAILABLE_FEATURE_INTERVALS = []

FACTOR_COMPONENTS = {
    "barrier_touch_freq_126": {
        "label": "Trailing-126d deep-water frequency",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": (
            "Stocks spending much of the last 126 bars far below their "
            "rolling high underperform over the next 20 bars."
        ),
    },
}


def _group_rolling(panel: pd.DataFrame, column: str, window: int, op: str) -> pd.Series:
    rolled = getattr(
        panel.groupby("asset", sort=False)[column].rolling(window, min_periods=window),
        op,
    )()
    out = rolled.reset_index(level=0, drop=True)
    return out.reindex(panel.index)


def compute_factor_components(panel: pd.DataFrame) -> pd.DataFrame:
    """Declare the causal source components materialized by this dataset."""
    roll_max_high = _group_rolling(panel, "high", 126, "max")
    deep = (panel["close"] <= 0.8 * roll_max_high).astype(float)
    deep = deep.where(roll_max_high.notna())
    freq = (
        deep.groupby(panel["asset"], sort=False)
        .rolling(126, min_periods=126)
        .mean()
        .reset_index(level=0, drop=True)
        .reindex(panel.index)
    )
    return pd.DataFrame({"barrier_touch_freq_126": freq}, index=panel.index)


def compute_factor(panel: pd.DataFrame) -> pd.Series:
    """Return the raw trailing-126d deep-water frequency (registry definition)."""
    components = compute_factor_components(panel)
    return components["barrier_touch_freq_126"].rename("lake_barrier_touch_freq")
