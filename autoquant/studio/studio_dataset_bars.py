"""Read-only, clock-aligned price windows. No candidate or Judge is executed."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import re
from urllib.parse import parse_qs

import numpy as np
import pandas as pd

from autoquant.data.intervals import INTERVAL_MINUTES
from autoquant.studio.studio_actions import ActionError

COLUMNS = ["closeTime", "open", "high", "low", "close", "volume"]
_INSTANT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z")


def _bad_query():
    return ActionError(422, "studio.bars-query", "Invalid dataset bars query")


@dataclass(frozen=True)
class BarsQuery:
    dataset: str | None
    project: str | None
    asset: str | None
    start: datetime | None
    end: datetime | None
    bucket: int
    limit: int

    @classmethod
    def parse(cls, raw):
        try:
            query = parse_qs(
                raw, keep_blank_values=True, strict_parsing=True, max_num_fields=7
            )
            if (
                set(query)
                - {"dataset", "project", "asset", "from", "to", "bucket", "limit"}
                or any(len(values) != 1 or not values[0] for values in query.values())
                or ("dataset" in query) == ("project" in query)
            ):
                raise _bad_query()
            fields = {key: values[0] for key, values in query.items()}

            def instant(key):
                if key not in fields:
                    return None
                if not _INSTANT.fullmatch(fields[key]):
                    raise _bad_query()
                return datetime.fromisoformat(fields[key])

            def positive(key, default):
                text = fields.get(key, str(default))
                if not re.fullmatch(r"[0-9]+", text) or int(text) < 1:
                    raise _bad_query()
                return int(text)

            start, end = instant("from"), instant("to")
            bucket, limit = positive("bucket", 1), positive("limit", 2000)
            if (start and end and end < start) or limit > 5000:
                raise _bad_query()
            return cls(
                fields.get("dataset"),
                fields.get("project"),
                fields.get("asset"),
                start,
                end,
                bucket,
                limit,
            )
        except ValueError:
            raise _bad_query() from None


@dataclass(frozen=True)
class Segment:
    """A contiguous span before the selected end, on one bucket clock."""

    begin: int
    end: int
    lower: int  # first base close in the requested range
    phase: int  # base slots before begin, relative to the clock origin

    def groups(self, width):
        first = self.begin + (-self.phase) % width
        # A complete bucket may start before the requested first close.
        first += max(0, (self.lower - first) // width) * width
        return range(first, self.end - width + 1, width)

    def trailing(self, width):
        # Never charge a close before `from`, even if its bucket is dropped.
        used = self.end - self.begin
        tail = min(used, (used + self.phase) % width)
        return min(tail, self.end - self.lower)


def _cut(index, instant, side, default):
    if instant is None or not len(index):
        return default
    if instant < index[0]:
        return 0
    if instant > index[-1]:
        return len(index)
    return int(index.searchsorted(instant, side=side))


def _segments(index, query, dataset):
    lo = _cut(index, query.start, "left", 0)
    hi = _cut(index, query.end, "right", len(index))
    if hi <= lo:
        return []
    index = index[:hi]
    clock = dataset["clock"]
    step = pd.Timedelta(minutes=INTERVAL_MINUTES[dataset["interval"]])
    intraday = step < pd.Timedelta(days=1)
    # An observed-only daily series is counted on its declared sequence of
    # observations, not an invented 24-hour exchange calendar.
    if clock == "session":
        breaks = index[1:].normalize() != index[:-1].normalize()
    elif intraday:
        breaks = index[1:] - index[:-1] != step
    else:
        breaks = []
    boundaries = [0, *(np.flatnonzero(breaks) + 1).tolist(), hi]
    result = []
    for begin, end in zip(boundaries, boundaries[1:]):
        if end <= lo:
            continue
        phase = 0
        if clock == "continuous":
            # The intake grouper uses origin=start_day, right-closed edges.
            phase = int((index[begin] - index[0].normalize()) // step) - 1
        result.append(Segment(begin, end, max(begin, lo), phase))
    return result


def _recent_starts(groups, limit):
    chunks = []
    for group in reversed(groups):
        if len(group):
            recent = group[-limit:]
            chunks.append(list(recent))
            limit -= len(recent)
            if not limit:
                break
    return [i for chunk in reversed(chunks) for i in chunk]


def _bars(frame, starts, width):
    if not starts:
        return []
    if width == 1:
        selected = frame.iloc[starts]
        values = [selected[key].tolist() for key in COLUMNS[1:5]]
        volumes = (
            selected["volume"].tolist()
            if "volume" in selected
            else [None] * len(starts)
        )
        closes = selected.index
    else:
        ends = np.asarray(starts) + width - 1
        closes = frame.index[ends]
        values = [frame["open"].iloc[starts].tolist()]
        for key, op in (("high", np.max), ("low", np.min)):
            arr = frame[key].to_numpy()
            values.append([op(arr[i : i + width]).item() for i in starts])
        values.append(frame["close"].iloc[ends].tolist())
        vol = frame["volume"].to_numpy() if "volume" in frame else None
        # Sum integer bars as Python integers (no fixed-width overflow).
        volumes = [
            None if vol is None else sum(vol[i : i + width].tolist()) for i in starts
        ]
    return [
        [
            date,
            o,
            h,
            l,
            c,
            None if pd.isna(v) else (v.item() if isinstance(v, np.generic) else v),
        ]
        for date, o, h, l, c, v in zip(
            closes.strftime("%Y-%m-%dT%H:%M:%SZ"), *values, volumes
        )
    ]


def dataset_bars(sources, directory, project_id, raw_query):
    query = BarsQuery.parse(raw_query)
    dataset, assets, asset, frame, splits = sources.load(
        directory, project_id, query.dataset, query.project, query.asset
    )
    segments = _segments(frame.index, query, dataset)
    groups = [s.groups(query.bucket) for s in segments]
    total = sum(map(len, groups))
    truncated = None
    if total > query.limit:
        # With a partial first/last clock bucket, counts need not decrease
        # monotonically. Test actual widths rather than binary search or ceil.
        width = 1
        while sum(len(s.groups(width)) for s in segments) > query.limit:
            width += 1
        truncated = {"omitted": total - query.limit, "suggestedBucket": width}
    bars = _bars(frame, _recent_starts(groups, query.limit), query.bucket)
    return {
        "schemaVersion": 1,
        "kind": "autoquant-studio-dataset-bars",
        "dataset": dataset,
        "asset": asset,
        "bucket": query.bucket,
        "from": bars[0][0] if bars else None,
        "to": bars[-1][0] if bars else None,
        "columns": COLUMNS,
        "bars": bars,
        "truncated": truncated,
        "partialTrailingBars": sum(s.trailing(query.bucket) for s in segments),
        "assets": assets,
        **({"splits": splits} if splits is not None else {}),
    }
