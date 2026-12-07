"""Named evaluation parameters from an immutable Run, not its current Study."""

import json


def _leaves(prefix, obj):
    for key, value in obj.items():
        path = f"{prefix}.{key}"
        if isinstance(value, dict):
            yield from _leaves(path, value)
        else:
            yield path, value


def declared_protocol(run):
    """Project frozen settings; an unreadable Study is not an empty protocol."""
    try:
        study = json.loads(
            (run.root_dir / "inputs/study.json").read_text(encoding="utf-8")
        )
        window = study["dataset"]["time_range"]
        judge = study["judge"]
        declaration = judge.get("cross_section", {})
        protocol = {
            "dataset.time_range.start": window["start"],
            "dataset.time_range.end": window["end"],
            **{
                f"judge.{key}": judge[key]
                for key in ("quantiles", "periods_per_year")
                if key in judge
            },
            **dict(_leaves("judge.cross_section", declaration)),
        }
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return None
    horizon = run.result["metrics"].get("research_horizon")
    if isinstance(horizon, dict) and "primaryForwardBars" in horizon:
        protocol["research_horizon.primaryForwardBars"] = horizon["primaryForwardBars"]
    return protocol


def protocol_differences(a, b):
    """Compare two flat declared protocols without deciding comparability."""
    if a is None or b is None:
        return None
    return [
        {"path": path, "a": a.get(path), "b": b.get(path)}
        for path in sorted(a.keys() | b.keys())
        if a.get(path) != b.get(path)
    ]
