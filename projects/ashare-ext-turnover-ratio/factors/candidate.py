"""Katana A-share factor ext_turnover_ratio, precomputed PIT; AutoQuant V3 recompute."""
from __future__ import annotations
from pathlib import Path
import pandas as pd

_CACHE = None

FACTOR_COMPONENTS = {
    "ext_turnover_ratio": {
        "label": "Katana ext_turnover_ratio",
        "role": "cross-sectional-score",
        "intervals": ["base"],
        "hypothesis": "Higher ext_turnover_ratio predicts higher forward 20-bar returns (registry sign left to validation).",
    },
}

def _load():
    global _CACHE
    if _CACHE is None:
        df = pd.read_csv(Path(__file__).with_name("ashare_factor.csv.gz"))
        df["timestamp"] = pd.to_datetime(df["timestamp"])
        _CACHE = df.set_index(["asset", "timestamp"])["v"]
    return _CACHE

def compute_factor_components(panel: pd.DataFrame) -> pd.DataFrame:
    vals = _load()
    keys = pd.MultiIndex.from_frame(panel[["asset", "timestamp"]])
    s = pd.Series(vals.reindex(keys).to_numpy(), index=panel.index, dtype=float)
    return pd.DataFrame({"ext_turnover_ratio": s}, index=panel.index)

def compute_factor(panel: pd.DataFrame) -> pd.Series:
    comp = compute_factor_components(panel)
    raw = comp["ext_turnover_ratio"]
    center = raw.groupby(panel["timestamp"], sort=False).transform("mean")
    return (raw - center).rename("ext_turnover_ratio")
