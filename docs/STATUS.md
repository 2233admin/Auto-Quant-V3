# AutoQuant current status

Status: `3.0.0` is the current AutoQuant V3 release candidate. The release tag
`v3.0.0` does not exist until the owner publishes it; the lightweight tag
`v3.0.0-1617ae7` only marks commit `1617ae7` as a host pin target. V3 uses its
own `3.x` line; its history contains upstream AutoQuant V2 through `v0.9.34`.
OpenAlice `master` pins upstream V2 `v0.9.34`; its unmerged `autoquant-v3-pin`
branch selects `v3.0.0-1617ae7`.

Updated: 2026-12-07.

Related: [[README]], [[docs/CHANGELOG]], [[docs/ARCHITECTURE]],
[[docs/design/agent-native-quant-workbench]],
[[docs/trading-request-field-trials]],
[[docs/agent-employability-validation]], and [[PLANS]].

This document describes only the current checkout's tested capability and
honest boundary. Concise release history lives in [[docs/CHANGELOG]]; exact
historical proof remains in completed plans and immutable Git tags.

## Current milestone

`3.0.0` versions V3 on its own line. Since upstream `v0.9.31` V3 added the
rebuilt Studio frontend (visual direction H; Ideas home, Factor and Strategy
libraries, resizable workbench panes, Simplified Chinese default with English),
a governed local Assistant, staged data intake with quality reports, Run
history with same-authority Run compare, the Strategy workbench, Factor
redundancy diagnostics, a full frozen Factor tear sheet, Factor-to-Strategy
conversion by reference, `aq capabilities --summary`, the Windows researcher
launch fix, and a known-failure test baseline (`tests/known_failures.json`,
checked by `scripts/check_known_failures.py`; the list is empty since
2026-11-23).

Since `3.0.0` (on main, unreleased) V3 added:

- the ported Shinka research layer (`aq shinka`): a research direction bound
  to a Project, hypothesis notebook, frozen evaluator, skeptic with DSR and
  CSCV PBO, a one-shot sealed lockbox, rule-based verdicts and a Workspace
  research library, with Studio research, evolution and library pages;
- `aq shinka intake templates|questions|apply`: Panda-style templates and
  meaning-changing questions that end in a frozen experiment plan (#31);
- local RD-Agent research: `aq research run|extract|list|show`, with quoted
  candidates run through the fixed Session Judge and trial gate, and Studio
  review of the candidates (#27);
- Studio researcher campaign pages linked to Session experiments (#29, #33),
  factor replay and decision evidence, and Assistant template cards and six
  intake fields (#30, #32);
- CI on hosted `ubuntu-latest` with pnpm 12, whose regression gate is
  `scripts/check_known_failures.py` (#37); it streams test output, dumps
  stacks when a test hangs, and has a 90-minute limit (#40). CI also gates
  `ruff format --check` (#45) and runs the Studio smoke test against a real
  `aq studio serve` (#47);
- Studio Assistant result cards with a before/after table for counted trials,
  a server-published selection-and-noise frontier, per-asset data coverage on
  the Factor page, and a choice of 3, 5 or 10 tear-sheet groups at intake
  (#44);
- read-only analysis of a finished Run (#64): `aq run report` (one reconciled
  strategy report per Portfolio Run), `aq run chart` (price, signal, trade and
  equity series), `aq run feature-space` (the Run's feature vectors with exact
  neighbours), `aq run compare` across two to four Runs under one evaluation
  authority, and `aq analogs` (causal historical analogs of a bar window and
  what followed). Studio shows the same payloads as the price and signal chart
  with bar replay, the strategy report, the analog view and the feature-space
  point cloud (#64, #65, #66);
- a risk-constrained Kelly calculator (#123): `aq rck budget` and the Studio
  Risk budget page turn a caller's `alpha`/`beta` into `lambda` and loss
  probability bounds; `aq rck solve` sizes a long-only book plus cash over a
  caller scenario table. Calculation only, with no Run, trial count or trading
  authority; a governed Allocation Lab method is not built yet (#124);
- crypto spot acquisition Skills: Binance at 15m, 1h, 4h and 1d, new Coinbase
  and Binance.US routes, one crypto-spot market reference, and a
  currency-checked comparison of two packages (#64);
- a TradingView chart-export CSV adapter
  (`python -m autoquant.tradingview_csv`) that writes a strict continuous
  package and discloses every dropped row. It has no `aq` command or Studio
  action yet (#64);
- three example Factor candidates under `examples/`: Lorentzian-distance KNN,
  WaveTrend 3D and an analog forecast, each with parity or causality tests. On
  BTC and ETH hourly bars none beat the simple baselines and all lost money
  after costs; their research Projects are not committed because of issue 62;
- the Studio Assistant page and current-object drawer open OpenAlice's own
  AutoQuant desk through a local link; Studio relays no chat and contacts
  nothing. The local Claude Code and Codex surface stays as a folded developer
  fallback (#66);
- a Studio action that declares a trial family, and a Studio pass over slow
  loads, layout shift while data loads, Chinese typesetting and component
  density, and translation of server-composed copy (#65 to #77).

Capability against mature products was re-audited on 2026-11-23; see section
12a of [[docs/design/product-capability-map]].

Upstream `v0.9.32`-`v0.9.34` (the OpenAlice Harness integration) is merged as
Git history. Its managed-launch implementation is the only one; V3 adds only an
optional snapshot `host` marker under managed launch. See
[[docs/design/openalice-hosting]]. The upstream `0.9.34` milestone text below
remains accurate for the merged host contract.

## Declared daily Factor cross-sections (unreleased)

`aq project intake --cross-section-table FILE --exclude suspended` freezes
caller-supplied suspension intervals in a new `ohlcv-factor-lab` Study. The
Judge excludes a suspended name at the signal close; its price remains available
as the outcome of an earlier signal. The schema-2 tear sheet and Factor explorer
read the declared Run, and the accounting reader reconciles the primary-horizon
pair count to the availability CSV on every date.

The end-to-end check covers 256 synthetic prediction assets over 210 aligned
daily bars under the template's 60-second Judge timeout. It does not establish
historical suspension facts or a runtime bound for longer panels. Core does not
infer status from missing quotes. The counts are diagnostic, and the declared
population does not transfer to Portfolio. See [[docs/design/declared-factor-cross-section]].

## Upstream 0.9.34 milestone

The `0.9.34` release fixes the prepared source-Workspace launch boundary found
by real `0.9.33` host acceptance. A clone prepared independently with
`uv sync --frozen` can run every standalone `uv run aq ...` route, while the
literal manifest command uses `uv run --frozen --no-sync` to select that same
repository-owned environment under an ordinary supervisor `PATH`. Capability
launch cannot update the lock or synchronize dependencies, and missing
preparation fails explicitly instead of asking the host to repair AutoQuant.

Exact `HARNESS_CAPABILITY=studio` mode now accepts only `localhost` or canonical
IPv4 loopback literals in `127/8`, plus an unambiguous `HARNESS_PORTS` object
whose names match the manifest exactly: one integer `http` value in
`1..65535`. Wildcard, interface/public, arbitrary hostname, IPv6, whitespace,
malformed, incomplete, extra, conflicting, or occupied authority fails before
listening. Studio never scans, increments, or falls back.
`HARNESS_NO_OPEN=1` suppresses the browser.

Managed state is explicit from launch resolution through HTTP response policy.
Only managed responses omit `X-Frame-Options` and same-origin resource policy;
their CSP admits `app:`, loopback HTTP, `localhost`, and localhost subdomains
as frame ancestors but never a universal wildcard. Standalone Studio retains
its `127.0.0.1:8765`, explicit flags, browser behavior, port-zero support,
`frame-ancestors 'none'`, `X-Frame-Options: DENY`, and same-origin resource
policy. Vendor-specific environment names have no launch authority.

The page, packaged assets, health/snapshot APIs, and polling remain
current-origin HTTP. Studio does not consume host Cookie, Authorization, or
CSRF state and does not redirect to its injected bind address. It currently
has no SSE or WebSocket transport. Focused source tests cover the complete
manifest, launch, security-header, opaque Host, browser, occupied-port,
conflict, readiness, and SIGTERM contract. Exact release proof accumulates in
[[plans/prepared-source-workspace-harness-command]].

The root sample preserves all seventeen prior Runs byte-for-byte and adds two
clean-commit candidate Runs proving current Factor and Portfolio projections
under the separated authorities. It now contains nineteen immutable Runs and
no governed-RL baseline. OpenAlice remains independently pinned to `v0.8.31`.

The complete source regression passes all 465 tests in 1,165.336 seconds.
Lock consistency, Python compilation, Studio JavaScript syntax, diff hygiene,
and all 1,572 current documentation links also pass. Clean build/install,
package closure, no-override clone, literal-manifest managed health/security,
standalone isolation, and immutable tag evidence are recorded in
[[plans/prepared-source-workspace-harness-command]].

## What works today

| Research need | Current route | Lifecycle |
| --- | --- | --- |
| cross-sectional or temporal factor research | `ohlcv-factor-lab` | editable candidate, bounded Session, validation-only selection |
| factor-to-target portfolio research | `ohlcv-portfolio-lab` | editable factor source, fixed construction and accounting |
| adaptive policy value beyond fixed factor sleeves | `ohlcv-rl-factor-lab` | editable causal encoder, fixed actions/reward/risk, bounded seeds and folds |
| coordinated Factor → Portfolio → optional RL investigation | `ohlcv-research-desk` | multiple Studies in one persistent Project |
| historical volatility, drawdown, and covariance risk of one reported or hypothetical funded book | `ohlcv-book-risk-lab` | fixed Study, no candidate Session |
| caller-authored complete book scenarios or one-leg cash sizing | `ohlcv-book-risk-lab` | fixed bounded authority, no optimizer or Order |
| OHLCV-observable conditional price event | `ohlcv-event-study-lab` | fixed event ledger and references, no candidate Session |
| non-predictive strategic risk-parity allocation | `ohlcv-allocation-lab` | fixed ERC Study and fixed-weight reference, no Factor/RL Session |
| strictly later external-period challenge | frozen holdout flow | one-shot immutable audit, no new selection |

The common Portfolio Core covers caller-owned asset roles, gross and per-asset
caps, cash, benchmarks, decision cadence, market-clock anchors,
scale-down-only covariance volatility control, drift, no-trade handling,
linear traded-notional cost, capacity diagnostics, contribution accounting,
position lifecycles, and validation/test authority.

## Data and market surfaces proven

The current OHLCV contracts have been exercised with:

- aligned adjusted XNYS daily panels;
- calendar-verified XNYS intraday sessions and early closes;
- continuous UTC Crypto bars, including Binance, Coinbase and Binance.US
  spot routes;
- configurable base intervals and causally completed higher intervals;
- observed-only ragged daily and mixed-class intraday panels;
- exact close-time asynchronous cross-market daily panels;
- exact per-asset provider provenance across compatible V5 source packages;
- long-only, short-only, two-sided, and context-only asset roles.

CSV works in the base environment. Parquet and Feather are optional. Provider,
adjustment, observed-calendar, close-time, continuous-series, and event-label
claims remain explicit input authority rather than facts silently invented by
AutoQuant.

## AI operator experience

The primary operator is a coding Agent; the human owns intent, review, and
collaboration. The workbench supplies:

- recoverable English `research.md` problem definition and clarification;
- Project-local `framework-needs.md` for reusable Workbench gaps;
- machine-readable capability, schema, orientation, and exact-next-action
  discovery;
- ordinary pandas factor code rather than a proprietary factor DSL;
- deterministic preflight before complete evaluation;
- disposable Session worktrees with a declared editable closure;
- bounded Judge, Campaign, fold, seed, turn, and wall-clock execution;
- immutable KEEP/REVERT/CRASH evidence and guarded promotion;
- strict Explorers that independently reconcile artifacts;
- one read-only Studio projection over the same verified Core loaders;
- durable files, manifests, Git, Runs, Reports, Reviews, and Dossiers that let
  another Agent resume without private chat history.

Fixed research routes expose no fictional editable Session. A negative result
is evidence; invalid input, authority violation, timeout, or corrupt artifact
remains a structured failure.

## Real-request proof

Field trials cover materially different delegated questions: U.S. selection,
global allocation, hourly crypto timing, relative value, reported-book risk,
hypothetical funding alternatives, fixed price events, mixed-class Factors,
cross-market acquisition, persistent-Project follow-ups, independent Review,
frozen holdout, and clarification-first delegation.

The canonical results, Run identifiers, versions, and limitations are preserved
in [[docs/trading-request-field-trials]]. The methodology for judging whether a
fresh coworker was actually employable is in
[[docs/agent-employability-validation]].

## Honest boundary

AutoQuant is not a broker, live account, OMS, universal backtesting SDK, hosted
data service, or catalogue of every quantitative method. It does not own:

- broker credentials, authenticated positions, approvals, tax lots, margin,
  borrow, venue capability, live reconciliation, or order submission;
- silent data acquisition or authentication of provider adjustment, roll,
  survivorship, corporate-action, calendar, or labelled-event semantics;
- arbitrary optimizers, every ML model, high-frequency order-book simulation,
  or a universal asset DSL;
- the final execution conversation between current account state, user intent,
  and live venue constraints.

In OpenAlice, UTA and the investment-research conversation can consume
AutoQuant evidence without moving live-trading authority into the quant desk.

## Known product gaps

- The first-class method catalogue remains intentionally narrow; general
  supervised ML, richer portfolio constructors, clustering/HRP, probabilistic
  models, and other methods should follow demonstrated research demand.
- External OHLCV acquisition and package preparation still require Agent
  judgment. The public Skill now covers one observed daily close-time
  materialization route without turning Core into a downloader.
- Studio is a verified observation surface with a bounded set of confirmed
  write actions (data check and intake, Project creation, Session start and
  check, experiment evaluation, trial-family declaration, Strategy build,
  candidate save). Holdout,
  Report/Review/Dossier publication, Session promotion, research runs and
  handoff stay CLI-only.
- Group neutralization, dated universe membership, a self-contained HTML
  report export (the Factor page prints to PDF through the browser), forward
  shadow tracking and a Core Hypothesis/Refuted protocol are not built. PBO and
  a sealed tail exist only in the Shinka layer, not on Core Factor or Strategy
  verdicts.
- The CI workflow took 25 to 52 minutes across its nine most recent completed
  runs on hosted runners (2026-12-02 to 2026-12-05, all green under the
  90-minute regression limit). The spread is unexplained (issue 39).
- Run artifacts written on Windows hash CRLF bytes and no longer match after a
  Git round trip (issue 62), so Runs produced on Windows are not committed.
- Studio snapshot time grows with Run count: 12 s on a real Project and 43 s
  on a Workspace of real-size Projects (issue 63).
- The price chart's per-bar component overlays and the feature-space artifacts
  need a Judge change and a relock before a Run publishes them.
- OpenAlice `master` defaults to upstream V2 `v0.9.34`; host-side adoption
  of a V3 release is independent of package publication. With automatic
  updates on, OpenAlice applies the newest stable SemVer tag of the canonical
  repository it watches.
- Fixed Studies, Session Reports, and multi-lane Dossiers do not collapse into
  one universal outward-deliverable type.

## Next use

Continue driving `3.0.x` from bounded real assignments and Project-local
`framework-needs.md`. Prefer correctness and Agent operability over speculative
surface or pre-1.0 compatibility; [[PLANS]] owns the next active item when one
is selected. The proposed [[plans/tiered-test-feedback]] separates fast
development feedback from unchanged complete scientific release protection.
