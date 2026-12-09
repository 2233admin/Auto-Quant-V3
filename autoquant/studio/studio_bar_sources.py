"""Read-only, selected-asset base bars from Studio's recorded data sources."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pandas as pd

import autoquant.data.intake as intake
from autoquant.data.data_sources import no_links
from autoquant.data.intake_windows import UTC_CLOSE
from autoquant.data.intervals import (
    _check_continuous_grid,
    _check_xnys_grid,
    validate_observed_ohlcv,
)
from autoquant.data.recorded_datasets import recorded_dataset_reads
from autoquant.evidence.run_chart import DATE_ONLY, SPLITS
from autoquant.evidence.run_compare import protocol_of
from autoquant.core.runs import list_runs, load_run, run_read_memo
from autoquant.core.file_stamps import file_stamp
from autoquant.core.studies import hash_file
from autoquant.studio.studio_actions import ActionError, _is_link
from autoquant.studio.studio_charts import resolve_studio_project
from autoquant.studio.studio_ideas import (
    package_files,
    package_info,
    safe_path,
    staged_manifests,
)
from autoquant.studio.studio_snapshot_cache import RevisionCache
from autoquant.core.verified_reads import tree_signature
from autoquant.core.workspace import (
    PROJECT_ID,
    PROJECT_MANIFEST,
    WORKSPACE_LOCAL_MANIFEST,
    WORKSPACE_MANIFEST,
    confined_path,
    load_workspace,
)


class _BarError(ActionError):
    """Public errors from this adapter (as distinct from private reader errors)."""


def _invalid():
    return _BarError(422, "studio.dataset-invalid", "Dataset could not be verified")


def _unknown():
    return _BarError(404, "studio.dataset-unknown", "Unknown dataset")


def _selection(data, asset):
    records = {record["symbol"]: record for record in data["assets"]}
    symbol = next(iter(records)) if asset is None else asset
    if not isinstance(symbol, str) or symbol not in records:
        raise _BarError(422, "studio.asset-unknown", "Unknown asset")
    record = records[symbol]
    surface = data.get("intervalSurface", data)
    metadata = {
        "id": data["id"],
        "interval": surface.get("baseInterval") or data["frequency"],
        "clock": "session-date"
        if data["schemaVersion"] in (1, 4)
        else data["market"]["clock"],
        "assetClass": data["assetClass"],
        "venue": record["venue"],
    }
    return metadata, list(records), record


def _read_base(path, data, record):
    """Use the intake clock of this one asset, not a calendar inferred from rows."""
    version = data["schemaVersion"]
    raw = intake._read_source(path, round_trip=True)
    raw.columns = [str(c).strip().lower() for c in raw.columns]
    # Prices are observable even when activity wasn't reported. Use zero
    # only inside the existing OHLC/clock checks; restore missing cells by
    # timestamp (the daily normalizer may sort rows).
    if "volume" not in raw:
        raw["volume"] = float("nan")
    raw["volume"] = pd.to_numeric(raw["volume"], errors="raise")
    missing = raw["volume"].isna()
    if record.get("volumeSemantics") == "unavailable-zero":
        if not (missing | raw["volume"].eq(0)).all():
            raise _invalid()
        missing = pd.Series(True, index=raw.index)
    raw["volume"] = raw["volume"].fillna(0)
    if version in (1, 4):
        if missing.any():
            from autoquant.data.ohlcv import coerce_ohlcv

            missing_dates = coerce_ohlcv(raw.loc[missing])["date"].dt.strftime(
                "%Y-%m-%d"
            )
        frame = intake._canonical_daily_rows(raw, path, data["market"]["clock"], True)
        if missing.any():
            frame.loc[frame["timestamp"].isin(missing_dates), "volume"] = float("nan")
    else:
        label = record["symbol"]
        frame = validate_observed_ohlcv(
            raw.rename(columns={"date": "timestamp"}), label=label
        )
        if version in (2, 3):
            interval = (data.get("intervalSurface") or data)["baseInterval"]
            if data["market"]["clock"] == "continuous":
                _check_continuous_grid(frame, interval, label)
            else:
                _check_xnys_grid(frame, interval, label)
        if missing.any():
            frame.loc[missing.to_numpy(), "volume"] = float("nan")
    frame.index = pd.DatetimeIndex(pd.to_datetime(frame.pop("timestamp"), utc=True))
    return frame


def _visible_project(root, project_ref, project_id):
    """Preflight the manifests the common Studio resolver reads by fixed name."""
    unknown = _BarError(404, "studio.project-unknown", "Unknown Project")
    if (
        not isinstance(project_ref, str)
        or not PROJECT_ID.fullmatch(project_ref)
        or (project_id is not None and project_id != project_ref)
    ):
        raise unknown
    try:
        for name in (WORKSPACE_MANIFEST, WORKSPACE_LOCAL_MANIFEST, PROJECT_MANIFEST):
            if _is_link(root / name):
                raise unknown
        if not (root / PROJECT_MANIFEST).is_file():
            ws = load_workspace(root)
            configured = Path(ws.manifest.projects_directory).expanduser()
            no_links(root / configured / project_ref / PROJECT_MANIFEST)
        return resolve_studio_project(root, project_ref, project_id)
    except (OSError, ValueError, TypeError):
        raise unknown from None


def _guard_project_inputs(project):
    # Core intake and Run readers also read fixed-name files inside these trees.
    # Check before calling them: never let a junction or symlink become a root.
    root = project.root_dir
    dirs = project.manifest.directories
    keys = ("data", "studies", "judges", "factors", "strategies", "models", "runs")
    for relative in {"strategies", *(dirs[key] for key in keys)}:
        path = root / relative
        if not path.exists() and not _is_link(path):
            continue
        no_links(path)
        if tree_signature(path) is None:
            raise _invalid()


def _split_instant(value):
    if not isinstance(value, str) or not (
        DATE_ONLY.fullmatch(value) or UTC_CLOSE.fullmatch(value)
    ):
        raise _invalid()
    return pd.to_datetime(value, utc=True).isoformat().replace("+00:00", "Z")


def _splits(project, bound):
    runs = list_runs(project)
    if not runs:
        return None
    manifest = bound["manifest"]
    for summary in reversed(runs):  # Run ids are ordered by UTC start time.
        run = load_run(project, summary.id)
        dataset = run.result["dataset"]
        if (
            dataset["id"] != bound["dataset"]["id"]
            or dataset["hash"] != manifest["datasetHash"]
            or dataset.get("sourceHashes", {}).get("ohlcv/snapshot.json")
            != manifest["datasetSnapshotHash"]
        ):
            continue
        try:
            windows = protocol_of(run)["splitWindows"] or {}
            splits = [
                {
                    "name": name,
                    "from": _split_instant(windows[name]["start"]),
                    "to": _split_instant(windows[name]["end"]),
                }
                for name in SPLITS
                if name in windows
                and windows[name].get("start") is not None
                and windows[name].get("end") is not None
            ]
        except (_BarError, AttributeError, KeyError, TypeError):
            continue  # An unreadable boundary never fails the bars themselves.
        if (
            splits
        ):  # A failed or window-less Run does not hide an earlier Run's windows.
            return splits
    return []


class BarSources:
    """A bounded parsed-frame cache owned by a single Studio server."""

    def __init__(self):
        self._frames = RevisionCache(32)
        self._packages = RevisionCache(16)

    def _staged(self, root, dataset_ref, asset):
        service = SimpleNamespace(root=root)
        matches = [
            (relative, raw)
            for relative, raw in staged_manifests(service)
            if isinstance(raw.get("id"), str) and raw["id"].strip() == dataset_ref
        ]
        if not matches:
            raise _unknown()
        if len(matches) != 1:
            raise _invalid()
        relative, raw = matches[0]
        path = safe_path(service, relative)

        def revision():
            stamps = tuple(
                file_stamp(file) for _, file in package_files(service, path, raw)
            )
            if None in stamps:
                raise _invalid()
            return hash_file(path), stamps

        stamp = revision()

        def verify():
            checked = package_info(service, relative)
            if revision() != stamp:
                raise _invalid()
            return checked

        data, digest = self._packages.get(path, stamp, {}, verify)
        if data["id"] != dataset_ref:
            raise _invalid()
        # Intake strips text fields. Never parse a different path from the
        # one package_info actually hashed (e.g. a space-prefixed filename).
        if [item["path"] for item in raw["assets"]] != [
            item["path"] for item in data["assets"]
        ]:
            raise _invalid()
        metadata, assets, record = _selection(data, asset)
        symbol = record["symbol"]
        source = confined_path(path.parent, record["path"], "dataset asset")

        def parse():
            frame = _read_base(source, data, record)
            # Do not cache a frame under the old revision if intake raced an edit.
            if revision() != stamp:
                raise _invalid()
            return frame

        frame = self._frames.get((path, symbol), digest, {}, parse)
        return metadata, assets, symbol, frame.copy(), None

    @run_read_memo()
    def _project(self, project, asset):
        root = project.root_dir
        intake_path = root / intake.PROJECT_INTAKE
        if _is_link(intake_path):
            raise _invalid()
        if not intake_path.is_file():
            raise _unknown()
        _guard_project_inputs(project)
        # Use Studio's verified manifest view for the whole Project, then check
        # the actual selected normalized bytes, even on warm hits.
        with recorded_dataset_reads():
            bound = intake.load_project_intake(project)
        if bound is None:
            raise _unknown()
        data, manifest = bound["dataset"], bound["manifest"]
        metadata, assets, record = _selection(data, asset)
        symbol = record["symbol"]
        row = record
        if "intervals" in record:
            row = next(
                r for r in record["intervals"] if r["interval"] == metadata["interval"]
            )
        data_root = confined_path(root, project.manifest.directories["data"], "data")
        snapshot_path = confined_path(root, manifest["datasetSnapshotPath"], "snapshot")
        if snapshot_path != data_root / "ohlcv" / "snapshot.json":
            raise _invalid()
        path = confined_path(data_root, row["normalizedPath"], "normalized asset")
        digest = row["normalizedHash"]
        if not path.is_file() or hash_file(path) != digest:
            raise _invalid()

        def parse():
            frame = _read_base(path, data, record)
            if hash_file(path) != digest:
                raise _invalid()
            return frame

        revision = manifest["datasetSnapshotHash"], digest
        frame = self._frames.get((path, symbol), revision, {}, parse)
        return metadata, assets, symbol, frame.copy(), _splits(project, bound)

    def load(self, directory, project_id, dataset_ref, project_ref, asset=None):
        """Return metadata, declared symbols, selected symbol, UTC frame and splits."""
        if (dataset_ref is None) == (project_ref is None):
            raise _BarError(422, "studio.bars-query", "Select one dataset or Project")
        try:
            root = no_links(Path(directory).expanduser()).resolve()
            if dataset_ref is not None:
                return self._staged(root, dataset_ref, asset)
            project = _visible_project(root, project_ref, project_id)
            return self._project(project, asset)
        except _BarError:
            raise
        except (
            ActionError,
            OSError,
            ValueError,
            TypeError,
            LookupError,
            AttributeError,
            OverflowError,
            RuntimeError,
            StopIteration,
        ):
            # Reader diagnostics may contain source paths, values or raw query text.
            raise _invalid() from None
