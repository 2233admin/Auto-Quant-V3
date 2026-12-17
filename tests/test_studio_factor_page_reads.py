from __future__ import annotations

import os
import threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import autoquant.core.runs as runs
from autoquant.studio.studio import build_run_diagnostics
from autoquant.factor.factor_redundancy import _pairs
from autoquant.core.workspace import AutoQuantValidationError
from tests.test_factor_explorer import make_lab
from tests.test_split_overlap import A, ASSETS, project, recorded


class FactorPageReadTests(unittest.TestCase):
    def setUp(self):
        self.directory = self.enterContext(TemporaryDirectory())
        desk, self.owner, self.target = make_lab(Path(self.directory))
        self.root = desk.root_dir
        self.peers = [
            recorded(project(self.root, name, name, ASSETS), i, A, ASSETS)
            for i, name in enumerate(("peer-a", "peer-b"))
        ]

    def page(self):
        return build_run_diagnostics(
            self.root, self.owner.manifest.id, self.target.result["id"]
        )

    def test_verifies_each_run_once_and_detects_a_changed_byte(self):
        with patch.object(
            runs, "_load_run_uncached", wraps=runs._load_run_uncached
        ) as verify:
            first = self.page()
            counts = Counter(call.args[1] for call in verify.call_args_list)
            self.assertEqual(
                counts, {r.result["id"]: 1 for r in [self.target, *self.peers]}
            )
            with patch.object(runs, "hash_file", wraps=runs.hash_file) as hash_file:
                self.assertEqual(self.page(), first)
                hash_file.assert_not_called()

            # A sibling Run is part of the page even though the target did not change.
            peer_result = self.peers[0].root_dir / "result.json"
            peer_bytes = peer_result.read_bytes()
            peer_result.write_bytes(b"!" + peer_bytes[1:])
            changed = self.page()["factorExplorer"]
            self.assertEqual(changed["splitOverlap"], {"status": "unavailable"})
            self.assertIn(
                "peer-a", [p["projectId"] for p in changed["redundancy"]["excluded"]]
            )
            peer_result.write_bytes(peer_bytes)

            path = self.target.root_dir / "result.json"
            stamp = path.stat().st_mtime_ns
            raw = path.read_bytes()
            path.write_bytes(b"!" + raw[1:])
            os.utime(path, ns=(stamp, stamp + 1_000_000_000))
            with self.assertRaises(AutoQuantValidationError) as caught:
                self.page()
            self.assertIn("run.tampered", [i.code for i in caught.exception.issues])
            path.write_bytes(raw)
            self.assertEqual(self.page(), first)

    def test_same_size_edit_with_restored_times_matches_uncached_verdict(self):
        self.page()
        root = self.target.root_dir
        path = root / "result.json"
        times = path.stat()
        with path.open("r+b") as result:
            result.write(b" ")  # Replace the opening brace of the fixture JSON.
        os.utime(path, ns=(times.st_atime_ns, times.st_mtime_ns))

        with self.assertRaises(AutoQuantValidationError) as direct:
            runs.load_run(self.owner, self.target.result["id"])
        with self.assertRaises(AutoQuantValidationError) as studio:
            self.page()
        self.assertIn("run.tampered", [issue.code for issue in direct.exception.issues])
        self.assertEqual(studio.exception.issues, direct.exception.issues)

    def test_added_nested_file_invalidates_page(self):
        self.page()
        (self.target.root_dir / "artifacts" / "unexpected.txt").write_bytes(b"extra")
        with self.assertRaises(AutoQuantValidationError) as caught:
            self.page()
        self.assertIn("run.tampered", [issue.code for issue in caught.exception.issues])

    def test_removed_nested_file_invalidates_page(self):
        self.page()
        (self.target.root_dir / "artifacts" / "daily-factor-evidence.csv").unlink()
        with self.assertRaises(AutoQuantValidationError) as caught:
            self.page()
        self.assertIn("run.tampered", [issue.code for issue in caught.exception.issues])

    def test_direct_load_hashes_every_time_even_after_studio_read(self):
        self.page()
        for _ in range(2):
            with patch.object(runs, "hash_file", wraps=runs.hash_file) as hash_file:
                runs.load_run(self.owner, self.target.result["id"])
                hashed = {call.args[0] for call in hash_file.call_args_list}
                expected = {
                    self.target.root_dir / p for p in self.target.manifest["files"]
                }
                self.assertGreaterEqual(hash_file.call_count, len(expected))
                self.assertTrue(expected <= hashed)

    def test_mutating_pair_frame_does_not_change_next_request(self):
        def read_pairs():
            with runs.run_read_memo():
                return _pairs(runs.load_run(self.owner, self.target.result["id"]))

        frame = read_pairs()
        original = frame.iat[0, 0]
        frame.iat[0, 0] = original + 1
        self.assertEqual(read_pairs().iat[0, 0], original)

    def test_concurrent_pages_share_cold_run_verification(self):
        barrier = threading.Barrier(4)

        def fetch():
            barrier.wait(timeout=10)
            return self.page()

        with (
            patch.object(
                runs, "_load_run_uncached", wraps=runs._load_run_uncached
            ) as verify,
            ThreadPoolExecutor(max_workers=4) as pool,
        ):
            futures = [pool.submit(fetch) for _ in range(4)]
            pages = [future.result(timeout=30) for future in futures]
        self.assertTrue(all(page == pages[0] for page in pages))
        self.assertEqual(
            Counter(call.args[1] for call in verify.call_args_list),
            {r.result["id"]: 1 for r in [self.target, *self.peers]},
        )
