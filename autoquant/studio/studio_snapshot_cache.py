"""Per-server revisions and single-flight storage for Studio observations.

Local edits invalidate one Project. The smaller shared revision describes the
inputs visible to other Projects: discovery, Run inventories, trial-family
fingerprints/ledger, and external market manifests. It does not include a
peer's working candidate, Session worktree, research notes or display state.
"""

from collections import OrderedDict
from concurrent.futures import Future
from dataclasses import dataclass
import hashlib
import os
from pathlib import Path
import threading
import time

from autoquant.core.file_stamps import file_stamp
from autoquant.factor.factor_conversion import MAX_MANIFEST_BYTES
from autoquant.core.observation_inputs import collect_inputs, include_inputs
from autoquant.studio.studio_library import failed_preflight_projects
from autoquant.core.studies import hash_file, hash_json
from autoquant.desk.trial_families import LEDGER_DIRECTORY, _live_index
from autoquant.desk.trial_gate import POLICY_FILE
from autoquant.core.workspace import (
    PROJECT_MANIFEST,
    WORKSPACE_MANIFEST,
    AutoQuantValidationError,
    load_project,
    load_workspace,
)


# Tool directories that are never research inputs.
TREE_SKIP = {"__pycache__", ".git", "node_modules"}


class RevisionCache:
    """Only active builds have flights. No lock is held across a builder call."""

    def __init__(self, capacity):
        self.capacity = capacity
        self.entries = OrderedDict()
        self.flights = {}
        self.guard = threading.Lock()

    def get(self, key, revision, runs, build):
        with self.guard:
            entry = self.entries.get(key)
            if entry is not None:
                old_revision, watched, inputs, value = entry
                if (
                    old_revision == revision
                    and time.time() <= inputs.valid_until
                    and all(runs.get(root) == stamp for root, stamp in watched.items())
                ):
                    self.entries.move_to_end(key)
                    include_inputs(inputs)
                    return value
            # Until the builder finishes we don't yet know which peers it reads.
            flight_key = key, revision, tuple(runs.items())
            # Without a revision nothing proves two requests see the same state.
            future = None if revision is None else self.flights.get(flight_key)
            owner = future is None
            if owner:
                future = Future()
                if revision is not None:
                    self.flights[flight_key] = future
        if owner:
            try:
                with collect_inputs() as inputs:
                    value = build()
                watched = {root: runs.get(root) for root in inputs.run_owners}
                if revision is not None:
                    with self.guard:
                        self.entries[key] = revision, watched, inputs, value
                        self.entries.move_to_end(key)
                        if len(self.entries) > self.capacity:
                            self.entries.popitem(last=False)
                future.set_result((inputs, value))
            except BaseException as error:
                future.set_exception(error)
                raise
            finally:
                with self.guard:
                    if self.flights.get(flight_key) is future:
                        del self.flights[flight_key]
        inputs, value = future.result()
        include_inputs(inputs)
        return value


def _tree(root, *, hash_contents=lambda path: False):
    """Complete no-follow stamps. Content-lock the external JSON manifests too."""
    root = Path(root)
    if not os.path.lexists(root):
        return None
    digest = hashlib.sha256()
    pending = [root]
    while pending:
        path = pending.pop()
        stamp = file_stamp(path)
        if stamp is None:
            # A link or incomplete stamp cannot authorize reuse.
            raise ValueError(f"Cannot stamp {path}")
        digest.update(os.fsencode(path))
        digest.update(repr(stamp).encode())
        if stamp.is_directory:
            pending.extend(
                child
                for child in sorted(path.iterdir(), reverse=True)
                if child.name not in TREE_SKIP
            )
        elif hash_contents(path):
            digest.update(hash_file(path).encode())
    return digest.hexdigest()


def _manifest(path):
    return path.name in ("manifest.json", "snapshot.json")


@dataclass
class SnapshotRevisions:
    local: dict
    shared: str
    envelope: tuple
    runs: dict

    def project(self, root):
        return self.local[root], self.shared

    def endpoint(self, project_id):
        local = tuple(
            (str(root), rev)
            for root, rev in self.local.items()
            if project_id is None or root.name == project_id
        )
        return local, self.shared, self.envelope


def snapshot_revisions(directory, project_id, harness):
    """Return None if we cannot identify every input; normal loaders report errors."""
    try:
        if directory.is_symlink():
            return None
        return _revisions(directory.resolve(), project_id, harness)
    except (OSError, ValueError, AttributeError, TypeError):
        return None


def _revisions(root, project_id, harness):
    direct = (root / PROJECT_MANIFEST).is_file()
    desk = (
        next((p for p in root.parents if (p / WORKSPACE_MANIFEST).is_file()), None)
        if direct
        else root
    )
    workspace = load_workspace(desk) if desk is not None else None
    peers = sorted(workspace.projects_dir.iterdir()) if workspace else [root]
    local = {}
    shared = [harness]
    envelope = []
    runs = {}
    if workspace:
        desk = workspace.root_dir
        shared.extend(
            (
                str(workspace.projects_dir),
                _tree(desk / WORKSPACE_MANIFEST),
                _tree(workspace.configuration_path),
                _tree(desk / LEDGER_DIRECTORY),
                _tree(desk / POLICY_FILE),
            )
        )
        families = _live_index(desk)
        shared.append([(key, row["fingerprint"]) for key, row in families.items()])
    # Standalone and Workspace projections search for packages relative to the
    # served root, even when a direct Project can discover enclosing peers.
    shared.append(
        _tree(
            root / "staging",
            hash_contents=lambda path: (
                path.suffix == ".json" and path.stat().st_size <= MAX_MANIFEST_BYTES
            ),
        )
    )
    failed = failed_preflight_projects(root)
    envelope.extend(
        (_tree(root / ".autoquant/studio-projects"), _tree(root / "library"))
    )
    if direct and root not in peers:
        peers.append(root)
    for path in peers:
        if path.name.startswith("."):
            continue
        # Local revisions also cover unpublished/failed evidence and worktrees.
        if project_id is None or path.name == project_id:
            local[path] = (_tree(path, hash_contents=_manifest), path.name in failed)
        try:
            project = load_project(path)
        except AutoQuantValidationError as error:
            shared.append((path.name, [issue.to_dict() for issue in error.issues]))
            continue
        directories = project.manifest.directories
        runs_root = path / directories["runs"]
        data_root = path / directories["data"]
        # Comparability and the displayed base interval use locked Project
        # snapshot bytes outside the Run, not the live normalized price files.
        snapshots = [
            (str(s), hash_file(s))
            for s in sorted(data_root.rglob("snapshot.json"))
            if not s.is_symlink() and s.is_file()
        ]
        shared.append(project.manifest.to_dict())
        runs[path] = (_tree(runs_root, hash_contents=_manifest), tuple(snapshots))
    return SnapshotRevisions(local, hash_json(shared), tuple(envelope), runs)
