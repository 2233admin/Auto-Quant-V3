# Panda factor-research parity table

Status: alignment table, audited 2026-12-07 against `main` at `9adec55`, then
updated for the result-page batches tracked in
[issue 87](https://github.com/2233admin/Auto-Quant-V3/issues/87) and
[issue 88](https://github.com/2233admin/Auto-Quant-V3/issues/88) and for the
factor research pages tracked in
[issue 90](https://github.com/2233admin/Auto-Quant-V3/issues/90); section C
was re-checked against the R2 branch code on 2026-12-07.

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
| A Factor library and factor object | 17 | 12 | 4 | 1 |
| B Analysis parameters and data | 13 | 8 | 3 | 2 |
| C Result page | 27 | 26 | 0 | 1 |
| D AI iteration | 11 | 2 | 8 | 1 |
| E Factor to strategy and tuning | 9 | 3 | 5 | 1 |
| Total | 77 | 51 | 20 | 6 |

Counts are have / partial / missing. Before the result-page batches, section C
stood at 15 / 6 / 6 and the total at 30 / 31 / 16; after R1 (issue 87), at
22 / 2 / 3 and 37 / 27 / 13. The factor research pages (issue 90) moved
section A from 6 / 9 / 2 to 12 / 4 / 1 and section E from 3 / 4 / 2 to
3 / 5 / 1. R2 (issue 88, with the annualization decision of issue 91) moved
C5, C17, C21 and C24 to `have`; the one remaining gap in section C, C10, waits
for the owner's decision. The declared cross-section (issue 92) moved
section B from 4 / 4 / 5 to 7 / 4 / 2: B1, B5 and B8 to `have`, B6 to
`partial`.

## Work packages

Every gap row names one package. Packages are tracked in issue 86; a package
gets its own issue and `plans/` entry before work starts.

| Package | Content | Tracker |
| --- | --- | --- |
| R1 | Result page, read-side derived statistics, no Judge change | issue 87 |
| R2 | Result page items that need a Judge change or an exporter | issue 88 |
| P | Analysis parameters: preprocessing, neutralisation, named universes, tradability filters | issue 86 |
| L | Factor library and factor object | issue 86 |
| I | AI iteration surfaces | issue 86, host part issue 23 |
| S | Factor to strategy and tuning | issue 86 |
| D | Waits for an owner decision | issue 86 |

## A Factor library and factor object

| Row | Reference capability | Status | AutoQuant today | Package |
| --- | --- | --- | --- | --- |
| A1 | Factor library list | have | `studio-app/src/library/FactorLibrary.tsx:90`; one factor is one Project | |
| A2 | Tabs by market | have | Asset-class tabs with counts (`studio-app/src/library/FactorLibrary.tsx:140`), read from the bound research request that Core's library projection publishes; a prediction population with any member that declares no class shows as Undeclared (`studio-app/src/library/factorFacets.ts:59`) | |
| A3 | Search | have | Matches name, Project id, question, expression, description, request title and hypotheses, declared and prediction assets, asset class and the latest Run's dataset id (`studio-app/src/library/factorFacets.ts:88`); research references match their own fields (`studio-app/src/library/FactorResearch.tsx:22`) | |
| A4 | Sort | have | Library sort controls | |
| A5 | Card with mini curve | have | Cards draw the mini curve, a bar-frequency tag and Core's validation long-short mean per bar (`studio-app/src/library/FactorLibrary.tsx:46`); list rows draw the same curve | |
| A6 | Card and table views | have | Both views exist | |
| A7 | Screen factors on one basis | partial | `aq run compare` takes 2 to 4 Runs under one evaluation authority; Run history marks each Run's published protocol differences from the first pick before Core answers (`studio-app/src/library/runBasis.ts:41`); no library-wide recompute | L |
| A8 | Factor centre with add-to-pool | missing | Read-only `references.json`, none shipped, no add action | L |
| A9 | Formula mode | partial | `studio-app/src/pages/ideaEditor.ts:6` wraps a pandas expression; a help popover lists the names and columns it may use (`studio-app/src/pages/ExpressionHelp.tsx:6`); no operator language | L |
| A10 | Python mode | have | `aq candidate save`; `studio-app/src/pages/IdeaWorkbench.tsx:214` | |
| A11 | Code editor | have | A textarea with a line-number gutter and Python highlighting drawn under its text (`studio-app/src/components/CodeField.tsx:24`), in the idea workbench and the factor editor; editing needs `--allow-actions` | |
| A12 | Validation badge | have | `aq session check` behind a badge that tells passed, failed, did not finish and unreadable apart (`studio-app/src/pages/CheckBadge.tsx:58`); a verdict is shown only when a re-read sha256 proves the checked file is the text in the field (`studio-app/src/pages/candidateCheck.ts:49`) | |
| A13 | Named versions | have | V1, V2 … numbered per Study in evaluation order, each with its KEEP / REVERT / CRASH decision (`studio-app/src/pages/factorVersionsData.ts:36`); display labels only, Core stores no version name | |
| A14 | Roll back to a version | partial | Automatic restore to the leader only (`autoquant/sessions.py:2697`); the Versions tab is read-only and offers no restore to a chosen version (`studio-app/src/pages/FactorVersions.tsx:177`) | L |
| A15 | Compare versions | have | Line diff of each changed file against the leader the version was judged against (a file over the size limit or not UTF-8 is withheld with its reason), from `GET /api/v1/experiment-sources` (`autoquant/studio_versions.py:90`, `studio-app/src/pages/VersionDiff.tsx:23`); line-ending changes are marked | |
| A16 | Run history | partial | Lane tabs with counts, an asset-class filter and a Dataset column with the base interval (`studio-app/src/library/RunHistory.tsx:81`, `studio-app/src/library/RunFilters.tsx:29`), and a per-factor Analysis history tab (`studio-app/src/pages/FactorAnalysisHistory.tsx:12`); rows draw no thumbnail curve | L |
| A17 | Run selector | have | `studio-app/src/pages/Factor.tsx:240` | |

## B Analysis parameters and data

| Row | Reference capability | Status | AutoQuant today | Package |
| --- | --- | --- | --- | --- |
| B1 | Analysis window | have | `aq project intake --start/--end` cuts the snapshot to the window; the Studio creation form sets it and shows requested and effective dates | [#92](https://github.com/2233admin/Auto-Quant-V3/issues/92) |
| B2 | Forward horizon | have | Study horizons with one primary horizon | |
| B3 | Group count 3, 5 or 10 | have | `studio-app/src/pages/QuantileSelect.tsx:8` | |
| B4 | Direction switch | missing | Advise not building: the sign is part of the claim, and flipping it after a result is another trial | D |
| B5 | Named universe such as an index membership | have | Dated membership from a caller table, frozen in the Study (`judge.cross_section.universe`); no constituents fetch route | [#92](https://github.com/2233admin/Auto-Quant-V3/issues/92) |
| B6 | Winsorise and z-score | partial | Per-bar percentile winsorising at 1%, 2.5% or 5% per side is declared and frozen; no z-score key, because standardising does not change ranks or groups | [#92](https://github.com/2233admin/Auto-Quant-V3/issues/92); z-score: D |
| B7 | Neutralisation | partial | Within-group demeaning on caller labels is declared and frozen; style or size neutralisation needs point-in-time exposures | [#92](https://github.com/2233admin/Auto-Quant-V3/issues/92); size and style: D |
| B8 | Untradable and special-treatment filters | have | Declared exclusions from a caller table: suspended, special treatment, limit-locked, newly listed, plus one-price bars; counts per rule on the result page | [#92](https://github.com/2233admin/Auto-Quant-V3/issues/92) |
| B9 | Run analysis from the interface | have | `studio-app/src/actions/RunAnalysisButton.tsx:14`; needs `--allow-actions` | |
| B10 | Stage progress | have | Studio shows measured evaluation stages for candidate Runs and fresh Session baselines. A reused baseline has no new stages. | [#92](https://github.com/2233admin/Auto-Quant-V3/issues/92) |
| B11 | Parameters echoed with the result | have | Protocol block in the diagnostics payload | |
| B12 | A-share data | partial | Acquisition skills for several public sources; no index constituents | [[plans/declared-factor-cross-section]] ([#92](https://github.com/2233admin/Auto-Quant-V3/issues/92)); caller tables, no fetch route |
| B13 | Futures | missing | No futures calendar or contract roll | Outside [[plans/declared-factor-cross-section]] ([#92](https://github.com/2233admin/Auto-Quant-V3/issues/92)) |

## C Result page

| Row | Reference capability | Status | AutoQuant today | Package |
| --- | --- | --- | --- | --- |
| C1 | Cumulative return by group | have | Every declared group's index in the tear sheet (`autoquant/factor_tearsheet.py:163`, `studio-app/src/pages/FactorTearSheet.tsx:73`). The hero chart draws the 5 or 10 groups a Study declares from the tear-sheet path (`studio-app/src/pages/GroupReturn.tsx:245`, `studio-app/src/pages/TearGroupHero.tsx:17`); a three-group Study keeps the tertile curve | |
| C2 | Long-short curve | have | Gross and cost-adjusted index in the tear sheet | |
| C3 | Excess over the universe mean | have | `relativeCumulative` per path row and an `excess` block per group (mean, tracking error, information ratio, HAC t, hit rate, drawdown of the relative index) from `autoquant/factor_derived.py:313`; drawn as the relative-index figure (`studio-app/src/pages/FactorTearSheet.tsx:74`) and the excess columns of the statistics table (`studio-app/src/pages/TearGroupStats.tsx:45`) | |
| C4 | Factor return | have | Spread total return, validation split, gross | |
| C5 | Long-short summary | have | Gross and net spread: total return, maximum drawdown, per-bar mean, volatility and Sharpe, HAC t, hit rate and monthly hit rate. Annualized return, volatility and Sharpe are published when the Study declares bars per year (`judge.periods_per_year`; `autoquant/factor_derived.py:309`, `autoquant/factor_explorer.py:3790`) and shown beside the per-bar figures (`studio-app/src/pages/GroupReturn.tsx:191`, `studio-app/src/pages/TearGroupStats.tsx:24`); per bar only otherwise. No risk-free rate is subtracted | |
| C6 | Pearson IC mean | have | Diagnostics summary | |
| C7 | Rank IC mean | have | Diagnostics summary | |
| C8 | IC standard deviation | have | Rank and Pearson, per split, in `icDistribution` | |
| C9 | IC information ratio | have | Diagnostics summary | |
| C10 | Breadth information ratio | missing | Advise not building: it needs a count of independent bets, which a panel cannot estimate honestly. The reference product's "IR" definition is unverified: its page does not define it, and the open-source code computes mean IC times the square root of the name count ([[docs/design/panda-quantflow-logic-notes]] section 1.5) | D |
| C11 | Share of bars with IC beyond 0.02 either side | have | `shareAbove` and `shareBelow` in `icDistribution` | |
| C12 | t statistic and p value | have | Newey-West inference from the Judge | |
| C13 | Monotonicity | have | Signed rank correlation over every declared group in `tearSheet.splits.*.derived` | |
| C14 | Statistics table by group | have | `derived.groups`, `derived.universe` and `derived.spread` | |
| C15 | IC time series | have | `icPath`, rank IC | |
| C16 | IC histogram | have | 20 bins symmetric about zero in `icDistribution` | |
| C17 | Decay | have | Rank IC decay across horizons and across signal delay 0 to H, each with its bar count, per split, plus a signal half-life with a block-bootstrap interval, decay shape and half-IC window (`autoquant/factor_tearsheet.py`, `autoquant/factor_half_life.py`; `studio-app/src/pages/FactorTearSheet.tsx`, `TearDelayHalfLife.tsx`) | Half-life is beyond Panda's decay chart (#117) |
| C18 | IC autocorrelation | have | Lags 1 to 5 in `icDistribution`. The tear sheet's rank autocorrelation is a different quantity and stays | |
| C19 | Turnover | have | Mean rank turnover tile; mean turnover per group in the statistics table | |
| C20 | Short-sample warning | have | Judge and read-side blocks both flag fewer than 20 bars | |
| C21 | Latest cross-section, top names | have | Factor value, rank and group of every name on the last bar with a factor, at most 256 listed with the ranked count (`autoquant/factor_tearsheet.py:187`); Studio lists both ends and states the counts (`studio-app/src/pages/TearCrossSection.tsx:34`) | |
| C22 | Coverage | have | Per-asset coverage table | |
| C23 | Metric help | have | `studio-app/src/components/MetricInfo.tsx` | |
| C24 | Export as a document | have | JSON, and a print view saved as PDF from the browser's print dialog, headed with the Run, Study and hashes (`studio-app/src/components/PrintAction.tsx:10`, `studio-app/src/pages/Factor.tsx:340`, `studio-app/src/print.css:7`) | |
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
| D7 | Before and after table | have | `studio-app/src/library/Tuning.tsx:165` | |
| D8 | Honest failure and restore | partial | Core restores the leader; the interface does not explain a failed attempt | I |
| D9 | Automatic or approve-each mode | partial | Decided by how the agent command is launched, not in Studio | I |
| D10 | Model picker | missing | The host owns model choice | I |
| D11 | Suggested next step | have | `aq orient`; `studio-app/src/pages/project/NextMoveAction.tsx` | |

## E Factor to strategy and tuning

| Row | Reference capability | Status | AutoQuant today | Package |
| --- | --- | --- | --- | --- |
| E1 | Constraint form | partial | `studio-app/src/actions/ConvertStrategyDialog.tsx:65` offers every mandate field Core accepts, per-asset caps and fixed benchmark weights included; no top-N, weighting scheme, minimum hold or stops | S |
| E2 | Quality gate before conversion | have | Conversion requires a tested factor | |
| E3 | Backtest page | have | `studio-app/src/pages/portfolio/Portfolio.tsx:346` | |
| E4 | User-declared tuning grid | missing | No grid declaration | S |
| E5 | Status matrix | partial | Attempt matrix, one cell per attempt in evaluation order with its decision and objective value, plus a run chart of the objective (`studio-app/src/library/TuningMatrix.tsx:91`); not a parameter grid | S |
| E6 | Overlaid equity curves | partial | The tuning page overlays the published curves of two to four picked attempts from `/api/v1/run-compare` (`studio-app/src/library/TuningCurves.tsx:25`); Factor lane only; other lanes publish no per-attempt curve | S |
| E7 | Sortable result table | have | Tuning table | |
| E8 | Apply the best parameters | partial | Advise not building a one-click apply: it bypasses trial counting | D |
| E9 | Multi-factor combination | partial | Factor components and conversion by reference; no combination builder | S |
