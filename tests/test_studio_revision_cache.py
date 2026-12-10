"""Reuse must never outlive the proof that two reads saw the same state."""

import os
import tempfile
import threading
import time
import unittest
from pathlib import Path

from autoquant import runs
from autoquant.observation_inputs import ObservationInputs
from autoquant.studio_snapshot_cache import DiskStore, RevisionCache, _tree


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


class DiskStoreTests(unittest.TestCase):
    def cache(self, directory):
        return RevisionCache(4, DiskStore(Path(directory) / "cache"))

    def test_a_new_server_reuses_an_entry_with_the_same_proof(self):
        with tempfile.TemporaryDirectory() as directory:
            builds = []

            def build():
                builds.append(1)
                return {"value": (1, 2)}

            first = self.cache(directory).get("k", ("rev",), {}, build)
            second = self.cache(directory).get("k", ("rev",), {}, build)
            self.assertEqual(builds, [1])
            self.assertEqual(second, first)

    def test_a_changed_revision_or_stamp_rebuilds(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "project"

            def build():
                from autoquant.observation_inputs import _inputs

                _inputs.get().run_owners.add(root)
                return object.__class__.__name__

            builds = []

            def counted():
                builds.append(1)
                return build()

            self.cache(directory).get("k", ("a",), {root: "s1"}, counted)
            self.cache(directory).get("k", ("b",), {root: "s1"}, counted)
            self.cache(directory).get("k", ("b",), {root: "s2"}, counted)
            self.assertEqual(len(builds), 3)

    def test_an_expired_entry_is_rebuilt(self):
        with tempfile.TemporaryDirectory() as directory:
            store = DiskStore(Path(directory) / "cache")
            store.save("k", (("rev",), {}, ObservationInputs(valid_until=1.0), "old"))
            self.assertEqual(
                RevisionCache(4, store).get("k", ("rev",), {}, lambda: "new"), "new"
            )

    def test_unreadable_or_mismatched_files_are_misses(self):
        with tempfile.TemporaryDirectory() as directory:
            store = DiskStore(Path(directory) / "cache")
            store.save("k", (("rev",), {}, ObservationInputs(), "ok"))
            store._path("k").write_bytes(b"not a pickle")
            self.assertIsNone(store.load("k"))
            self.assertEqual(
                RevisionCache(4, store).get("k", ("rev",), {}, lambda: "rebuilt"),
                "rebuilt",
            )

    def test_an_unwritable_store_never_fails_a_read(self):
        with tempfile.TemporaryDirectory() as directory:
            blocker = Path(directory) / "cache"
            blocker.write_text("a file where the directory should be")
            cache = RevisionCache(4, DiskStore(blocker))
            self.assertEqual(cache.get("k", ("rev",), {}, lambda: "v"), "v")

    def test_no_revision_never_touches_the_disk(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = self.cache(directory)
            cache.get("k", None, {}, lambda: "v")
            self.assertFalse((Path(directory) / "cache").exists())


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
