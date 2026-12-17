"""Convert TradingView chart-export CSV files into a strict V3 OHLCV package.

TradingView "Export chart data" writes ``time,open,high,low,close`` followed by
an optional ``Volume`` column and one column per indicator plot. ``time`` is the
bar *open*, either as UNIX seconds or as ISO-8601 with the chart timezone
offset, and the final row may be the still-forming bar.

This module turns one export per asset into a V3 continuous 24/7 UTC package:
``close = open + baseInterval`` (exact only for a continuous market), the
numeric tokens copied verbatim, the raw bytes preserved under ``raw/``, and a
``tradingview-conversion-audit.json`` that discloses every dropped column and
row. It never fills, de-duplicates, trims, or repairs: anything ambiguous is
refused with a stable ``tradingview.*`` code and no partial package remains.
The result is meant for ordinary strict intake (``aq project intake``).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import math
import os
import re
import shutil
import sys
import tempfile
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Sequence

from autoquant.data.intervals import (
    INTERVAL_MINUTES,
    SUPPORTED_BASE_INTERVALS,
    IntervalContractError,
    configurable_interval_surface,
)


AUDIT_KIND = "autoquant-tradingview-conversion-audit"
AUDIT_FILE = "tradingview-conversion-audit.json"
PACKAGE_FILE = "dataset-package.json"
PROVIDER_NAME = "tradingview-chart-export"
PRICE_COLUMNS = ("time", "open", "high", "low", "close")
VOLUME_COLUMNS = ("Volume", "volume")
MISSING_TOKENS = frozenset({"", "NaN", "nan"})
CONTINUOUS_MARKET = {"clock": "continuous", "calendar": "24/7", "timezone": "UTC"}
PRICE_ADJUSTMENTS = (
    "raw",
    "split-adjusted",
    "split-and-dividend-adjusted",
    "provider-adjusted",
)
SAFE_SYMBOL = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._=-]{0,63}$")
UNIX_SECONDS = re.compile(r"^[0-9]{1,11}$")
MAX_UNIX_SECONDS = 10**11
UNKNOWN = "unknown"
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


class TradingViewCsvError(ValueError):
    """Stable refusal of a TradingView export or conversion request."""

    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


@dataclass(frozen=True)
class TradingViewAsset:
    symbol: str
    venue: str
    currency: str
    source: Path


@dataclass(frozen=True)
class _Bar:
    line: int
    open_time: datetime
    tokens: tuple[str, str, str, str, str]


@dataclass(frozen=True)
class _ParsedExport:
    bars: list[_Bar]
    audit: dict[str, Any]


def _utc_label(value: datetime) -> str:
    return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _offset_label(value: datetime) -> str:
    offset = value.utcoffset() or timedelta(0)
    minutes = int(offset.total_seconds() // 60)
    sign = "+" if minutes >= 0 else "-"
    return f"{sign}{abs(minutes) // 60:02d}:{abs(minutes) % 60:02d}"


def parse_exported_at(value: str | None) -> datetime | None:
    """Parse the caller's export time: an aware ISO time or ``unknown``."""

    if value is None or value == UNKNOWN:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as error:
        raise TradingViewCsvError(
            "tradingview.exported-at",
            f"exportedAt must be a timezone-aware ISO-8601 time or '{UNKNOWN}': "
            f"{error}",
        ) from None
    if parsed.tzinfo is None:
        raise TradingViewCsvError(
            "tradingview.exported-at",
            "exportedAt must include a UTC offset",
        )
    return parsed


def _parse_time(token: str, line: int, label: str) -> tuple[datetime, str]:
    text = token.strip()
    if UNIX_SECONDS.fullmatch(text):
        seconds = int(text)
        if seconds >= MAX_UNIX_SECONDS:
            raise TradingViewCsvError(
                "tradingview.time-unit",
                f"{label} line {line}: epoch {text} is not UNIX seconds",
            )
        return EPOCH + timedelta(seconds=seconds), "unix-seconds"
    if text.isdigit():
        raise TradingViewCsvError(
            "tradingview.time-unit",
            f"{label} line {line}: epoch {text} is not UNIX seconds",
        )
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        raise TradingViewCsvError(
            "tradingview.time-parse",
            f"{label} line {line}: time {token!r} is neither UNIX seconds nor ISO-8601",
        ) from None
    if parsed.tzinfo is None:
        raise TradingViewCsvError(
            "tradingview.ambiguous-timezone",
            f"{label} line {line}: ISO time {token!r} has no UTC offset; export "
            "again with an offset or UNIX timestamps",
        )
    return parsed, "iso-8601-offset"


def _finite(token: str, column: str, line: int, label: str) -> str:
    try:
        value = float(token)
    except ValueError:
        value = math.nan
    if not math.isfinite(value):
        raise TradingViewCsvError(
            "tradingview.numeric",
            f"{label} line {line}: {column} {token!r} is not a finite number",
        )
    return token


def _read_rows(
    raw: bytes, label: str
) -> tuple[list[str], list[tuple[int, list[str]]], int]:
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise TradingViewCsvError(
            "tradingview.encoding",
            f"{label} is not UTF-8: {error}",
        ) from None
    reader = csv.reader(io.StringIO(text, newline=""))
    rows: list[tuple[int, list[str]]] = []
    header: list[str] | None = None
    blank = 0
    for row in reader:
        if not row:
            blank += 1
            continue
        if header is None:
            header = row
        else:
            rows.append((reader.line_num, row))
    if header is None:
        raise TradingViewCsvError("tradingview.empty", f"{label} has no header")
    return header, rows, blank


def _parse_export(
    raw: bytes,
    *,
    label: str,
    base_interval: str,
    exported_at: datetime | None,
) -> _ParsedExport:
    header, rows, blank = _read_rows(raw, label)
    positions: dict[str, int] = {}
    for column in PRICE_COLUMNS:
        found = [index for index, name in enumerate(header) if name == column]
        if len(found) != 1:
            raise TradingViewCsvError(
                "tradingview.header",
                f"{label} must contain column {column!r} exactly once; header is "
                f"{header}",
            )
        positions[column] = found[0]
    volume_found = [
        index for index, name in enumerate(header) if name in VOLUME_COLUMNS
    ]
    if not volume_found:
        raise TradingViewCsvError(
            "tradingview.volume-missing",
            f"{label} has no Volume column; V2/V3 packages need positive volume "
            "(add the Volume study before exporting)",
        )
    if len(volume_found) > 1:
        raise TradingViewCsvError(
            "tradingview.volume-ambiguous",
            f"{label} has more than one volume column: "
            f"{[header[index] for index in volume_found]}",
        )
    volume_index = volume_found[0]
    kept = {*positions.values(), volume_index}
    dropped_columns = [name for index, name in enumerate(header) if index not in kept]
    if not rows:
        raise TradingViewCsvError("tradingview.empty", f"{label} has no data rows")

    formats: set[str] = set()
    offsets: set[str] = set()
    bars: list[_Bar] = []
    dropped_rows: list[dict[str, Any]] = []
    for number, (line, row) in enumerate(rows):
        if len(row) != len(header):
            raise TradingViewCsvError(
                "tradingview.row-shape",
                f"{label} line {line}: {len(row)} cells for {len(header)} columns",
            )
        open_time, time_format = _parse_time(row[positions["time"]], line, label)
        formats.add(time_format)
        if time_format == "iso-8601-offset":
            offsets.add(_offset_label(open_time))
        prices = [row[positions[name]].strip() for name in PRICE_COLUMNS[1:]]
        if any(token in MISSING_TOKENS for token in prices):
            if number == len(rows) - 1:
                dropped_rows.append(
                    {
                        "line": line,
                        "time": row[positions["time"]],
                        "reason": "incomplete-ohlc-final-row",
                    }
                )
                continue
            raise TradingViewCsvError(
                "tradingview.incomplete-row",
                f"{label} line {line}: OHLC is incomplete before the final row",
            )
        volume = row[volume_index].strip()
        if volume in MISSING_TOKENS:
            raise TradingViewCsvError(
                "tradingview.volume-unavailable",
                f"{label} line {line}: volume is {volume!r}; V2/V3 packages need "
                "positive volume and the adapter never writes zero",
            )
        open_, high, low, close = (
            _finite(token, name, line, label)
            for token, name in zip(prices, ("open", "high", "low", "close"))
        )
        tokens = (open_, high, low, close, _finite(volume, "volume", line, label))
        bars.append(_Bar(line=line, open_time=open_time, tokens=tokens))
    if len(formats) > 1:
        raise TradingViewCsvError(
            "tradingview.time-format-mixed",
            f"{label} mixes UNIX seconds and ISO-8601 times",
        )

    duration = timedelta(minutes=INTERVAL_MINUTES[base_interval])
    duplicates = 0
    gaps: list[str] = []
    for previous, current in zip(bars, bars[1:]):
        delta = current.open_time - previous.open_time
        if delta == timedelta(0):
            duplicates += 1
        elif delta < timedelta(0):
            raise TradingViewCsvError(
                "tradingview.order",
                f"{label} line {current.line}: time goes backwards",
            )
        elif delta % duration:
            raise TradingViewCsvError(
                "tradingview.interval-mismatch",
                f"{label} line {current.line}: step {delta} is not a multiple of "
                f"the declared {base_interval} interval",
            )
        elif delta != duration:
            gaps.append(
                f"{_utc_label(previous.open_time)}..{_utc_label(current.open_time)}"
            )
    if duplicates:
        raise TradingViewCsvError(
            "tradingview.duplicate-timestamp",
            f"{label} repeats {duplicates} bar time(s); the adapter does not "
            "choose between duplicates",
        )
    if gaps:
        raise TradingViewCsvError(
            "tradingview.gap",
            f"{label} has {len(gaps)} gap(s) in the {base_interval} grid, first "
            f"{gaps[0]} (bar opens, UTC); V3 continuous packages cannot be filled",
        )
    for bar in bars:
        if (bar.open_time - EPOCH) % duration:
            raise TradingViewCsvError(
                "tradingview.boundary",
                f"{label} line {bar.line}: bar open {_utc_label(bar.open_time)} is "
                f"not on a UTC {base_interval} boundary",
            )

    final_dropped = bool(dropped_rows)
    if exported_at is not None:
        late = [bar for bar in bars if bar.open_time + duration > exported_at]
        if late and (len(late) > 1 or late[0] is not bars[-1] or final_dropped):
            raise TradingViewCsvError(
                "tradingview.export-time-inconsistent",
                f"{label}: {len(late)} bar(s) close after exportedAt "
                f"{exported_at.isoformat()}; only the final forming bar may",
            )
        if late:
            dropped_rows.append(
                {
                    "line": bars[-1].line,
                    "time": _utc_label(bars[-1].open_time),
                    "reason": "closes-after-exported-at",
                }
            )
            bars = bars[:-1]
    elif not final_dropped:
        dropped_rows.append(
            {
                "line": bars[-1].line,
                "time": _utc_label(bars[-1].open_time),
                "reason": "final-bar-completeness-unverifiable",
            }
        )
        bars = bars[:-1]
    if len(bars) < 2:
        raise TradingViewCsvError(
            "tradingview.empty",
            f"{label} keeps fewer than two completed bars",
        )
    return _ParsedExport(
        bars=bars,
        audit={
            "header": header,
            "timeFormat": formats.pop(),
            "utcOffsetsObserved": sorted(offsets),
            "volumeColumn": header[volume_index],
            "droppedColumns": dropped_columns,
            "rowsRead": len(rows),
            "rowsWritten": len(bars),
            "droppedRows": dropped_rows,
            "blankLinesIgnored": blank,
            "firstBarOpenUtc": _utc_label(bars[0].open_time),
            "firstClose": _utc_label(bars[0].open_time + duration),
            "lastClose": _utc_label(bars[-1].open_time + duration),
        },
    )


def _normalized_csv(bars: list[_Bar], duration: timedelta) -> bytes:
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(["timestamp", "open", "high", "low", "close", "volume"])
    for bar in bars:
        writer.writerow([_utc_label(bar.open_time + duration), *bar.tokens])
    return buffer.getvalue().encode("utf-8")


def _validate_request(
    assets: Sequence[TradingViewAsset],
    *,
    dataset_id: str,
    asset_class: str,
    price_adjustment: str,
    base_interval: str,
    feature_intervals: Sequence[str],
    terms: str,
) -> list[str]:
    if not assets:
        raise TradingViewCsvError(
            "tradingview.assets", "At least one asset is required"
        )
    symbols = [asset.symbol for asset in assets]
    for asset in assets:
        if not SAFE_SYMBOL.fullmatch(asset.symbol):
            raise TradingViewCsvError(
                "tradingview.symbol",
                f"Symbol {asset.symbol!r} must be a path-safe 1-64 character id",
            )
        if not asset.venue.strip() or not asset.currency.strip():
            raise TradingViewCsvError(
                "tradingview.assets",
                f"{asset.symbol} needs a non-empty venue and currency",
            )
    if len(symbols) != len(set(symbols)):
        raise TradingViewCsvError("tradingview.assets", "Symbols must be unique")
    for name, value in (
        ("datasetId", dataset_id),
        ("assetClass", asset_class),
        ("terms", terms),
    ):
        if not isinstance(value, str) or not value.strip():
            raise TradingViewCsvError("tradingview.request", f"{name} is required")
    if price_adjustment not in PRICE_ADJUSTMENTS:
        raise TradingViewCsvError(
            "tradingview.request",
            "priceAdjustment must be one of " + ", ".join(PRICE_ADJUSTMENTS),
        )
    if base_interval not in SUPPORTED_BASE_INTERVALS:
        raise TradingViewCsvError(
            "tradingview.intervals",
            "baseInterval must be one of " + ", ".join(SUPPORTED_BASE_INTERVALS),
        )
    try:
        surface = configurable_interval_surface(
            base_interval,
            feature_intervals,
            CONTINUOUS_MARKET,
        ).to_dict()
    except IntervalContractError as error:
        raise TradingViewCsvError("tradingview.intervals", str(error)) from None
    return list(surface["featureIntervals"])


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _json_bytes(value: dict[str, Any]) -> bytes:
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode("utf-8")


def convert_tradingview_exports(
    assets: Sequence[TradingViewAsset],
    *,
    output: Path,
    dataset_id: str,
    asset_class: str,
    price_adjustment: str,
    base_interval: str,
    feature_intervals: Sequence[str],
    terms: str,
    exported_at: str | None,
    source_uri: str | None = None,
) -> dict[str, Any]:
    """Write one V3 package for aligned TradingView exports; return the audit."""

    features = _validate_request(
        assets,
        dataset_id=dataset_id,
        asset_class=asset_class,
        price_adjustment=price_adjustment,
        base_interval=base_interval,
        feature_intervals=feature_intervals,
        terms=terms,
    )
    exported = parse_exported_at(exported_at)
    output = Path(output)
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise TradingViewCsvError(
            "tradingview.output-occupied",
            f"Output must be absent or an empty directory: {output}",
        )
    duration = timedelta(minutes=INTERVAL_MINUTES[base_interval])

    parsed: list[tuple[TradingViewAsset, bytes, _ParsedExport]] = []
    for asset in assets:
        try:
            raw = Path(asset.source).read_bytes()
        except OSError as error:
            raise TradingViewCsvError(
                "tradingview.source",
                f"Cannot read {asset.source}: {error}",
            ) from None
        parsed.append(
            (
                asset,
                raw,
                _parse_export(
                    raw,
                    label=f"{asset.symbol} ({Path(asset.source).name})",
                    base_interval=base_interval,
                    exported_at=exported,
                ),
            )
        )
    reference_times = [bar.open_time for bar in parsed[0][2].bars]
    for asset, _raw, export in parsed[1:]:
        if [bar.open_time for bar in export.bars] != reference_times:
            raise TradingViewCsvError(
                "tradingview.panel-misaligned",
                f"{asset.symbol} does not share the exact bar grid of "
                f"{parsed[0][0].symbol}; export the same range for every asset",
            )

    first_close = parsed[0][2].audit["firstClose"]
    last_close = parsed[0][2].audit["lastClose"]
    package = {
        "schemaVersion": 3,
        "kind": "autoquant-ohlcv-dataset-package",
        "id": dataset_id.strip(),
        "version": f"{first_close}_{last_close}_{base_interval}",
        "assetClass": asset_class.strip(),
        "baseInterval": base_interval,
        "featureIntervals": features,
        "timestampSemantics": "bar-close",
        "aggregation": {
            "method": "complete-continuous-utc-midnight-bar-close-v2",
            "anchor": "00:00",
            "terminalBucketPolicy": "omit-incomplete",
        },
        "market": dict(CONTINUOUS_MARKET),
        "priceAdjustment": price_adjustment,
        "provider": {
            "name": PROVIDER_NAME,
            "retrievedAt": exported.isoformat() if exported is not None else None,
            "sourceUri": source_uri.strip() if source_uri else None,
            "terms": terms.strip(),
        },
        "assets": [
            {
                "symbol": asset.symbol,
                "venue": asset.venue.strip(),
                "currency": asset.currency.strip(),
                "path": f"{asset.symbol}.csv",
            }
            for asset, _raw, _export in parsed
        ],
    }
    files: dict[str, bytes] = {}
    audit_assets = []
    for asset, raw, export in parsed:
        normalized = _normalized_csv(export.bars, duration)
        files[f"{asset.symbol}.csv"] = normalized
        files[f"raw/{asset.symbol}.csv"] = raw
        audit_assets.append(
            {
                "symbol": asset.symbol,
                "sourceName": Path(asset.source).name,
                "rawPath": f"raw/{asset.symbol}.csv",
                "rawSha256": _sha256(raw),
                "rawBytes": len(raw),
                "outputPath": f"{asset.symbol}.csv",
                "outputSha256": _sha256(normalized),
                **export.audit,
            }
        )
    package_bytes = _json_bytes(package)
    files[PACKAGE_FILE] = package_bytes
    audit = {
        "schemaVersion": 1,
        "kind": AUDIT_KIND,
        "adapter": "autoquant.data.tradingview_csv",
        "contract": {
            "sourceTimeLabel": "bar-open",
            "conversion": "close = open + baseInterval",
            "conversionAuthority": "continuous 24/7 UTC market only",
            "numericTokens": "copied verbatim",
            "outputPackageSchemaVersion": 3,
        },
        "exportedAt": exported.isoformat() if exported is not None else None,
        "baseInterval": base_interval,
        "packagePath": PACKAGE_FILE,
        "packageSha256": _sha256(package_bytes),
        "assets": audit_assets,
    }
    files[AUDIT_FILE] = _json_bytes(audit)

    output.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{output.name}.", dir=output.parent))
    try:
        for relative, data in files.items():
            target = staging / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        if output.exists():
            output.rmdir()
        os.replace(staging, output)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    return audit


def _load_assets(path: Path) -> list[TradingViewAsset]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise TradingViewCsvError(
            "tradingview.assets",
            f"Cannot read assets file {path}: {error}",
        ) from None
    if not isinstance(value, list) or not all(
        isinstance(item, dict)
        and set(item) == {"symbol", "venue", "currency", "source"}
        and all(isinstance(item[key], str) for key in item)
        for item in value
    ):
        raise TradingViewCsvError(
            "tradingview.assets",
            "Assets file must be a JSON list of {symbol, venue, currency, source}",
        )
    return [
        TradingViewAsset(
            symbol=item["symbol"],
            venue=item["venue"],
            currency=item["currency"],
            source=(path.parent / item["source"]),
        )
        for item in value
    ]


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m autoquant.data.tradingview_csv",
        description="Convert TradingView chart exports into a V3 OHLCV package.",
    )
    parser.add_argument(
        "--assets",
        type=Path,
        required=True,
        help="JSON list of {symbol, venue, currency, source}; source is "
        "relative to this file",
    )
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--dataset-id", required=True)
    parser.add_argument("--asset-class", required=True)
    parser.add_argument("--price-adjustment", required=True, choices=PRICE_ADJUSTMENTS)
    parser.add_argument("--base-interval", required=True)
    parser.add_argument(
        "--feature-intervals",
        required=True,
        help="comma-separated higher intervals, e.g. 4h,1d",
    )
    parser.add_argument("--terms", required=True, help="data terms claim")
    parser.add_argument(
        "--exported-at",
        required=True,
        help=f"timezone-aware export time, or '{UNKNOWN}'",
    )
    parser.add_argument("--source-uri", default=None)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    try:
        audit = convert_tradingview_exports(
            _load_assets(args.assets),
            output=args.output,
            dataset_id=args.dataset_id,
            asset_class=args.asset_class,
            price_adjustment=args.price_adjustment,
            base_interval=args.base_interval,
            feature_intervals=[
                item.strip()
                for item in args.feature_intervals.split(",")
                if item.strip()
            ],
            terms=args.terms,
            exported_at=args.exported_at,
            source_uri=args.source_uri,
        )
    except TradingViewCsvError as error:
        if args.json:
            print(json.dumps({"ok": False, "code": error.code, "message": str(error)}))
        else:
            print(f"{error.code}: {error}", file=sys.stderr)
        return 2
    summary = {
        "ok": True,
        "package": str(args.output / PACKAGE_FILE),
        "audit": str(args.output / AUDIT_FILE),
        "assets": [
            {
                "symbol": item["symbol"],
                "rowsWritten": item["rowsWritten"],
                "droppedColumns": item["droppedColumns"],
                "droppedRows": item["droppedRows"],
                "firstClose": item["firstClose"],
                "lastClose": item["lastClose"],
            }
            for item in audit["assets"]
        ],
    }
    if args.json:
        print(json.dumps(summary, indent=2))
    else:
        for item in summary["assets"]:
            print(
                f"{item['symbol']}: {item['rowsWritten']} bars "
                f"{item['firstClose']}..{item['lastClose']}, dropped columns "
                f"{item['droppedColumns']}, dropped rows {item['droppedRows']}"
            )
        print(f"package: {summary['package']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
