"""Pre-vectorization OHLCV bucket algorithms, for parity tests only.

The inputs to the bucket loops are known-valid frames. Session tests build
those inputs from the exchange calendar, not from AutoQuant's schedule,
validation or aggregation functions. Do not replace the reductions with a
GroupBy or coerce the volume dtype before summing: either can change bits.
"""

from __future__ import annotations

import pandas as pd

COLUMNS = ("timestamp", "open", "high", "low", "close", "volume")
MINUTES = {
    "1m": 1,
    "5m": 5,
    "15m": 15,
    "30m": 30,
    "1h": 60,
    "3h": 180,
    "4h": 240,
    "6h": 360,
    "12h": 720,
    "1d": 1440,
}


def _aggregate_rows(group: pd.DataFrame, close: pd.Timestamp) -> dict:
    return {
        "timestamp": close,
        "open": float(group["open"].iloc[0]),
        "high": float(group["high"].max()),
        "low": float(group["low"].min()),
        "close": float(group["close"].iloc[-1]),
        "volume": float(group["volume"].sum()),
    }


def continuous(base: pd.DataFrame, base_interval: str, interval: str) -> pd.DataFrame:
    expected_rows = MINUTES[interval] // MINUTES[base_interval]
    indexed = base.set_index("timestamp", drop=False)
    rows = []
    for bucket_close, group in indexed.groupby(
        pd.Grouper(
            freq=pd.Timedelta(minutes=MINUTES[interval]),
            origin="start_day",
            closed="right",
            label="right",
        ),
        sort=True,
    ):
        if len(group) != expected_rows:
            continue
        expected = pd.date_range(
            end=bucket_close,
            periods=expected_rows,
            freq=f"{MINUTES[base_interval]}min",
            tz="UTC",
        )
        if not group.index.as_unit("ns").equals(expected.as_unit("ns")):
            continue
        rows.append(_aggregate_rows(group, bucket_close))
    return pd.DataFrame(rows, columns=COLUMNS)


def session_closes(
    market_open: pd.Timestamp, market_close: pd.Timestamp, interval: str
) -> list[pd.Timestamp]:
    if interval == "1d":
        return [market_close]
    duration = pd.Timedelta(minutes=MINUTES[interval])
    closes: list[pd.Timestamp] = []
    value = market_open + duration
    while value < market_close:
        closes.append(value)
        value += duration
    closes.append(market_close)
    return closes


def session_history(
    schedule: pd.DataFrame, base_interval: str, min_rows: int
) -> tuple[pd.DatetimeIndex, pd.DataFrame]:
    """Generate complete sessions, including the one crossing the row budget."""
    closes: list[pd.Timestamp] = []
    for count, row in enumerate(schedule.itertuples(), start=1):
        closes.extend(session_closes(row.open, row.close, base_interval))
        if len(closes) >= min_rows:
            return pd.DatetimeIndex(closes), schedule.iloc[:count]
    raise AssertionError(f"calendar ended after only {len(closes)} closes")


def xnys(base: pd.DataFrame, schedule: pd.DataFrame, interval: str) -> pd.DataFrame:
    # The fixture contains *exactly* these sessions, in order. Locate its
    # per-session frames once instead of scanning the entire panel at every
    # open. Inside a session use the old right-closed filter literally.
    ends = pd.DatetimeIndex(base["timestamp"]).searchsorted(schedule["close"], "right")
    rows = []
    start = 0
    for session, end in zip(schedule.itertuples(), ends, strict=True):
        session_frame = base.iloc[start:end]
        previous = session.open
        for bucket_close in session_closes(session.open, session.close, interval):
            group = session_frame[
                (session_frame["timestamp"] > previous)
                & (session_frame["timestamp"] <= bucket_close)
            ]
            if group.empty:
                raise AssertionError(
                    f"fixture has no bars for ({previous}, {bucket_close}]"
                )
            rows.append(_aggregate_rows(group, bucket_close))
            previous = bucket_close
        start = end
    return pd.DataFrame(rows, columns=COLUMNS)
