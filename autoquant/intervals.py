"""Causal completed-bar aggregation and multi-interval pandas alignment."""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import exchange_calendars as exchange_calendars
import numpy as np
import pandas as pd


OHLCV_COLUMNS = ("timestamp", "open", "high", "low", "close", "volume")

# V2 compatibility constants. Their values and serialization must not change.
BASE_INTERVAL = "1h"
FEATURE_INTERVAL_HOURS = {
    "3h": 3,
    "4h": 4,
    "6h": 6,
    "12h": 12,
    "1d": 24,
}
SUPPORTED_FEATURE_INTERVALS = tuple(FEATURE_INTERVAL_HOURS)
AGGREGATION_METHOD = "complete-utc-midnight-bar-close-v1"

INTERVAL_MINUTES = {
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
SUPPORTED_INTERVALS = tuple(INTERVAL_MINUTES)
SUPPORTED_BASE_INTERVALS = tuple(
    interval for interval in SUPPORTED_INTERVALS if interval != "1d"
)
SESSION_BASE_INTERVALS = ("1m", "5m", "15m", "30m", "1h")
SESSION_FEATURE_INTERVALS = ("5m", "15m", "30m", "1h", "3h", "4h", "6h", "1d")
CONTINUOUS_AGGREGATION_METHOD = "complete-continuous-utc-midnight-bar-close-v2"
XNYS_AGGREGATION_METHOD = "complete-xnys-regular-session-bar-close-v1"
CONTINUOUS_TERMINAL_POLICY = "omit-incomplete"
SESSION_TERMINAL_POLICY = "complete-at-session-close"
OBSERVED_AGGREGATION_METHOD = "none-observed-base-bars-v1"
OBSERVED_PANEL_POLICY = {
    "alignment": "observed-only",
    "missingObservation": "absent-no-fill",
    "horizonClock": "per-target-observed-bars",
}
INTERVAL_ID = re.compile(r"^(?:1m|5m|15m|30m|1h|3h|4h|6h|12h|1d)$")


class IntervalContractError(ValueError):
    """Raised when a multi-interval input violates fixed time authority."""

    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


@dataclass(frozen=True)
class IntervalSurface:
    """Immutable V2 continuous-1h authority."""

    base_interval: str
    feature_intervals: tuple[str, ...]
    timestamp_semantics: str = "bar-close"
    market_clock: str = "continuous"
    timezone: str = "UTC"
    anchor: str = "00:00"
    aggregation_method: str = AGGREGATION_METHOD

    def to_dict(self) -> dict[str, Any]:
        return {
            "baseInterval": self.base_interval,
            "featureIntervals": list(self.feature_intervals),
            "timestampSemantics": self.timestamp_semantics,
            "marketClock": self.market_clock,
            "timezone": self.timezone,
            "anchor": self.anchor,
            "aggregationMethod": self.aggregation_method,
        }


@dataclass(frozen=True)
class ConfigurableIntervalSurface:
    """Immutable V3 cadence and market-clock authority."""

    base_interval: str
    feature_intervals: tuple[str, ...]
    market_clock: str
    calendar: str
    timezone: str
    anchor: str
    aggregation_method: str
    terminal_bucket_policy: str
    timestamp_semantics: str = "bar-close"

    def to_dict(self) -> dict[str, Any]:
        return {
            "baseInterval": self.base_interval,
            "featureIntervals": list(self.feature_intervals),
            "timestampSemantics": self.timestamp_semantics,
            "marketClock": self.market_clock,
            "calendar": self.calendar,
            "timezone": self.timezone,
            "anchor": self.anchor,
            "aggregationMethod": self.aggregation_method,
            "terminalBucketPolicy": self.terminal_bucket_policy,
        }


@dataclass(frozen=True)
class ObservedIntervalSurface:
    """Factor-only observed-bar authority without an invented market calendar."""

    base_interval: str
    feature_intervals: tuple[str, ...] = ()
    timestamp_semantics: str = "bar-close"
    market_clock: str = "observed"
    calendar: str = "provider-observed"
    timezone: str = "UTC"
    aggregation_method: str = OBSERVED_AGGREGATION_METHOD

    def to_dict(self) -> dict[str, Any]:
        return {
            "baseInterval": self.base_interval,
            "featureIntervals": list(self.feature_intervals),
            "timestampSemantics": self.timestamp_semantics,
            "marketClock": self.market_clock,
            "calendar": self.calendar,
            "timezone": self.timezone,
            "aggregationMethod": self.aggregation_method,
            **OBSERVED_PANEL_POLICY,
        }


def _normalize_interval_ids(values: Iterable[str]) -> tuple[str, ...]:
    raw = list(values)
    if not all(
        isinstance(value, str) and INTERVAL_ID.fullmatch(value) for value in raw
    ):
        raise IntervalContractError(
            "interval.unsupported",
            "Intervals must be selected from: " + ", ".join(SUPPORTED_INTERVALS),
        )
    if len(raw) != len(set(raw)):
        raise IntervalContractError(
            "interval.duplicate",
            "Feature intervals must be unique",
        )
    return tuple(sorted(raw, key=INTERVAL_MINUTES.__getitem__))


def normalize_feature_intervals(values: Iterable[str]) -> tuple[str, ...]:
    """Return the exact legacy V2 feature sequence."""

    intervals = _normalize_interval_ids(values)
    if any(value not in FEATURE_INTERVAL_HOURS for value in intervals):
        raise IntervalContractError(
            "interval.unsupported",
            "Feature intervals must be selected from: "
            + ", ".join(SUPPORTED_FEATURE_INTERVALS),
        )
    return intervals


def normalize_configurable_intervals(
    base_interval: str,
    feature_intervals: Iterable[str],
    *,
    market_clock: str,
) -> tuple[str, ...]:
    """Validate V3 interval algebra for one market clock."""

    if base_interval not in SUPPORTED_BASE_INTERVALS:
        raise IntervalContractError(
            "interval.base-unsupported",
            "Base interval must be selected from: "
            + ", ".join(SUPPORTED_BASE_INTERVALS),
        )
    if market_clock == "session" and base_interval not in SESSION_BASE_INTERVALS:
        raise IntervalContractError(
            "interval.session-base",
            "XNYS base interval must be selected from: "
            + ", ".join(SESSION_BASE_INTERVALS),
        )
    if market_clock not in {"continuous", "session"}:
        raise IntervalContractError(
            "interval.market-clock",
            "Market clock must be continuous or session",
        )
    intervals = _normalize_interval_ids(feature_intervals)
    if not intervals:
        raise IntervalContractError(
            "interval.empty",
            "featureIntervals must contain at least one higher interval",
        )
    base_minutes = INTERVAL_MINUTES[base_interval]
    for interval in intervals:
        minutes = INTERVAL_MINUTES[interval]
        if minutes <= base_minutes:
            raise IntervalContractError(
                "interval.order",
                f"Feature interval {interval} must be larger than "
                f"base interval {base_interval}",
            )
        if interval != "1d" and minutes % base_minutes:
            raise IntervalContractError(
                "interval.non-divisible",
                f"Feature interval {interval} must be an exact multiple of "
                f"base interval {base_interval}",
            )
        if market_clock == "session" and interval not in SESSION_FEATURE_INTERVALS:
            raise IntervalContractError(
                "interval.session-feature",
                "XNYS feature intervals must be selected from: "
                + ", ".join(SESSION_FEATURE_INTERVALS),
            )
    return intervals


def interval_surface(feature_intervals: Iterable[str]) -> IntervalSurface:
    """Build the exact legacy V2 interval surface."""

    return IntervalSurface(
        base_interval=BASE_INTERVAL,
        feature_intervals=normalize_feature_intervals(feature_intervals),
    )


def configurable_interval_surface(
    base_interval: str,
    feature_intervals: Iterable[str],
    market: Mapping[str, Any],
) -> ConfigurableIntervalSurface:
    """Build one canonical V3 interval surface."""

    clock = market.get("clock")
    intervals = normalize_configurable_intervals(
        base_interval,
        feature_intervals,
        market_clock=clock,
    )
    if clock == "continuous":
        if dict(market) != {
            "clock": "continuous",
            "calendar": "24/7",
            "timezone": "UTC",
        }:
            raise IntervalContractError(
                "interval.market",
                "Continuous V3 requires 24/7 UTC market authority",
            )
        return ConfigurableIntervalSurface(
            base_interval=base_interval,
            feature_intervals=intervals,
            market_clock=clock,
            calendar="24/7",
            timezone="UTC",
            anchor="00:00",
            aggregation_method=CONTINUOUS_AGGREGATION_METHOD,
            terminal_bucket_policy=CONTINUOUS_TERMINAL_POLICY,
        )
    if dict(market) != {
        "clock": "session",
        "calendar": "XNYS",
        "timezone": "America/New_York",
    }:
        raise IntervalContractError(
            "interval.market",
            "Session V3 currently requires XNYS regular-session authority",
        )
    return ConfigurableIntervalSurface(
        base_interval=base_interval,
        feature_intervals=intervals,
        market_clock=clock,
        calendar="XNYS",
        timezone="America/New_York",
        anchor="market-open",
        aggregation_method=XNYS_AGGREGATION_METHOD,
        terminal_bucket_policy=SESSION_TERMINAL_POLICY,
    )


def observed_interval_surface(base_interval: str) -> ObservedIntervalSurface:
    """Build one base-only observed-bar Factor surface."""

    if base_interval not in SUPPORTED_INTERVALS:
        raise IntervalContractError(
            "interval.base-unsupported",
            "Observed base interval must be selected from: "
            + ", ".join(SUPPORTED_INTERVALS),
        )
    return ObservedIntervalSurface(base_interval=base_interval)


def canonical_interval_surface(
    surface: Mapping[str, Any],
    *,
    schema_version: int,
) -> dict[str, Any]:
    """Rebuild one public surface and reject invented authority."""

    if schema_version == 2:
        expected = interval_surface(surface.get("featureIntervals", [])).to_dict()
    elif schema_version == 3:
        expected = configurable_interval_surface(
            surface.get("baseInterval"),
            surface.get("featureIntervals", []),
            {
                "clock": surface.get("marketClock"),
                "calendar": surface.get("calendar"),
                "timezone": surface.get("timezone"),
            },
        ).to_dict()
    elif schema_version in {5, 6}:
        expected = observed_interval_surface(
            surface.get("baseInterval"),
        ).to_dict()
    else:
        raise IntervalContractError(
            "interval.schema",
            "Interval surface requires snapshot schema V2, V3, V5, or V6",
        )
    if dict(surface) != expected:
        raise IntervalContractError(
            "interval.surface",
            "Interval surface differs from canonical authority",
        )
    return expected


def timestamp_label(value: Any) -> str:
    """Preserve V1 session dates and identify intraday UTC closes exactly."""

    timestamp = pd.Timestamp(value)
    if timestamp.tzinfo is None:
        return timestamp.date().isoformat()
    return timestamp.tz_convert("UTC").isoformat().replace("+00:00", "Z")


def annualization_periods(index: Iterable[Any]) -> int:
    """Infer bounded V1, continuous, or session decision periods per year."""

    timestamps = pd.DatetimeIndex(index)
    if len(timestamps) <= 1 or timestamps.tz is None:
        return 252
    ordered = timestamps.sort_values()
    deltas = ordered.to_series().diff().dropna()
    positive = deltas[deltas > pd.Timedelta(0)]
    if positive.empty:
        return 252
    counts = pd.Series(1, index=ordered).groupby(ordered.normalize()).sum()
    nominal = positive.mode().iloc[0]
    if positive.max() <= nominal:
        return max(1, round(pd.Timedelta(days=365) / nominal))
    return max(1, round(252 * float(counts.median())))


def spans_sessions(index: Iterable[Any]) -> bool:
    """True when the bars cover more than one session date.

    A single session shows no overnight gap, so the session convention above
    would read it as a continuous market.
    """

    return pd.DatetimeIndex(index).normalize().nunique() > 1


def _normalize_ohlcv_values(
    frame: pd.DataFrame,
    *,
    label: str,
) -> pd.DataFrame:
    if tuple(frame.columns) != OHLCV_COLUMNS:
        raise IntervalContractError(
            "interval.columns",
            f"{label} columns must be exactly {', '.join(OHLCV_COLUMNS)}",
        )
    result = frame.copy(deep=True)
    try:
        raw = pd.to_datetime(result["timestamp"], errors="raise")
        # A uniformly aware series has already been parsed. Keep the legacy
        # parser/error path for naive and mixed-offset inputs.
        timestamps = (
            raw.dt.tz_convert("UTC")
            if isinstance(raw.dtype, pd.DatetimeTZDtype)
            else pd.to_datetime(result["timestamp"], utc=True, errors="raise")
        )
    except (TypeError, ValueError) as error:
        raise IntervalContractError(
            "interval.timestamp",
            f"{label} timestamps must be timezone-aware bar closes: {error}",
        ) from error
    if getattr(raw.dt, "tz", None) is None:
        raise IntervalContractError(
            "interval.timezone",
            f"{label} timestamps must include an explicit UTC offset",
        )
    if not timestamps.is_monotonic_increasing or timestamps.duplicated().any():
        raise IntervalContractError(
            "interval.order",
            f"{label} timestamps must be unique and chronological",
        )
    numeric_columns = list(OHLCV_COLUMNS[1:])
    try:
        result[numeric_columns] = result[numeric_columns].apply(
            pd.to_numeric,
            errors="raise",
        )
    except (TypeError, ValueError) as error:
        raise IntervalContractError(
            "interval.numeric",
            f"{label} OHLCV values must be numeric: {error}",
        ) from error
    numeric = result[numeric_columns].to_numpy(dtype=float)
    if not np.isfinite(numeric).all():
        raise IntervalContractError(
            "interval.non-finite",
            f"{label} contains non-finite OHLCV",
        )
    if (numeric <= 0).any():
        raise IntervalContractError(
            "interval.non-positive",
            f"{label} OHLCV must be strictly positive",
        )
    if (
        (result["high"] < result[["open", "close"]].max(axis=1)).any()
        or (result["low"] > result[["open", "close"]].min(axis=1)).any()
        or (result["high"] < result["low"]).any()
    ):
        raise IntervalContractError(
            "interval.bar-shape",
            f"{label} contains invalid OHLCV bar geometry",
        )
    result["timestamp"] = timestamps
    return result.reset_index(drop=True)


def validate_observed_ohlcv(
    frame: pd.DataFrame,
    *,
    label: str = "observed OHLCV",
) -> pd.DataFrame:
    """Normalize timestamp-aware observed bars without inventing missing rows."""

    if tuple(frame.columns) != OHLCV_COLUMNS:
        raise IntervalContractError(
            "interval.columns",
            f"{label} columns must be exactly {', '.join(OHLCV_COLUMNS)}",
        )
    result = frame.copy(deep=True)
    try:
        raw = pd.to_datetime(result["timestamp"], errors="raise")
        timestamps = pd.to_datetime(
            result["timestamp"],
            utc=True,
            errors="raise",
        )
    except (TypeError, ValueError) as error:
        raise IntervalContractError(
            "interval.timestamp",
            f"{label} timestamps must be timezone-aware bar closes: {error}",
        ) from error
    if getattr(raw.dt, "tz", None) is None:
        raise IntervalContractError(
            "interval.timezone",
            f"{label} timestamps must include an explicit UTC offset",
        )
    if not timestamps.is_monotonic_increasing or timestamps.duplicated().any():
        raise IntervalContractError(
            "interval.order",
            f"{label} timestamps must be unique and chronological",
        )
    numeric_columns = list(OHLCV_COLUMNS[1:])
    try:
        result[numeric_columns] = result[numeric_columns].apply(
            pd.to_numeric,
            errors="raise",
        )
    except (TypeError, ValueError) as error:
        raise IntervalContractError(
            "interval.numeric",
            f"{label} OHLCV values must be numeric: {error}",
        ) from error
    numeric = result[numeric_columns].to_numpy(dtype=float)
    if not np.isfinite(numeric).all():
        raise IntervalContractError(
            "interval.non-finite",
            f"{label} contains non-finite OHLCV",
        )
    if (result[["open", "high", "low", "close"]] <= 0).any().any():
        raise IntervalContractError(
            "interval.non-positive-price",
            f"{label} OHLC prices must be strictly positive",
        )
    if (result["volume"] < 0).any():
        raise IntervalContractError(
            "interval.negative-volume",
            f"{label} volume must be non-negative",
        )
    if (
        (result["high"] < result[["open", "close"]].max(axis=1)).any()
        or (result["low"] > result[["open", "close"]].min(axis=1)).any()
        or (result["high"] < result["low"]).any()
    ):
        raise IntervalContractError(
            "interval.bar-shape",
            f"{label} contains invalid OHLCV bar geometry",
        )
    result["timestamp"] = timestamps
    return result.reset_index(drop=True)


def validate_continuous_ohlcv(
    frame: pd.DataFrame,
    base_interval: str,
    *,
    label: str = "base OHLCV",
) -> pd.DataFrame:
    """Normalize one strict UTC continuous base-bar frame."""

    if base_interval not in SUPPORTED_BASE_INTERVALS:
        raise IntervalContractError(
            "interval.base-unsupported",
            f"Unsupported base interval {base_interval}",
        )
    result = _normalize_ohlcv_values(frame, label=label)
    _check_continuous_grid(result, base_interval, label)
    return result


def _check_continuous_grid(
    result: pd.DataFrame, base_interval: str, label: str
) -> None:
    duration = pd.Timedelta(minutes=INTERVAL_MINUTES[base_interval])
    timestamps = result["timestamp"]
    if len(timestamps) > 1:
        deltas = timestamps.diff().iloc[1:]
        if not deltas.eq(duration).all():
            raise IntervalContractError(
                "interval.gap",
                f"{label} must contain consecutive {base_interval} bar closes "
                "without gaps",
            )
    epoch = pd.Timestamp("1970-01-01", tz="UTC")
    if not ((timestamps - epoch) % duration).eq(pd.Timedelta(0)).all():
        raise IntervalContractError(
            "interval.boundary",
            f"{label} closes must land on exact UTC {base_interval} boundaries",
        )


def validate_continuous_hourly_ohlcv(
    frame: pd.DataFrame,
    *,
    label: str = "base OHLCV",
) -> pd.DataFrame:
    """Legacy V2 strict UTC 1h validator."""

    return validate_continuous_ohlcv(frame, BASE_INTERVAL, label=label)


def _xnys_bucket_closes(
    calendar: exchange_calendars.ExchangeCalendar,
    timestamps: pd.DatetimeIndex,
    interval: str,
) -> pd.DatetimeIndex:
    # Verified XNYS sessions never cross a UTC date. Daily trading_index
    # labels are session *dates*, so use the actual scheduled closes for 1d.
    start, end = timestamps[0].date(), timestamps[-1].date()
    if interval == "1d":
        return pd.DatetimeIndex(calendar.closes.loc[start:end])
    return calendar.trading_index(
        start,
        end,
        pd.Timedelta(minutes=INTERVAL_MINUTES[interval]),
        intervals=False,
        closed="right",
        force_close=True,
    )


def _datetime_indexes_equal(
    left: pd.DatetimeIndex,
    right: pd.DatetimeIndex,
) -> bool:
    """Compare timestamp identity without treating storage resolution as data.

    Pandas 3 preserves ISO-8601 CSV timestamps at microsecond resolution while
    exchange-calendars currently exposes nanosecond-resolution schedules.
    ``DatetimeIndex.equals`` considers those dtypes different even when every
    instant, timezone, and position is identical.  AutoQuant's contract is
    about bar-close instants, not an in-memory datetime unit, so normalize both
    sides before exact ordered comparison.
    """

    return left.as_unit("ns").equals(right.as_unit("ns"))


def _covered_xnys_calendar(
    timestamps: pd.DatetimeIndex,
) -> exchange_calendars.ExchangeCalendar:
    if timestamps.empty:
        raise IntervalContractError(
            "interval.empty-data",
            "Session OHLCV must contain at least one complete session",
        )
    padding = pd.Timedelta(days=7)
    calendar = exchange_calendars.get_calendar(
        "XNYS",
        start=str((timestamps[0] - padding).date()),
        end=str((timestamps[-1] + padding).date()),
    )
    # Inside (open, close], one more session has opened than has closed
    # strictly before this instant. XNYS sessions never overlap.
    opened = calendar.opens.searchsorted(timestamps, side="left")
    closed = calendar.closes.searchsorted(timestamps, side="left")
    off_session = np.flatnonzero(opened == closed)
    if off_session.size:
        timestamp = timestamps[off_session[0]]
        raise IntervalContractError(
            "interval.off-session",
            f"XNYS base close {timestamp.isoformat()} is outside the regular session",
        )
    return calendar


def _validated_xnys_base(
    frame: pd.DataFrame,
    base_interval: str,
    *,
    label: str,
) -> tuple[pd.DataFrame, exchange_calendars.ExchangeCalendar]:
    if base_interval not in SESSION_BASE_INTERVALS:
        raise IntervalContractError(
            "interval.session-base",
            "XNYS base interval must be selected from: "
            + ", ".join(SESSION_BASE_INTERVALS),
        )
    result = _normalize_ohlcv_values(frame, label=label)
    return result, _check_xnys_grid(result, base_interval, label)


def _check_xnys_grid(
    result: pd.DataFrame, base_interval: str, label: str
) -> exchange_calendars.ExchangeCalendar:
    timestamps = pd.DatetimeIndex(result["timestamp"])
    calendar = _covered_xnys_calendar(timestamps)
    expected = _xnys_bucket_closes(calendar, timestamps, base_interval)
    if not _datetime_indexes_equal(timestamps, expected):
        missing = expected.difference(timestamps)
        extra = timestamps.difference(expected)
        detail = []
        if len(missing):
            detail.append(f"missing {len(missing)} expected closes")
        if len(extra):
            detail.append(f"extra {len(extra)} closes")
        raise IntervalContractError(
            "interval.session-panel",
            f"{label} must contain exact complete XNYS regular sessions"
            + (f": {', '.join(detail)}" if detail else ""),
        )
    return calendar


def validate_xnys_session_ohlcv(
    frame: pd.DataFrame,
    base_interval: str,
    *,
    label: str = "base OHLCV",
) -> pd.DataFrame:
    """Validate exact complete XNYS regular sessions."""

    base, _ = _validated_xnys_base(frame, base_interval, label=label)
    return base


def validate_base_ohlcv(
    frame: pd.DataFrame,
    surface: Mapping[str, Any],
    *,
    label: str = "base OHLCV",
) -> pd.DataFrame:
    if surface["marketClock"] == "continuous":
        return validate_continuous_ohlcv(
            frame,
            surface["baseInterval"],
            label=label,
        )
    return validate_xnys_session_ohlcv(
        frame,
        surface["baseInterval"],
        label=label,
    )


def _aggregate_buckets(
    base: pd.DataFrame,
    starts: np.ndarray,
    stops: np.ndarray,
    closes: pd.DatetimeIndex,
    *,
    volume_sums: Iterable[float] | None = None,
) -> pd.DataFrame:
    """Reduce contiguous nonempty [start, stop) buckets in source order."""
    if not len(starts):
        return pd.DataFrame(columns=OHLCV_COLUMNS)

    volume = base["volume"]
    if volume_sums is not None:
        sums = volume_sums
    elif volume.dtype == np.dtype("float64"):
        # For finite float64, pandas nansum calls ndarray.sum in the source
        # dtype on the 1-D group, without replacing any values. Keep that exact
        # operation: a grouped or axis-wise sum need not use the same order.
        values = np.ascontiguousarray(volume.to_numpy())
        sums = (values[a:b].sum() for a, b in zip(starts, stops))
    else:
        # Retain the original accumulator, including integer overflow and
        # extension dtype semantics. Convert to float only *after* summation.
        sums = (volume.iloc[a:b].sum() for a, b in zip(starts, stops))

    # reduceat's final group runs to the end of its input, not to stops[-1].
    end = stops[-1]
    return pd.DataFrame(
        {
            # The row-dict constructor inferred its timestamp dtype from scalars.
            "timestamp": closes.as_unit(pd.DatetimeIndex([closes[0]]).unit),
            "open": base["open"].to_numpy()[starts].astype(float),
            "high": np.maximum.reduceat(base["high"].to_numpy()[:end], starts).astype(
                float
            ),
            "low": np.minimum.reduceat(base["low"].to_numpy()[:end], starts).astype(
                float
            ),
            "close": base["close"].to_numpy()[stops - 1].astype(float),
            "volume": np.fromiter(sums, dtype=float, count=len(starts)),
        }
    )


def aggregate_continuous_ohlcv(
    base_frame: pd.DataFrame,
    base_interval: str,
    interval: str,
) -> pd.DataFrame:
    """Aggregate exact UTC-midnight buckets from one continuous base clock."""

    normalize_configurable_intervals(
        base_interval,
        [interval],
        market_clock="continuous",
    )
    base = validate_continuous_ohlcv(base_frame, base_interval)
    return _aggregate_continuous_base(base, base_interval, interval)


def _aggregate_continuous_base(
    base: pd.DataFrame, base_interval: str, interval: str
) -> pd.DataFrame:
    if base.empty:
        return pd.DataFrame(columns=OHLCV_COLUMNS)
    timestamps = pd.DatetimeIndex(base["timestamp"])
    feature_minutes = INTERVAL_MINUTES[interval]
    width = feature_minutes // INTERVAL_MINUTES[base_interval]
    # Let pandas build exactly the legacy edges (including datetime limits),
    # but count all buckets at once instead of constructing each group.
    sizes = base.groupby(
        pd.Grouper(
            key="timestamp",
            freq=pd.Timedelta(minutes=feature_minutes),
            origin="start_day",
            closed="right",
            label="right",
        )
    ).size()
    stops = sizes.to_numpy().cumsum()
    # Consecutive, on-grid rows ending at the label prove exact membership.
    complete = (sizes.to_numpy() == width) & (timestamps[stops - 1] == sizes.index)
    stops = stops[complete]
    # Complete continuous buckets are contiguous, equal-width slices. Sum
    # each row along its contiguous axis in source dtype, then cast to float.
    # Keep the scalar fallback for extension dtypes and less common volumes.
    sums = None
    volume = base["volume"]
    if len(stops) and volume.dtype in (
        np.dtype("float64"),
        np.dtype("int64"),
        np.dtype("uint64"),
    ):
        values = np.ascontiguousarray(volume.to_numpy()[stops[0] - width : stops[-1]])
        sums = values.reshape(-1, width).sum(axis=1)
    return _aggregate_buckets(
        base, stops - width, stops, sizes.index[complete], volume_sums=sums
    )


def aggregate_completed_ohlcv(
    base_frame: pd.DataFrame,
    interval: str,
) -> pd.DataFrame:
    """Legacy V2 UTC-midnight aggregation."""

    normalized_interval = normalize_feature_intervals([interval])[0]
    return aggregate_continuous_ohlcv(
        base_frame,
        BASE_INTERVAL,
        normalized_interval,
    )


def _sparse_session_sums(
    base: pd.DataFrame, closes: pd.DatetimeIndex
) -> Iterable[float]:
    # Boolean DataFrame selection can promote SparseArray fill values and
    # change the accumulator dtype. Preserve both legacy selection stages.
    values = base[["timestamp", "volume"]]
    for _, edges in pd.Series(closes).groupby(closes.normalize()):
        session = values[
            values["timestamp"].dt.normalize() == edges.iloc[0].normalize()
        ]
        previous = edges.iloc[0].normalize()
        for close in edges:
            group = session[
                (session["timestamp"] > previous) & (session["timestamp"] <= close)
            ]
            yield float(group["volume"].sum())
            previous = close


def aggregate_xnys_session_ohlcv(
    base_frame: pd.DataFrame,
    base_interval: str,
    interval: str,
) -> pd.DataFrame:
    """Aggregate complete XNYS open-anchored or whole-session bars."""

    normalize_configurable_intervals(
        base_interval,
        [interval],
        market_clock="session",
    )
    base, calendar = _validated_xnys_base(base_frame, base_interval, label="base OHLCV")
    return _aggregate_xnys_base(base, interval, calendar)


def _aggregate_xnys_base(
    base: pd.DataFrame, interval: str, calendar: exchange_calendars.ExchangeCalendar
) -> pd.DataFrame:
    timestamps = pd.DatetimeIndex(base["timestamp"])
    closes = _xnys_bucket_closes(calendar, timestamps, interval)
    # Each scheduled edge is a verified base close, including short terminal
    # bars. The first row after the previous edge starts the next bucket.
    stops = timestamps.searchsorted(closes, side="right")
    starts = np.r_[0, stops[:-1]]
    sparse_sums = (
        _sparse_session_sums(base, closes)
        if isinstance(base["volume"].dtype, pd.SparseDtype)
        else None
    )
    return _aggregate_buckets(base, starts, stops, closes, volume_sums=sparse_sums)


def aggregate_interval_ohlcv(
    base_frame: pd.DataFrame,
    surface: Mapping[str, Any],
    interval: str,
) -> pd.DataFrame:
    if surface["marketClock"] == "continuous":
        return aggregate_continuous_ohlcv(
            base_frame,
            surface["baseInterval"],
            interval,
        )
    return aggregate_xnys_session_ohlcv(
        base_frame,
        surface["baseInterval"],
        interval,
    )


def _align_validated_intervals(
    base: pd.DataFrame,
    derived: Mapping[str, pd.DataFrame],
    intervals: tuple[str, ...],
    *,
    normalized_derived: bool = False,
) -> pd.DataFrame:
    if set(intervals) != set(derived):
        raise IntervalContractError(
            "interval.inventory",
            "Derived interval inventory is inconsistent",
        )
    parts = [base]
    ordinal = pd.Series(
        np.arange(len(base), dtype=int),
        index=pd.DatetimeIndex(base["timestamp"]),
    )
    for interval in intervals:
        high = derived[interval]
        if not normalized_derived:
            high = _normalize_ohlcv_values(high, label=f"{interval} OHLCV")
        suffix = f"__{interval}"
        renamed = high.rename(
            columns={
                "timestamp": f"bar_close{suffix}",
                **{column: f"{column}{suffix}" for column in OHLCV_COLUMNS[1:]},
            }
        )
        # Each merge needs only decision times, not all the columns aligned
        # so far. Normalization has already proved both inputs sorted.
        result = pd.merge_asof(
            base[["timestamp"]],
            renamed,
            left_on="timestamp",
            right_on=f"bar_close{suffix}",
            direction="backward",
            allow_exact_matches=True,
        )
        visible = result[f"bar_close{suffix}"].dropna()
        decisions = result.loc[visible.index, "timestamp"]
        if (visible > decisions).any():
            raise IntervalContractError(
                "interval.lookahead",
                f"{interval} alignment exposed a bar before its close",
            )
        source_ordinals = visible.map(ordinal)
        decision_ordinals = decisions.map(ordinal)
        if source_ordinals.isna().any() or decision_ordinals.isna().any():
            raise IntervalContractError(
                "interval.alignment",
                f"{interval} source closes must reconcile to base closes",
            )
        result[f"age_bars{suffix}"] = pd.Series(
            decision_ordinals.to_numpy() - source_ordinals.to_numpy(),
            index=visible.index,
            dtype="Int64",
        ).reindex(result.index)
        parts.append(result.iloc[:, 1:])
    return pd.concat(parts, axis=1).reset_index(drop=True)


def align_completed_intervals(
    base_frame: pd.DataFrame,
    derived: Mapping[str, pd.DataFrame],
) -> pd.DataFrame:
    """Legacy V2 causal alignment."""

    intervals = normalize_feature_intervals(derived.keys())
    base = validate_continuous_hourly_ohlcv(base_frame)
    return _align_validated_intervals(base, derived, intervals)


def align_configurable_intervals(
    base_frame: pd.DataFrame,
    derived: Mapping[str, pd.DataFrame],
    surface: Mapping[str, Any],
) -> pd.DataFrame:
    """Causally align one canonical V3 interval surface."""

    expected = canonical_interval_surface(surface, schema_version=3)
    intervals = tuple(expected["featureIntervals"])
    base = validate_base_ohlcv(base_frame, expected)
    return _align_validated_intervals(base, derived, intervals)


def build_multi_interval_frame(
    base_frame: pd.DataFrame,
    feature_intervals: Iterable[str],
) -> pd.DataFrame:
    """Build the legacy V2 shared pandas surface."""

    intervals = normalize_feature_intervals(feature_intervals)
    base = validate_continuous_hourly_ohlcv(base_frame)
    derived = {
        interval: aggregate_completed_ohlcv(base, interval) for interval in intervals
    }
    return _align_validated_intervals(base, derived, intervals)


def build_configurable_multi_interval_frame(
    base_frame: pd.DataFrame,
    surface: Mapping[str, Any],
) -> pd.DataFrame:
    """Build one shared V3 pandas surface."""

    expected = canonical_interval_surface(surface, schema_version=3)
    base = validate_base_ohlcv(base_frame, expected)
    derived = {
        interval: aggregate_interval_ohlcv(base, expected, interval)
        for interval in expected["featureIntervals"]
    }
    return _align_validated_intervals(
        base,
        derived,
        tuple(expected["featureIntervals"]),
    )


def _load_materialized_frame(path: Path, label: str) -> pd.DataFrame:
    if not path.is_file() or path.is_symlink():
        raise IntervalContractError(
            "interval.asset",
            f"Missing confined {label} OHLCV",
        )
    return _normalize_ohlcv_values(pd.read_csv(path), label=label)


def load_multi_interval_asset(
    data_root: str | Path,
    asset: str,
    *,
    start: str,
    end: str,
) -> pd.DataFrame | None:
    """Load and reconcile one materialized V2/V3 or observed V5/V6 asset."""

    root = Path(data_root).resolve()
    ohlcv = (root / "ohlcv").resolve()
    snapshot_path = ohlcv / "snapshot.json"
    if not snapshot_path.is_file():
        return None
    try:
        snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise IntervalContractError(
            "interval.snapshot",
            f"Invalid interval snapshot JSON: {error}",
        ) from error
    schema_version = snapshot.get("schemaVersion")
    if schema_version not in {2, 3, 5, 6}:
        return None
    surface = snapshot.get("intervalSurface")
    if not isinstance(surface, dict):
        raise IntervalContractError(
            "interval.snapshot",
            f"V{schema_version} snapshot is missing intervalSurface",
        )
    expected_surface = canonical_interval_surface(
        surface,
        schema_version=schema_version,
    )
    if not isinstance(asset, str) or not asset or "/" in asset or "\\" in asset:
        raise IntervalContractError("interval.asset", "Invalid confined asset id")
    intervals = [
        expected_surface["baseInterval"],
        *expected_surface["featureIntervals"],
    ]
    if schema_version in {5, 6}:
        base_interval = expected_surface["baseInterval"]
        source = (ohlcv / base_interval / f"{asset}.csv").resolve()
        if ohlcv not in source.parents or not source.is_file() or source.is_symlink():
            raise IntervalContractError(
                "interval.asset",
                f"Missing confined observed {base_interval} OHLCV for {asset}",
            )
        base = validate_observed_ohlcv(
            pd.read_csv(source),
            label=f"{asset} observed {base_interval}",
        )
        asset_record = next(
            (
                item
                for item in snapshot.get("assets", [])
                if isinstance(item, dict) and item.get("symbol") == asset
            ),
            None,
        )
        if not isinstance(asset_record, dict):
            raise IntervalContractError(
                "interval.asset",
                f"Observed snapshot has no asset record for {asset}",
            )
        if (
            asset_record.get("volumeSemantics") == "unavailable-zero"
            and not base["volume"].eq(0).all()
        ):
            raise IntervalContractError(
                "interval.volume-semantics",
                f"{asset} declares unavailable-zero volume but contains "
                "nonzero observations",
            )
        start_at = pd.Timestamp(start)
        end_at = pd.Timestamp(end)
        start_at = (
            start_at.tz_localize("UTC")
            if start_at.tzinfo is None
            else start_at.tz_convert("UTC")
        )
        end_at = (
            end_at.tz_localize("UTC")
            if end_at.tzinfo is None
            else end_at.tz_convert("UTC")
        )
        return base[
            (base["timestamp"] >= start_at) & (base["timestamp"] <= end_at)
        ].reset_index(drop=True)
    frames: dict[str, pd.DataFrame] = {}
    base_interval = expected_surface["baseInterval"]
    for interval in intervals:
        source = (ohlcv / interval / f"{asset}.csv").resolve()
        if ohlcv not in source.parents:
            raise IntervalContractError(
                "interval.asset",
                f"Invalid confined {interval} OHLCV for {asset}",
            )
        try:
            frames[interval] = _load_materialized_frame(
                source,
                f"{asset} {interval}",
            )
        except IntervalContractError as error:
            if interval == base_interval:
                raise
            raise IntervalContractError(
                "interval.reconciliation",
                f"{asset} {interval} OHLCV does not reconcile to {base_interval} bars",
            ) from error
    # All CSVs are normalized above, before checking the base clock. Keep
    # that error precedence; reuse the validated base for every aggregate.
    base = frames.pop(base_interval)
    label = f"{asset} {base_interval}"
    calendar = None
    if expected_surface["marketClock"] == "continuous":
        _check_continuous_grid(base, base_interval, label)
    else:
        calendar = _check_xnys_grid(base, base_interval, label)
    for interval in expected_surface["featureIntervals"]:
        expected = (
            _aggregate_continuous_base(base, base_interval, interval)
            if calendar is None
            else _aggregate_xnys_base(base, interval, calendar)
        )
        actual = frames[interval]
        if not _datetime_indexes_equal(
            pd.DatetimeIndex(actual["timestamp"]),
            pd.DatetimeIndex(expected["timestamp"]),
        ):
            raise IntervalContractError(
                "interval.reconciliation",
                f"{asset} {interval} timestamps do not reconcile to "
                f"{base_interval} bars",
            )
        if (
            actual.shape != expected.shape
            or not np.isclose(
                actual[list(OHLCV_COLUMNS[1:])].to_numpy(dtype=float),
                expected[list(OHLCV_COLUMNS[1:])].to_numpy(dtype=float),
                rtol=1e-9,
                atol=1e-9,
            ).all()
        ):
            raise IntervalContractError(
                "interval.reconciliation",
                f"{asset} {interval} OHLCV does not reconcile to {base_interval} bars",
            )
    aligned = _align_validated_intervals(
        base,
        frames,
        tuple(expected_surface["featureIntervals"]),
        normalized_derived=True,
    )
    start_at = pd.Timestamp(start)
    end_at = pd.Timestamp(end)
    start_at = (
        start_at.tz_localize("UTC")
        if start_at.tzinfo is None
        else start_at.tz_convert("UTC")
    )
    end_at = (
        end_at.tz_localize("UTC") if end_at.tzinfo is None else end_at.tz_convert("UTC")
    )
    return aligned[
        (aligned["timestamp"] >= start_at) & (aligned["timestamp"] <= end_at)
    ].reset_index(drop=True)
