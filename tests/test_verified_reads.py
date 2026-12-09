import hashlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from autoquant.data.market_data_identity import locked_snapshot_bytes
from autoquant.core.runs import run_read_memo
from autoquant.core.verified_reads import VerifiedReads, tree_signature


class VerifiedReadTests(unittest.TestCase):
    def test_tree_sees_file_growth_before_writer_closes(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "evidence"
            path.write_bytes(b"a")
            with path.open("ab", buffering=0) as writer:
                before = tree_signature(root)
                self.assertIsNotNone(before)
                writer.write(b"b")
                self.assertNotEqual(tree_signature(root), before)

    def test_snapshot_rechecks_expected_hash_after_same_size_edit(self):
        with TemporaryDirectory() as directory, run_read_memo():
            path = Path(directory) / "snapshot.json"
            raw = b'{"fixture":1}'
            path.write_bytes(raw)
            digest = hashlib.sha256(raw).hexdigest()
            self.assertEqual(locked_snapshot_bytes(path, digest), raw)
            times = path.stat()
            path.write_bytes(b'{"fixture":2}')
            os.utime(path, ns=(times.st_atime_ns, times.st_mtime_ns))
            self.assertIsNone(locked_snapshot_bytes(path, digest))

    def test_unstampable_snapshot_is_verified_fresh(self):
        with TemporaryDirectory() as directory, run_read_memo():
            path = Path(directory) / "snapshot.json"
            raw = b'{"fixture":1}'
            path.write_bytes(raw)
            digest = hashlib.sha256(raw).hexdigest()
            self.assertEqual(locked_snapshot_bytes(path, digest), raw)
            with patch(
                "autoquant.data.market_data_identity.file_stamp", return_value=None
            ):
                self.assertEqual(locked_snapshot_bytes(path, digest), raw)
                path.write_bytes(b'{"fixture":2}')
                self.assertIsNone(locked_snapshot_bytes(path, digest))

    def test_row_budget_evicts_least_recently_used_projection(self):
        cache = VerifiedReads(8, max_rows=6)

        def load(key, rows):
            return cache.get(key, lambda: 1, lambda: [None] * rows)[1]

        a = load("a", 2)
        b = load("b", 2)
        self.assertIs(load("a", 2), a)
        load("c", 3)
        self.assertIs(load("a", 2), a)
        self.assertIsNot(load("b", 2), b)
