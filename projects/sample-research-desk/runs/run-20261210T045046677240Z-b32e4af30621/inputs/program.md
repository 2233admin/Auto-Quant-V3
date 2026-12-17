# OHLCV Reported Book Risk

## Research question

Audit one explicit reported book plus one caller-supplied complete scenario under one fixed covariance model

## Operating rules

- Change only the editable source closure declared in `study.json`.
- Keep the Study, program, Judge, dataset identity, and objective fixed.
- Make one falsifiable code change at a time.
- Execute the Study through `aq run execute`; do not call the Judge directly.
- Inspect the immutable RunResult before deciding KEEP, REVERT, or BRANCH.
- Prefer explanations that survive the declared universe and time range.
