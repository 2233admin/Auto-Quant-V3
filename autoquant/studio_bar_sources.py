"""Read-only, selected-asset base bars from Studio's recorded data sources."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pandas as pd

from . import intake
from .intervals import (
    configurable_interval_surface,
    validate_base_ohlcv,
    validate_continuous_hourly_ohlcv,
    validate_observed_ohlcv,
)
from .studio_actions import ActionError, _is_link
from .studio_ideas import package_info, safe_path, staged_manifests
from .studio_snapshot_cache import RevisionCache
from .workspace import confined_path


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
    if version in (1, 4):
        # Zero is a legal reported daily volume (e.g. event-study intake).
        frame = intake._canonical_frame(
            path, market_clock=data["market"]["clock"], allow_zero_volume=True
        )
    else:
        raw = intake._read_source(path)
        label = record["symbol"]
        if version == 2:
            frame = validate_continuous_hourly_ohlcv(raw, label=label)
        elif version == 3:
            surface = data.get("intervalSurface") or configurable_interval_surface(
                data["baseInterval"], data["featureIntervals"], data["market"]
            ).to_dict()
            frame = validate_base_ohlcv(raw, surface, label=label)
        else:
            frame = validate_observed_ohlcv(
                raw.rename(columns={"date": "timestamp"}), label=label
            )
            if record["volumeSemantics"] == "unavailable-zero":
                if not frame["volume"].eq(0).all():
                    raise _invalid()
                frame["volume"] = float("nan")
    frame.index = pd.DatetimeIndex(pd.to_datetime(frame.pop("timestamp"), utc=True))
    return frame


class BarSources:
    """A bounded parsed-frame cache owned by a single Studio server."""

    def __init__(self):
        self._frames = RevisionCache(32)

    def _staged(self, root, dataset_ref, asset):
        service = SimpleNamespace(root=root)
        matches = [
            relative
            for relative, raw in staged_manifests(service)
            if isinstance(raw.get("id"), str) and raw["id"].strip() == dataset_ref
        ]
        if not matches:
            raise _unknown()
        if len(matches) != 1:
            raise _invalid()
        relative = matches[0]
        path = safe_path(service, relative)
        data, digest = package_info(service, relative)
        if data["id"] != dataset_ref:
            raise _invalid()
        metadata, assets, record = _selection(data, asset)
        symbol = record["symbol"]
        source = confined_path(path.parent, record["path"], "dataset asset")

        def parse():
            frame = _read_base(source, data, record)
            # Do not cache a frame under the old revision if intake raced an edit.
            if package_info(service, relative)[1] != digest:
                raise _invalid()
            return frame

        frame = self._frames.get((path, symbol), digest, {}, parse)
        return metadata, assets, symbol, frame.copy(), None
