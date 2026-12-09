"""Inclusive UTC base-close windows for timestamped Factor packages."""

import re

import pandas as pd

from autoquant.core.workspace import AutoQuantValidationError, ValidationIssue


UTC_CLOSE = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z"
)


def timestamp_window(bounds):
    """Validate explicit UTC instants; never turn a wall time into a close."""
    instants = {}
    for key, value in bounds.items():
        try:
            if not isinstance(value, str) or not UTC_CLOSE.fullmatch(value):
                raise ValueError
            instants[key] = pd.Timestamp(value)
        except (TypeError, ValueError, OverflowError):
            raise AutoQuantValidationError(
                [
                    ValidationIssue(
                        key,
                        "intake.window-timestamp",
                        "Expected a UTC timestamp ending in Z",
                    )
                ]
            ) from None
    if (
        "start" in instants
        and "end" in instants
        and instants["start"] > instants["end"]
    ):
        raise AutoQuantValidationError(
            [ValidationIssue("start", "intake.window-order", "Start is after end")]
        )
    return bounds


def trim_closes(frame, bounds):
    for key, value in bounds.items():
        instant = pd.Timestamp(value)
        closes = frame["timestamp"]
        frame = frame.loc[closes >= instant if key == "start" else closes <= instant]
    return frame.reset_index(drop=True)


def contains_range(bounds, span, timestamped):
    if not isinstance(span, dict) or not all(
        isinstance(span.get(k), str) for k in ("start", "end")
    ):
        return False
    convert = pd.Timestamp if timestamped else str
    try:
        return (
            "start" not in bounds or convert(bounds["start"]) <= convert(span["start"])
        ) and ("end" not in bounds or convert(bounds["end"]) >= convert(span["end"]))
    except (ValueError, TypeError, OverflowError):
        return False
