# OHLCV Risk Parity Allocation

## Research question

Construct one causal equal-risk-contribution portfolio and compare it with one same-clock fixed-weight reference

## Operating rules

- Change only the editable source closure declared in `study.json`.
- Keep the Study, program, Judge, dataset identity, and objective fixed.
- Make one falsifiable code change at a time.
- Execute the Study through `aq run execute`; do not call the Judge directly.
- Inspect the immutable RunResult before deciding KEEP, REVERT, or BRANCH.
- Prefer explanations that survive the declared universe and time range.
