"""Compact development path shared by Studio Portfolio cards and rows."""

from .factor_cards import sample_points
from .run_history import finite


def portfolio_points(explorer):
    """Select train/validation before sampling, regardless of the test audit role."""
    allowed = [
        p
        for p in (explorer.get("path") or {}).get("points", [])
        if p.get("split") in ("train", "validation")
        and p.get("timestamp")
        and finite(p.get("netGrowth")) is not None
    ]
    if not allowed:
        return {"points": []}
    return {
        "curveKind": "portfolio-net-growth",
        "points": [
            {"timestamp": p["timestamp"], "split": p["split"], "value": p["netGrowth"]}
            for p in sample_points(allowed)
        ],
    }
