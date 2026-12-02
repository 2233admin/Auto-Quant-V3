"""Fetch an auditable closed Coinbase Exchange candle staging package.

Coinbase Exchange omits a candle when no trade printed, returns rows newest
first as `[time, low, high, open, close, volume]`, and serves the public
endpoint through a shared cache. Aligned requests emit V3 continuous packages
only when every expected bar exists; observed-only requests emit V5 Factor
packages that keep omitted bars absent. Every raw provider page is retained.
"""

from __future__ import annotations

import argparse
import email.utils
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


BASE_URL = "https://api.exchange.coinbase.com/products/{product}/candles"
SOURCE_URI = "https://api.exchange.coinbase.com/products/"
PROVIDER_NAME = "coinbase-exchange-public-candles"
SAFE_SYMBOL = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._=-]{0,63}$")
SAFE_PRODUCT = re.compile(r"^[A-Z0-9]{1,16}-[A-Z0-9]{1,16}$")
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
# Coinbase rejects a range whose (end - start) / granularity exceeds 300; both
# ends are inclusive, so 300 buckets per page stays one interval inside that.
PAGE_BARS = 300
REQUEST_DELAY_SECONDS = 0.35
INTERVALS = {
    "15m": timedelta(minutes=15),
    "1h": timedelta(hours=1),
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
SELECTED_HEADERS = {
    "age",
    "cache-control",
    "cf-cache-status",
    "content-type",
    "date",
    "retry-after",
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
        if not SAFE_PRODUCT.fullmatch(normalized["providerSymbol"]):
            raise ValueError(
                f"assets[{index}].providerSymbol must be a Coinbase product id "
                "such as BTC-USD"
            )
        if normalized["providerSymbol"].split("-")[1] != normalized["currency"]:
            raise ValueError(
                f"assets[{index}].currency must equal the product quote currency"
            )
        assets.append(normalized)
    for key in ("symbol", "providerSymbol"):
        values = [item[key] for item in assets]
        if len(values) != len(set(values)):
            raise ValueError(f"asset {key} values must be unique")
    return assets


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


def generated_at(headers: dict[str, str]) -> datetime | None:
    """Return when a possibly cached response was generated (Date - Age)."""

    if "date" not in headers:
        return None
    try:
        served = email.utils.parsedate_to_datetime(headers["date"])
    except (TypeError, ValueError):
        return None
    age = headers.get("age", "0")
    return served - timedelta(seconds=int(age) if age.isdigit() else 0)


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
    product: str,
    step: timedelta,
    first_open: datetime,
    last_open: datetime,
) -> str:
    query = urllib.parse.urlencode(
        {
            "granularity": int(step.total_seconds()),
            "start": utc_text(first_open),
            "end": utc_text(last_open),
        }
    )
    return f"{BASE_URL.format(product=urllib.parse.quote(product))}?{query}"


def keep_raw(receipt: dict[str, Any], path: Path, output: Path, body: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    receipt["rawPath"] = path.relative_to(output).as_posix()
    receipt["rawSha256"] = sha256(path)


def fetch_product_pages(
    product: str,
    interval: str,
    start_close: datetime,
    end_close: datetime,
    output: Path,
    raw_dir: Path,
    receipts: list[dict[str, Any]],
) -> tuple[list[list[Any]], list[dict[str, Any]]]:
    """Request fixed inclusive windows; an empty window is not an error."""

    step = INTERVALS[interval]
    rows: list[list[Any]] = []
    issues: list[dict[str, Any]] = []
    cursor = start_close - step
    final_open = end_close - step
    while cursor <= final_open:
        window_last = min(cursor + step * (PAGE_BARS - 1), final_open)
        uri = page_uri(product, step, cursor, window_last)
        receipt: dict[str, Any] = {
            "requestUri": uri,
            "firstOpen": utc_text(cursor),
            "lastOpen": utc_text(window_last),
        }
        receipts.append(receipt)
        raw_path = raw_dir / f"page-{len(receipts):04d}.json"
        try:
            body, attempts = fetch_bytes(uri)
        except ProviderRequestError as error:
            receipt["attempts"] = error.attempts
            if error.body:
                keep_raw(receipt, raw_path, output, error.body)
            raise
        receipt["attempts"] = attempts
        keep_raw(receipt, raw_path, output, body)
        payload = json.loads(body)
        if not isinstance(payload, list):
            raise ValueError(f"{product}: unexpected payload {payload!r}")
        receipt["rows"] = len(payload)
        generated = generated_at(attempts[-1]["headers"])
        if generated is not None:
            receipt["responseGeneratedAt"] = generated.isoformat()
        if generated is not None and window_last + step > generated:
            issues.append(
                {
                    "code": "provider.cached-forming-bar",
                    "message": (
                        "the cached response was generated before the window's "
                        "last bar closed; retry after the cache max-age passes"
                    ),
                    "requestUri": uri,
                    "lastClose": utc_text(window_last + step),
                    "responseGeneratedAt": generated.isoformat(),
                }
            )
        first_second = int((cursor - EPOCH).total_seconds())
        last_second = int((window_last - EPOCH).total_seconds())
        outside = [
            row
            for row in payload
            if not (
                isinstance(row, list)
                and row
                and isinstance(row[0], int)
                and first_second <= row[0] <= last_second
            )
        ]
        if outside:
            issues.append(
                {
                    "code": "provider.out-of-window",
                    "message": "rows outside the requested inclusive window",
                    "requestUri": uri,
                    "rows": outside[:5],
                }
            )
        rows.extend(payload)
        cursor = window_last + step
        time.sleep(REQUEST_DELAY_SECONDS)
    return rows, issues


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
) -> tuple[pd.DataFrame, dict[str, Any], list[dict[str, Any]]]:
    """Map `[time, low, high, open, close, volume]` bucket starts to closes."""

    step = INTERVALS[interval]
    step_seconds = int(step.total_seconds())
    issues: list[dict[str, Any]] = []
    shaped = [
        row
        for row in rows
        if isinstance(row, list)
        and len(row) == 6
        and all(isinstance(value, (int, float)) for value in row)
    ]
    if len(shaped) != len(rows):
        issues.append(
            {
                "code": "provider.row-shape",
                "message": f"{len(rows) - len(shaped)} rows are not six numbers",
            }
        )
    off_grid = [row[0] for row in shaped if int(row[0]) % step_seconds]
    if off_grid:
        issues.append(
            {
                "code": "provider.off-grid",
                "message": "candle time is not on the UTC interval grid",
                "times": off_grid[:5],
            }
        )
    frame = pd.DataFrame(
        {
            "timestamp": [
                datetime.fromtimestamp(int(row[0]), tz=timezone.utc) + step
                for row in shaped
            ],
            "open": [float(row[3]) for row in shaped],
            "high": [float(row[2]) for row in shaped],
            "low": [float(row[1]) for row in shaped],
            "close": [float(row[4]) for row in shaped],
            "volume": [float(row[5]) for row in shaped],
        }
    )
    in_range = (frame["timestamp"] >= start_close) & (frame["timestamp"] <= end_close)
    out_of_range = int((~in_range).sum())
    # Coinbase returns newest first; output is ascending bar close.
    frame = frame.loc[in_range].sort_values("timestamp", kind="stable")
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
    # Usually Coinbase omits no-trade buckets, but during the 2026-05-08 halt
    # ETH-USD served zero-volume candles flat at the prior close instead.
    zero_volume = frame["volume"].eq(0)
    flat = frame[["open", "high", "low"]].eq(frame["close"], axis=0).all(axis=1)
    reconciliation = {
        "expectedBars": len(expected),
        "actualBars": len(frame),
        "missingBars": len(missing),
        "missingRanges": missing_ranges(missing, step),
        "extraBars": len(extra),
        "outOfRangeRowsDropped": out_of_range,
        "duplicateRowsDropped": duplicates,
        "zeroVolumeRows": int(zero_volume.sum()),
        "zeroVolumeFlatPlaceholderRows": int((zero_volume & flat).sum()),
    }
    output = frame.copy()
    output["timestamp"] = output["timestamp"].dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    return output.reset_index(drop=True), reconciliation, issues


def ensure_output(path: Path) -> None:
    if path.exists() and (not path.is_dir() or any(path.iterdir())):
        raise ValueError(f"output must be absent or empty: {path}")
    path.mkdir(parents=True, exist_ok=True)


def write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def build_package(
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
    parser.add_argument("--interval", choices=("15m", "1h", "4h", "1d"), required=True)
    parser.add_argument(
        "--panel",
        choices=("aligned", "observed-only"),
        required=True,
        help="aligned: complete grid, V3; observed-only: V5 Factor input",
    )
    parser.add_argument("--feature-intervals")
    parser.add_argument("--terms", required=True)
    args = parser.parse_args()
    if args.interval == "4h":
        parser.error(
            "Coinbase Exchange has no 4h granularity (HTTP 400 'Unsupported "
            "granularity'); request --interval 1h --panel aligned with a 4h "
            "feature interval instead"
        )
    step = INTERVALS[args.interval]
    if args.end_close < args.start_close:
        parser.error("--end-close must not precede --start-close")
    if not on_grid(args.start_close, step) or not on_grid(args.end_close, step):
        parser.error(f"close timestamps must lie on the UTC {args.interval} grid")
    if not SAFE_SYMBOL.fullmatch(args.dataset_id):
        parser.error("--dataset-id must be a path-safe AutoQuant identifier")
    if args.interval == "1d" and args.panel == "aligned":
        parser.error(
            "AutoQuant has no continuous 1d base; use --panel observed-only for "
            "native daily bars or derive 1d from a 15m/1h aligned base"
        )
    if args.panel == "observed-only":
        if args.feature_intervals:
            parser.error("observed-only V5 packages have no feature intervals")
        feature_intervals: list[str] = []
    else:
        if args.feature_intervals is None:
            parser.error("aligned packages require explicit --feature-intervals")
        try:
            feature_intervals = continuous_feature_intervals(
                args.interval,
                [
                    item.strip()
                    for item in args.feature_intervals.split(",")
                    if item.strip()
                ],
            )
        except ValueError as error:
            parser.error(str(error))
    retrieved = datetime.now(timezone.utc).replace(microsecond=0)
    if args.end_close > retrieved:
        parser.error(
            "--end-close is later than the retrieval time; the last bar would be forming"
        )

    assets = load_assets(args.assets.expanduser().absolute())
    output = args.output.expanduser().absolute()
    ensure_output(output)
    provider = {
        "name": PROVIDER_NAME,
        "retrievedAt": retrieved.isoformat(),
        "sourceUri": SOURCE_URI,
        "terms": args.terms,
    }
    request_contract = {
        "startClose": args.start_close.isoformat(),
        "endClose": args.end_close.isoformat(),
        "baseInterval": args.interval,
        "granularitySeconds": int(step.total_seconds()),
        "featureIntervals": feature_intervals,
        "panel": args.panel,
    }
    audits: dict[str, Any] = {}
    frames: dict[str, pd.DataFrame] = {}
    failures: list[dict[str, Any]] = []
    for asset in assets:
        symbol = asset["symbol"]
        receipts: list[dict[str, Any]] = []
        audit: dict[str, Any] = {
            "providerSymbol": asset["providerSymbol"],
            "declaredVenue": asset["venue"],
            "declaredCurrency": asset["currency"],
            "requests": receipts,
        }
        audits[symbol] = audit
        try:
            rows, page_issues = fetch_product_pages(
                asset["providerSymbol"],
                args.interval,
                args.start_close,
                args.end_close,
                output,
                output / "raw" / symbol,
                receipts,
            )
            frame, reconciliation, issues = normalize_rows(
                rows,
                args.interval,
                args.start_close,
                args.end_close,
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
        issues = page_issues + issues
        if args.panel == "aligned" and reconciliation["missingBars"]:
            issues.append(
                {
                    "code": "provider.missing-bars",
                    "message": (
                        "aligned packages require every expected bar; Coinbase "
                        "omits candles without trades"
                    ),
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
        audit.update(
            {
                "gridReconciliation": reconciliation,
                "pages": len(receipts),
                "providerRows": len(rows),
                "outputRows": len(frame),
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
                    "Omitted, cached-forming, or invalid candles are not reconstructed.",
                    "No interval, range, universe, or panel fallback was applied.",
                ],
            },
        )
        raise SystemExit(
            "Coinbase candles cannot form the requested package; "
            f"see {output / 'provider-failure.json'}"
        )

    for asset in assets:
        symbol = asset["symbol"]
        csv_path = output / f"{symbol}.csv"
        frames[symbol].to_csv(csv_path, index=False)
        audits[symbol]["csvPath"] = csv_path.name
        audits[symbol]["csvSha256"] = sha256(csv_path)

    package = build_package(args, assets, feature_intervals, provider)
    package_path = output / "dataset-package.json"
    write_json(package_path, package)
    write_json(
        output / "provider-audit.json",
        {
            "schemaVersion": 1,
            "kind": "autoquant-provider-acquisition-audit",
            "provider": provider,
            "request": request_contract,
            "timestampTransformation": (
                f"Coinbase bucket-start time plus one {args.interval}; rows "
                "re-sorted ascending; output means bar close"
            ),
            "fieldMapping": "provider [time, low, high, open, close, volume]",
            "assets": audits,
            "packagePath": package_path.name,
            "packageSha256": sha256(package_path),
            "limitations": [
                "Spot OHLCV is not order-book, fill, or account evidence.",
                "Provider identity and access terms remain external claims.",
                "Coinbase omits no-trade candles; absent rows are never filled.",
                "The public endpoint is cached; responses carry Date and Age.",
            ],
        },
    )
    print(
        json.dumps(
            {
                "datasetPackage": str(package_path),
                "retrievedAt": provider["retrievedAt"],
                "assets": len(assets),
                "schemaVersion": package["schemaVersion"],
                "rowsPerAsset": {
                    symbol: len(frame) for symbol, frame in frames.items()
                },
            },
            sort_keys=True,
        )
    )


if __name__ == "__main__":
    main()
