"""Bounded process-local reuse for verified Studio reads; no persistent state."""

from __future__ import annotations

import os
import stat
import threading
from collections import OrderedDict
from pathlib import Path

from .workspace import AutoQuantValidationError, ValidationIssue


def tree_signature(root: Path):
    """Describe the complete tree, including the manifest. Never traverse a link."""
    entries = []

    def record(relative, info):
        if (
            stat.S_ISLNK(info.st_mode)
            or getattr(info, "st_file_attributes", 0)
            & stat.FILE_ATTRIBUTE_REPARSE_POINT
        ):
            raise ValueError("not a plain file tree")
        entries.append(
            (
                relative,
                info.st_mode,
                info.st_size,
                info.st_mtime_ns,
                info.st_ctime_ns,
                info.st_ino,
            )
        )

    def visit(path, prefix):
        with os.scandir(path) as children:
            for child in children:
                relative = prefix + child.name
                info = child.stat(follow_symlinks=False)
                record(relative, info)
                if stat.S_ISDIR(info.st_mode):
                    visit(child.path, relative + "/")

    try:
        record("", root.lstat())
        visit(root, "")
    except (OSError, ValueError):
        return None
    return tuple(sorted(entries))


class VerifiedReads:
    """A hit requires a complete stamp identical to the one bracketing verification.

    Failed computations never enter the LRU. Fixed lock stripes coalesce cold
    readers without retaining a lock per user-supplied path. Nested projections
    use separate caches so no reader waits for its own stripe.
    """

    def __init__(self, capacity):
        self.capacity = capacity
        self.entries = OrderedDict()
        self.guard = threading.Lock()
        self.stripes = [threading.Lock() for _ in range(16)]

    def get(self, key, signature, compute):
        with self.stripes[hash(key) % len(self.stripes)]:
            before = signature()
            if before is None:
                return None, compute()
            with self.guard:
                entry = self.entries.get(key)
                if entry is not None and entry[0] == before:
                    self.entries.move_to_end(key)
                    return entry
                self.entries.pop(key, None)
            value = compute()
            if signature() != before:
                raise AutoQuantValidationError(
                    [
                        ValidationIssue(
                            str(key),
                            "run.tampered",
                            "Immutable files changed during verification",
                        )
                    ]
                )
            entry = before, value
            with self.guard:
                self.entries[key] = entry
                if len(self.entries) > self.capacity:
                    self.entries.popitem(last=False)
            return entry
