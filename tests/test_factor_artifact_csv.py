"""Factor CSV publication keeps the judge's pandas wire format."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np
import pandas as pd

from autoquant.factor.factor_artifact_csv import write_factor_csvs
from autoquant.data.intervals import timestamp_label


def reference_bytes(daily, quantiles, qualification, availability):
    # The judge used scalar labels and pandas' platform-specific CSV defaults.
    def indexed(frame, float_format=None):
        frame = frame.copy()
        frame.index = [timestamp_label(value) for value in frame.index]
        frame.index.name = "timestamp"
        return frame.to_csv(float_format=float_format).encode("utf-8")

    quantiles = quantiles.copy()
    quantiles["timestamp"] = quantiles["timestamp"].map(timestamp_label)
    return {
        "daily-factor-evidence.csv": indexed(daily, "%.17g"),
        "factor-quantiles.csv": quantiles.to_csv(
            index=False, float_format="%.17g"
        ).encode("utf-8"),
        "factor-qualification.csv": indexed(qualification, "%.17g"),
        "factor-availability.csv": indexed(availability),
    }


class FactorArtifactCsvTests(unittest.TestCase):
    def assert_publication(self, *frames):
        originals = [frame.copy() for frame in frames]
        expected = reference_bytes(*frames)
        with TemporaryDirectory() as directory:
            artifacts = Path(directory)
            write_factor_csvs(artifacts, *frames)
            self.assertEqual(
                {p.name: p.read_bytes() for p in artifacts.iterdir()}, expected
            )
        for original, frame in zip(originals, frames):
            pd.testing.assert_frame_equal(original, frame, check_exact=True)

    def test_seeded_panels(self):
        for tz in (None, "America/New_York"):
            with self.subTest(tz=tz):
                rng = np.random.default_rng(328)
                times = pd.date_range(
                    "2023-11-05 00:00:00.000000123", periods=24, freq="h", tz=tz
                )
                values = rng.normal(size=16)
                values[:5] = [np.nan, -0.0, np.nextafter(1.0, 2.0), 3.7e-297, np.inf]
                daily = pd.DataFrame(
                    {"split": ['train,"α"\nfold', None] * 8, "ic": values},
                    index=times[:16],
                )
                quantiles = pd.DataFrame(
                    {
                        "timestamp": times.take(rng.integers(0, 24, 40)),
                        "horizon": [1, 4] * 20,
                        "low": rng.normal(size=40),
                    },
                    index=rng.permutation(40),
                )
                qualification = daily.iloc[::-2].copy()
                availability = pd.DataFrame(
                    {"count": range(12), "fraction": 0.1}, index=times[12:]
                )
                self.assert_publication(daily, quantiles, qualification, availability)

    def test_empty_quantile_artifact(self):
        index = pd.date_range("2024-01-01", periods=1, tz="UTC")
        indexed = pd.DataFrame({"value": [1]}, index=index)
        quantiles = pd.DataFrame(columns=["timestamp", "horizon", "low"])
        self.assert_publication(indexed, quantiles, indexed.iloc[:0], indexed)
