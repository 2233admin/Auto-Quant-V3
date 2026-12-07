from __future__ import annotations

import os
import threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from autoquant import runs
from autoquant.studio import build_run_diagnostics
from autoquant.workspace import AutoQuantValidationError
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
