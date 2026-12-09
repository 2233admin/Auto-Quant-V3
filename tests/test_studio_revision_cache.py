"""Reuse must never outlive the proof that two reads saw the same state."""

import os
import tempfile
import threading
import time
import unittest
from pathlib import Path

import autoquant.core.runs as runs
from autoquant.studio.studio_snapshot_cache import RevisionCache, _tree


class RevisionCacheTests(unittest.TestCase):
    def test_a_request_without_a_revision_never_joins_an_earlier_build(self):
        cache = RevisionCache(4)
        started, release = threading.Event(), threading.Event()
        first = []

        def slow():
            started.set()
            release.wait(10)
            return "before the write"

        worker = threading.Thread(
            target=lambda: first.append(cache.get("k", None, {}, slow))
        )
        worker.start()
        self.assertTrue(started.wait(10))
        try:
            second = cache.get("k", None, {}, lambda: "after the write")
        finally:
            release.set()
            worker.join(10)
        self.assertEqual(second, "after the write")
        self.assertEqual(first, ["before the write"])
        self.assertEqual(cache.flights, {})
        self.assertEqual(len(cache.entries), 0)

    def test_tool_directories_do_not_move_the_tree_stamp(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "note.md").write_text("a")
            for name in (".git", "node_modules", "__pycache__"):
                (root / name).mkdir()
                (root / name / "HEAD").write_text("one")
            before = _tree(root)
            for name in (".git", "node_modules", "__pycache__"):
                (root / name / "HEAD").write_text("two, longer")
            self.assertEqual(_tree(root), before)
            (root / "note.md").write_text("changed")
            self.assertNotEqual(_tree(root), before)


class HarnessDigestTests(unittest.TestCase):
    def test_same_size_edit_with_restored_mtime_changes_the_digest(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "autoquant"
            root.mkdir()
            source = root / "module.py"
            source.write_text("x = 1\n")
            before = runs._harness_source_hash(root)
            info = source.stat()
            # A rewrite inside one clock tick is indistinguishable to any stamp.
            time.sleep(0.1)
            source.write_text("x = 2\n")
            os.utime(source, ns=(info.st_atime_ns, info.st_mtime_ns))
            self.assertNotEqual(runs._harness_source_hash(root), before)


if __name__ == "__main__":
    unittest.main()
