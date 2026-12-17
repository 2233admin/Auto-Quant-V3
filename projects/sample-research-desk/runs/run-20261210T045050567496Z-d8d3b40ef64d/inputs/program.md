# OHLCV Reported Book Historical Path Stress

## Research question

Enumerate fixed-unit historical windows and select the worst non-overlapping terminal-loss episodes with exact attribution

## Operating rules

- Change only the editable source closure declared in `study.json`.
- Keep the Study, program, Judge, dataset identity, and objective fixed.
- Make one falsifiable code change at a time.
- Execute the Study through `aq run execute`; do not call the Judge directly.
- Inspect the immutable RunResult before deciding KEEP, REVERT, or BRANCH.
- Prefer explanations that survive the declared universe and time range.
