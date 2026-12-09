"""Publish the four timestamped Factor evidence tables."""

from pathlib import Path

import pandas as pd

from autoquant.data.intervals import timestamp_label


def write_factor_csvs(
    artifacts: Path,
    daily: pd.DataFrame,
    quantiles: pd.DataFrame,
    qualification: pd.DataFrame,
    availability: pd.DataFrame,
) -> None:
    """Render each timestamp once, including those absent from the daily timeline."""
    timestamps = daily.index.unique()
    for index in (
        pd.Index(quantiles["timestamp"]),
        qualification.index,
        availability.index,
    ):
        timestamps = timestamps.union(index.unique(), sort=False)
    labels = pd.Series(
        [timestamp_label(t) for t in timestamps], index=timestamps, dtype=object
    )

    def indexed(frame: pd.DataFrame) -> pd.DataFrame:
        output = frame.copy(deep=False)
        output.index = frame.index.map(labels).rename("timestamp")
        return output

    indexed(daily).to_csv(artifacts / "daily-factor-evidence.csv", float_format="%.17g")
    quantile_output = quantiles.copy(deep=False)
    quantile_output["timestamp"] = quantiles["timestamp"].map(labels)
    quantile_output.to_csv(
        artifacts / "factor-quantiles.csv", index=False, float_format="%.17g"
    )
    indexed(qualification).to_csv(
        artifacts / "factor-qualification.csv", float_format="%.17g"
    )
    indexed(availability).to_csv(artifacts / "factor-availability.csv")
