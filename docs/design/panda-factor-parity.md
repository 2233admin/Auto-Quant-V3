# Panda factor-research parity table

Status: alignment table, audited 2026-12-07 against `main` at `9adec55`, then
updated for the result-page batch tracked in
[issue 87](https://github.com/2233admin/Auto-Quant-V3/issues/87).

Related: [[docs/design/panda-display-gap-matrix]],
[[docs/design/pandaai-reference-notes]],
[[docs/design/panda-quantflow-logic-notes]],
[[docs/design/product-capability-map]],
[[docs/design/full-factor-tear-sheet]] and
[[docs/design/factor-evidence-explorer]].

## Scope and method

Each row is one thing a person researching a factor can see or do in the
reference product (the PandaAI factor workbench), taken from
[[docs/design/pandaai-reference-notes]] sections 4, 5b to 5g and 6 and
[[docs/design/panda-quantflow-logic-notes]] sections 6 to 8. The table covers
factor research only. Point-in-time fundamentals and alternative data (issue
36) and the OpenAlice host merge (issue 23) are outside it.

Status is judged from code evidence, not from a browser walk of every row:

- `have`: the capability works end to end.
- `partial`: part of it works; the cell says what is missing.
- `missing`: not built. A control with nothing behind it also counts here.

A row the maintainers advise against building keeps its real status and says
"advise not building" with the reason. Those rows wait for the owner's decision
in [issue 86](https://github.com/2233admin/Auto-Quant-V3/issues/86); advice is
not a status and is not counted separately.

This note describes capabilities and information design only. Nothing here
copies the reference product's look, text or marks.

## Totals

| Section | Rows | have | partial | missing |
| --- | --- | --- | --- | --- |
| A Factor library and factor object | 17 | 6 | 9 | 2 |
| B Analysis parameters and data | 13 | 4 | 4 | 5 |
| C Result page | 27 | 22 | 2 | 3 |
| D AI iteration | 11 | 2 | 8 | 1 |
| E Factor to strategy and tuning | 9 | 3 | 4 | 2 |
| Total | 77 | 37 | 27 | 13 |

Before the result-page batch, section C stood at 15 / 6 / 6 and the total at
30 / 31 / 16.

## Work packages

Every gap row names one package. Packages are tracked in issue 86; a package
gets its own issue and `plans/` entry before work starts.

| Package | Content | Tracker |
| --- | --- | --- |
| R1 | Result page, read-side derived statistics, no Judge change | issue 87 |
| R2 | Result page items that need a Judge change or an exporter | issue 86 |
| P | Analysis parameters: preprocessing, neutralisation, named universes, tradability filters | issue 86 |
| L | Factor library and factor object | issue 86 |
| I | AI iteration surfaces | issue 86, host part issue 23 |
| S | Factor to strategy and tuning | issue 86 |
| D | Waits for an owner decision | issue 86 |

## A Factor library and factor object

| Row | Reference capability | Status | AutoQuant today | Package |
| --- | --- | --- | --- | --- |
| A1 | Factor library list | have | `studio-app/src/library/FactorLibrary.tsx:55`; one factor is one Project | |
| A2 | Tabs by market | missing | Library tabs split by verdict, not by market | L |
| A3 | Search | partial | Matches name, question and expression only | L |
| A4 | Sort | have | Library sort controls | |
| A5 | Card with mini curve | partial | List rows draw a mini curve (`studio-app/src/library/LibraryCards.tsx:63`); cards do not | L |
| A6 | Card and table views | have | Both views exist | |
| A7 | Screen factors on one basis | partial | `aq run compare` takes 2 to 4 Runs under one evaluation authority; no library-wide recompute | L |
| A8 | Factor centre with add-to-pool | missing | Read-only `references.json`, none shipped, no add action | L |
| A9 | Formula mode | partial | `studio-app/src/pages/ideaEditor.ts:6` wraps a pandas one-liner; no operator language | L |
| A10 | Python mode | have | `aq candidate save`; `studio-app/src/pages/IdeaWorkbench.tsx:206` | |
| A11 | Code editor | partial | Plain textarea (`studio-app/src/components/CodeField.tsx:7`); needs `--allow-actions` | L |
| A12 | Validation badge | have | `aq session check` | |
| A13 | Named versions | partial | Experiments carry KEEP / REVERT / CRASH; no V1, V2 naming | L |
| A14 | Roll back to a version | partial | Automatic restore to the leader only (`autoquant/sessions.py:2697`) | L |
| A15 | Compare versions | partial | Core publishes a diff path; Studio shows no code diff | L |
| A16 | Run history | partial | `studio-app/src/library/RunHistory.tsx:24` filters; no tabs, no market split | L |
| A17 | Run selector | have | `studio-app/src/pages/Factor.tsx:237` | |

## B Analysis parameters and data

| Row | Reference capability | Status | AutoQuant today | Package |
| --- | --- | --- | --- | --- |
| B1 | Analysis window | partial | `aq study create --start/--end`; Studio shows it as fixed by the Study | P |
| B2 | Forward horizon | have | Study horizons with one primary horizon | |
| B3 | Group count 3, 5 or 10 | have | `studio-app/src/pages/QuantileSelect.tsx:8` | |
| B4 | Direction switch | missing | Advise not building: the sign is part of the claim, and flipping it after a result is another trial | D |
| B5 | Named universe such as an index membership | missing | Universe is the packaged asset list | P |
| B6 | Winsorise and z-score | missing | Candidate code may do it; no declared, frozen parameter | P |
| B7 | Neutralisation | partial | Style residual diagnostics only; no industry or size neutralisation of the factor | P |
| B8 | Untradable and special-treatment filters | missing | No tradability mask | P |
| B9 | Run analysis from the interface | have | `studio-app/src/actions/RunAnalysisButton.tsx:14`; needs `--allow-actions` | |
| B10 | Stage progress | partial | Stages are shown but not measured | P |
| B11 | Parameters echoed with the result | have | Protocol block in the diagnostics payload | |
| B12 | A-share data | partial | Acquisition skills for several public sources; no index constituents | P |
| B13 | Futures | missing | No futures calendar or contract roll | P |

## C Result page

| Row | Reference capability | Status | AutoQuant today | Package |
| --- | --- | --- | --- | --- |
| C1 | Cumulative return by group | have | `autoquant/factor_tearsheet.py:158`; `studio-app/src/pages/FactorTearSheet.tsx`. The hero chart (`studio-app/src/pages/GroupReturn.tsx:22`) still draws tertiles; 5 or 10 groups need the Study to declare them | R2 |
| C2 | Long-short curve | have | Gross and cost-adjusted index in the tear sheet | |
| C3 | Excess over the universe mean | have | `relativeCumulative` per path row and `meanExcessPerBar` per group, from `autoquant/factor_derived.py` | |
| C4 | Factor return | have | Spread total return, validation split, gross | |
| C5 | Long-short summary | partial | N-group gross and net blocks with per-bar Sharpe, HAC t, hit rate, monthly hit rate, total return and drawdown. Not annualized (see decision 1 in issue 86) | D |
| C6 | Pearson IC mean | have | Diagnostics summary | |
| C7 | Rank IC mean | have | Diagnostics summary | |
| C8 | IC standard deviation | have | Rank and Pearson, per split, in `icDistribution` | |
| C9 | IC information ratio | have | Diagnostics summary | |
| C10 | Breadth information ratio | missing | Advise not building: it needs a count of independent bets, which a panel cannot estimate honestly | D |
| C11 | Share of bars with IC beyond 0.02 either side | have | `shareAbove` and `shareBelow` in `icDistribution` | |
| C12 | t statistic and p value | have | Newey-West inference from the Judge | |
| C13 | Monotonicity | have | Signed rank correlation over every declared group in `tearSheet.splits.*.derived` | |
| C14 | Statistics table by group | have | `derived.groups`, `derived.universe` and `derived.spread` | |
| C15 | IC time series | have | `icPath`, rank IC | |
| C16 | IC histogram | have | 20 bins symmetric about zero in `icDistribution` | |
| C17 | Decay | partial | Decay across horizons is published; decay across signal delay needs a Judge change | R2 |
| C18 | IC autocorrelation | have | Lags 1 to 5 in `icDistribution`. The tear sheet's rank autocorrelation is a different quantity and stays | |
| C19 | Turnover | have | Mean rank turnover tile; mean turnover per group in the statistics table | |
| C20 | Short-sample warning | have | Judge and read-side blocks both flag fewer than 20 bars | |
| C21 | Latest cross-section, top names | missing | The Judge publishes no per-asset factor values | R2 |
| C22 | Coverage | have | Per-asset coverage table | |
| C23 | Metric help | have | `studio-app/src/components/MetricInfo.tsx` | |
| C24 | Export as a document | missing | JSON only | R2 |
| C25 | Split bands and verdict | have | Purged splits and the immutable verdict | |
| C26 | Redundancy against other factors | have | `autoquant/factor_redundancy.py` | |
| C27 | Trial count | have | Desk trial families | |

Group-based evidence exists only for cross-sectional prediction universes. The
tear sheet and its derived block exist only on Runs whose Project pins the
Judge that publishes `factor-tear-sheet.json`; `icDistribution` exists on every
Factor Run.

## D AI iteration

| Row | Reference capability | Status | AutoQuant today | Package |
| --- | --- | --- | --- | --- |
| D1 | Chat | partial | Hand-off to the host; the local fallback is folded away and cannot run candidates | I |
| D2 | Templates | partial | Task-grouped templates in the intake | I |
| D3 | Follow-up questions | partial | Static six-field form | I |
| D4 | Pin a factor into the conversation | partial | Local fallback only | I |
| D5 | Optimise with AI | partial | `aq research run --session --agent-command`; Studio cannot start it | I |
| D6 | Action trail | partial | Session experiment log; no per-action trail in the conversation | I |
| D7 | Before and after table | have | `studio-app/src/library/Tuning.tsx:186` | |
| D8 | Honest failure and restore | partial | Core restores the leader; the interface does not explain a failed attempt | I |
| D9 | Automatic or approve-each mode | partial | Decided by how the agent command is launched, not in Studio | I |
| D10 | Model picker | missing | The host owns model choice | I |
| D11 | Suggested next step | have | `aq orient`; `studio-app/src/pages/project/NextMoveAction.tsx` | |

## E Factor to strategy and tuning

| Row | Reference capability | Status | AutoQuant today | Package |
| --- | --- | --- | --- | --- |
| E1 | Constraint form | partial | `studio-app/src/actions/ConvertStrategyDialog.tsx:45`; no top-N, weighting, minimum hold or stops | S |
| E2 | Quality gate before conversion | have | Conversion requires a tested factor | |
| E3 | Backtest page | have | `studio-app/src/pages/portfolio/Portfolio.tsx:346` | |
| E4 | User-declared tuning grid | missing | No grid declaration | S |
| E5 | Status matrix | partial | Session decision matrix; not a parameter grid | S |
| E6 | Overlaid equity curves | missing | Curves are drawn one Run at a time | S |
| E7 | Sortable result table | have | Tuning table | |
| E8 | Apply the best parameters | partial | Advise not building a one-click apply: it bypasses trial counting | D |
| E9 | Multi-factor combination | partial | Factor components and conversion by reference; no combination builder | S |
