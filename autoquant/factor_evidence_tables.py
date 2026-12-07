"""Build fixed Factor artifact tables without reboxing each observation."""

import pandas as pd


def coverage_by_asset(values, assets, universe):
    # Counts are integers: boolean means remain count_present / count_observed,
    # not count_present / size of the source-panel union on ragged calendars.
    # Keys follow the Study universe, not first appearance in the panel: callers
    # sum the values, and float addition order is part of the published result.
    means = values.notna().groupby(assets, sort=False).mean().to_dict()
    nan = float("nan")
    if isinstance(values, pd.DataFrame):
        return {
            column: {asset: by_asset.get(asset, nan) for asset in universe}
            for column, by_asset in means.items()
        }
    return {asset: means.get(asset, nan) for asset in universe}


def quantile_artifact(daily, masks):
    columns = [
        "timestamp",
        "split",
        "horizon",
        "low",
        "middle",
        "high",
        "high_minus_low",
    ]
    parts = []
    for horizon, frame in daily.items():
        for split in ("train", "validation", "test"):
            mask = masks[horizon][split]
            selected = frame.reindex(mask.index[mask]).dropna()
            if not selected.empty:
                part = selected.rename_axis("timestamp").reset_index()
                parts.append(part.assign(split=split, horizon=horizon))
    return (
        pd.concat(parts, ignore_index=True)[columns]
        if parts
        else pd.DataFrame(columns=columns)
    )
