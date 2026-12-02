"""Fetch an auditable closed Binance Spot K-line staging package.

The default `--interval 1h --panel aligned` mode emits the original V2 hourly
package byte-for-byte. Other intervals emit V3 continuous (aligned) or V5
observed-only packages and always retain the raw provider pages.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pandas as pd


BASE_URL = "https://data-api.binance.vision/api/v3/klines"
PROVIDER_NAME = "binance-spot-public-klines"
PAGE_LIMIT = 1000
SAFE_SYMBOL = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._=-]{0,63}$")
HOUR = timedelta(hours=1)
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
INTERVALS = {
    "15m": timedelta(minutes=15),
    "1h": HOUR,
    "4h": timedelta(hours=4),
    "1d": timedelta(days=1),
}
FEATURE_MINUTES = {
    "30m": 30,
    "1h": 60,
    "3h": 180,
    "4h": 240,
    "6h": 360,
    "12h": 720,
    "1d": 1440,
}
LEGACY_FEATURE_INTERVALS = "3h,4h,6h,12h,1d"
SELECTED_HEADERS = {
    "content-type",
    "date",
    "retry-after",
    "x-mbx-used-weight",
    "x-mbx-used-weight-1m",
}
RETRYABLE_STATUS = {408, 429, 500, 502, 503, 504}
OBSERVED_PANEL_POLICY = {
    "alignment": "observed-only",
    "missingObservation": "absent-no-fill",
    "horizonClock": "per-target-observed-bars",
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def parse_timestamp(value: str) -> datetime:
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise argparse.ArgumentTypeError(
            "expected timezone-aware ISO-8601 timestamp"
        ) from exc
    if parsed.tzinfo is None:
        raise argparse.ArgumentTypeError("timestamp must include a UTC offset")
    return parsed.astimezone(timezone.utc)


def utc_text(value: datetime | pd.Timestamp) -> str:
    return value.strftime("%Y-%m-%dT%H:%M:%SZ")


def load_assets(path: Path) -> list[dict[str, str]]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    required = {"symbol", "providerSymbol", "venue", "currency"}
    if not isinstance(raw, list) or not raw:
        raise ValueError("assets file must contain a non-empty JSON array")
    assets: list[dict[str, str]] = []
    for index, item in enumerate(raw):
        if not isinstance(item, dict) or set(item) != required:
            raise ValueError(
                f"assets[{index}] must contain exactly {sorted(required)}"
            )
        normalized = {
            key: value.strip() if isinstance(value, str) else value
            for key, value in item.items()
        }
        if not all(isinstance(value, str) and value for value in normalized.values()):
            raise ValueError(f"assets[{index}] values must be non-empty strings")
        if not SAFE_SYMBOL.fullmatch(normalized["symbol"]):
            raise ValueError(f"assets[{index}].symbol is not path-safe")
        assets.append(normalized)
    for key in ("symbol", "providerSymbol"):
        values = [item[key] for item in assets]
        if len(values) != len(set(values)):
            raise ValueError(f"asset {key} values must be unique")
    return assets


def milliseconds(value: datetime) -> int:
    return int(value.timestamp() * 1000)


def on_grid(value: datetime, step: timedelta) -> bool:
    return (value - EPOCH) % step == timedelta(0)


def continuous_feature_intervals(base: str, values: list[str]) -> list[str]:
    """Check the V3 continuous interval algebra before any network request."""

    base_minutes = int(INTERVALS[base].total_seconds() // 60)
    if not values:
        raise ValueError("aligned packages need at least one feature interval")
    if len(values) != len(set(values)):
        raise ValueError("feature intervals must be unique")
    for value in values:
        minutes = FEATURE_MINUTES.get(value)
        if minutes is None:
            raise ValueError(
                "feature intervals must be selected from: "
                + ", ".join(FEATURE_MINUTES)
            )
        if minutes <= base_minutes:
            raise ValueError(f"feature interval {value} must exceed {base}")
        if value != "1d" and minutes % base_minutes:
            raise ValueError(f"feature interval {value} is not a multiple of {base}")
    return sorted(values, key=FEATURE_MINUTES.__getitem__)


def selected_headers(headers: Any) -> dict[str, str]:
    return {
        str(key).lower(): str(value)
        for key, value in headers.items()
        if str(key).lower() in SELECTED_HEADERS
    }


class ProviderRequestError(RuntimeError):
    def __init__(self, message: str, attempts: list[dict[str, Any]], body: bytes):
        super().__init__(message)
        self.attempts = attempts
        self.body = body


def fetch_bytes(uri: str) -> tuple[bytes, list[dict[str, Any]]]:
    request = urllib.request.Request(
        uri,
        headers={"User-Agent": "AutoQuantMarketDataSkill/1.0"},
    )
    attempts: list[dict[str, Any]] = []
    for attempt in range(1, 6):
        attempted_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
        wait = float(attempt)
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                body = response.read()
            attempts.append(
                {
                    "attempt": attempt,
                    "attemptedAt": attempted_at,
                    "status": int(getattr(response, "status", 200)),
                    "headers": selected_headers(response.headers),
                    "bodyBytes": len(body),
                    "bodySha256": sha256_bytes(body),
                }
            )
            return body, attempts
        except urllib.error.HTTPError as error:
            body = error.read()
            headers = selected_headers(error.headers)
            attempts.append(
                {
                    "attempt": attempt,
                    "attemptedAt": attempted_at,
                    "status": error.code,
                    "headers": headers,
                    "bodyBytes": len(body),
                    "bodySha256": sha256_bytes(body),
                    "error": str(error),
                }
            )
            # 418 means Binance already banned the IP; retrying extends the ban.
            if error.code not in RETRYABLE_STATUS or attempt == 5:
                raise ProviderRequestError(str(error), attempts, body) from error
            if headers.get("retry-after", "").isdigit():
                wait = min(float(headers["retry-after"]), 60.0)
        except Exception as error:
            attempts.append(
                {
                    "attempt": attempt,
                    "attemptedAt": attempted_at,
                    "status": None,
                    "headers": {},
                    "bodyBytes": 0,
                    "bodySha256": sha256_bytes(b""),
                    "error": f"{type(error).__name__}: {error}",
                }
            )
            if attempt == 5:
                raise ProviderRequestError(str(error), attempts, b"") from error
        time.sleep(wait)
    raise AssertionError("unreachable")


def page_uri(
    provider_symbol: str,
    interval: str,
    start_open: datetime,
    final_open: datetime,
) -> str:
    query = urllib.parse.urlencode(
        {
            "symbol": provider_symbol,
            "interval": interval,
            "startTime": milliseconds(start_open),
            "endTime": milliseconds(final_open),
            "limit": PAGE_LIMIT,
        }
    )
    return f"{BASE_URL}?{query}"


def fetch_symbol_pages(
    provider_symbol: str,
    interval: str,
    start_close: datetime,
    end_close: datetime,
    output: Path,
    raw_dir: Path | None,
    receipts: list[dict[str, Any]],
) -> list[list[Any]]:
    """Paginate `[start_open, final_open]`, appending one receipt per page."""

    step = INTERVALS[interval]
    rows: list[list[Any]] = []
    cursor = start_close - step
    final_open = end_close - step
    while cursor <= final_open:
        uri = page_uri(provider_symbol, interval, cursor, final_open)
        receipt: dict[str, Any] = {"requestUri": uri}
        receipts.append(receipt)
        raw_path = (
            raw_dir / f"page-{len(receipts):04d}.json" if raw_dir is not None else None
        )
        try:
            body, attempts = fetch_bytes(uri)
        except ProviderRequestError as error:
            receipt["attempts"] = error.attempts
            if raw_path is not None and error.body:
                keep_raw(receipt, raw_path, output, error.body)
            raise
        receipt["attempts"] = attempts
        if raw_path is not None:
            keep_raw(receipt, raw_path, output, body)
        payload = json.loads(body)
        if not isinstance(payload, list):
            raise ValueError(f"{provider_symbol}: unexpected payload {payload!r}")
        receipt["rows"] = len(payload)
        if not payload:
            break
        rows.extend(payload)
        last_open = datetime.fromtimestamp(int(payload[-1][0]) / 1000, tz=timezone.utc)
        if last_open < cursor:
            raise ValueError(f"{provider_symbol}: pagination did not advance")
        cursor = last_open + step
        time.sleep(0.05)
    return rows


def keep_raw(receipt: dict[str, Any], path: Path, output: Path, body: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    receipt["rawPath"] = path.relative_to(output).as_posix()
    receipt["rawSha256"] = sha256(path)


def missing_ranges(
    missing: pd.DatetimeIndex,
    step: timedelta,
) -> list[dict[str, Any]]:
    ranges: list[dict[str, Any]] = []
    for value in missing.sort_values():
        if ranges and value - ranges[-1]["_last"] == step:
            ranges[-1]["_last"] = value
            ranges[-1]["bars"] += 1
        else:
            ranges.append({"_first": value, "_last": value, "bars": 1})
    return [
        {
            "firstMissingClose": utc_text(item["_first"]),
            "lastMissingClose": utc_text(item["_last"]),
            "bars": item["bars"],
        }
        for item in ranges
    ]


def normalize_rows(
    rows: list[list[Any]],
    interval: str,
    start_close: datetime,
    end_close: datetime,
    *,
    drop_truncated: bool = False,
) -> tuple[pd.DataFrame, dict[str, Any], list[dict[str, Any]]]:
    """Convert provider open times to closes and reconcile the expected grid.

    A maintenance halt can end a K-line early: its closeTime falls inside the
    interval (observed 2023-03-24 Binance, 2026-08-31 Binance.US). Such a bar
    is rejected unless the caller passed the explicit observed-only drop
    policy, which removes it as an absent observation and records it exactly.
    """

    step = INTERVALS[interval]
    step_ms = int(step.total_seconds() * 1000)
    issues: list[dict[str, Any]] = []
    shaped = [row for row in rows if isinstance(row, list) and len(row) >= 9]
    if len(shaped) != len(rows):
        issues.append(
            {
                "code": "provider.row-shape",
                "message": f"{len(rows) - len(shaped)} rows lack the K-line fields",
            }
        )
    truncated = [
        row
        for row in shaped
        if int(row[0]) <= int(row[6]) < int(row[0]) + step_ms - 1
    ]
    if drop_truncated and truncated:
        shaped = [row for row in shaped if row not in truncated]
    truncated_dropped = [
        {
            "openTime": utc_text(
                datetime.fromtimestamp(int(row[0]) / 1000, tz=timezone.utc)
            ),
            "providerCloseTime": datetime.fromtimestamp(
                int(row[6]) / 1000, tz=timezone.utc
            ).isoformat(),
            "nominalClose": utc_text(
                datetime.fromtimestamp(int(row[0]) / 1000, tz=timezone.utc) + step
            ),
            "providerRow": row[:9],
        }
        for row in (truncated if drop_truncated else [])
    ]
    close_time_violations = [
        row[0] for row in shaped if int(row[6]) != int(row[0]) + step_ms - 1
    ]
    off_grid = [row[0] for row in shaped if int(row[0]) % step_ms]
    if close_time_violations:
        issues.append(
            {
                "code": "provider.close-time-contract",
                "message": "closeTime is not openTime + interval - 1 ms",
                "openTimes": close_time_violations[:5],
            }
        )
    if off_grid:
        issues.append(
            {
                "code": "provider.off-grid",
                "message": "openTime is not on the UTC interval grid",
                "openTimes": off_grid[:5],
            }
        )

    frame = pd.DataFrame(
        {
            "timestamp": [
                datetime.fromtimestamp(int(row[0]) / 1000, tz=timezone.utc) + step
                for row in shaped
            ],
            "open": [row[1] for row in shaped],
            "high": [row[2] for row in shaped],
            "low": [row[3] for row in shaped],
            "close": [row[4] for row in shaped],
            "volume": [row[5] for row in shaped],
            "trades": [row[8] for row in shaped],
        }
    )
    for column in ("open", "high", "low", "close", "volume", "trades"):
        frame[column] = pd.to_numeric(frame[column], errors="raise")
    in_range = (frame["timestamp"] >= start_close) & (frame["timestamp"] <= end_close)
    out_of_range = int((~in_range).sum())
    frame = frame.loc[in_range].sort_values("timestamp")
    duplicates = int(frame["timestamp"].duplicated(keep="last").sum())
    frame = frame.drop_duplicates("timestamp", keep="last")

    expected = pd.date_range(start_close, end_close, freq=step, tz="UTC").as_unit("ns")
    actual = pd.DatetimeIndex(frame["timestamp"]).as_unit("ns")
    missing = expected.difference(actual)
    extra = actual.difference(expected)
    if len(extra):
        issues.append(
            {
                "code": "provider.extra-bars",
                "message": "bars outside the expected close grid",
                "closes": [utc_text(value) for value in extra[:5]],
            }
        )
    invalid = ~(frame[["open", "high", "low", "close"]] > 0).all(axis=1) | frame[
        "volume"
    ].lt(0)
    if invalid.any():
        issues.append({"code": "provider.invalid-ohlcv", "rows": int(invalid.sum())})
    invalid_bounds = frame["high"].lt(
        frame[["open", "low", "close"]].max(axis=1)
    ) | frame["low"].gt(frame[["open", "high", "close"]].min(axis=1))
    if invalid_bounds.any():
        issues.append(
            {"code": "provider.ohlc-bounds", "rows": int(invalid_bounds.sum())}
        )
    if frame.empty:
        issues.append({"code": "provider.no-bars", "message": "no bars in range"})
    zero_trade = frame["trades"].eq(0)
    flat = frame[["open", "high", "low"]].eq(frame["close"], axis=0).all(axis=1)
    reconciliation = {
        "expectedBars": len(expected),
        "actualBars": len(frame),
        "missingBars": len(missing),
        "missingRanges": missing_ranges(missing, step),
        "extraBars": len(extra),
        "outOfRangeRowsDropped": out_of_range,
        "duplicateRowsDropped": duplicates,
        "zeroVolumeRows": int(frame["volume"].eq(0).sum()),
        "zeroTradeRows": int(zero_trade.sum()),
        "zeroTradeFlatPlaceholderRows": int((zero_trade & flat).sum()),
        "closeTimeContractViolations": len(close_time_violations),
        "truncatedBarsDropped": truncated_dropped,
    }
    output = frame.drop(columns=["trades"]).copy()
    output["timestamp"] = output["timestamp"].dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    return output.reset_index(drop=True), reconciliation, issues


def ensure_output(path: Path) -> None:
    if path.exists() and (not path.is_dir() or any(path.iterdir())):
        raise ValueError(f"output must be absent or empty: {path}")
    path.mkdir(parents=True, exist_ok=True)


def write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def legacy_package(
    args: argparse.Namespace,
    assets: list[dict[str, str]],
    feature_intervals: list[str],
    provider: dict[str, Any],
) -> dict[str, Any]:
    return {
        "schemaVersion": 2,
        "kind": "autoquant-ohlcv-dataset-package",
        "id": args.dataset_id,
        "version": (
            f"{args.start_close.strftime('%Y-%m-%dT%H:%MZ')}_"
            f"{args.end_close.strftime('%Y-%m-%dT%H:%MZ')}"
        ),
        "assetClass": "crypto",
        "baseInterval": "1h",
        "featureIntervals": feature_intervals,
        "timestampSemantics": "bar-close",
        "aggregation": {
            "method": "complete-utc-midnight-bar-close-v1",
            "anchor": "00:00",
        },
        "market": {
            "clock": "continuous",
            "calendar": "24/7",
            "timezone": "UTC",
        },
        "priceAdjustment": "raw",
        "provider": provider,
        "assets": [
            {
                "symbol": asset["symbol"],
                "venue": asset["venue"],
                "currency": asset["currency"],
                "path": f"{asset['symbol']}.csv",
            }
            for asset in assets
        ],
    }


def interval_package(
    args: argparse.Namespace,
    assets: list[dict[str, str]],
    feature_intervals: list[str],
    provider: dict[str, Any],
) -> dict[str, Any]:
    common = {
        "kind": "autoquant-ohlcv-dataset-package",
        "id": args.dataset_id,
        "version": (
            f"{args.start_close.strftime('%Y-%m-%dT%H:%MZ')}_"
            f"{args.end_close.strftime('%Y-%m-%dT%H:%MZ')}_{args.interval}"
        ),
        "assetClass": "crypto",
        "baseInterval": args.interval,
        "timestampSemantics": "bar-close",
        "priceAdjustment": "raw",
        "provider": provider,
    }
    if args.panel == "aligned":
        return {
            **common,
            "schemaVersion": 3,
            "featureIntervals": feature_intervals,
            "aggregation": {
                "method": "complete-continuous-utc-midnight-bar-close-v2",
                "anchor": "00:00",
                "terminalBucketPolicy": "omit-incomplete",
            },
            "market": {"clock": "continuous", "calendar": "24/7", "timezone": "UTC"},
            "assets": [
                {
                    "symbol": asset["symbol"],
                    "venue": asset["venue"],
                    "currency": asset["currency"],
                    "path": f"{asset['symbol']}.csv",
                }
                for asset in assets
            ],
        }
    return {
        **common,
        "schemaVersion": 5,
        "panelPolicy": dict(OBSERVED_PANEL_POLICY),
        "market": {
            "clock": "observed",
            "calendar": "provider-observed",
            "timezone": "UTC",
        },
        "assets": [
            {
                "symbol": asset["symbol"],
                "assetClass": "crypto",
                "venue": asset["venue"],
                "currency": asset["currency"],
                "path": f"{asset['symbol']}.csv",
                "volumeSemantics": "provider-reported-nonnegative",
            }
            for asset in assets
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--dataset-id", required=True)
    parser.add_argument("--start-close", type=parse_timestamp, required=True)
    parser.add_argument("--end-close", type=parse_timestamp, required=True)
    parser.add_argument("--interval", choices=tuple(INTERVALS), default="1h")
    parser.add_argument(
        "--panel",
        choices=("aligned", "observed-only"),
        default="aligned",
        help="aligned: complete grid, V2 (1h) or V3; observed-only: V5 Factor input",
    )
    parser.add_argument("--feature-intervals")
    parser.add_argument(
        "--drop-truncated-bars",
        action="store_true",
        help=(
            "observed-only: drop bars whose provider closeTime ends early "
            "(maintenance halt) and record each one in the audit"
        ),
    )
    parser.add_argument(
        "--retain-raw",
        action="store_true",
        help="keep raw pages in the default 1h aligned V2 mode (always on otherwise)",
    )
    parser.add_argument("--terms", required=True)
    args = parser.parse_args()
    step = INTERVALS[args.interval]
    legacy = args.interval == "1h" and args.panel == "aligned"
    if args.end_close < args.start_close:
        parser.error("--end-close must not precede --start-close")
    if not on_grid(args.start_close, step) or not on_grid(args.end_close, step):
        if legacy:
            parser.error("hourly close timestamps must be exact UTC hours")
        parser.error(f"close timestamps must lie on the UTC {args.interval} grid")
    if not SAFE_SYMBOL.fullmatch(args.dataset_id):
        parser.error("--dataset-id must be a path-safe AutoQuant identifier")
    if args.interval == "1d" and args.panel == "aligned":
        parser.error(
            "AutoQuant has no continuous 1d base; use --panel observed-only for "
            "native daily bars or derive 1d from a 15m/1h/4h aligned base"
        )
    if args.drop_truncated_bars and args.panel != "observed-only":
        parser.error("--drop-truncated-bars requires --panel observed-only")
    if args.panel == "observed-only":
        if args.feature_intervals:
            parser.error("observed-only V5 packages have no feature intervals")
        feature_intervals: list[str] = []
    else:
        text = args.feature_intervals
        if text is None:
            if not legacy:
                parser.error("aligned packages require explicit --feature-intervals")
            text = LEGACY_FEATURE_INTERVALS
        feature_intervals = [item.strip() for item in text.split(",") if item.strip()]
        if not feature_intervals:
            parser.error("--feature-intervals cannot be empty")
        if not legacy:
            try:
                feature_intervals = continuous_feature_intervals(
                    args.interval, feature_intervals
                )
            except ValueError as error:
                parser.error(str(error))
    retrieved = datetime.now(timezone.utc).replace(microsecond=0)
    if args.end_close > retrieved:
        parser.error(
            "--end-close is later than the retrieval time; the last bar would be forming"
        )
    retain_raw = args.retain_raw or not legacy

    assets = load_assets(args.assets.expanduser().absolute())
    output = args.output.expanduser().absolute()
    ensure_output(output)
    retrieved_at = retrieved.isoformat()
    provider = {
        "name": PROVIDER_NAME,
        "retrievedAt": retrieved_at,
        "sourceUri": BASE_URL,
        "terms": args.terms,
    }
    request_contract: dict[str, Any] = {
        "startClose": args.start_close.isoformat(),
        "endClose": args.end_close.isoformat(),
        "baseInterval": args.interval,
        "featureIntervals": feature_intervals,
    }
    if not legacy:
        request_contract["panel"] = args.panel
        request_contract["dropTruncatedBars"] = args.drop_truncated_bars
    audits: dict[str, Any] = {}
    frames: dict[str, pd.DataFrame] = {}
    failures: list[dict[str, Any]] = []
    for asset in assets:
        symbol = asset["symbol"]
        raw_dir = output / "raw" / symbol if retain_raw else None
        audit: dict[str, Any] = {
            "providerSymbol": asset["providerSymbol"],
            "declaredVenue": asset["venue"],
            "declaredCurrency": asset["currency"],
        }
        audits[symbol] = audit
        receipts: list[dict[str, Any]] = []
        if retain_raw:
            audit["requests"] = receipts
        try:
            rows = fetch_symbol_pages(
                asset["providerSymbol"],
                args.interval,
                args.start_close,
                args.end_close,
                output,
                raw_dir,
                receipts,
            )
            frame, reconciliation, issues = normalize_rows(
                rows,
                args.interval,
                args.start_close,
                args.end_close,
                drop_truncated=args.drop_truncated_bars,
            )
        except ProviderRequestError as error:
            failures.append(
                {"code": "provider.request", "symbol": symbol, "message": str(error)}
            )
            continue
        except Exception as error:
            failures.append(
                {
                    "code": "provider.response",
                    "symbol": symbol,
                    "message": f"{type(error).__name__}: {error}",
                }
            )
            continue
        if args.panel == "aligned" and reconciliation["missingBars"]:
            issues.append(
                {
                    "code": "provider.missing-bars",
                    "message": "aligned packages require every expected bar",
                    "missingRanges": reconciliation["missingRanges"][:20],
                }
            )
        if issues:
            failures.append(
                {
                    "code": "provider.asset-rejected",
                    "symbol": symbol,
                    "issues": issues,
                    "gridReconciliation": reconciliation,
                }
            )
        if not legacy:
            audit["gridReconciliation"] = reconciliation
        audit.update(
            {
                "pages": len(receipts),
                "providerRows": len(rows),
                "outputRows": len(frame),
                "duplicateRowsDropped": reconciliation["duplicateRowsDropped"],
                "zeroVolumeRows": reconciliation["zeroVolumeRows"],
                "firstClose": frame["timestamp"].iloc[0] if len(frame) else None,
                "lastClose": frame["timestamp"].iloc[-1] if len(frame) else None,
            }
        )
        frames[symbol] = frame

    if failures:
        write_json(
            output / "provider-failure.json",
            {
                "schemaVersion": 1,
                "kind": "autoquant-provider-acquisition-failure",
                "provider": provider,
                "request": request_contract,
                "status": "no-dataset-authority",
                "failures": failures,
                "assets": audits,
                "packageCreated": False,
                "limitations": [
                    "Missing, placeholder, or invalid bars are not reconstructed.",
                    "No interval, range, universe, or panel fallback was applied.",
                ],
            },
        )
        raise SystemExit(
            f"Binance K-lines cannot form the requested package; "
            f"see {output / 'provider-failure.json'}"
        )

    for asset in assets:
        symbol = asset["symbol"]
        csv_path = output / f"{symbol}.csv"
        frames[symbol].to_csv(csv_path, index=False)
        audits[symbol]["csvPath"] = csv_path.name
        audits[symbol]["csvSha256"] = sha256(csv_path)

    if legacy:
        package = legacy_package(args, assets, feature_intervals, provider)
    else:
        package = interval_package(args, assets, feature_intervals, provider)
    package_path = output / "dataset-package.json"
    write_json(package_path, package)
    limitations = [
        "Spot OHLCV is not order-book, fill, futures, or account evidence.",
        "Provider identity and access terms remain external claims.",
    ]
    if not legacy:
        limitations.append(
            "Zero-trade rows are provider flat placeholders at the prior close, "
            "not trades; they are kept and counted, never synthesized."
        )
    audit_document = {
        "schemaVersion": 1,
        "kind": "autoquant-provider-acquisition-audit",
        "provider": package["provider"],
        "request": request_contract,
        "timestampTransformation": (
            "Binance open time plus one nominal hour; output means bar close"
            if legacy
            else f"Binance open time plus one {args.interval} (closeTime + 1 ms "
            "verified); output means bar close"
        ),
        "assets": audits,
        "packagePath": package_path.name,
        "packageSha256": sha256(package_path),
        "limitations": limitations,
    }
    write_json(output / "provider-audit.json", audit_document)
    print(
        json.dumps(
            {
                "datasetPackage": str(package_path),
                "retrievedAt": retrieved_at,
                "assets": len(assets),
                "rowsPerAsset": (
                    len(
                        pd.date_range(
                            args.start_close,
                            args.end_close,
                            freq=step,
                            tz="UTC",
                        )
                    )
                    if legacy
                    else {symbol: len(frame) for symbol, frame in frames.items()}
                ),
                **({} if legacy else {"schemaVersion": package["schemaVersion"]}),
            },
            sort_keys=True,
        )
    )


if __name__ == "__main__":
    main()
