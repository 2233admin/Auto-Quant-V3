"""Feature-space projection: causal neighbours, labels and placement."""

from __future__ import annotations

import math
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

from autoquant.factor.feature_space import (
    DEFAULT_LABEL_HORIZON,
    build_feature_space,
    load_run_feature_space,
    placement,
    trustworthiness,
)
from autoquant.core.workspace import load_project

SAMPLE = Path(__file__).resolve().parents[1] / "projects" / "sample-research-desk"
FACTOR = "run-20260801T145000180368Z-1fd810b3fe0e"
FEATURES = [{"id": f"f{i}", "label": f"Feature {i}"} for i in range(5)]


def fixture(n: int = 700, seed: int = 7):
    """Same shape as Lorentzian evidence: 5 bounded features and a 4-bar label."""

    rng = np.random.default_rng(seed)
    close = 100 * np.exp(np.cumsum(rng.normal(0, 0.01, n)))
    vectors = np.clip(rng.normal(0.5, 0.15, (n, 5)), 0, 1)
    vectors[:3] = np.nan  # warm-up bars, as real indicators have
    h = DEFAULT_LABEL_HORIZON
    labels = [
        None if t + h >= n else int(np.sign(close[t + h] - close[t])) for t in range(n)
    ]
    times = [1_700_000_000_000 + 3_600_000 * t for t in range(n)]
    return times, vectors, labels


def pure_reference(vectors, t, k=8, horizon=4, back=2000):
    """Independent pure-Python search: same distance, same causal window."""

    if not all(math.isfinite(v) for v in vectors[t]):
        return []
    scored = []
    for j in range(max(0, t - back), t - horizon + 1):
        if all(math.isfinite(v) for v in vectors[j]):
            d = sum(math.log1p(abs(a - b)) for a, b in zip(vectors[j], vectors[t]))
            scored.append((d, j))
    return [j for _, j in sorted(scored)[:k]]


class FeatureSpaceTest(unittest.TestCase):
    def test_neighbour_ids_equal_independent_reference_and_are_causal(self) -> None:
        times, vectors, labels = fixture()
        rows = vectors.tolist()
        for bar in (5, 11, 12, 40, 350, 699):
            space = build_feature_space(times, vectors, labels, FEATURES, bar=bar)
            ids = [item["index"] for item in space["query"]["neighbours"]]
            self.assertEqual(ids, pure_reference(rows, bar))
            self.assertTrue(all(j + DEFAULT_LABEL_HORIZON <= bar for j in ids))
            for item in space["query"]["neighbours"]:
                self.assertEqual(item["label"], labels[item["index"]])
                self.assertEqual(item["time"], times[item["index"]])
        early = build_feature_space(times, vectors, labels, FEATURES, bar=2)
        self.assertEqual(early["query"]["neighbours"], [])

    def test_lookback_cap_excludes_old_bars(self) -> None:
        times, vectors, labels = fixture(n=400)
        space = build_feature_space(
            times, vectors, labels, FEATURES, bar=399, max_bars_back=50
        )
        ids = [item["index"] for item in space["query"]["neighbours"]]
        self.assertEqual(ids, pure_reference(vectors.tolist(), 399, back=50))
        self.assertTrue(all(399 - j <= 50 for j in ids))

    def test_points_preserve_published_vectors_and_labels(self) -> None:
        times, vectors, labels = fixture(n=200)
        space = build_feature_space(times, vectors, labels, FEATURES)
        points = space["points"]
        self.assertEqual(points["label"], labels)
        self.assertEqual(points["time"], times)
        self.assertIsNone(points["position"][0][0])
        for row, published in zip(points["vectors"][3:], vectors[3:]):
            self.assertTrue(np.allclose(row, published, atol=5e-7))
        coords = np.array(points["position"][3:], dtype=float)
        self.assertLessEqual(float(np.abs(coords).max()), 1.0 + 1e-9)

    def test_placements_are_deterministic_and_measurable(self) -> None:
        _, vectors, _ = fixture(n=300)
        finite = vectors[3:]
        distance = np.stack(
            [np.log1p(np.abs(finite - row)).sum(axis=1) for row in finite]
        )
        for method in ("raw3", "pca", "mds"):
            first, second = placement(finite, method), placement(finite, method)
            self.assertTrue(np.array_equal(first, second))
            score = trustworthiness(distance, first, 8)
            self.assertTrue(0.0 <= score <= 1.0)

    def test_run_without_feature_artifact_is_not_published(self) -> None:
        project = load_project(SAMPLE)
        payload = load_run_feature_space(project, FACTOR)
        self.assertEqual(payload["status"], "not-published")
        self.assertIn("factor-feature-space", payload["reason"])

    def test_published_artifact_is_read_through_the_same_builder(self) -> None:
        times, vectors, labels = fixture(n=120)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "feature-space.csv"
            lines = [
                "timestamp,asset,label,"
                + ",".join(f"feature:{f['id']}" for f in FEATURES)
            ]
            for t, row, label in zip(times, vectors, labels):
                stamp = np.datetime_as_string(np.datetime64(t, "ms"), unit="s") + "Z"
                values = ",".join(
                    "" if not math.isfinite(v) else repr(float(v)) for v in row
                )
                lines.append(f"{stamp},BTC,{'' if label is None else label},{values}")
            path.write_text("\n".join(lines) + "\n", encoding="utf-8")
            item = {
                "kind": "factor-feature-space",
                "path": "artifacts/feature-space.csv",
                "sha256": "0" * 64,
                "file": path,
            }
            project = load_project(SAMPLE)
            with mock.patch(
                "autoquant.factor.feature_space._artifact", return_value=item
            ):
                payload = load_run_feature_space(project, FACTOR, bar=100)
        self.assertEqual(payload["status"], "published")
        ids = [n["index"] for n in payload["query"]["neighbours"]]
        self.assertEqual(ids, pure_reference(vectors.tolist(), 100))
        self.assertEqual(payload["points"]["count"], 120)
        self.assertEqual(
            payload["neighbourSearch"]["id"], "reference-exact-lorentzian-knn-v1"
        )


if __name__ == "__main__":
    unittest.main()
