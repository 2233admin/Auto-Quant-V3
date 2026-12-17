# AutoQuant V3 work plans

This file is the repository-level index of planned and completed engineering
work. Detailed plans live in `plans/`; long-lived system intent and current
invariants live in `docs/design/`.

## Status model

- `proposed`: the outcome is understood, but work has not started.
- `active`: implementation is in progress and this plan is the current
  coordination record.
- `paused`: work is intentionally stopped and the reason is recorded in the
  plan.
- `completed`: every acceptance item is satisfied and verification evidence is
  recorded.
- `superseded`: the plan will not be completed because another linked plan
  replaced it.

## Active plans

| Plan | Outcome | Updated |
| --- | --- | --- |
| [[plans/studio-snapshot-reuse]] | Reuse verified Run computations and isolate Studio snapshot rebuilds after writes. | 2026-12-08 |
| [[plans/declared-factor-cross-section]] | Freeze a daily Factor Study's window and cross-section before evaluation; reconcile the result to the actual pairs and report measured progress. | 2026-12-07 |
| [[plans/factor-result-r2]] | Show signal-delay decay, the latest cross-section, the declared-group hero, group excess and a print view, with annualized figures only when the Study declares bars per year. | 2026-12-07 |
| [[plans/factor-research-pages]] | Find a factor by market, name, asset or dataset, edit it with an honest check state, read its versions as code diffs, pick Runs on one basis, read tuning as an attempt matrix with overlaid curves, and set every mandate field Core accepts. | 2026-12-07 |
| [[plans/factor-result-derived-statistics]] | Draw the group statistics table, universe-relative index and IC distribution on existing Factor Runs from published evidence, without a Judge change. | 2026-12-07 |
| [[plans/multi-run-compare]] | Compare two to four Runs under one evaluation authority with display-only per-row marks and the desk trial count. | 2026-11-30 |
| [[plans/lorentzian-knn-temporal-factor]] | Add a causal Lorentzian-distance KNN direction factor with declared components that passes the unchanged Factor Judge. | 2026-11-30 |
| [[plans/crypto-exchange-ohlcv-routes]] | Acquire BTC/ETH spot OHLCV at 15m-1d from two independent exchange routes through one crypto market reference. | 2026-11-30 |
| [[plans/studio-price-signal-chart]] | Show Run candlesticks with factor regimes, component overlays, trade markers and equity, comparable under same authority. | 2026-11-30 |
| [[plans/similar-pattern-analogs]] | Find causal historical analogs of a selected bar window, show what followed, and test an analog-forecast factor. | 2026-11-30 |
| [[plans/strategy-report]] | Publish one reconciled strategy report per Portfolio Run for Studio readers and campaign feedback. | 2026-11-30 |
| [[plans/feature-space-point-cloud]] | Draw a Run's real feature vectors as a three.js shader point cloud with Core-exact neighbour highlights. | 2026-11-30 |
| [[plans/wavetrend-3d-factor]] | Port MPL-2.0 WaveTrend 3D as a causal Factor Lab candidate with exact Pine-semantics parity. | 2026-11-30 |
| [[plans/tradingview-csv-intake]] | Convert TradingView chart-export CSVs into strict V3 24/7 packages with disclosed drops and atomic refusals. | 2026-11-30 |
| [[plans/bar-replay]] | Replay a Run's frozen evidence bar by bar on the price chart, never showing data past the cursor. | 2026-11-30 |
| [[plans/panda-style-chat-intake]] | Open Studio into a chat workspace with task-grouped templates, six intake fields, read-only-safe send, and result summaries that link to full evidence. | 2026-11-23 |
| [[plans/shinka-panda-intake]] | A template plus only the meaning-changing questions turn a rough quant idea into a Shinka experiment whose plan is frozen before the first trial. | 2026-11-23 |
| [[plans/local-research-presets]] | Extract quoted candidates and run local-model preset selection through the fixed Session Judge and trial gate. | 2026-11-21 |
| [[plans/shinka-direction-as-project]] | A Shinka research direction lives in a V3 Project, `aq shinka` addresses it by Project, and Studio draws its research pages and the Workspace library natively. | 2026-11-05 |
| [[plans/openalice-core-integrity]] | Desk-wide trial families, a Core trial gate, OpenAlice bars acquisition and a versioned handoff.json so an OpenAlice-hosted desk keeps its integrity rules. | 2026-11-04 |
| [[plans/factor-to-portfolio-conversion]] | Turn a tested standalone Factor Lab into a research desk by reference with a caller-confirmed mandate, same-data proof and continued trial counting, from one confirmed Studio action. | 2026-11-03 |
| [[plans/full-factor-tear-sheet]] | Publish frozen 3/5/10-group Factor diagnostics and a gated bilingual Studio tear sheet without rewriting historical evidence. | 2026-11-03 |
| [[plans/factor-redundancy]] | Diagnose validation overlap and residual IC against comparable Workspace factors without changing verdicts. | 2026-11-03 |
| [[plans/strategy-workbench]] | Open Strategy evidence tabs and offer only Core-supported, confirmed Factor-to-Portfolio routes. | 2026-11-03 |
| [[plans/run-history-compare]] | Browse immutable Runs across the Workspace and compare two only under the same evaluation authority, refusing with the exact differing fields. | 2026-11-03 |
| [[plans/product-maturity-roadmap]] | Close the most visible gaps against mature factor-research products in the agreed seven-step order without weakening any integrity rule. | 2026-11-23 |
| [[plans/studio-assistant]] | Add local Claude/Codex conversations with governed aq writes, safe context and explicit isolation completion gates. | 2026-11-02 |
| [[plans/studio-confirmed-design-foundation]] | Apply confirmed Studio hierarchy, sign conventions, figures and states with automated browser measurements. | 2026-11-01 |
| [[plans/measured-factor-strategy-libraries]] | Measure and implement the Factor/Strategy libraries, navigation and persistent factor editor for supervised acceptance. | 2026-11-01 |
| [[plans/measured-idea-workbench-shell]] | Reproduce measured floating shell and persistent Idea editor/result geometry with existing evidence gates. | 2026-11-01 |
| [[plans/idea-answer-charts]] | Put the existing gated Factor chart and validation metrics beside the idea verdict on desktop. | 2026-11-01 |
| [[plans/idea-first-factor-studio]] | Connect a new Factor idea to a counted analysis and an honest evidence-bound conclusion in Studio. | 2026-11-01 |
| [[plans/shinka-research-methods-and-frontend-merge]] | Merge the Shinka research methods and Studio frontend plus the reference honesty and Monte Carlo methods into AutoQuant for v0.10.0. | 2026-10-31 |
| [[plans/order-native-portfolio-decisions]] | Return evidence-backed target weights together with bounded Order/TPSL realization plans shared by mechanical and RL research. | 2026-08-19 |

## Proposed plans

| Plan | Outcome | Updated |
| --- | --- | --- |
| [[plans/order-native-bar-execution-kernel]] | Build a standalone deterministic bar-by-bar order/TPSL execution kernel with fixture coverage, no lane dependency yet. | 2026-08-19 |
| [[plans/order-native-mechanical-portfolio-integration]] | Replace `simulate_targets`'s implicit close-target execution with kernel-backed order realization in the mechanical Portfolio lane. | 2026-08-19 |
| [[plans/order-native-governed-rl-integration]] | Route governed RL and its baselines through the same fixed execution kernel as the mechanical lane. | 2026-08-19 |
| [[plans/order-native-decision-support-surfaces]] | Add caller-portfolio-context intake and the durable DecisionPlan/Report/Dossier delivery contract, with `tradingAuthority: none`. | 2026-08-19 |
| [[plans/order-native-execution-risk-metrics]] | Add trade/protection and extended portfolio-risk metrics, plus RL evidence extensions, from fill-based evidence. | 2026-08-19 |
| [[plans/order-native-studio-cli-parity-regression]] | Bring Studio/CLI/Report/Dossier to parity, prove standalone and host-delegated scenarios end to end, and close the series. | 2026-08-19 |
| [[plans/tiered-test-feedback]] | Provide sub-minute first feedback while retaining explicit integration and complete scientific release gates. | 2026-08-21 |
| [[plans/model-factor-lab]] | Judge-owned walk-forward XGBoost factor from candidate features, judged like a factor beside ridge and best-feature baselines, usable as a frozen Portfolio dependency. | 2026-12-10 |
| [[plans/learned-market-states]] | Causal walk-forward regimes, rolling PCA and asset clusters that condition diagnostics and feed features, never an objective. | 2026-12-10 |

## Paused plans

None.

## Completed plans

| Plan | Outcome | Updated |
| --- | --- | --- |
| [[plans/recorded-dataset-bars-and-desk-fork]] | Serve recorded bars and fork a desk from its verified Portfolio leader without changing historical evidence. | 2026-12-09 |
| [[plans/studio-function-gaps]] | Bind new Factor windows on timestamped bars, repair failed first candidates, and hand verified evidence identifiers to the host. | 2026-12-08 |
| [[plans/studio-factor-package-parity]] | Bind strict Factor packages in Studio, advertise editable parameters, and expose compact Strategy and frozen candidate evidence. | 2026-12-08 |
<<<<<<< HEAD
| [[plans/run-bound-compact-factor]] | Match compact Factor spreads to the Run's declared partition and identify the Session leader on the library card. | 2026-12-08 |
=======
| [[plans/studio-observation-review-fixes]] | Qualify Studio market-data verification and distinguish withheld, missing and invalid Run evidence in PR #108. | 2026-12-08 |
>>>>>>> origin/feat/studio-backend-followups
| [[plans/studio-backend-followups]] | Serve route discovery without market data, isolate Project reads, and complete Studio history and action contracts. | 2026-12-08 |
| [[plans/wide-hourly-factor-judge]] | Complete the wide hourly Factor Judge with unchanged scientific evidence. | 2026-12-08 |
| [[plans/studio-factor-review]] | Keep invalid presentation state and historical evidence local to their rows, and preflight/recover confirmed Factor variants. | 2026-12-08 |
| [[plans/studio-factor-functions]] | Publish verified Factor curves, values and Session trials, and compose confirmed workbench actions without rewriting research evidence. | 2026-12-08 |
| [[plans/interval-aggregation-speed]] | Reconcile full OHLCV histories within the preflight budget without changing materialized interval bytes. | 2026-12-08 |
| [[plans/studio-factor-page-latency]] | Share verified Run reads across the Factor page without changing its evidence or action gates. | 2026-12-07 |
| [[plans/studio-followup-95]] | Make Studio filters, source checks and evidence labels match their published inputs. | 2026-12-07 |
| [[plans/studio-readonly-gaps]] | Close five Studio gaps against published Core evidence: Factor input coverage, a 3/5/10 quantile choice at intake, a routable Projects page, and server-computed noise frontiers on the Factor and Strategy pages. | 2026-11-23 |
| [[plans/prepared-source-workspace-harness-command]] | Made the checked-in Studio command executable from an independently prepared source Workspace under an ordinary supervisor PATH and enforced supported managed IPv4 loopback authority. | 2026-08-22 |
| [[plans/generic-harness-web-surface]] | Made Studio a vendor-neutral, strictly supervised, origin-neutral, managed-only embeddable Harness Web Surface without weakening standalone security. | 2026-08-22 |
| [[plans/openalice-harness-studio-capability]] | Let OpenAlice discover and launch the existing Studio on one host-assigned fixed loopback port without changing standalone operation. | 2026-08-21 |
| [[plans/order-native-decision-plan-schema]] | Define the breaking DecisionPlan/OrderIntent/evidence schema as a standalone tested module before any kernel or lane integration. | 2026-08-21 |
| [[plans/factor-evidence-report-handoff]] | Made temporal Factor protocol applicability, material train/validation tension, and safe evidence-bound Report drafting explicit to fresh Agents. | 2026-08-02 |
| [[plans/caller-owned-factor-population]] | Separated caller-owned Factor evaluation population from Portfolio position authority across standalone Factor, Portfolio, and governed-RL research. | 2026-08-02 |
| [[plans/concise-documentation-front-door]] | Make README a bounded product entrance and route Agents to one operator guide plus the existing authoritative release documents. | 2026-08-02 |
| [[plans/caller-owned-factor-outcomes]] | Let delegated Factor research bind future return or fixed forward realized volatility without granting risk forecasts Portfolio, RL, or trading meaning. | 2026-08-02 |
| [[plans/first-baseline-candidate-preflight]] | Guarded a fresh editable Study's first caller-relevant candidate before its complete baseline and retained exact no-authority provenance. | 2026-08-02 |
| [[plans/multi-source-observed-factor-packaging]] | Preserved exact per-source provider authority while composing multiple audited V5 packages into one observed Factor dataset. | 2026-08-02 |
| [[plans/calendar-derived-daily-close-time-packaging]] | Turned explicit per-asset exchange-calendar authority and one observed daily package into an audited V5 close-time package through the public Skill. | 2026-08-02 |
| [[plans/close-time-aware-cross-market-daily-factor]] | Admitted exact UTC daily close instants into the observed-only temporal Factor contract and proved causal cross-market lead/lag research without date-based look-ahead. | 2026-08-02 |
| [[plans/distribution-build-provenance]] | Preserved exact Git build provenance in installed distributions and made one complete seven-field runtime identity discoverable before work and immutable in new research evidence. | 2026-08-02 |
| [[plans/failed-run-research-handoff]] | Preserved the latest current failed Run as explicit Agent evidence, distinguished scientific limits from repair-required defects, and made only the former a terminal reportable handoff. | 2026-08-02 |
| [[plans/truthful-unevaluable-factor-diagnostics]] | Made unevaluable temporal Factors fail with exact research diagnostics, preserved Event Study as fixed conditional price-event authority, and proved the boundary with a one-Run fresh coworker trial. | 2026-08-01 |
| [[plans/truthful-us-equity-intraday-acquisition]] | Turned a fixed U.S. equity/ETF hourly request into either one exact XNYS V3 package or one durable no-authority provider-gap result, then proved both paths with fresh installed-wheel coworkers. | 2026-08-01 |
| [[plans/atomic-study-owned-dataset-intake]] | Let a coworker atomically turn one external Research Request and complete OHLCV package into a new fixed Study inside an existing Project without template impersonation or private source inspection. | 2026-08-01 |
| [[plans/post-drawdown-recovery-continuation-field-trial]] | Proved a fresh coworker can extend a corrected long-lived Project with one distinct recovery Study and exact prior-evidence plus new-data provenance. | 2026-08-01 |
| [[plans/immutable-research-correction-field-trial]] | Proved a fresh coworker can consume a strict Review and publish one exact current correction without rewriting prior evidence. | 2026-08-01 |
| [[plans/independent-research-review-handoff]] | Proved a fresh coworker can independently classify completed Project claims by immutable evidence authority and leave a durable portable no-mutation Review. | 2026-08-01 |
| [[plans/reported-book-path-stress-field-trial]] | Proved a fresh coworker can turn one reported book and zero staged data into fixed historical worst-window loss, exact holding attribution, immutable evidence, and a no-trading handoff. | 2026-08-01 |
| [[plans/clarification-first-delegation-field-trial]] | Proved a fresh coworker can stop and clarify an underspecified portfolio request before acquiring data, then resume the same dialogue into one fixed no-trading sizing handoff. | 2026-08-01 |
| [[plans/korea-delayed-gap-event-field-trial]] | Proved a fresh coworker can turn one fixed Korean downside-gap question and zero staged data into truthful multi-route Event evidence while preserving distinct Yahoo split-adjusted, Naver provider-adjusted, and Daum raw semantics. | 2026-08-01 |
| [[plans/japan-trend-efficiency-research-field-trial]] | Proved a fresh coworker can turn one fixed Japanese large-cap trend-efficiency question and zero staged data into truthful Factor, Portfolio, and durable handoff evidence while surviving audited provider defects. | 2026-08-01 |
| [[plans/frozen-holdout-research-handoff]] | Proved a fresh coworker can turn one completed Factor/Portfolio Dossier and a strictly later task-specific dataset into a frozen external-period audit and a durable immutable Assessment of whether each original conclusion still holds. | 2026-08-01 |
| [[plans/same-project-data-vintage-refresh-field-trial]] | Proved one completed Project can answer the same fixed Book Risk question on a newer task-specific data vintage while preserving every old snapshot, Run, and Report. | 2026-08-01 |
| [[plans/authority-gated-twse-factor-field-trial]] | Proved a zero-data coworker obeys a caller-fixed official-TWSE-plus-peer authority gate, preserves exact official failure evidence automatically, and stops without single-source factor authority when the gate fails. | 2026-08-01 |
| [[plans/same-project-book-risk-follow-up-field-trial]] | Proved a related caller-supplied Book Risk scenario question can add one independently fixed Study/Run/Report inside the completed Project without mutating old evidence, multiplying Projects, or inheriting the wrong Report request. | 2026-08-01 |
| [[plans/long-lived-cross-market-workspace-field-trial]] | Proved a long-lived desk can preserve a completed A-share Project byte-for-byte while a fresh coworker adds one isolated U.S. Book Risk sibling from aligned task-local data and answers the caller's exact governing window. | 2026-08-01 |
| [[plans/demand-led-market-data-field-trial]] | Proved a fresh coworker can turn a caller question and zero staged OHLCV into truthful peer-route acquisition, task-local intake, fixed Event evidence, and a bounded handoff without a central inventory. | 2026-08-01 |
| [[plans/agent-route-and-run-bound-reports]] | Let fresh Agents choose the correct Project construction before intake and report immutable delegated Runs without manufacturing empty editable Sessions. | 2026-08-01 |
| [[plans/relative-value-monetization-intent-parity]] | Aligned normalized intent with capped complementary relative-value pair construction, preserved ordinary cross-sectional breadth semantics, and proved honest negative selection plus exact downstream parity with two fresh installed-wheel workers. | 2026-08-01 |
| [[plans/target-translation-robustness-and-loss-attribution]] | Tested temporal target translation across fixed 40/60/120 causal history windows, connected the validation-only stability diagnosis to the existing loss chain, removed the obsolete construction path, and proved `v0.9.3` with a fresh Grok 4.5 assignment. | 2026-07-31 |
| [[plans/prediction-mode-target-weight-translation]] | Carried cross-sectional, single-asset temporal, and two-asset relative-value Factor claims into one causal mechanical target-weight contract without allowing context-only assets to change decision scores, then proved `v0.9.2` with a fresh Grok 4.5 assignment. | 2026-07-31 |
| [[plans/temporal-factor-component-diagnostics]] | Gave single-asset temporal and two-asset relative-value Factor research complete declared-component diagnosis across immutable evidence, Explorer, agenda, and Studio, then proved `v0.9.1` with two fresh Grok 4.5 assignments. | 2026-07-31 |
| [[plans/openalice-real-delegation-field-trials]] | Proved with isolated Grok 4.5 coworkers across six materially different quantitative-support assignments that `0.9.0` is a useful standalone desk, repaired every severe or recurrent framework defect, and passed the complete release-readiness audit without adding host-specific orchestration or an upgrade framework. | 2026-07-31 |
| [[plans/market-data-acquisition-skills]] | Gave fresh coding Agents a versioned 16-Skill bundle for selecting peer market-data sources, retaining provider evidence, packaging truthful OHLCV, and strictly intaking named first-batch equity venues without adding a universal Core downloader. | 2026-07-30 |
| [[plans/agent-employability-validation]] | Proved across five final workers that fresh coding coworkers can turn materially different caller questions into bounded, scientifically truthful handoffs, and froze the minimum non-trading OpenAlice desk-consumption boundary. | 2026-07-30 |
| [[plans/caller-fixed-weight-benchmark-and-rl-preflight-parity]] | Preserved caller fixed-weight benchmark intent through Portfolio/governed-RL mandates, aligned fast RL Check state with runtime, and proved both fixes with a fresh installed-wheel worker. | 2026-07-30 |
| [[plans/optional-post-trial-research-agenda]] | Kept evidence-derived hypotheses visible while making post-trial continuation explicitly optional in the shared Work Brief, CLI, and Studio, proved by a fresh installed-wheel worker. | 2026-07-30 |
| [[plans/truthful-first-factor-session]] | Made the first daily Factor Session expose only real baseline inputs and distinguish test visibility from later post-audit candidate iteration, proved by a zero-retry installed-wheel worker. | 2026-07-30 |
| [[plans/primary-horizon-and-completed-session-handoff]] | Let callers state additional diagnostic horizons without repeating the primary, and make exact completion or promotion a terminal handoff with optional continuation. | 2026-07-30 |
| [[plans/manifest-rooted-staging-intake]] | Let Agents intake caller-staged nested OHLCV directly by treating the package manifest directory as the safe source root, without weakening confinement. | 2026-07-30 |
| [[plans/adopt-existing-workspace-directory]] | Let an Agent explicitly turn a pre-staged real directory into a Workspace without moving caller files or weakening default empty-target safety. | 2026-07-30 |
| [[plans/allocation-construction-fidelity-by-split]] | Made fixed Allocation evidence distinguish relative performance from split-scoped ERC construction fidelity, so Agents can answer validation parity questions without private recomputation. | 2026-07-30 |
| [[plans/mixed-class-aligned-ohlcv-allocation]] | Preserved truthful per-instrument classes in aligned OHLCV intake and let fixed Allocation references use context-only assets without admitting them to the ERC candidate set, proved by two fresh installed-wheel workers. | 2026-07-30 |
| [[plans/multi-project-selection-safety]] | Kept Workspace defaults useful for disclosed read-only navigation while requiring explicit Project identity before Project-local state changes in a multi-Project desk, proved by a fresh installed-wheel Grok retry. | 2026-07-30 |
| [[plans/atomic-frozen-holdout-target-intake]] | Let an Agent atomically create and bind a lane-aware, strictly later holdout target from a current Dossier without weakening ordinary research intake. | 2026-07-30 |
| [[plans/agent-readable-report-evidence-references]] | Made Report evidence-reference paths and kind constraints executable and discoverable, then proved first-attempt publication with a fresh installed-wheel worker. | 2026-07-30 |
| [[plans/book-risk-drawdown-evidence]] | Added immutable static-weight maximum-drawdown evidence to fixed Book Risk, preserved old Runs, and proved the handoff with a fresh installed Grok worker. | 2026-07-30 |
| [[plans/unknown-provider-retrieval-time]] | Let caller-supplied OHLCV preserve an explicitly unknown provider retrieval time without forcing an Agent to invent a packaging timestamp, proved by a fresh fixed Book Risk worker. | 2026-07-30 |
| [[plans/reference-aware-preflight-and-promotion-closure]] | Let bounded Factor preflight exercise fixed context/benchmark assets and make KEEP promotion unambiguously terminal to Coding Agents, proved by a fresh installed-CLI Grok retry. | 2026-07-30 |
| [[plans/post-trial-session-handoff]] | Made completed trial evidence a first-class Session handoff with explicit review choices and durable Experiment/Check traceability, proved by a fresh installed-wheel replay. | 2026-07-29 |
| [[plans/candidate-contract-and-freeze-handoff]] | Made a factor worker see the exact Project panel/component contract before editing, reject illegal metadata in preflight, and obey a verified freeze agenda after a bounded trial. | 2026-07-29 |
| [[plans/fixed-study-completion-handoff]] | Let completed fixed Studies hand off to an Agent-owned answer with their exact Explorer optional and Run identity unambiguous. | 2026-07-29 |
| [[plans/qualification-aware-agent-handoff]] | Let a bounded research worker distinguish Session verdict from scientific qualification and stop cleanly on terminal blocked evidence. | 2026-07-29 |
| [[plans/session-worktree-cli-reentry]] | Made a locked Session worktree a verified read-only orientation entry point without copying datasets or redirecting mutation commands, proved by a fresh installed-wheel Grok retry. | 2026-07-29 |
| [[plans/promotion-first-session-orientation]] | Routed a settled KEEP to one executable guarded-promotion primary action without overriding newer candidate edits or delegated Report gates, and retained its exact passing Check through handoff. | 2026-07-29 |
| [[plans/verified-project-request-orientation]] | Surfaced locally constructed but fixed-dependency-bound Project requests in the Agent Work Brief without weakening delegated or Markdown provenance, proved by a fresh pre-inspection Grok Event retry. | 2026-07-29 |
| [[plans/research-brief-backed-agent-orientation]] | Made the verified Agent Work Brief and Studio follow a local Project's maintained English research question while preserving delegated request authority, proved by a second clean Grok Build retry. | 2026-07-29 |
| [[plans/repository-root-workspace]] | Made the repository clone an immediately operable, Git-backed AutoQuant Workspace with a complete evidence-bearing sample and an explicit local external-Projects override for Workbench development. | 2026-07-29 |
| [[plans/portfolio-native-risk-parity-allocation]] | Answered a fixed equal-risk-contribution strategic allocation request against a same-clock weighted reference without inventing a predictive factor. | 2026-07-29 |
| [[plans/governed-rl-real-panel-runtime]] | Completed the unchanged real nine-asset global ETF governed-RL lane inside its fixed 120-second boundary without reducing scientific or evidence authority; strict evidence rejected adaptive promotion. | 2026-07-29 |
| [[plans/reported-book-cash-entry-sizing]] | Added and field-tested exact cash-funded one-asset entry sizing under a caller-fixed historical volatility ceiling, preserving unchanged holdings and no-Order authority. | 2026-07-29 |
| [[plans/global-etf-calendar-month-allocation]] | Preserved one official XNYS calendar-month diversified ETF request through a clean Factor-to-Portfolio handoff and immutable Dossier, with governed RL retained as a bounded optional lane. | 2026-07-29 |
| [[plans/gold-dollar-hourly-field-trial]] | Added and field-tested observed-only intraday mixed-class Factor research for an hourly gold-futures timing question with dollar context, without inventing contract or execution semantics. | 2026-07-29 |
| [[plans/ohlcv-event-reaction-field-trial]] | Added and field-tested one fixed OHLCV price-event route with strict ledger/reference evidence and no trading authority. | 2026-07-29 |
| [[plans/reported-book-one-leg-risk-sizing]] | Derived the minimum caller-authorized one-leg reduction to satisfy a fixed historical volatility budget and completed a clean Yahoo field trial. | 2026-07-28 |
| [[plans/reported-book-reallocation-scenarios]] | Compared one externally reported book with caller-specified funded reallocations under one fixed historical risk model and completed a clean Yahoo field trial. | 2026-07-28 |
| [[plans/reported-position-book-risk-field-trial]] | Preserved one externally reported book and returned verified crowding and reduction-sensitivity evidence without claiming account or execution authority. | 2026-07-28 |
| [[plans/real-trading-request-field-trials]] | Proved AutoQuant can turn four materially different representative trading questions into bounded, evidence-backed research handoffs while deriving reusable Core improvements from real friction. | 2026-07-28 |
| [[plans/broad-universe-independent-factor-challenge]] | Completed a frozen known-style Factor challenge over a disjoint 72-stock observed-only daily panel and published one immutable negative-evidence Report. | 2026-07-28 |
| [[plans/project-derived-factor-completeness]] | Support explicit novel-versus-known-style Factor claims, timestamp-context components, and Report-bound delegated promotion. | 2026-07-28 |
| [[plans/panel-native-factor-system]] | Gave Agents one causal ordinary-pandas panel factor API plus a Project-derived Workbench-needs feedback line. | 2026-07-27 |
| [[plans/clarified-english-research-briefs]] | Require an Agent-maintained English Markdown research brief and material-ambiguity clarification before quantitative work begins. | 2026-07-27 |
| [[plans/agent-native-workbench-documentation]] | Define AutoQuant as an independent Agent-native quantitative workbench that materializes unchanged as an OpenAlice Workspace desk. | 2026-07-27 |
| [[plans/retire-flat-freqtrade-harness]] | Remove the executable Auto-Quant Classic/Freqtrade compatibility arena and make V2 Projects the only current architecture. | 2026-07-27 |
| [[plans/caller-owned-asset-position-roles]] | Let callers assign long-only, short-only, two-sided, or context-only research duties to individual assets and make Portfolio/RL share them. | 2026-07-27 |
| [[plans/market-clock-decision-anchors]] | Bound caller-owned Portfolio/RL cadence to either the complete dataset or each verified XNYS market session. | 2026-07-27 |
| [[plans/caller-owned-decision-cadence]] | Separated caller-owned Portfolio/RL decision cadence from the locked base K-line cadence while preserving continuous risk compliance. | 2026-07-27 |
| [[plans/caller-owned-benchmark-reference]] | Let delegated research questions choose cash or one named opportunity-cost asset and make Portfolio/RL share and explain that exact benchmark. | 2026-07-27 |
| [[plans/caller-owned-asset-position-caps]] | Let callers assign different maximum research weights to requested assets and make Portfolio/RL share, audit, and explain those exact limits. | 2026-07-27 |
| [[plans/request-bound-research-horizon]] | Made the caller's numerical forward horizon govern Factor selection and remain explicit across Portfolio, RL, Studio, and handoff evidence. | 2026-07-27 |
| [[plans/caller-owned-portfolio-research-policy]] | Let each OpenAlice/local request lock the risk, cost, rebalance, and reference-capital assumptions shared by Portfolio and governed RL. | 2026-07-27 |
| [[plans/configurable-session-interval-inputs]] | Made the base K-line interval explicit and added calendar-verified XNYS intraday/session aggregation shared by Factor, Portfolio, and RL. | 2026-07-27 |
| [[plans/frozen-external-holdout-challenge]] | Bound a completed research Dossier's exact leaders to a strictly later compatible Project and published one frozen external-period challenge. | 2026-07-26 |
| [[plans/evidence-driven-research-agenda]] | Turned verified Factor, Portfolio, and governed-RL diagnoses into bounded validation-only experiment briefs for AI researchers. | 2026-07-26 |
| [[plans/governed-factor-component-evidence]] | Made candidate-declared multi-horizon factor components individually auditable without inferring source semantics or changing Portfolio/RL authority. | 2026-07-26 |
| [[plans/causal-multi-interval-factor-inputs]] | Let one 1h decision clock consume completed 3h/4h/6h/12h/1d factor context through a content-locked causal pandas surface shared by Factor, Portfolio, and RL. | 2026-07-26 |
| [[plans/fast-candidate-preflight]] | Gave research Agents a fixed seconds-scale candidate check before complete Judge evaluation without creating selection evidence. | 2026-07-26 |
| [[plans/ai-first-agent-orientation]] | Gave a new research Agent one verified work brief with the current question, blocker, edit boundary, and exact next action, shared with human Studio review. | 2026-07-25 |
| [[plans/portfolio-diversification-stress]] | Explained whether different positions are independent risk bets or one correlation-crowded trade, and froze that stress through OpenAlice handoff. | 2026-07-25 |
| [[plans/evidence-gated-research-progression]] | Made verified Factor and Portfolio evidence—not mere lane completion—govern downstream Portfolio/RL research admission and early-stop handoff. | 2026-07-25 |
| [[plans/factor-qualification-funnel]] | Proved distinct incremental candidate-factor information before Portfolio and governed-RL research. | 2026-07-25 |
| [[plans/rl-factor-fusion-diagnosis]] | Diagnosed whether candidate-factor opportunity becomes stable post-cost adaptive value versus a mechanical baseline. | 2026-07-25 |
| [[plans/signal-to-portfolio-monetization]] | Explained how normalized signal intent becomes sized, governed, executed, and post-cost portfolio return. | 2026-07-25 |
| [[plans/portfolio-strategy-viability]] | Diagnosed whether a mechanical strategy loses its edge at factor prediction, gross monetization, trading friction, or post-cost robustness. | 2026-07-25 |
| [[plans/portfolio-sizing-anatomy]] | Explained how signal conviction, inverse volatility, caps, water-filling, covariance risk, and execution produce each asset weight. | 2026-07-25 |
| [[plans/report-bound-mechanical-decision-handoff]] | Froze one Portfolio leader Run's verified mechanical decision through lane Report, Project Dossier, and OpenAlice handoff. | 2026-07-25 |
| [[plans/mechanical-decision-ticket]] | Made the current signal threshold, target sizing, risk adjustment, and execution gate inspectable from one verified Portfolio Run. | 2026-07-25 |
| [[plans/governed-rl-factor-opportunity-audit]] | Exposed every governed RL decision's same-pretrade one-step factor opportunities without granting hindsight selection authority. | 2026-07-25 |
| [[plans/portfolio-parameter-neighborhood]] | Made every mechanical Portfolio result disclose its local entry/exit and no-trade parameter stability without opening a hidden optimization channel. | 2026-07-25 |
| [[plans/rl-policy-behavior-rationale]] | Explained governed-RL action persistence and every frozen linear chosen-versus-runner-up Q decision with exact reconciled evidence. | 2026-07-25 |
| [[plans/mechanical-position-lifecycle-evidence]] | Reconstructed every split-bounded executed position episode with holding, contribution, cost, excursion, and signal/execution mismatch evidence. | 2026-07-25 |
| [[plans/executed-book-risk-compliance]] | Made the final post-drift, post-no-trade Portfolio and governed-RL book obey the causal request-bound volatility ceiling. | 2026-07-25 |
| [[plans/ohlcv-liquidity-capacity-envelope]] | Turned exact mechanical trade paths and causal trailing OHLCV dollar volume into a reconciled capital-capacity envelope. | 2026-07-25 |
| [[plans/portfolio-risk-governor]] | Made every request-bound Portfolio and governed-RL sleeve obey one causal covariance-based volatility ceiling with auditable sizing evidence. | 2026-07-25 |
| [[plans/selection-adjusted-research-evidence]] | Quantified Project-wide strategy-search selection risk instead of treating a chosen backtest as one isolated trial. | 2026-07-24 |
| [[plans/request-bound-portfolio-mandates]] | Bound Portfolio and governed-RL positions to one request-derived, content-locked direction and tradable-asset mandate. | 2026-07-24 |
| [[plans/reported-session-completion]] | Let a delegated baseline-retaining lane finish without promotion and leave no false active conflict. | 2026-07-24 |
| [[plans/program-research-dossier]] | Published one immutable Project-level OpenAlice handoff over verified Factor, Portfolio, and optional RL Reports. | 2026-07-24 |
| [[plans/research-cockpit-ui]] | Turned the three-lane Studio first viewport into a truthful Project cockpit with selectable evidence detail. | 2026-07-24 |
| [[plans/governed-factor-to-rl-fusion]] | Bound the current candidate factor into governed RL as a content-locked Study dependency and measured adaptive value beyond the factor itself. | 2026-07-24 |
| [[plans/multi-study-quant-research-desk]] | Created one request-driven Project with coordinated Factor, Portfolio, and governed-RL Studies plus shared CLI/Studio program status. | 2026-07-24 |
| [[plans/rl-policy-evidence-explorer]] | Projected one governed RL Run into verified baseline, fold/seed, training, action, and implementation evidence for Agents and Studio. | 2026-07-24 |
| [[plans/factor-evidence-explorer]] | Projected one verified Factor Run into a bounded professional tear sheet for Agents and Studio. | 2026-07-24 |
| [[plans/session-decision-matrix]] | Compared one verified Session across professional factor, portfolio, implementation, robustness, mechanical-policy, and RL evidence. | 2026-07-24 |
| [[plans/portfolio-decision-explorer]] | Projected verified portfolio accounting, positions, mechanical signal state, and attribution into a bounded human/Agent decision surface. | 2026-07-24 |
| [[plans/request-driven-market-data-intake]] | Turned a real request and caller-supplied OHLCV snapshot into a content-locked research Project. | 2026-07-24 |
| [[plans/mechanical-signal-policy-and-attribution]] | Made signal-state triggers, target sizing, and portfolio contribution attribution explicit. | 2026-07-24 |
| [[plans/professional-factor-diagnostics]] | Added purge-aware rank/Pearson IC, decay, significance, quantiles, style overlap, stability, and exact daily evidence. | 2026-07-24 |
| [[plans/research-selection-integrity]] | Made reference promotion validation-only and disclosed trial/test reuse across Session, Report, and Studio. | 2026-07-24 |
| [[plans/rl-factor-policy-lab]] | Added a governed causal state encoder and fixed factor-mixture Q-policy with folds, seeds, portfolio rewards, simple baselines, and exact model evidence. | 2026-07-24 |
| [[plans/portfolio-construction-lab]] | Added a fixed causal factor-to-target-weight Judge with drift, costs, professional evidence layers, stresses, artifacts, and a complete reference Project. | 2026-07-24 |
| [[plans/openalice-research-handoff]] | Turned an external research request into one Study-bound Session brief and a verified decision-support report that OpenAlice can publish. | 2026-07-24 |
| [[plans/content-locked-ohlcv-factor-lab]] | Gave Agents a self-contained, content-locked OHLCV reference Project for bounded factor research through the complete V2 evidence loop. | 2026-07-24 |
| [[plans/live-research-studio-foundation]] | Give humans one local read-only Workspace observatory for verified research evidence and explicitly mutable in-progress Campaign state. | 2026-07-24 |
| [[plans/bounded-external-researcher-driver]] | Let a replaceable external coding Agent autonomously drive a bounded Session while preserving strict proposal, evidence, verdict, and stopping authority. | 2026-07-24 |
| [[plans/governed-research-session-loop]] | Gave Agents a resumable edit/evaluate loop with locked Study authority, immutable KEEP/REVERT/CRASH evidence, and guarded promotion. | 2026-07-24 |
| [[plans/study-run-evidence-foundation]] | Made one locked quantitative Study executable through a bounded Python Judge that publishes complete immutable RunResult evidence for later Agent experiments and Studio inspection. | 2026-07-24 |
| [[plans/workspace-project-cli-foundation]] | Gave humans and Agents one strict multi-project Workspace boundary and a versioned machine-discoverable CLI before research execution moves into Projects. | 2026-07-24 |
| [[plans/planning-and-documentation-foundation]] | Established the live planning, durable design-documentation, and executable link-validation rules needed for long-running Agent development. | 2026-07-24 |

## Superseded plans

| Plan | Replacement | Updated |
| --- | --- | --- |
| [[plans/daily-factor-baseline-surface]] | [[plans/truthful-first-factor-session]] | 2026-07-30 |
| [[plans/test-visibility-integrity-state]] | [[plans/truthful-first-factor-session]] | 2026-07-30 |

## Working rules

1. Create a plan for work that crosses packages or public surfaces, changes a
   domain model, contains meaningful unknowns, or needs more than one
   implementation step. Small, local fixes do not need ceremonial plans.
2. Copy [[plans/_template]], give the file a stable kebab-case name, and add it
   to the matching status section here before implementation begins.
3. Keep the plan current while working. Record newly discovered constraints and
   decisions when they affect the route, and update checkboxes as evidence is
   produced rather than reconstructing progress at the end.
4. A plan coordinates a change; it does not own lasting system truth. When work
   changes an invariant or public contract, update the relevant `docs/design/`
   document in the same change.
5. Mark a plan `completed` only after every acceptance item is satisfied and
   its verification section contains the commands, tests, or manual checks that
   prove it. Move its index entry here but keep the plan file as a concise
   execution record.
6. Mark a plan `superseded` only when it links to the replacement plan and
   explains why the original outcome is no longer being pursued.
7. Use ISO dates (`YYYY-MM-DD`) and repository-root-relative double-links so
   `uv run python scripts/check_doc_links.py` can verify every reference.

The planning workflow itself is part of
[[docs/design/documentation-system]].
