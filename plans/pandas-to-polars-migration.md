# Replace pandas with Polars across Core, Judges and the candidate contract

- Status: `active`
- Updated: `2026-12-09`
- Tracker: issue 125
- Related design: [[docs/design/panel-native-factor-api]],
  [[docs/design/study-run-evidence]], [[docs/design/ohlcv-factor-lab]],
  [[docs/design/retired-flat-freqtrade-harness]],
  [[docs/design/research-intake-and-dataset-snapshots]],
  [[docs/design/versioning-and-release]].

## Outcome

AutoQuant has no pandas dependency. Core, every template Judge, the candidate
API, templates, Workspace Skill scripts and tests use Polars, and
`compute_factor` and its siblings accept and return Polars objects. Factor,
Portfolio, RL, Book Risk, Path Stress, Allocation and Event Study evidence is
numerically equivalent to the pandas implementation within a declared
tolerance on the checked-in fixtures. Where it is not equivalent, the
difference is explained and the Judge is relocked deliberately.

## Context

pandas has been in the repository since the first commit, `5dfb2d1a`
(2026-04-22), because Freqtrade strategies are pandas DataFrames. Freqtrade
was retired on 2026-07-27 (`9deb484a`). pandas stayed, and three days later
`67436485` froze `compute_factor(panel: pandas.DataFrame) -> pandas.Series` as
the public candidate contract. The data-frame engine was never chosen for the
V3 point-in-time research model. The owner decided on 2026-12-09 to remove
pandas outright rather than run both engines.

Footprint on `main` at `eebb435a`:

- 70 modules under `autoquant/`, about 59,600 lines, import pandas, with about
  490 `pd.DataFrame`, 290 `pd.Series`, 110 `pd.Timestamp` and 67
  `pd.DatetimeIndex` uses.
- The largest are `portfolio_explorer.py` (9,179 lines), `intake.py` (5,985),
  `ohlcv_portfolio_lab/portfolio_core.py` (4,178), `holdouts.py` (2,721), the
  RL, Factor and Portfolio Judges, `intervals.py`, `strategy_report.py`, and
  the Workspace Skill fetch and packaging scripts.
- 18 template files and 56 test modules use pandas.
- The checked-in Project `projects/sample-research-desk` vendors seven pandas
  Judge or core files and one pandas candidate. Its immutable Runs hash those
  exact bytes.
- `exchange-calendars==4.13.3`, which is the market-clock authority, returns
  pandas objects.
- Polars `2.2.0` publishes Python 3.15 wheels.

## Decisions (settled 2026-12-09)

1. **Existing Projects.** Every Project vendors its Judges, and each Run's
   `judgeHash` and `sourceHashes` bind those pandas files. With pandas
   removed, an existing Project can no longer re-execute. Its Runs, Reports
   and Dossiers stay readable, because evidence is JSON and Parquet or CSV.
   Options:
   - (a) Mark pre-migration Projects as historical and read-only. New Runs
     require `aq project upgrade` to new Judges as a new Study, and the
     family's trial count is inherited.
   - (b) Keep an isolated legacy runtime, a separate uv environment that has
     pandas, only for re-executing old Judges. This is not a full cut.
   - Recommended: (a). The cut is then complete, and immutable evidence is
     never rewritten.
2. **Market clock.** `exchange-calendars` needs pandas. Options:
   - replace it with an owned calendar table generated once and checked in;
   - isolate it behind one adapter that converts its output to Polars.
     pandas then remains a transitive dependency of that adapter, so this is
     also not a full cut.
   - Recommended: generate and check in the session tables per venue, with
     their source version and hash recorded.
3. **Numerical equivalence tolerance.** Values to fix:
   - `1e-12` relative for summary statistics;
   - exact equality for ranks, group membership and position decisions;
   - any difference in rank ties, rolling `min_periods`, null-versus-NaN or
     resampling bucket edges is a defect until explained.

## Scope

### In scope

- The candidate contract: `compute_factor`, `compute_factor_components`, the
  Portfolio candidate, and the RL feature surface on Polars `DataFrame` and
  `Series`, with an explicit row key (`timestamp`, `asset`) instead of an
  index.
- Shared runtime: `factor_runtime.py`, causality checks, multi-interval
  aggregation (`intervals.py`, including the per-bucket loop in #104), and
  intake and snapshot normalization.
- Every template Judge and core module, the preflight checks, the
  explorers, holdouts, the strategy report, analogs and the run chart.
- Workspace Skill fetch and packaging scripts, run through `aq-python`.
- Templates, `program.md` guidance, `docs/design/panel-native-factor-api`
  and every design document that names a pandas object.
- Regenerating the sample Project as a post-migration Project under decision
  1, and recording which fixtures and Runs were regenerated and why.
- A version bump: this breaks the candidate contract.

### Out of scope

- Python 3.15 itself. That is handled on branch `claudeMaster/python-3-15`.
  It upgrades pandas to 3.1 only because pandas 2.x has no 3.15 wheels.
- Studio, which is TypeScript and does not use pandas.
- Changing any research meaning: no metric, split, cost or horizon changes.

## Acceptance

- [ ] `uv tree` shows no pandas, directly or transitively.
- [ ] `grep -r "import pandas\|from pandas" autoquant tests` is empty, and a
      structural check refuses new pandas imports.
- [ ] Each template Judge, run on its fixture before and after migration,
      matches within the declared tolerance. A per-metric comparison report is
      checked in.
- [ ] An unchanged candidate keeps its verdict, and a known-improvement
      candidate is still accepted, for every relocked Judge.
- [ ] The causality runtime still refuses a lookahead candidate, written in
      Polars, for every Study kind.
- [ ] Full suite: `check_known_failures.py` reports no new failure.
- [ ] Pre-migration Projects are handled exactly as decision 1 says, with a
      clear refusal code when an old Judge is asked to re-execute.

## Work

Each phase is one PR and keeps `main` green.

- [x] P0a: settle decisions 1–3 (2026-12-09).
- [ ] P0b: write the equivalence harness that runs a
      Judge on a fixture and dumps every published metric.
- [ ] P1: intake, snapshot normalization, `intervals.py` (fixing #104), and
      the market-clock replacement. These have no Judge change.
- [ ] P2: shared factor runtime and the new Polars candidate contract; migrate
      the Factor Judge, diagnostics and preflight; relock.
- [ ] P3: Portfolio core and Judge, the Portfolio explorer and strategy
      report; relock.
- [ ] P4: RL, Book Risk, Path Stress, Allocation and Event Study Judges;
      relock.
- [ ] P5: holdouts, analogs, run chart, Dossier and Report readers, and
      Workspace Skill scripts.
- [ ] P6: remove pandas from `pyproject.toml` and `uv.lock`, add the
      structural import ban, regenerate the sample Project, update docs, and
      bump the version.
- [ ] Final completion audit.

## Findings and decisions

- 2026-12-09 — The owner chose a full cut to Polars over a pandas plus Polars
  hybrid.
- 2026-12-09 — The owner accepted all three recommendations:
  1. Pre-migration Projects become historical and read-only. Their evidence
     stays readable, and a re-execution request is refused with a stable
     code. Continuing work upgrades the Project to the new Judges as a new
     Study, and the family's trial count is inherited.
  2. Venue session calendars are generated once from `exchange-calendars`
     4.13.3 into checked-in tables, with the source version and hash
     recorded. Runtime then has no calendar library.
  3. Equivalence: `1e-12` relative for summary statistics; exact equality for
     ranks, group membership and position decisions. Any other difference is
     a defect until explained.

## Verification

- Pending.

## Progress log

- 2026-12-09 — Plan created; three decisions are open before P1.
- 2026-12-09 — Decisions settled; P0b equivalence harness next.

## Completion

Pending.
