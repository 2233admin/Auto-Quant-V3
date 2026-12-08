"""Compact development path shared by Studio Portfolio cards and rows."""

from .factor_cards import sample_points
from .run_history import finite


def compact_development_points(full_path):
    """Use the complete reconciled ledger, never the test-anchored explorer sample."""
    allowed = [
        p
        for p in full_path
        if p.get("split") in ("train", "validation")
        and p.get("timestamp")
        and finite(p.get("netGrowth")) is not None
    ]
    return [
        {"timestamp": p["timestamp"], "split": p["split"], "value": p["netGrowth"]}
        for p in sample_points(allowed)
    ]


def portfolio_points(explorer):
    points = (explorer.get("path") or {}).get("developmentPoints", [])
    return (
        {"curveKind": "portfolio-net-growth", "points": points}
        if points
        else {"points": []}
    )
