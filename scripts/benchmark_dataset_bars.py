"""Time the default dataset-bars GET: uv run python scripts/benchmark_dataset_bars.py

Cold means the first request to a new Studio server, not a cold filesystem.
Times include loopback connection setup through the last byte of the HTTP body;
fixture construction, server startup and client-side verification are excluded.
"""

import csv
import json
import sys
from contextlib import closing
from http.client import HTTPConnection
from math import isclose
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from threading import Thread
from time import perf_counter_ns
from urllib.parse import urlencode

# Direct script invocation needs the checkout's fixture helpers on the path.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from autoquant.studio import create_studio_server
from autoquant.workspace import initialize_workspace
from tests.intake_helpers import write_multi_interval_inputs

ASSETS = ("BTC", "ETH", *(f"COIN{i:02d}" for i in range(28)))
CLOSES = 26_000
DEFAULT_LIMIT = 2_000
WARM_REQUESTS = 5
COLUMNS = ["closeTime", "open", "high", "low", "close", "volume"]


def prepare_fixture(root: Path):
    staging = root / "staging"
    staging.mkdir()
    _, package = write_multi_interval_inputs(staging, observations=CLOSES, assets=ASSETS)
    manifest = json.loads(package.read_bytes())
    assets = manifest["assets"]
    if [asset["symbol"] for asset in assets] != list(ASSETS):
        raise ValueError("Fixture manifest does not declare the requested assets")
    for asset in assets:
        with (package.parent / asset["path"]).open("rb") as source:
            count = sum(1 for _ in source) - 1  # these CSVs have one header line
        if count != CLOSES:
            raise ValueError(f"{asset['symbol']}: expected {CLOSES} closes, got {count}")

    expected = []
    with (package.parent / assets[0]["path"]).open(encoding="utf-8", newline="") as f:
        for index, row in enumerate(csv.DictReader(f)):
            if index >= CLOSES - DEFAULT_LIMIT:
                prices = [float(row[k]) for k in COLUMNS[1:]]
                expected.append([row["timestamp"], *prices])
    return manifest["id"], expected


def timed_get(port: int, path: str):
    # A new connection per sample, never a conditional GET (304) or client cache.
    with closing(HTTPConnection("127.0.0.1", port, timeout=120)) as connection:
        start = perf_counter_ns()
        connection.request("GET", path)
        with connection.getresponse() as response:
            body = response.read()
            elapsed_ms = (perf_counter_ns() - start) / 1_000_000
            if response.status != 200:
                raise ValueError(f"GET {path}: HTTP {response.status}: {body[:256]!r}")
            declared = response.getheader("Content-Length")
            if declared != str(len(body)):
                raise ValueError(f"Content-Length {declared!r}, read {len(body)} bytes")
    return elapsed_ms, body


def verify(body: bytes, dataset_id: str, expected: list) -> None:
    data = json.loads(body)
    metadata = {
        "kind": "autoquant-studio-dataset-bars",
        "assets": list(ASSETS),
        "asset": ASSETS[0],
        "bucket": 1,
        "columns": COLUMNS,
        "from": expected[0][0],
        "to": expected[-1][0],
    }
    for field, value in metadata.items():
        if data.get(field) != value:
            raise ValueError(f"Unexpected {field}: {data.get(field)!r} (want {value!r})")
    if data["dataset"]["id"] != dataset_id or data["dataset"]["interval"] != "1h":
        raise ValueError(f"Unexpected dataset: {data['dataset']!r}")
    truncated = data["truncated"]
    if (
        truncated["omitted"] != CLOSES - DEFAULT_LIMIT
        or truncated["suggestedBucket"] != CLOSES // DEFAULT_LIMIT
    ):
        raise ValueError(f"Unexpected truncation: {truncated!r}")
    bars = data["bars"]
    if len(bars) != DEFAULT_LIMIT:
        raise ValueError(f"Expected {DEFAULT_LIMIT} bars, got {len(bars)}")
    for actual, want in zip(bars, expected, strict=True):
        # Allow only floating-point parser noise between CSV and JSON numbers.
        if (
            len(actual) != len(COLUMNS)
            or actual[0] != want[0]
            or not all(
                isclose(a, b, rel_tol=1e-15) for a, b in zip(actual[1:], want[1:])
            )
        ):
            raise ValueError(f"Expected bar {want!r}, got {actual!r}")


def main() -> None:
    with TemporaryDirectory() as temporary:
        workspace = initialize_workspace(Path(temporary) / "workspace")
        dataset_id, expected = prepare_fixture(workspace.root_dir)
        path = "/api/v1/dataset-bars?" + urlencode({"dataset": dataset_id})
        with create_studio_server(workspace.root_dir, port=0) as server:
            thread = Thread(target=server.serve_forever)
            thread.start()
            try:
                times = []
                lengths = []
                for _ in range(1 + WARM_REQUESTS):
                    elapsed, body = timed_get(server.server_port, path)
                    verify(body, dataset_id, expected)
                    times.append(elapsed)
                    lengths.append(len(body))
            finally:
                server.shutdown()
                thread.join()

    cold, *warm = times
    print(f"GET {path} | fixture: {len(ASSETS)} assets x {CLOSES} hourly closes")
    print(f"Verified {len(times)} HTTP 200s, {len(expected)} bars each")
    print(f"Response body sizes (bytes): {lengths}")
    print(f"Cold (first GET on new server): {cold:.3f} ms")
    print("Warm (ms):", ", ".join(f"{sample:.3f}" for sample in warm))
    print(f"Warm median: {median(warm):.3f} ms")
    print(f"Warm range: {min(warm):.3f} to {max(warm):.3f} ms")


if __name__ == "__main__":
    main()
