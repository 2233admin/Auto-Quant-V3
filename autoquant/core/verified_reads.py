"""Bounded, process-local reuse of verified Studio reads.

A matching signature means we observed the same names, file identities, sizes,
types and write/change times as when the bytes were verified. It is not a new
hash or an atomic snapshot. Forging change time with a privileged API, or
changing bytes without the filesystem recording a change, is outside this
contract. Without a complete initial signature we verify fresh, without reuse.
"""

from __future__ import annotations

import os
import threading
from collections import OrderedDict
from pathlib import Path

from autoquant.core.file_stamps import file_stamp
from autoquant.core.workspace import AutoQuantValidationError, ValidationIssue


def tree_signature(root: Path):
    """Describe the complete tree, including the manifest. Never traverse a link."""
    entries = []

    def visit(path, relative):
        stamp = file_stamp(path)
        if stamp is None:
            raise ValueError("incomplete file stamp")
        entries.append((relative, stamp))
        if stamp.is_directory:
            prefix = relative + "/" if relative else ""
            with os.scandir(path) as children:
                for child in children:
                    visit(child.path, prefix + child.name)

    try:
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

    def __init__(self, capacity, *, max_rows=None):
        self.capacity = capacity
        self.max_rows = max_rows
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
                if self.max_rows is not None:
                    rows = sum(len(value) for _, value in self.entries.values())
                    while rows > self.max_rows:
                        _, (_, evicted) = self.entries.popitem(last=False)
                        rows -= len(evicted)
                if len(self.entries) > self.capacity:
                    self.entries.popitem(last=False)
            return entry
