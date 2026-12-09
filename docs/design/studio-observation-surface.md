# Studio observation surface

Status: V1 implemented.

Related: [[docs/ARCHITECTURE]], [[docs/CLI]], [[docs/PROJECT_FORMAT]],
[[docs/design/agent-cli-contract]], [[docs/design/research-session-loop]],
[[docs/design/external-researcher-driver]],
[[docs/design/research-intake-and-dataset-snapshots]],
[[docs/design/request-bound-portfolio-mandates]],
[[docs/design/portfolio-risk-governor]],
[[docs/design/executed-book-risk-compliance]],
[[docs/design/portfolio-liquidity-capacity]],
[[docs/design/reported-position-book-risk]],
[[docs/design/quant-research-lifecycle]], and
[[docs/design/studio-local-actions]].

## Scope

This document owns the Studio snapshot, read-only HTTP boundary, standalone or
host-assigned launch authority, presentation responsibilities, and the
distinction between immutable evidence and mutable execution progress. The
opt-in local action boundary (`--allow-actions`) is owned by
[[docs/design/studio-local-actions]]; without that flag every read-only
statement here is literally true.

It does not own research decisions, evaluation, source mutation, promotion,
remote hosting, authentication, or cloud persistence.

## Ownership

Studio has three layers:

```text
AutoQuant Core loaders
→ versioned Studio snapshot
→ CLI JSON or local read-only HTTP (or, with `--allow-actions`, local HTTP
  that can start allowlisted `aq` commands)
→ packaged browser presentation
```

Core loaders remain authoritative for Project confinement, Study identity, Run
and Experiment integrity, Session authority, and Campaign hashes. The snapshot
normalizes those verified objects for observation. The HTTP server and browser
must not reimplement validators or inspect arbitrary Project files.

The historical Run source route reads only the recorded editable closure of
the verified Run. The current candidate, Judge, dependency and dataset files
are not substitutes. Compact Strategy trade counts describe completed validation
episodes on the represented Run; a missing count is not zero.
Run history likewise copies annualized one-way turnover only from the represented Run's validation evidence with its own declared basis. Rank or group turnover is not one-way trading turnover. A missing figure is omitted, not reconstructed. Staged dataset market facets reflect declared package and asset metadata, never symbol conventions.

The browser may sort, filter, select, render, and copy an exact Core-generated
CLI command. It cannot create metrics or change verdicts. By default it also
cannot execute commands, publish Reports, or write Project state; only with
`--allow-actions` can the action layer of [[docs/design/studio-local-actions]]
run an existing `aq` command, and then the child `aq` process writes, never
Studio or browser logic. Clipboard copy grants no new authority.

## Snapshot contract

One snapshot represents either:

- every immediate Project in a Workspace; or
- one direct Project.

It records its schema version, generation time, source scope, Workspace
identity when present, and ordered Project observations. Each Project contains:

- identity, description, research program, and validation diagnostics;
- verified pre-Session request intake, dataset snapshot, and exact
  Session-start command when present;
- latest verified baseline decision metrics, with selection versus visible
  audit/stress roles preserved rather than collapsed into one score;
- verified Portfolio Mandate direction, construction, complete asset-role
  vector, authorized/context-only assets, long/short side limits, cash/cap,
  benchmark, and fixed identity when available;
- latest verified governed RL baseline, fold/seed, training, action, and
  implementation projection when available;
- latest verified reported-position Book Risk projection when available,
  including its explicit unauthenticated-position boundary;
- verified Study and Run summaries;
- verified Session snapshots and Experiment histories;
- verified delegated requests and derived Research Briefs;
- verified terminal Campaign summaries;
- verified immutable Research Report summaries;
- verified frozen-holdout source/later evidence and immutable Agent Assessment
  summaries, with `completed` and `assessed` kept distinct;
- explicitly mutable active Campaign progress;
- exact CLI commands for copy-only human/Agent handoff;
- counts and a normalized recent-evidence timeline derived from those objects.

Failure to verify one evidence category never turns unverified bytes into
display data. The category returns no claims plus structured diagnostics, while
other independently verified categories remain observable.

Factor page readers share immutable Run verification within a request. Between
requests, bounded in-memory caches reuse a verified Run or a Run-owned projection
only while the complete Run tree, including its manifest, has the same file
signature that bracketed verification. Each path is stamped from the file itself,
not its directory listing: Studio checks file identity, size, write time and
change time (NTFS ChangeTime on Windows). An incomplete initial signature requires
a fresh read. Studio checks the external dataset manifest against its expected
digest. Windows reads and hashes those bytes even on a warm request because
two same-size writes can share a ChangeTime tick. This does not open price files.
Requests receive private Run data and their own validation-pair frames.
Studio still reads live Project snapshots, peer inventories, family declarations,
candidate source and job state; a target Project alone cannot validate the Run
response's ETag. Direct Core reads outside Studio's memo still verify from disk.
The Project snapshot parses Factor explorer artifacts for its selected Run and,
when different, the Factor library card's Session leader. History sorts and
pages verified row headers first; only returned rows request their Run's
compact curve and validation spread. A historical Run that never published
explorer evidence produces neither figures nor an error. A failure validating
declared evidence keeps the verified row and reports the Core cause and path
instead of substituting an empty chart.

Workspace and Project GETs share completed Project observations, after library
projection and audit gating. Each server retains at most 64 observations and
32 serialized responses. An edit to a candidate, notebook or Session worktree
invalidates its own Project. A change to a Run inventory also invalidates
observations that read that inventory, including for family accounting or peer
discovery. The cache tracks the next rolling-budget expiry, effective discovery,
family fingerprints and ledger, dataset manifests, staged package availability,
and failed preflights. An incomplete file stamp disables reuse. Simultaneous
requests for the same revision share a build; a Project GET does not wait for
the Workspace envelope.

Factor projections key on the verified terminal manifest (including all file
digests) and projection options. Validation redundancy keys on the **ordered**
target and peer manifests and evaluation mode: target-on-peer residual IC is
directional. The cache does not choose peers or decide audit visibility. On a
new comparison Studio batches independent timestamp rows but retains the same
per-row ranks, Pearson correlation, rank residual and ordered reduction.

The Run's recorded audit and `visible-diagnostic` role govern disclosure on
cards, history and comparisons. An explicitly hidden Factor audit withholds the
full explorer, names the Run in `factorExplorerWithheld` and returns the same
`studio.audit-withheld` code on the Run GET. Only the original full Factor page
retains a verified published audit from a Run predating `research_integrity`.
Hidden Run summaries are redacted independently of metric-layer format.

Project and Workspace snapshots observe the **recorded dataset**, not the live
contents of its market files. Studio verifies the intake request, dataset
manifest and Study bindings and inspects the file inventory. For an older
dataset without an intake manifest it can use an immutable Run's source
hashes only for a matching declared dataset and file set. Without a recorded
identity it leaves the digest unavailable. It does not hash or parse OHLCV
to infer an interval, compute a fresh metric, or decide a Strategy route.
Every Project summary and observation qualifies validity and derived currentness
with `marketData:{"verification":"recorded-manifest"}`. Missing normalized
files and discrepancies with recorded byte lengths invalidate the observation.
Same-size changes need a hash check. The uncached `project-data-check` GET
checks actual bytes for one Project; it never runs during snapshot construction.
Conversion preview, variant and Session start retain strict Core checks.
A Project GET resolves its id under the effective Projects
directory and builds one observation. Desk-wide family and peer evidence may
still reference other Projects; their detail snapshots are not built.

The separate `dataset-bars` read serves one declared asset's recorded base
series: a confined staged package by id, or the Project's normalized snapshot
even if staging has gone away. It never reads a candidate to produce prices.
The server counts complete clock-aligned buckets, preserves session gaps and
returns only the newest requested number. Date-only packages use UTC midnight
as a chart coordinate, not as evidence of an exchange close. A split overlay
copies only the public protocol's named boundaries for the bound data, never
Judge figures. See [[docs/STUDIO]] for the query, response and refusal codes.

## Mutable Researcher progress

Terminal Runs, Experiments, Campaigns, and Research Reports are immutable
evidence. A Report remains valid when its Session later adds evidence because
it freezes a verified chronological prefix. A currently executing external
Researcher needs a different contract.

Before invoking a Researcher turn, Campaign execution writes a strict
`progress.json` inside the hidden Campaign staging directory. It records:

- Campaign and Session identity;
- `running` status and current phase;
- start/update timestamps and current turn;
- declared turn, wall-clock, and per-turn budgets;
- completed Experiment ids and verdict counts;
- only the hash of the external command.

Progress is mutable operational telemetry and is always labelled as such.
Studio reads it through a strict Research module loader. It never uses progress
to infer a verdict or completed Campaign. On terminal publication the final
progress file becomes manifest-pinned Campaign evidence.

A stale hidden staging directory may represent an interrupted process. V1
shows its last update rather than claiming liveness.

## Local HTTP boundary

`aq studio serve` binds to `127.0.0.1` by default. It exposes only:

- the packaged application shell and fixed CSS/JavaScript assets;
- a health response;
- versioned read models and the on-demand byte check for one Project.

There is no arbitrary path, artifact download, mutation, command, or shell
endpoint. Standalone responses set a restrictive Content Security Policy,
disable sniffing and framing, set `X-Frame-Options: DENY`, and retain
same-origin resource policy. Binding to a non-loopback address is an explicit
operator choice and V1 has no authentication.

## Harness capability launch

The repository-root `harness.json` is the host discovery surface. Its manifest
protocol version is distinct from the AutoQuant product version. The one
declared `studio` capability executes `uv run --frozen --no-sync aq studio
serve . --no-open` from the Workspace root, requests a named `http` port, and
uses `/api/v1/health` for readiness. The source Workspace is independently
prepared with `uv sync --frozen`; capability launch selects that owned
environment without activating `.venv`, changing `PATH`, modifying the lock,
or synchronizing dependencies. Missing preparation is an explicit startup
failure. The health route returns HTTP 200 only after the server is listening
and identifies `service: autoquant-studio`.

`HARNESS_CAPABILITY=studio` alone activates managed launch resolution. In that
mode, `HARNESS_HOST` is required and `HARNESS_PORTS` must be an unambiguous
JSON object whose names match the manifest exactly: one integer `http` value
in `1..65535`, with no missing or extra name. The injected host must be exact
`localhost` (case-insensitive) or a canonical IPv4 loopback literal in
`127.0.0.0/8`. Wildcard, interface/public, arbitrary hostname, IPv6,
whitespace, and malformed authority fail before server construction.
AutoQuant binds exactly the accepted host and port. It never probes or
increments another port. An explicitly supplied `--host` or `--port` may
repeat injected authority but cannot conflict with it. Port bind failure
remains a process startup failure. `HARNESS_NO_OPEN=1` forces browser
suppression.

The resolved `managed` state is passed explicitly from launch resolution
through CLI, server construction, and response-header generation. Managed
responses omit `X-Frame-Options` and same-origin
`Cross-Origin-Resource-Policy`; their CSP admits only `app:`, loopback HTTP,
`localhost`, and localhost-subdomain ancestors. It never uses unrestricted
`frame-ancestors *`. Standalone responses keep the original strict policy.
The server never infers mode from `Host`, origin, or bind address.

When the capability value is absent or anything other than `studio`, every
Harness capability variable is irrelevant to Studio. The standalone command
retains `127.0.0.1:8765`, explicit `--host`/`--port`, port `0` OS allocation,
and ordinary browser behavior. Former vendor-specific environment names also
have no launch authority. This narrow adapter changes no snapshot, research,
or evidence semantics and requires no OpenAlice or supervisor SDK.

## Web origin and proxy boundary

Studio serves its document at `/`. Its packaged HTML uses same-origin root
paths for CSS, JavaScript, snapshot JSON, and the optional direct JSON link;
JavaScript polls `/api/v1/snapshot`. It contains no fixed localhost origin,
internal-port redirect, cookie, Authorization, CSRF, SSE, or WebSocket
dependency. A compatible supervisor may therefore route the entry listener
behind an opaque public origin such as an `oa-surface-*.localhost` host without
teaching AutoQuant that origin.

Studio currently has no SSE or WebSocket route. If either becomes a real
product requirement, it must remain same-origin, derive `ws` versus `wss` from
the current page where applicable, and receive its own streaming-capable proxy
acceptance test. V1 does not add an unused transport or public-origin field.

With `--allow-actions` the fixed routes `/api/v1/actions` and
`/api/v1/jobs/...` also exist; there is still no arbitrary path, download, or
shell endpoint, and non-loopback binding is refused because an
unauthenticated process spawner must not be reachable remotely. See
[[docs/design/studio-local-actions]].

## Presentation priorities

The first viewport answers:

1. Which research Projects exist?
2. Which Sessions are active, and what is each current leader?
3. Are external Researchers running, stopped, failed, or budget-exhausted?
4. Which hypotheses were kept, reverted, or crashed?
5. What did the caller ask, is its dataset content-locked, and are the lane
   Reports and Project Dossier ready?
6. What exact headless command advances or inspects the work?
7. What verified evidence changed most recently?

The visual system is a dense quant research desk rather than a generic admin
dashboard or a static report. The persistent rail names the current
Workspace → Project → Study → Run context and provides section navigation
through the long evidence surface. It supports keyboard focus, narrow screens,
reduced motion, empty Projects, invalid evidence diagnostics, manual refresh,
and bounded automatic refresh.

Before a delegated Session exists, the first viewport prioritizes mandate,
requested assets versus research universe, dataset authority, immutable
baseline evidence, and the exact next headless action. Generic object counts
must not displace available quantitative evidence. Sign alone is not a
promotion threshold: the browser may mark negative return/risk evidence as
adverse, but it must not colour a positive factor or portfolio value as
successful unless Core exposes an explicit verified pass decision.

A frozen target remains visibly unfinished after its one-shot Runs publish.
Studio renders the Core-verified source/later comparison, then routes to the
Agent-authored Assessment. Only `assessed` is the terminal research handoff;
`completed` means the evidence exists but the caller's question has not yet
received a durable interpretation. The browser displays declared overall and
lane judgments as Agent analysis, never as a Core threshold, promotion, or
trading decision.

For a multi-Study Quant Research Program, the Project viewport is a research
cockpit rather than the report page of whichever Run happens to be selected.
It presents the current evidence chain in causal order:

1. validation rank IC asks whether the candidate factor predicts;
2. costed validation net Sharpe asks whether the mechanical portfolio preserves
   useful evidence after implementation; and
3. validation advantage versus the Judge-selected baseline asks whether the RL
   policy adds value beyond simpler fixed or contextual policies.

Those values remain descriptive projections of verified Run evidence. Browser
code may state exact relationships such as negative IC or trailing a baseline
and may visually mark them adverse. It cannot infer that a positive sign
passes uncertainty, robustness, minimum-improvement, or promotion gates. The
recommended lane and CLI action come from the verified Research Program status,
not from a browser-side workflow decision.

The cockpit shows all program lanes together, then exposes one complete bounded
Factor, Portfolio, or RL explorer at a time. Lane selection changes only
presentation and the accessibility tree; it does not select a model, Run,
baseline, validation split, or Judge outcome. An unbound collaboration handoff
is compact, while a caller-bound intake or delegated Session retains the full
request → evidence → report surface.

A standalone Book Risk Study appears as its own evidence lane rather than as
historical model-target Portfolio evidence. Studio shows effective risk bets,
first-PC share, component-risk HHI, lookback stability, contributor and
standardized-reduction rankings, correlations, rolling context, fixed
static-weight drawdown/equity evidence when emitted by the Run, and any
caller-supplied complete-book comparisons from the strict Core projection.
Pre-`0.8.19` Runs remain inspectable with drawdown explicitly unavailable.
Scenario rows show same-window deltas and primary-window per-asset
weight/risk-share changes; JavaScript does not calculate or rank them. The
current Workspace → Project → Study → Run rail must recognize this descriptive
Run even though it has no Factor/Portfolio/RL metric layer. Every Book Risk
view states that reported and hypothetical weights are unauthenticated and
that reduction/scenario evidence is neither optimization nor an order.
The intake Handoff path is `REQUEST → DATASET → FIXED RUN → REVIEW`; a
successful Book Risk Run never advertises Session creation. Below 680px, the
scenario and contribution comparisons become labeled cards rather than
compressing six evidence columns into unreadable table cells.

A standalone Book Path Stress Study is a separate fixed evidence lane. Studio
shows the total complete-window population, selected non-overlapping episodes,
terminal and worst-interim losses, dominant holdings, and exact terminal
contribution ledger from Core's strict `book-path-stress-diagnostics` read
model. It never derives ranking, path returns, overlap, or attribution in
JavaScript and never relabels Book Risk's constant-weight drawdown as this
fixed-unit method. The handoff path is
`REQUEST → DATASET → FIXED PATH STRESS RUN → REVIEW`, with no Session,
forecast, account, optimization, Order, or trading authority.

Selecting an evidence lane also selects that lane's latest Session in the
Inspector so the visible Run, Report, and Session remain semantically aligned.
The Portfolio and RL explorers disclose the same fixed mandate. Context-only
assets are visibly distinct and may never appear as current positions. The
Portfolio explorer also shows the annualized ceiling, validation activation
rate, current governor status/scale, pre/post forecast, and raw-to-governed
target transition. Separately, Portfolio and governed-RL explorers expose the
final post-drift book's risk-forecast coverage, pretrade breaches, risk-only
rebalance overrides, executed breaches, current ceiling, and execution reason.
The Portfolio explorer also shows the validation 1% capacity p10, trade-date
coverage, and latest rebalance binding asset from the verified causal
dollar-volume ledger. These are historical research weights and diagnostics,
not live account risk, impact, or fill evidence.

Before the performance path, the Portfolio explorer presents the latest
verified decision in the same order as the mechanical policy: signal state,
target plus covariance scaling, portfolio execution gate, and final historical
book. Its per-asset table shows every state transition still permitted by the
Mandate, the current percentile-point buffer to each boundary, raw/governed
target, drifted/executed weight, and actual reason. The browser only formats
Core's reconciled object. The buffer is explicitly not a price target or
probability, and the panel is labelled `RESEARCH WEIGHTS · NO ORDER AUTHORITY`.

For a request-driven canonical Program, the collaboration surface composes no
evidence in the browser. Core supplies Dossier readiness, lane Report
currentness, explicit optional omissions, blockers, latest immutable summary,
and exact next command. The visible flow is
`request → lane Reports → Project Dossier → reviewer or collaborating Agent`.
A selected Session may change the evidence Inspector, but it does not demote
the overall delivery state back to a single-lane Report.

## Invariants

1. Studio never bypasses a Core loader for completed evidence.
2. Immutable and mutable states are visually and structurally distinct.
3. Snapshot and HTTP output are versioned and deterministic apart from
   generation time and current progress.
4. One invalid category cannot silently corrupt another category's claims.
5. The browser performs no Project writes. Command execution happens only
   server-side through the action layer, only with `--allow-actions`.
6. Server routes are fixed. All routes are read-only unless `--allow-actions`
   is set; then only the action and job routes in
   [[docs/design/studio-local-actions]] can start work.
7. The packaged application has no network or CDN dependency.
8. CLI and HTTP expose the same snapshot builder.
9. Cross-lane cockpit labels describe verified relationships and never create
   a pass, rejection, KEEP, or promotion verdict.
10. Evidence-lane selection hides presentation detail only; every claim still
    comes from the same Core-projected snapshot.
11. Evidence lane and Inspector Session stay aligned; browser selection cannot
    combine one lane's explorer with another lane's Report.
12. Studio projects executed-book risk only from Core-reconciled immutable
    rows and never treats a risk override as trading permission.
13. Managed launch consumes the exact manifest-matched host-assigned ports or
    fails; standalone launch is unaffected unless the generic Studio
    capability marker is exact.
14. Only explicit managed state relaxes framing, and only to the fixed Harness
    ancestor allowlist; standalone anti-frame protection never depends on a
    request header or guessed origin.

## Known gaps

- There is no progress event stream; the browser polls the bounded snapshot.
- Progress does not prove the originating process is still alive.
- Portfolio, Factor, and governed RL Runs have artifact-specific bounded
  explorers.
- Studio can start allowlisted `aq` commands when `--allow-actions` is set;
  otherwise it is read-only.
- Remote and multi-user serving are not supported.
