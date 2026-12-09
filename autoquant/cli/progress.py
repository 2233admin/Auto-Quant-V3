"""Best-effort completion marks for an observer-owned progress file."""

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from stat import S_ISREG


def mark(stage: str) -> None:
    target = os.environ.get("AUTOQUANT_PROGRESS_PATH")
    if not target or not Path(target).is_absolute():
        return
    try:
        # Never recreate the job's file if the observer has already removed it.
        flags = os.O_WRONLY | os.O_APPEND | getattr(os, "O_NONBLOCK", 0)
        fd = os.open(target, flags)
        try:
            mode = os.fstat(fd).st_mode
            if S_ISREG(mode) and mode & 0o222:
                record = {"stage": stage, "at": datetime.now(timezone.utc).isoformat()}
                os.write(fd, (json.dumps(record) + "\n").encode("utf-8"))
        finally:
            os.close(fd)
    except OSError:
        pass
