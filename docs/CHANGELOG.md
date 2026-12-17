# AutoQuant V3 release history

Status: concise chronological index.

Related: [[docs/STATUS]], [[docs/design/versioning-and-release]], [[PLANS]],
and [[README]].

## Purpose

This file is the append-only human index of published AutoQuant releases.
Each entry states the bounded product outcome and routes to the completed plan
that owns exact field-trial, test, build, hash, commit, and tag evidence.

It is deliberately not a second current-status page or release checklist:

- [[docs/STATUS]] describes only what the current checkout can honestly do;
- [[docs/design/versioning-and-release]] defines version and publication rules;
- the linked completed plan owns exact proof for that release;
- Git tags remain the immutable version authority.

## 3.x series

V3 uses its own `3.x` line so its tags never collide with upstream AutoQuant V2
`0.9.x` tags. Its Git history contains upstream through `v0.9.34`.

Unreleased: `pnpm --dir studio-app gallery` opens every Studio route and every secondary surface (menus, filter panels, column choosers, dialogs, drawers, popovers, the palette) at the desktop review widths against its own `aq studio serve --allow-actions` and writes one HTML page of full-page and surface screenshots; openers carry `data-surface`, and surfaces never reached, still loading or refused are listed. See [[docs/STUDIO]].

Unreleased: Studio serves recorded OHLCV with server-side buckets and conditional GETs. `strategy.fork` seeds a new desk from a verified Portfolio Session leader and records both trial ancestries without spending a trial. See [[docs/STUDIO]].

Unreleased: a new observed-only (V5/V6) intake whose prediction asset is not
the first non-context request asset now counts eligible observations on that
asset's own clock and records `availability.predictionAsset`; its dataset and
Study identity differ from what earlier versions produced for the same inputs,
and earlier versions cannot read it. Existing Projects verify under their
original rule.
Unreleased: Studio supports UTC base-close Factor windows, failed-baseline draft repair, 20-group tear sheets, declared dataset markets, Run-bound validation turnover, mandate questions and identifier-only OpenAlice links. See [[docs/STUDIO]].

Unreleased: Studio binds V1–V6 Factor packages and reports which parameters can change. Strategy rows expose declared markets and validation trade counts; the Run sources endpoint serves frozen candidate code. See [[docs/STUDIO]].

Unreleased: compact Factor figures use the Run's declared gross spread. The
library identifies the Session leader and a different latest attempt. New
fixed Factor intakes freeze a verified annualization basis; historical Runs
retain their original authority. See [[plans/run-bound-compact-factor]].

Unreleased: Studio labels recorded market-data checks, detects changed file
sizes and offers a fresh byte check for one Project. History and trial rows
distinguish invalid evidence from missing figures, and Project snapshots name
withheld Factor audits. See [[docs/STUDIO]].

Unreleased: the hourly Factor Judge reconciles each materialized interval
without repeated normalization and batches its cross-sectional evidence.
New intakes fix bounded panel-size deadlines before evaluation; existing
Projects keep their Judge sources and declared limits. [[plans/wide-hourly-factor-judge]]
records the migration and baseline evidence.

Unreleased: continuous and XNYS OHLCV reconciliation no longer constructs a
pandas frame per feature bar. Completed bars and materialized hashes keep
their original contract. [[plans/interval-aggregation-speed]] records the
full-history timing and exact-output checks.

Unreleased: daily Factor Lab intake can bind a caller's suspension table before
evaluation. The declared Run records how many names the Judge removed and how
many scores had a forward outcome on each bar. [[plans/declared-factor-cross-section]]
records the 256-asset CLI and reader proof.
Studio now shows the accepted declaration at dataset confirmation and the
frozen analysis parameters before the first Factor Run.

Unreleased: Studio shares verified Run reads across the Factor page's Run,
candidate and idea requests. The [latency measurements](../plans/studio-factor-page-latency.md)
include switching to a historical Run that the server had not parsed at startup.
Run and dataset snapshot cache hits now check each file's own change time and
identity, including on Windows when a modification preserves size and write time.

Unreleased: Studio reuses verified Factor diagnostics and directional peer
comparisons after writes. A Project read can finish while the Workspace is
building a different Project. See [[plans/studio-snapshot-reuse]].

Unreleased: Studio keeps the Workspace visible when display metadata is corrupt,
checks a Factor variant's target family before intake, and resumes a matching
intake after a refused baseline. Historical Factor curves load on the requested
Run page; one unreadable trial figure no longer hides the Session table.
See [[plans/studio-factor-review]].

Unreleased: Studio routes strategies from recorded dataset identities instead
of reopening market bars on a Project or Workspace read. History exposes
Portfolio development curves and validation Sharpe; archived Projects have a
named listing. A Factor variant can establish its target before a required
family declaration without spending a trial. See [[plans/studio-backend-followups]].

| Release | Bounded outcome | Exact evidence |
| --- | --- | --- |
| `v3.0.0` | First V3 release since upstream `v0.9.31`: rebuilt Studio frontend in visual direction H (Ideas home, Factor/Strategy libraries, workbench panes, Chinese default with English), governed local Assistant, staged data intake with quality reports, Run history and same-authority Run compare, Strategy workbench, Factor redundancy diagnostics, full frozen Factor tear sheet, Factor-to-Strategy conversion by reference, the OpenAlice `HARNESS_*` host contract merged from upstream `v0.9.34`, the Windows researcher launch fix, and a recorded known-failure test baseline. | [[plans/product-maturity-roadmap]], [[plans/studio-assistant]], [[plans/factor-to-portfolio-conversion]], [[docs/design/openalice-hosting]] |

## 0.9 series

| Release | Bounded outcome | Exact evidence |
| --- | --- | --- |
| `v0.9.34` | Made the checked-in Studio capability executable from an independently prepared source Workspace and restricted managed binds to supported loopback authority. | [[plans/prepared-source-workspace-harness-command]] |
| `v0.9.33` | Made the Studio capability vendor-neutral, manifest-exact, origin-neutral, and restrictively embeddable only under explicit Harness supervision. | [[plans/generic-harness-web-surface]] |
| `v0.9.32` | Added standard Harness discovery and strict host-assigned fixed-port launch for the existing Studio while preserving standalone behavior. | [[plans/openalice-harness-studio-capability]] |
| `v0.9.31` | Made temporal Factor applicability, material train/validation tension, and exact evidence-bound Report drafting explicit to coding Agents. | [[plans/factor-evidence-report-handoff]] |
| `v0.9.30` | Separated caller-owned Factor evaluation population from Portfolio construction authority, including standalone risk Factors with no fictional Mandate. | [[plans/caller-owned-factor-population]] |
| `v0.9.29` | Made README a bounded product entrance and routed complete operation and release work to explicit Agent-loadable authority. | [[plans/concise-documentation-front-door]] |
| `v0.9.28` | Bound Factor evaluation to the caller's explicit forward-return or forward-realized-volatility outcome without granting risk forecasts Portfolio or RL authority. | [[plans/caller-owned-factor-outcomes]] |
| `v0.9.27` | Guarded a fresh editable Study's first canonical candidate before its complete baseline and retained explicit no-authority provenance. | [[plans/first-baseline-candidate-preflight]] |
| `v0.9.26` | Added byte-preserving, source-addressed composition of compatible close-time-aware V5 packages into one strict multi-provider V6 Factor surface. | [[plans/multi-source-observed-factor-packaging]] |
| `v0.9.25` | Added public, audited conversion from strict date-only daily packages and explicit exchange-calendar authority to close-time-aware V5 evidence. | [[plans/calendar-derived-daily-close-time-packaging]] |
| `v0.9.24` | Preserved exact daily close-time availability for causal cross-market Factor research. | [[plans/close-time-aware-cross-market-daily-factor]] |
| `v0.9.23` | Preserved trustworthy build provenance and one complete installed-runtime identity. | [[plans/distribution-build-provenance]] |
| `v0.9.22` | Made current failed Runs explicit, resumable research evidence with truthful scientific-limit handling. | [[plans/failed-run-research-handoff]] |
| `v0.9.21` | Turned unavailable temporal objectives into precise research diagnostics instead of runtime conversion failures. | [[plans/truthful-unevaluable-factor-diagnostics]] |
| `v0.9.20` | Added a truthful bounded U.S. equity/ETF hourly acquisition route and provider-gap outcome. | [[plans/truthful-us-equity-intraday-acquisition]] |
| `v0.9.19` | Added atomic Study-owned external dataset intake inside an existing Project. | [[plans/atomic-study-owned-dataset-intake]] |
| `v0.9.18` | Proved one related post-drawdown continuation Study over retained prior evidence and new data. | [[plans/post-drawdown-recovery-continuation-field-trial]] |
| `v0.9.17` | Added immutable Review-driven correction without rewriting prior evidence. | [[plans/immutable-research-correction-field-trial]] |
| `v0.9.16` | Added independent immutable research Reviews over completed Reports. | [[plans/independent-research-review-handoff]] |
| `v0.9.15` | Added fixed historical path stress for externally reported books. | [[plans/reported-book-path-stress-field-trial]] |
| `v0.9.14` | Proved clarification-first delegation before data acquisition or quantitative work. | [[plans/clarification-first-delegation-field-trial]] |
| `v0.9.13` | Proved Korean delayed-gap research across distinct provider semantics and failures. | [[plans/korea-delayed-gap-event-field-trial]] |
| `v0.9.12` | Proved Japanese Factor-to-Portfolio research from zero staged data and retained provider defects. | [[plans/japan-trend-efficiency-research-field-trial]] |
| `v0.9.11` | Added immutable strictly later frozen-holdout Assessments over completed research. | [[plans/frozen-holdout-research-handoff]] |
| `v0.9.10` | Proved comparable same-Project research against a newer task-specific data vintage. | [[plans/same-project-data-vintage-refresh-field-trial]] |
| `v0.9.9` | Proved authority-gated official-TWSE research stops honestly when required evidence is unavailable. | [[plans/authority-gated-twse-factor-field-trial]] |
| `v0.9.8` | Added related fixed Book Risk follow-ups inside one persistent Project. | [[plans/same-project-book-risk-follow-up-field-trial]] |
| `v0.9.7` | Proved a long-lived Workspace can retain one market's Project while adding another market's sibling Project. | [[plans/long-lived-cross-market-workspace-field-trial]] |
| `v0.9.6` | Proved demand-led acquisition from a caller question and zero staged OHLCV. | [[plans/demand-led-market-data-field-trial]] |
| `v0.9.5` | Made Project-route choice and immutable Run-bound reporting Agent-discoverable. | [[plans/agent-route-and-run-bound-reports]] |
| `v0.9.4` | Aligned relative-value intent with actual capped complementary portfolio construction. | [[plans/relative-value-monetization-intent-parity]] |
| `v0.9.3` | Added target-translation robustness and causal loss attribution across fixed history windows. | [[plans/target-translation-robustness-and-loss-attribution]] |
| `v0.9.2` | Carried every supported Factor prediction mode into one causal target-weight contract. | [[plans/prediction-mode-target-weight-translation]] |
| `v0.9.1` | Added complete declared-component diagnostics for temporal and relative-value Factors. | [[plans/temporal-factor-component-diagnostics]] |
| `v0.9.0` | Established the standalone Agent-native desk through six materially different real-delegation trials. | [[plans/openalice-real-delegation-field-trials]] |

## Earlier releases

The `0.8.x` line established the repository-root Workspace, Project templates,
strict intake, Factor/Portfolio/RL and fixed-study lanes, immutable evidence,
Studio, Agent orientation, and the first market-data Skill bundle. Its exact
release proof remains in the corresponding completed entries in [[PLANS]] and
the immutable `v0.8.x` Git tags. Historical test counts and transcripts are
not copied into this active documentation surface.
