"""TradingView chart-export CSV adapter: conversion, refusals, strict intake."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from autoquant.data.intake import prepare_project_intake

from autoquant.data.tradingview_csv import (
    AUDIT_FILE,
    PACKAGE_FILE,
    TradingViewAsset,
    TradingViewCsvError,
    convert_tradingview_exports,
    main,
)
from autoquant.core.workspace import create_project, initialize_workspace


FIXTURES = Path(__file__).resolve().parent / "fixtures" / "tradingview"
UNIX = FIXTURES / "binance-btcusdt-60-unix.csv"
ISO = FIXTURES / "binance-btcusdt-60-iso.csv"
EXPORTED_AT = "2026-05-14T08:20:00+00:00"
COMPLETED_BARS = 320


def convert(
    output: Path,
    *sources: tuple[str, Path],
    exported_at: str | None = EXPORTED_AT,
    base_interval: str = "1h",
    feature_intervals: tuple[str, ...] = ("4h", "1d"),
) -> dict:
    return convert_tradingview_exports(
        [
            TradingViewAsset(
                symbol=symbol, venue="BINANCE", currency="USDT", source=path
            )
            for symbol, path in sources
        ],
        output=output,
        dataset_id="tradingview-btc-hourly",
        asset_class="crypto",
        price_adjustment="raw",
        base_interval=base_interval,
        feature_intervals=list(feature_intervals),
        terms="caller-exported TradingView chart data; TradingView terms apply",
        exported_at=exported_at,
        source_uri="tradingview:BINANCE:BTCUSDT",
    )


def write_request(root: Path, symbols: tuple[str, ...] = ("BTC",)) -> Path:
    request = {
        "schemaVersion": 1,
        "kind": "autoquant-research-request",
        "title": "TradingView BTC hourly import",
        "question": "Does an hourly oscillator rank the next hours of BTC?",
        "decisionContext": "Local desk checking an imported TradingView chart.",
        "assets": [
            {"symbol": symbol, "assetClass": "crypto", "venue": "BINANCE"}
            for symbol in symbols
        ],
        "direction": "long",
        "factorPolicy": {
            "claim": "decision-signal",
            "knownStyle": None,
            "predictionAssets": list(symbols),
        },
        "horizon": "one to ten hours",
        "hypotheses": ["Completed hourly bars carry causal information."],
        "constraints": ["Completed bars only; no live trading authority."],
        "deliverables": ["Factor evidence"],
        "source": {
            "system": "local",
            "workspaceId": None,
            "sessionId": None,
            "artifactPath": None,
            "artifactRevision": None,
        },
    }
    path = root / "request.json"
    path.write_text(json.dumps(request, indent=2) + "\n", encoding="utf-8")
    return path


def mutate(root: Path, source: Path, edit) -> Path:
    lines = source.read_text(encoding="utf-8").splitlines()
    target = root / f"mutated-{source.name}"
    target.write_text("\n".join(edit(lines)) + "\n", encoding="utf-8")
    return target


class TradingViewConversionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(
            tempfile.mkdtemp(prefix="tv-csv-", dir=Path(tempfile.gettempdir()))
        )
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)

    def test_unix_and_iso_exports_convert_to_identical_bars(self) -> None:
        unix_audit = convert(self.root / "unix", ("BTC", UNIX))
        iso_audit = convert(self.root / "iso", ("BTC", ISO))
        unix_csv = (self.root / "unix" / "BTC.csv").read_bytes()
        self.assertEqual(unix_csv, (self.root / "iso" / "BTC.csv").read_bytes())
        lines = unix_csv.decode("utf-8").splitlines()
        self.assertEqual(lines[0], "timestamp,open,high,low,close,volume")
        self.assertEqual(
            lines[1],
            "2026-05-01T01:00:00Z,64000.00,64004.24,63643.70,63674.49,1092.5805",
        )
        self.assertEqual(len(lines), COMPLETED_BARS + 1)

        unix_asset = unix_audit["assets"][0]
        iso_asset = iso_audit["assets"][0]
        self.assertEqual(unix_asset["timeFormat"], "unix-seconds")
        self.assertEqual(iso_asset["timeFormat"], "iso-8601-offset")
        self.assertEqual(iso_asset["utcOffsetsObserved"], ["+08:00"])
        self.assertEqual(unix_asset["droppedColumns"], ["Volume MA", "RSI"])
        self.assertEqual(iso_asset["droppedColumns"], ["Plot", "Plot"])
        self.assertEqual(
            [row["reason"] for row in unix_asset["droppedRows"]],
            ["closes-after-exported-at"],
        )
        self.assertEqual(
            [row["reason"] for row in iso_asset["droppedRows"]],
            ["incomplete-ohlc-final-row"],
        )
        self.assertEqual(unix_asset["lastClose"], "2026-05-14T08:00:00Z")

    def test_raw_bytes_package_and_audit_are_preserved(self) -> None:
        output = self.root / "package"
        audit = convert(output, ("BTC", UNIX))
        raw = UNIX.read_bytes()
        self.assertEqual((output / "raw" / "BTC.csv").read_bytes(), raw)
        self.assertEqual(
            audit["assets"][0]["rawSha256"], hashlib.sha256(raw).hexdigest()
        )
        package_bytes = (output / PACKAGE_FILE).read_bytes()
        self.assertEqual(
            audit["packageSha256"], hashlib.sha256(package_bytes).hexdigest()
        )
        self.assertEqual(
            json.loads((output / AUDIT_FILE).read_text(encoding="utf-8")), audit
        )
        package = json.loads(package_bytes)
        self.assertEqual(package["schemaVersion"], 3)
        self.assertEqual(
            package["market"],
            {"clock": "continuous", "calendar": "24/7", "timezone": "UTC"},
        )
        self.assertEqual(
            package["provider"]["retrievedAt"], "2026-05-14T08:20:00+00:00"
        )
        self.assertEqual(
            package["version"], "2026-05-01T01:00:00Z_2026-05-14T08:00:00Z_1h"
        )

    def test_unknown_export_time_drops_unverifiable_final_bar(self) -> None:
        audit = convert(self.root / "unknown", ("BTC", UNIX), exported_at="unknown")
        asset = audit["assets"][0]
        self.assertEqual(
            asset["droppedRows"][0]["reason"], "final-bar-completeness-unverifiable"
        )
        self.assertEqual(asset["rowsWritten"], COMPLETED_BARS)
        package = json.loads(
            (self.root / "unknown" / PACKAGE_FILE).read_text(encoding="utf-8")
        )
        self.assertIsNone(package["provider"]["retrievedAt"])
        iso = convert(self.root / "iso-unknown", ("BTC", ISO), exported_at="unknown")
        self.assertEqual(
            [row["reason"] for row in iso["assets"][0]["droppedRows"]],
            ["incomplete-ohlc-final-row"],
        )
        self.assertEqual(iso["assets"][0]["rowsWritten"], COMPLETED_BARS)

    def test_tradingview_file_name_with_comma_and_space(self) -> None:
        named = self.root / "BINANCE_BTCUSDT, 60.csv"
        shutil.copyfile(UNIX, named)
        audit = convert(self.root / "named", ("BTC", named))
        self.assertEqual(audit["assets"][0]["sourceName"], "BINANCE_BTCUSDT, 60.csv")

    def assert_refused(self, code: str, *sources: tuple[str, Path], **options) -> None:
        output = self.root / f"refused-{code}"
        with self.assertRaises(TradingViewCsvError) as raised:
            convert(output, *sources, **options)
        self.assertEqual(raised.exception.code, code, str(raised.exception))
        self.assertFalse(output.exists())
        self.assertEqual(
            [
                path.name
                for path in self.root.iterdir()
                if path.name.startswith(".refused")
            ],
            [],
        )

    def test_malformed_exports_are_refused_with_exact_codes(self) -> None:
        def body(lines: list[str]) -> list[str]:
            return lines[1:]

        cases = {
            "tradingview.ambiguous-timezone": lambda lines: [
                lines[0],
                *[line.replace("+08:00", "", 1) for line in lines[1:]],
            ],
            "tradingview.time-format-mixed": None,
            "tradingview.time-unit": None,
            "tradingview.duplicate-timestamp": lambda lines: [
                *lines[:11],
                lines[10],
                *lines[11:],
            ],
            "tradingview.order": lambda lines: [
                lines[0],
                lines[2],
                lines[1],
                *lines[3:],
            ],
            "tradingview.gap": lambda lines: [*lines[:50], *lines[51:]],
            "tradingview.volume-missing": lambda lines: [
                ",".join(line.split(",")[:5] + line.split(",")[6:]) for line in lines
            ],
            "tradingview.volume-unavailable": lambda lines: [
                lines[0],
                *[
                    ",".join([*line.split(",")[:5], "NaN", *line.split(",")[6:]])
                    for line in body(lines)
                ],
            ],
            "tradingview.incomplete-row": lambda lines: [
                *lines[:40],
                ",".join([*lines[40].split(",")[:2], "", *lines[40].split(",")[3:]]),
                *lines[41:],
            ],
            "tradingview.header": lambda lines: [
                lines[0].replace("close", "Close", 1),
                *lines[1:],
            ],
            "tradingview.numeric": lambda lines: [
                *lines[:30],
                ",".join([*lines[30].split(",")[:4], "n/a", *lines[30].split(",")[5:]]),
                *lines[31:],
            ],
        }
        unix_lines = UNIX.read_text(encoding="utf-8").splitlines()
        iso_lines = ISO.read_text(encoding="utf-8").splitlines()
        mixed = [unix_lines[0], *unix_lines[1:100], *iso_lines[100:]]
        milliseconds = [
            unix_lines[0],
            *[
                line.split(",", 1)[0] + "000," + line.split(",", 1)[1]
                for line in unix_lines[1:]
            ],
        ]
        for code, edit in cases.items():
            with self.subTest(code=code):
                if code == "tradingview.time-format-mixed":
                    source = mutate(self.root, UNIX, lambda _lines: mixed)
                elif code == "tradingview.time-unit":
                    source = mutate(self.root, UNIX, lambda _lines: milliseconds)
                elif code == "tradingview.ambiguous-timezone":
                    source = mutate(self.root, ISO, edit)
                else:
                    source = mutate(self.root, UNIX, edit)
                self.assert_refused(code, ("BTC", source))

    def test_interval_boundary_and_export_time_refusals(self) -> None:
        self.assert_refused(
            "tradingview.interval-mismatch",
            ("BTC", UNIX),
            base_interval="4h",
            feature_intervals=("12h", "1d"),
        )
        shifted = mutate(
            self.root,
            UNIX,
            lambda lines: [
                lines[0],
                *[
                    str(int(line.split(",", 1)[0]) + 900) + "," + line.split(",", 1)[1]
                    for line in lines[1:]
                ],
            ],
        )
        self.assert_refused("tradingview.boundary", ("BTC", shifted))
        self.assert_refused(
            "tradingview.export-time-inconsistent",
            ("BTC", UNIX),
            exported_at="2026-05-14T03:00:00+00:00",
        )
        self.assert_refused(
            "tradingview.exported-at", ("BTC", UNIX), exported_at="2026-05-14T08:20:00"
        )

    def test_assets_must_share_the_exact_grid(self) -> None:
        shorter = mutate(self.root, UNIX, lambda lines: [lines[0], *lines[2:]])
        self.assert_refused(
            "tradingview.panel-misaligned", ("BTC", UNIX), ("ETH", shorter)
        )
        two = convert(self.root / "two", ("BTC", UNIX), ("ETH", ISO))
        self.assertEqual([asset["symbol"] for asset in two["assets"]], ["BTC", "ETH"])

    def test_occupied_output_is_refused_without_touching_it(self) -> None:
        output = self.root / "occupied"
        output.mkdir()
        (output / "keep.txt").write_text("caller file", encoding="utf-8")
        with self.assertRaises(TradingViewCsvError) as raised:
            convert(output, ("BTC", UNIX))
        self.assertEqual(raised.exception.code, "tradingview.output-occupied")
        self.assertEqual(sorted(path.name for path in output.iterdir()), ["keep.txt"])


class TradingViewStrictIntakeTests(unittest.TestCase):
    def test_converted_package_passes_strict_factor_intake(self) -> None:
        root = Path(
            tempfile.mkdtemp(prefix="tv-intake-", dir=Path(tempfile.gettempdir()))
        )
        self.addCleanup(shutil.rmtree, root, ignore_errors=True)
        for name, source in (("unix", UNIX), ("iso", ISO)):
            with self.subTest(time_format=name):
                package_dir = root / f"package-{name}"
                convert(package_dir, ("BTC", source))
                prepared = prepare_project_intake(
                    write_request(root),
                    package_dir / PACKAGE_FILE,
                    "ohlcv-factor-lab",
                )
                self.assertEqual(prepared.package["schemaVersion"], 3)
                self.assertEqual(prepared.interval_surface["baseInterval"], "1h")
                self.assertEqual(
                    prepared.interval_surface["featureIntervals"], ["4h", "1d"]
                )
                self.assertEqual(len(prepared.assets[0].frame), COMPLETED_BARS)
                workspace = initialize_workspace(root / f"workspace-{name}")
                project = create_project(
                    workspace.root_dir,
                    "tradingview-btc",
                    template=prepared.template,
                    template_intake=prepared,
                )
                snapshot = json.loads(
                    (project.root_dir / "data" / "ohlcv" / "snapshot.json").read_text(
                        encoding="utf-8"
                    )
                )
                self.assertEqual(
                    snapshot["provider"]["name"], "tradingview-chart-export"
                )

    def test_module_entry_reports_json(self) -> None:
        root = Path(tempfile.mkdtemp(prefix="tv-cli-", dir=Path(tempfile.gettempdir())))
        self.addCleanup(shutil.rmtree, root, ignore_errors=True)
        assets = root / "assets.json"
        shutil.copyfile(UNIX, root / "BINANCE_BTCUSDT, 60.csv")
        assets.write_text(
            json.dumps(
                [
                    {
                        "symbol": "BTC",
                        "venue": "BINANCE",
                        "currency": "USDT",
                        "source": "BINANCE_BTCUSDT, 60.csv",
                    }
                ]
            ),
            encoding="utf-8",
        )
        arguments = [
            "--assets",
            str(assets),
            "--dataset-id",
            "tradingview-btc-hourly",
            "--asset-class",
            "crypto",
            "--price-adjustment",
            "raw",
            "--base-interval",
            "1h",
            "--feature-intervals",
            "4h,1d",
            "--terms",
            "caller-exported TradingView chart data",
            "--json",
        ]
        stdout = io.StringIO()
        with contextlib.redirect_stdout(stdout):
            code = main(
                [*arguments, "--output", str(root / "out"), "--exported-at", "unknown"]
            )
        self.assertEqual(code, 0)
        summary = json.loads(stdout.getvalue())
        self.assertTrue(summary["ok"])
        self.assertEqual(summary["assets"][0]["rowsWritten"], COMPLETED_BARS)
        stdout = io.StringIO()
        with contextlib.redirect_stdout(stdout):
            code = main(
                [*arguments, "--output", str(root / "out"), "--exported-at", "unknown"]
            )
        self.assertEqual(code, 2)
        self.assertEqual(
            json.loads(stdout.getvalue())["code"], "tradingview.output-occupied"
        )


if __name__ == "__main__":
    unittest.main()
