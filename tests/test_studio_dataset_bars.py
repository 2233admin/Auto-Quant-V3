"""Public HTTP contract for price bars over staged and Project-bound packages."""

import csv
import json
import os
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import urlencode

from autoquant.data.intake import prepare_project_intake
from autoquant.core.runs import execute_study
from autoquant.studio.studio import create_studio_server
from autoquant.core.templates import OHLCV_STUDY_ID
from autoquant.core.workspace import create_project, initialize_workspace
from tests.intake_helpers import (
    write_intake_inputs,
    write_multi_interval_inputs,
    write_session_interval_inputs,
)


HOURLY = "bounded-crypto-hourly"
DAILY = "bounded-us-equities"
COLUMNS = ["closeTime", "open", "high", "low", "close", "volume"]
PRICES = COLUMNS[1:]


def hour(n):
    return (datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(hours=n)).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )


def write_csv(path, header, rows):
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


def edit_file(path, old, new):
    """Change the selected recorded bytes, including on coarse-timestamp filesystems."""
    stamp = path.stat()
    before = path.read_bytes()
    if old not in before:
        raise AssertionError(f"Fixture has no {old!r} in {path.name}")
    path.write_bytes(before.replace(old, new, 1))
    os.utime(path, ns=(stamp.st_atime_ns, stamp.st_mtime_ns + 2_000_000_000))


class StudioDatasetBarsTests(unittest.TestCase):
    def setUp(self):
        self.temp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.root = initialize_workspace(self.temp / "desk").root_dir
        self.staging = self.root / "staging"
        self.staging.mkdir()

    def serve(self, **options):
        server = create_studio_server(self.root, port=0, **options)
        thread = threading.Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.025}, daemon=True
        )
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server.server_port

    def request(self, port, query, *, etag=None):
        path = "/api/v1/dataset-bars?" + urlencode(query, doseq=True)
        connection = HTTPConnection("127.0.0.1", port, timeout=15)
        try:
            headers = {"If-None-Match": etag} if etag else {}
            connection.request("GET", path, headers=headers)
            response = connection.getresponse()
            body = response.read()
            return response.status, response.getheader("ETag"), body
        finally:
            connection.close()

    def page(self, port, **query):
        status, _, body = self.request(port, query)
        self.assertEqual(status, 200, body)
        return json.loads(body)

    def hourly(self):
        # Deliberately not alphabetical. '=' also has to survive a real query string.
        _, package = write_multi_interval_inputs(
            self.staging, observations=8, assets=("ZED", "GC=F")
        )
        rows = [
            # Midnight belongs to the *preceding* right-closed bucket.
            [hour(0), 888, 999, 777, 889, 500],
            [hour(1), 10.1234567890625, 16, 9, 11, 2.5],
            [hour(2), 11, 14, 8, 12, 4],
            [hour(3), 30, 34, 22, 32, 5],
            [hour(4), 32, 39, 24, 38, 7],
            [hour(5), 50, 57, 49, 53, 0],
            [hour(6), 53, 54, 46, 48, 13],
            [hour(7), 70, 78, 64, 76, 17],
        ]
        write_csv(package.parent / "ZED.csv", ["timestamp", *PRICES], rows)
        write_csv(
            package.parent / "GC=F.csv",
            ["timestamp", *PRICES],
            ([r[0], 101, 109, 97, 105, 0] for r in rows),
        )
        return package

    def test_staged_hourly_wire_contract_in_both_modes_without_action_token(self):
        self.hourly()
        for allow_actions in (False, True):
            with self.subTest(allow_actions=allow_actions):
                port = self.serve(allow_actions=allow_actions)
                query = {"dataset": HOURLY, "from": hour(1), "to": hour(2)}
                page = self.page(port, **query)
                self.assertEqual(page["schemaVersion"], 1)
                self.assertEqual(page["kind"], "autoquant-studio-dataset-bars")
                self.assertEqual(
                    page["dataset"],
                    {
                        "id": HOURLY,
                        "interval": "1h",
                        "clock": "continuous",
                        "assetClass": "crypto",
                        "venue": "CRYPTO-COMPOSITE",
                    },
                )
                self.assertEqual(page["assets"], ["ZED", "GC=F"])
                self.assertEqual(page["asset"], "ZED")
                self.assertEqual(page["columns"], COLUMNS)
                self.assertEqual(page["bucket"], 1)
                self.assertEqual((page["from"], page["to"]), (hour(1), hour(2)))
                self.assertEqual(
                    page["bars"],
                    [
                        [hour(1), 10.1234567890625, 16, 9, 11, 2.5],
                        [hour(2), 11, 14, 8, 12, 4],
                    ],
                )
                self.assertIsNone(page["truncated"])
                self.assertEqual(page["partialTrailingBars"], 0)
                other = self.page(port, **query, asset="GC=F", limit=1)
                self.assertEqual(other["asset"], "GC=F")
                self.assertEqual(other["bars"], [[hour(2), 101, 109, 97, 105, 0]])
                self.assertEqual((other["from"], other["to"]), (hour(2), hour(2)))
                self.assertEqual(
                    other["truncated"], {"omitted": 1, "suggestedBucket": 2}
                )

    def test_full_clock_buckets_are_selected_by_close_not_reanchored_at_from(self):
        self.hourly()
        port = self.serve()
        query = {"dataset": HOURLY, "bucket": 2, "from": hour(2), "to": hour(7)}
        page = self.page(port, **query)
        # The 02:00 close includes the 01:00 bar despite the requested lower bound.
        self.assertEqual(
            page["bars"],
            [
                [hour(2), 10.1234567890625, 16, 8, 12, 6.5],
                [hour(4), 30, 39, 22, 38, 12],
                [hour(6), 50, 57, 46, 48, 13],
            ],
        )
        self.assertEqual(page["bucket"], 2)
        self.assertEqual(page["partialTrailingBars"], 1)
        self.assertEqual((page["from"], page["to"]), (hour(2), hour(6)))
        self.assertIsNone(page["truncated"])
        empty = self.page(port, dataset=HOURLY, **{"from": hour(8)})
        self.assertEqual(empty["bars"], [])
        self.assertEqual((empty["from"], empty["to"]), (None, None))
        self.assertIsNone(empty["truncated"])

    def test_limit_counts_omitted_aggregates_not_base_rows(self):
        self.hourly()
        port = self.serve()
        query = {"dataset": HOURLY, "from": hour(1), "to": hour(6), "limit": 2}
        page = self.page(port, **query, bucket=2)
        self.assertEqual(
            page["bars"],
            [[hour(4), 30, 39, 22, 38, 12], [hour(6), 50, 57, 46, 48, 13]],
        )
        self.assertEqual(page["truncated"], {"omitted": 1, "suggestedBucket": 3})
        self.assertEqual((page["from"], page["to"]), (hour(4), hour(6)))
        fitted = self.page(port, **query, bucket=3)
        self.assertEqual([r[0] for r in fitted["bars"]], [hour(3), hour(6)])
        self.assertIsNone(fitted["truncated"])

    def test_suggested_bucket_counts_complete_bars_including_partial_tail(self):
        write_multi_interval_inputs(self.staging, observations=8, assets=("BTC",))
        port = self.serve()
        query = {"dataset": HOURLY, "limit": 2}
        first = self.page(port, **query)
        self.assertEqual(first["truncated"], {"omitted": 6, "suggestedBucket": 3})
        # 2h -> four complete bars; 3h -> two complete + two unaggregated rows.
        fitted = self.page(port, **query, bucket=3)
        self.assertEqual([r[0] for r in fitted["bars"]], [hour(3), hour(6)])
        self.assertIsNone(fitted["truncated"])
        self.assertEqual(fitted["partialTrailingBars"], 2)

    def test_default_limit_returns_latest_2000_max_limit_returns_whole_range(self):
        write_multi_interval_inputs(self.staging, observations=2001, assets=("BTC",))
        port = self.serve()
        for params, first_hour, truncation in (
            ({}, 2, {"omitted": 1, "suggestedBucket": 2}),
            ({"limit": 5000}, 1, None),
        ):
            with self.subTest(params=params):
                page = self.page(port, dataset=HOURLY, **params)
                self.assertEqual(
                    [r[0] for r in page["bars"]],
                    [hour(i) for i in range(first_hour, 2002)],
                )
                self.assertEqual(page["truncated"], truncation)
                self.assertEqual(
                    (page["from"], page["to"]), (hour(first_hour), hour(2001))
                )

    def test_daily_session_dates_and_absent_volume_are_not_invented(self):
        _, package = write_intake_inputs(self.staging, assets=("SPY",), observations=4)
        write_csv(
            package.parent / "SPY.csv",
            ["date", "open", "high", "low", "close"],
            [
                ["2024-03-07", 10, 15, 9, 12],
                ["2024-03-08", 12, 16, 8, 10],
                ["2024-03-11", 14, 18, 13, 17],
                ["2024-03-12", 17, 19, 16, 18],
            ],
        )
        port = self.serve()
        friday, monday = "2024-03-08T00:00:00Z", "2024-03-11T00:00:00Z"
        page = self.page(port, dataset=DAILY, **{"from": friday, "to": monday})
        self.assertEqual(
            page["dataset"],
            {
                "id": DAILY,
                "interval": "1d",
                "clock": "session-date",
                "assetClass": "equity",
                "venue": "US-COMPOSITE",
            },
        )
        self.assertEqual(page["columns"], COLUMNS)
        self.assertEqual(
            page["bars"],
            [[friday, 12, 16, 8, 10, None], [monday, 14, 18, 13, 17, None]],
        )
        self.assertEqual((page["from"], page["to"]), (friday, monday))
        grouped = self.page(port, dataset=DAILY, bucket=2)
        self.assertEqual(
            grouped["bars"],
            [
                [friday, 10, 16, 8, 10, None],
                ["2024-03-12T00:00:00Z", 14, 19, 13, 18, None],
            ],
        )

    def test_xnys_early_close_tail_never_joins_the_next_session(self):
        # Black Friday has four recorded closes (including the short last bar);
        # Monday has seven. Bucket=3 drops one trailing row in each session.
        _, package = write_session_interval_inputs(
            self.staging, sessions=2, assets=("AAPL",), calendar_start="2026-11-27"
        )
        with (package.parent / "AAPL.csv").open(encoding="utf-8", newline="") as file:
            times = [r["timestamp"] for r in csv.DictReader(file)]
        write_csv(
            package.parent / "AAPL.csv",
            ["timestamp", *PRICES],
            ([t, 10 + i, 13 + i, 8 + i, 12 + i, i + 1] for i, t in enumerate(times)),
        )
        page = self.page(self.serve(), dataset="bounded-xnys-1h", bucket=3)
        self.assertEqual(
            page["bars"],
            [
                ["2026-11-27T17:30:00Z", 10, 15, 8, 14, 6],
                ["2026-11-30T17:30:00Z", 14, 19, 12, 18, 18],
                ["2026-11-30T20:30:00Z", 17, 22, 15, 21, 27],
            ],
        )
        self.assertEqual(page["partialTrailingBars"], 2)

    def assert_error(self, port, query, status, code, *, etag=None):
        actual, _, body = self.request(port, query, etag=etag)
        self.assertEqual(actual, status, body)
        # The wire response must not disclose paths, symbols, or bad query values.
        self.assertEqual(json.loads(body), {"error": {"code": code}})

    def test_unknown_resources_and_malformed_queries_do_not_echo_input(self):
        self.hourly()
        port = self.serve()
        self.assert_error(
            port, {"dataset": "private-dataset"}, 404, "studio.dataset-unknown"
        )
        self.assert_error(
            port, {"project": "private-project"}, 404, "studio.project-unknown"
        )
        self.assert_error(
            port,
            {"dataset": HOURLY, "asset": "PRIVATE-UNLISTED"},
            422,
            "studio.asset-unknown",
        )
        invalid = [
            {},
            {"dataset": HOURLY, "project": "private-project"},
            {"dataset": [HOURLY, HOURLY]},
            {"project": ["one", "two"]},
            {"dataset": ""},
            {"dataset": HOURLY, "from": hour(2), "to": hour(1)},
        ]
        for key, values in {
            "from": ["", "2026-01-01", "2026-02-30T01:00:00Z", [hour(1), hour(2)]],
            "to": ["invalid-date", "2026-01-01T00:00:00", "2026-01-01T24:00:00Z"],
            "bucket": ["", "0", "-1", "1.5", ["1", "2"]],
            "limit": ["", "0", "-1", "4.0", "5001", ["1", "2"]],
            "asset": [["ZED", "GC=F"]],
            "unsupported": ["private-value"],
        }.items():
            invalid.extend({"dataset": HOURLY, key: value} for value in values)
        for query in invalid:
            with self.subTest(query=query):
                self.assert_error(port, query, 422, "studio.bars-query")

    def test_etag_revalidates_query_and_package_after_real_file_edits(self):
        package = self.hourly()
        asset = package.parent / "ZED.csv"
        port = self.serve()
        query = {"dataset": HOURLY, "from": hour(7), "to": hour(7)}
        status, tag, body = self.request(port, query)
        self.assertEqual(status, 200, body)
        self.assertEqual(json.loads(body)["bars"], [[hour(7), 70, 78, 64, 76, 17]])
        self.assertTrue(tag)
        self.assertEqual(self.request(port, query, etag=tag), (304, tag, b""))

        other = {**query, "asset": "GC=F"}
        status, other_tag, body = self.request(port, other, etag=tag)
        self.assertEqual(status, 200, body)
        self.assertNotEqual(other_tag, tag)
        self.assertEqual(json.loads(body)["bars"], [[hour(7), 101, 109, 97, 105, 0]])

        edit_file(asset, b",76,17\n", b",75,18\n")
        status, changed_tag, body = self.request(port, query, etag=tag)
        self.assertEqual(status, 200, body)
        self.assertNotEqual(changed_tag, tag)
        self.assertEqual(json.loads(body)["bars"], [[hour(7), 70, 78, 64, 75, 18]])
        self.assertEqual(
            self.request(port, query, etag=changed_tag), (304, changed_tag, b"")
        )
        edit_file(asset, b",75,18\n", b",xx,18\n")
        self.assert_error(port, query, 422, "studio.dataset-invalid", etag=changed_tag)
        edit_file(asset, b",xx,18\n", b",74,18\n")
        edit_file(package, HOURLY.encode(), b"renamed-crypto-hourly")
        self.assert_error(port, query, 404, "studio.dataset-unknown", etag=changed_tag)
        new = self.page(port, **{**query, "dataset": "renamed-crypto-hourly"})
        self.assertEqual(new["dataset"]["id"], "renamed-crypto-hourly")
        self.assertEqual(new["bars"], [[hour(7), 70, 78, 64, 74, 18]])

    def bound_project(self, inputs, **window):
        prepared = prepare_project_intake(*inputs, "ohlcv-factor-lab", **window)
        return create_project(
            self.root, "factor", template=prepared.template, template_intake=prepared
        )

    def test_project_reads_normalized_base_interval_not_staged_or_feature_bars(self):
        inputs = write_multi_interval_inputs(self.staging)
        project = self.bound_project(inputs)
        # A bound Project remains usable when the original provider package moves.
        inputs[1].parent.rename(self.temp / "removed-from-staging")
        normalized = project.root_dir / "data" / "ohlcv" / "1h" / "ETH.csv"
        with normalized.open(encoding="utf-8", newline="") as file:
            first = next(csv.DictReader(file))
        expected = [hour(1), *(float(first[k]) for k in PRICES)]
        query = {"project": "factor", "asset": "ETH", "to": hour(1)}
        original = normalized.read_bytes()
        for allow_actions in (False, True):
            with self.subTest(allow_actions=allow_actions):
                port = self.serve(allow_actions=allow_actions)
                status, tag, body = self.request(port, query)
                self.assertEqual(status, 200, body)
                page = json.loads(body)
                self.assertEqual(page["dataset"]["id"], HOURLY)
                self.assertEqual(page["dataset"]["interval"], "1h")
                self.assertEqual(page["asset"], "ETH")
                self.assertEqual(page["bars"], [expected])
                self.assertFalse(page.get("splits"))
                self.assertEqual(normalized.read_bytes(), original)
                self.assertEqual(list((project.root_dir / "runs").glob("run-*")), [])

        # A syntactically valid, same-size change still invalidates recorded evidence.
        volume = first["volume"].encode()
        changed = (b"1" if volume[:1] != b"1" else b"2") + volume[1:]
        edit_file(normalized, b"," + volume + b"\n", b"," + changed + b"\n")
        self.assert_error(port, query, 422, "studio.dataset-invalid", etag=tag)

    def test_project_splits_appear_after_run_without_publishing_judge_figures(self):
        inputs = write_intake_inputs(
            self.staging, request_assets=("AAPL", "MSFT", "NVDA", "QQQ", "SPY")
        )
        # Skip January so the bound Study and the staged source have different windows.
        project = self.bound_project(inputs, start="2024-02-05")
        port = self.serve()
        january = {"asset": "SPY", "to": "2024-01-31T00:00:00Z", "limit": 1}
        self.assertEqual(self.page(port, project="factor", **january)["bars"], [])
        january_bars = self.page(port, dataset=DAILY, **january)["bars"]
        self.assertEqual([r[0] for r in january_bars], [january["to"]])
        query = {"project": "factor", "asset": "SPY", "limit": 1}
        status, old_tag, body = self.request(port, query)
        self.assertEqual(status, 200, body)
        before = json.loads(body)
        self.assertFalse(before.get("splits"))
        self.assertTrue(old_tag)
        run = execute_study(project, OHLCV_STUDY_ID)
        self.assertEqual(run.result["status"], "succeeded", run.result["errors"])
        declared = run.result["metrics"]["split_protocol"]["splits"]
        expected = [
            {
                "name": name,
                "from": declared[name]["start"] + "T00:00:00Z",
                "to": declared[name]["end"] + "T00:00:00Z",
            }
            for name in ("train", "validation", "test")
        ]
        status, new_tag, body = self.request(port, query, etag=old_tag)
        self.assertEqual(status, 200, body)
        self.assertNotEqual(old_tag, new_tag)
        # Even at limit=1 all declared boundaries are visible; no counts, metrics,
        # test diagnostics or other Run content may be added anywhere to this view.
        self.assertEqual(json.loads(body), {**before, "splits": expected})
        staged = self.page(port, dataset=DAILY, asset="SPY", limit=1)
        self.assertFalse(staged.get("splits"))

    def test_a_real_project_cannot_be_read_outside_server_selection(self):
        project = self.bound_project(write_intake_inputs(self.staging))
        create_project(self.root, "other")
        port = self.serve(project_id="other")
        self.assert_error(
            port, {"project": project.manifest.id}, 404, "studio.project-unknown"
        )
