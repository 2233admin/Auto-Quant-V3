# Research program

<!-- The owner gives the wish (`init --direction`) and the budget. The agent
drafts Direction, Constraints and Notes; sections marked (owner) are the
owner's alone: the agent never writes them. -->

## Direction
Does cross-sectional OHLCV momentum on the sample desk's six-asset fixture carry a stable predictive edge, and at which lookback?
<agent: what the wish asks, in testable terms, and what answer would settle it>

## Constraints
<agent: what the research must not do or assume (instruments, horizons, data,
methods); the owner corrects them>

## Data (owner)
- File: <absolute path to CSV with timestamp + close (+ other columns)>
- Instrument, bar size, period: <...>
- Periods per year: <252 for daily equities, 365 for daily crypto, ...>

## Evaluator settings (owner)
- Costs: <bps per unit turnover>
- Lockbox fraction: 0.2 (sealed at the first scaffold, opened once by `confirm`)
- Validation fraction of the development data: 0.3, in-sample folds: 3

## Budget (owner)
- Max hypotheses per round: <n>
- Generations per experiment: <stage 2 / stage 3>
- USD per experiment: <...>; per direction: set by `init --budget-usd`

## Autonomy (owner)
- Autonomy: checkpoints   # or "autonomous": run until the budget is spent;
  # or "authorized-round": finish the round the owner granted, then pause

## Library
- Sources for this direction are in ../library/raw/ (papers, clips, notes, links.md)

## Verdict thresholds (owner)
- supported: DSR >= 0.95, >= 2/3 of validation sub-periods positive, PBO <= 0.5,
  beats buy-and-hold
- refuted: out-of-sample Sharpe <= 0
- otherwise: inconclusive

## Notes for the researcher agent
<agent: prior knowledge, ideas to avoid, things to prioritise; the owner may add>
