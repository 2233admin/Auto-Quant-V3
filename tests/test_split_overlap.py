import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from autoquant.core.runs import RunContext, load_run
from autoquant.core.split_overlap import split_overlap
from autoquant.desk.trial_families import study_fingerprint
from autoquant.core.workspace import create_project, initialize_workspace
from tests.study_helpers import study_definition


A = (
    ("2019-01-02", "2021-12-31"),
    ("2022-01-03", "2022-12-30"),
    ("2023-01-02", "2023-12-29"),
)
B = (
    ("2017-01-03", "2020-05-29"),
    ("2020-06-01", "2021-09-30"),
    ("2021-10-01", "2022-12-30"),
)
ASSETS = [f"asset-{i}" for i in range(50)]
STUDY = "factor-quality"
HASH = "a" * 64


def project(root, name, question, assets):
    owner = create_project(root, name, description=question)
    study = study_definition().to_dict()
    study["dataset"]["universe"] = assets
    directory = owner.root_dir / "studies" / STUDY
    directory.mkdir()
    (directory / "study.json").write_text(json.dumps(study), encoding="utf-8")
    return owner


def recorded(
    owner,
    number,
    splits,
    assets,
    *,
    study=STUDY,
    metric="validation_mean_ic",
    started=None,
):
    """A terminal manifest and a hand-built result; no Judge or artifact files."""
    started = (
        started
        or (
            datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=number)
        ).isoformat()
    )
    run_id = f"run-fixture-{number}"
    root = owner.root_dir / "runs" / run_id
    root.mkdir()
    definition = study_definition().to_dict()
    window = {"start": splits[0][0], "end": splits[-1][1]}
    metrics = {
        metric: 0.2,
        "split_protocol": {
            "splits": {
                name: {"start": start, "end": end}
                for name, (start, end) in zip(("train", "validation", "test"), splits)
            }
        },
    }
    result = {
        "schemaVersion": 1,
        "id": run_id,
        "status": "succeeded",
        "summary": "Fixture",
        "startedAt": started,
        "completedAt": started,
        "durationMs": 0,
        "inputHash": HASH,
        "studyInputHash": HASH,
        "harness": {
            "id": "fixture",
            "version": "1",
            "commit": None,
            "dirty": None,
            "sourceHash": HASH,
            "python": "3.11",
        },
        "project": {"id": owner.manifest.id, "name": owner.manifest.name},
        "study": {"id": study, "name": study, "hash": HASH, "programHash": HASH},
        "subject": {
            **definition["subject"],
            "sourceHash": HASH,
            "sourcePaths": [],
        },
        "dataset": {
            **definition["dataset"],
            "universe": assets,
            "time_range": window,
            "hash": HASH,
        },
        "judge": {
            "kind": "python",
            "entrypoint": "judges/evaluate.py",
            "hash": HASH,
            "sourceHashes": {},
        },
        "objective": {
            "metric": metric,
            "direction": "maximize",
            "minimumImprovement": 0.01,
        },
        "execution": {
            "kind": "python",
            "command": [],
            "exitCode": 0,
            "timedOut": False,
            "timeoutSeconds": 10,
            "durationMs": 0,
        },
        "metrics": metrics,
        "artifacts": [],
        "errors": [],
    }
    data = json.dumps(result).encode("utf-8")
    (root / "result.json").write_bytes(data)
    digest = hashlib.sha256(data).hexdigest()
    manifest = {
        "schemaVersion": 1,
        "id": run_id,
        "status": "succeeded",
        "completed": True,
        "startedAt": started,
        "completedAt": started,
        "inputHash": HASH,
        "resultHash": digest,
        "files": {"result.json": digest},
    }
    (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return RunContext(root, manifest, result)


class SplitOverlapTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.root = initialize_workspace(
            Path(directory) / "desk", name="Test desk"
        ).root_dir
        self.a = project(self.root, "project-a", "Rank the full population", ASSETS)
        self.b = project(self.root, "project-b", "Rank a different subset", ASSETS[:-1])

    def test_earlier_selection_is_later_test_across_families_and_vice_versa(self):
        recorded(self.a, 1, A, ASSETS)
        current = recorded(self.b, 2, B, ASSETS[:-1])
        recorded(self.a, 0, B, ["unrelated"], study="no-shared-symbol")
        recorded(
            self.b, -1, A, ASSETS, study="portfolio", metric="validation_net_sharpe"
        )
        recorded(
            self.a,
            5,
            B,
            ASSETS,
            study="simultaneous",
            started="2025-12-31T19:00:02-05:00",
        )
        recorded(self.a, 6, A, ASSETS, study="future")
        result = split_overlap(load_run(self.b, current.result["id"]), self.root)
        self.assertEqual(
            result["entries"],
            [
                {
                    "projectId": "project-a",
                    "studyId": STUDY,
                    "sharedAssetCount": 49,
                    "totalAssetCount": 50,
                    "familyId": study_fingerprint(self.a, STUDY)["familyId"],
                    "sameFamily": False,
                    "window": {"start": "2019-01-02", "end": "2023-12-29"},
                    "selectionOverlapsEarlierTest": False,
                    "testOverlapsEarlierSelection": True,
                }
            ],
        )
        self.assertEqual(result["scannedRuns"], 3)
        self.assertFalse(result["truncated"])
        mirrored = recorded(self.a, 3, A, ASSETS)
        (peer,) = (
            entry
            for entry in split_overlap(mirrored, self.root)["entries"]
            if entry["projectId"] == "project-b"
        )
        self.assertTrue(peer["selectionOverlapsEarlierTest"])
        self.assertFalse(peer["testOverlapsEarlierSelection"])

    def test_group_combines_directions_and_respects_declared_family(self):
        # Only the shared endpoints intersect: no inferred, unpurged split.
        earlier = (
            ("2012-01-01", "2013-01-01"),
            ("2014-01-01", "2015-01-01"),
            ("2016-01-01", B[0][0]),
        )
        later = (
            (B[2][1], "2024-01-01"),
            ("2024-02-01", "2024-03-01"),
            ("2024-04-01", "2024-05-01"),
        )
        recorded(self.a, 1, earlier, ASSETS)
        recorded(self.a, 2, later, ASSETS)
        current = recorded(self.b, 3, B, ASSETS[:-1])
        fingerprint = study_fingerprint(self.a, STUDY)
        family = fingerprint["familyId"]
        ledger = self.root / "trial-families"
        ledger.mkdir(exist_ok=True)
        (ledger / f"{family}.json").write_text(
            json.dumps(
                {
                    "schemaVersion": 1,
                    "kind": "autoquant-trial-family",
                    "id": family,
                    "fingerprint": fingerprint,
                    "createdAt": current.result["startedAt"],
                    "members": [],
                    "trials": [],
                    "declarations": [
                        {
                            "projectId": "project-b",
                            "studyId": STUDY,
                            "declaration": "same-family",
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )
        (entry,) = split_overlap(current, self.root)["entries"]
        self.assertTrue(entry["selectionOverlapsEarlierTest"])
        self.assertTrue(entry["testOverlapsEarlierSelection"])
        self.assertIs(entry["sameFamily"], True)

    def test_only_newest_200_earlier_results_are_scanned_across_projects(self):
        oldest = recorded(self.a, 0, A, ASSETS)
        # Reading this result would fail strict verification; its header suffices for truncation.
        (oldest.root_dir / "result.json").write_bytes(b"{}")
        for n in range(1, 200):
            recorded(self.a if n % 2 else self.b, n, A, ["unrelated"])
        recorded(self.a, 200, A, ASSETS, study="included")
        current = recorded(self.b, 201, B, ASSETS[:-1])
        with patch("autoquant.core.runs.load_run", wraps=load_run) as verified:
            result = split_overlap(current, self.root)
        self.assertEqual(
            [call.args[1] for call in verified.call_args_list],
            [f"run-fixture-{n}" for n in range(200, 0, -1)],
        )
        self.assertTrue(result["truncated"])
        self.assertEqual(result["scannedRuns"], 200)
        self.assertEqual(
            [entry["studyId"] for entry in result["entries"]], ["included"]
        )

    def test_workspace_and_published_splits_are_required(self):
        run = recorded(self.a, 1, A, ASSETS)
        for root in (None, self.a.root_dir):
            self.assertEqual(split_overlap(run, root), {"status": "unavailable"})
        del run.result["metrics"]["split_protocol"]
        self.assertEqual(split_overlap(run, self.root), {"status": "unavailable"})
