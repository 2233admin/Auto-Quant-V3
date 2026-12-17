"""Dataset identities for Studio observation, never for a counted operation.

A bounded snapshot request can read recorded identities and inspect the file
inventory. It cannot establish the current contents of a market-data file.
Outside this request-local scope Study loaders still hash the actual bytes.
"""

from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import asdict
import json
from pathlib import Path

from autoquant.core.workspace import AutoQuantValidationError, ValidationIssue


_READS = ContextVar("autoquant_recorded_dataset_reads", default=None)


@contextmanager
def recorded_dataset_reads():
    if observing_records():
        yield
        return
    token = _READS.set({})
    try:
        yield
    finally:
        _READS.reset(token)


def observing_records():
    return _READS.get() is not None


def _inventory(project, root, definition):
    from autoquant.data.intake import _validate_snapshot
    from autoquant.core.studies import _dataset_paths, hash_bytes

    paths = _dataset_paths(root, definition.paths)
    recorded = {}
    for name, path in paths.items():
        if name == "ohlcv/snapshot.json" or name.endswith("/ohlcv/snapshot.json"):
            raw = path.read_bytes()
            try:
                snapshot = json.loads(raw)
                if not isinstance(snapshot, dict):
                    raise ValueError("Expected a snapshot object")
            except (ValueError, UnicodeError) as error:
                raise AutoQuantValidationError(
                    [ValidationIssue(str(path), "intake.snapshot-schema", str(error))]
                ) from error
            issues = _validate_snapshot(snapshot, path)
            if issues:
                raise AutoQuantValidationError(issues)
            recorded[name] = hash_bytes(raw)
            namespace = Path(name).parent.parent
            for asset in snapshot["assets"]:
                for row in asset.get("intervals", [asset]):
                    key = (namespace / row["normalizedPath"]).as_posix()
                    recorded[key] = row["normalizedHash"]
        elif path.name == "README.md":
            recorded[name] = hash_bytes(path.read_bytes())
    # Pre-intake Projects may have no snapshot manifest. Only use a verified
    # Run's identities for the *same* declared dataset and complete path set.
    if paths.keys() - recorded.keys():
        return recorded_run_hashes(project, definition, paths, recorded)
    return {name: recorded[name] for name in paths}


def recorded_run_hashes(project, definition, paths, known_hashes):
    """Return one unambiguous Run reference for this exact dataset inventory."""
    from autoquant.core.runs import list_runs, load_run

    declared = asdict(definition)
    match = None
    for item in list_runs(project):
        dataset = load_run(project, item.id).result["dataset"]
        hashes = dataset.get("sourceHashes")
        if (
            isinstance(hashes, dict)
            and hashes.keys() == paths.keys()
            and all(dataset.get(k) == v for k, v in declared.items())
            and all(hashes.get(k) == v for k, v in known_hashes.items())
        ):
            if match is not None and hashes != match:
                return None  # Multiple vintages for the same declaration.
            match = hashes
    return match


def recorded_dataset(project, root, definition):
    memo = _READS.get()
    key = (project.root_dir, root, json.dumps(asdict(definition), sort_keys=True))
    if key not in memo:
        memo[key] = _inventory(project, root, definition)
    return memo[key]
