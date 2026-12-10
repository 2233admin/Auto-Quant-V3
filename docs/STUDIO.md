# AutoQuant Studio

AutoQuant Studio is the local, read-only-by-default human observation surface
for the same verified research state exposed by Core and `aq`. It helps a
human review the desk where coding Agents work; it is neither the primary
Agent control surface nor an OpenAlice-specific report viewer. Standalone and
hosted Workspaces render the same Core snapshot. An operator can opt in to a
small local action layer with `--allow-actions` (see "Local actions" below);
without that flag Studio is strictly read-only.

Studio's visual language is direction H (owner decision 2026-11-04, see
`docs/design/studio-design/DESIGN.md`): black, white and grey with square corners,
8px chamfers on a few marked surfaces, dark grey section bars with a hatch strip,
Smiley Sans headings, Noto Sans SC body and 0xProto for every Latin label and
number (the type scale is 18px page titles, 14px section headings, 13px body,
12px secondary text, 11px labels, 10px micro-labels, 32px focal values). Both
theme palettes follow the same tokens. Settings also has **Motion** (On, System,
Off; default On) that controls the animation layer (`MOTION.md`).

Settings has a Display group with **Price colours**. Red up, green down is the
default; Green up, red down changes only the viewer's presentation. The choice
is remembered in browser storage when available and works for the current page
when storage is unavailable. Read-only sessions show a disabled control and its
reason. Only focal headline values in verdict areas and library cards receive
sign colour, always with a plus or minus glyph and the development context.
HAC statistics, counts, hit rates and ordinary metric tables stay neutral.

Figures include a title, a subtitle, a figure identifier and a sentence describing
their published evidence. Group growth captions quote validation long-short
returns before costs; Portfolio captions quote the selected permitted split
after costs. A plot covering several splits never supplies its endpoints as a
validation caption. Previous-trial comparisons require the exact previous Run;
test comparisons require the existing audit and visible-diagnostic role. No
export tag appears unless that figure has a working export.

Libraries have counted facets and a reset control. Run pages provide tree
section navigation with reading progress, compact provenance metadata and
borderless evidence tables. Supported, Inconclusive, Could not be tested and
Not tested are the fixed verdict terms. The hidden-split catalogue says “Test
split is hidden until the study is frozen.” This wording does not weaken the
audit gate: freezing alone cannot expose test data. Disabled actions keep a
visible reason, and counted execution still asks for confirmation of trial N
of M. More detail is in [[docs/design/studio-workbench-kit]].

## Factor history

The Factor library lists research references separately from formal Factor
Studies. The library total, search and the list/card switch include both.
Validation IC filters and their counts apply only to formal studies. A
workspace with references but no formal studies opens directly on the
references without empty validation controls.

Choose **Historical performance** on a reference to open its history first.
**Formula and usage** shows the definition, direction and source. A reference
can link to an intact, same-Project `kit-confirmation` Research Run. The chart
shows paired decision-period returns, not daily returns, cumulative NAV or
independent holdout evidence. The decision table lists the two ranked stock
codes, the second slot's actual cash decision, and KiT's return minus each
control in basis points. A reference without the evidence shows the gap
instead of a chart. A Q5−Q1 ranking diagnostic is labelled separately.

## Strategy workbench

Open a Strategy library card or `?view=strategy&id=<project>&study=<study>`;
without `study` the page shows the Project's first Portfolio Study. The
historical `?view=portfolio&id=<project>` address is an alias. Backtest retains the verified
Portfolio verdict, net headline row, growth/drawdown FigureCard and metric
catalogue. Versions scopes the shared Run history and comparison to the
Project's Portfolio Runs. Tuning shows the published neighborhood scope and
the exact base Run's family adjustment, with no raw best configuration or
parameter application. Analyses links current Project-owned analysis evidence;
archived analysis Runs offer their exact CLI read command because the native
analysis pages currently project the current Run only.

Defined, Backtested and Tuned are published-data lifecycle states, never
scientific verdicts. A neighborhood makes the object Tuned even when its base
return is negative; it does not establish a successful optimization.

`library.strategies[].request` is the desk's bound Research Request, in the
same shape as `library.factors[].request`, or JSON `null` without verified intake.
Use `request.assets[].assetClass`, not the instrument name or a guessed market.
`trades` counts **completed validation position episodes** for the card's exact
successful Run (`positionLifecycle.validation.completeEpisodes`). A published
zero is `"trades":0`; unpublished or unavailable evidence omits the key.
There is no fallback to test, even when its audit is visible. Portfolio rows
of `GET /api/v1/runs` carry the same optional integer; their `request` is null
unless the Run's mandate binds the desk request hash. Field examples (a
`request` excerpt, then a complete projection of these fields when unbound):

```json
{"request":{"assets":[{"symbol":"BTC","assetClass":"crypto","venue":"BINANCE-SPOT"}]},"trades":61}
```

```json
{"request":null}
```

Build strategy appears on Factor answer cards and in the Strategies library's
source selector. A tested standalone Factor Lab opens a mandate dialog and,
after two confirmations, runs `aq project from-factor` to create a research
desk by reference; untested or unprovable sources show their exact reason. An
admitted existing research desk can preview and confirm its existing Portfolio
Study's governed Session command. Studio never invents caller-owned
construction policy. See
[[docs/design/studio-information-architecture]] and
[[docs/design/studio-local-actions]].

### Recorded price bars

`GET /api/v1/dataset-bars` is read-only with or without `--allow-actions`.
Use exactly one `dataset` (declared id in Workspace staging, not a path) or
`project` (visible Project id). A Project reads its normalized, content-locked
window, not today's staging copy. Omit `asset` to select the first declared
symbol. Each parameter may occur once. `from` and `to` are inclusive UTC
closes (`YYYY-MM-DDTHH:MM:SSZ`); `bucket` counts base bars (default 1);
`limit` is 1–5000 (default 2000). Unknown parameters are refused.

For example, a `bucket=2&limit=1` response over six continuous hourly bars
closing from 01:00 through 06:00 can be:

```json
{"schemaVersion":1,"kind":"autoquant-studio-dataset-bars",
 "dataset":{"id":"hourly","interval":"1h","clock":"continuous","assetClass":"crypto","venue":"EXAMPLE"},
 "asset":"BTC","bucket":2,"from":"2025-01-01T06:00:00Z","to":"2025-01-01T06:00:00Z",
 "columns":["closeTime","open","high","low","close","volume"],
 "bars":[ ["2025-01-01T06:00:00Z",104,108,103,107,25] ],
 "truncated":{"omitted":2,"suggestedBucket":4},"partialTrailingBars":0,"assets":["BTC"]}
```

Rows ascend by close. Continuous intraday buckets share the package's UTC
midnight anchor; session buckets restart at the session open. A query selects
aggregate **closes**: moving `from` does not change a bucket's open. Open and
close are first/last, high/low are extrema, and volume is the sum or `null`
when unavailable. `partialTrailingBars` counts base rows in the requested
range discarded at the end of a segment or at `to`. It is not a truncation
count. `truncated` is `null` or names the **oldest complete bars** omitted and
the smallest bucket whose complete bars fit. `from`/`to` are the first/last
returned closes, both `null` for `bars:[]`. For `clock:"session-date"`,
midnight represents the recorded date, not an inferred exchange close.

A Project with Runs also returns `"splits":[{"name":"validation","from":"2025-01-01T00:00:00Z","to":"2025-02-01T00:00:00Z"}]`
(example). Only published boundaries for the bound data are included; an
unavailable protocol gives `[]`. Staged data and Projects without Runs omit
`splits`. The response ETag supports `If-None-Match` (304, empty body).

Errors contain only `{"error":{"code":"studio.asset-unknown"}}` (example):

| HTTP | `error.code` | Meaning |
| --- | --- | --- |
| 404 | `studio.dataset-unknown` | No visible recorded dataset |
| 404 | `studio.project-unknown` | No visible Project |
| 422 | `studio.asset-unknown` | Symbol absent from the declaration |
| 422 | `studio.bars-query` | Invalid selector count, parameter, instant, order, bucket or limit |
| 422 | `studio.dataset-invalid` | Ambiguous or unverifiable data |

### Check the Project's market data

Workspace and Project snapshots put `marketData:{"verification":"recorded-manifest"}`
beside `valid`. The same qualifier accompanies the intake Study's `current`,
the research program's `currentRun` and the Strategy route. These reads check
the request, manifest hashes, Study bindings and normalized file inventory.
They use `stat` to check existence and recorded byte lengths without opening
normalized or staged price files. A missing file or a size mismatch makes the
Project invalid; its diagnostics name the file. Older manifests without byte
lengths support only the existence check. Studio never backfills their sizes.

A same-size replacement can still produce `valid:true` in both snapshots.
To verify the bytes now, request `GET /api/v1/project-data-check?project=P`.
It checks only `P`, using Core's strict intake and Study dataset readers,
including interval reconciliation for a bound multi-interval intake. It does
not reuse the snapshot cache or run during a snapshot read. Example response:

```json
{"projectId":"timing","verification":"bytes","valid":false,"checkedAt":"2026-12-08T08:00:00+00:00","diagnostics":[{"path":"data/ohlcv/BTC.csv","code":"intake.data-hash","message":"Normalized asset hash mismatch"}]}
```

`checkedAt` is the UTC time of the check. A successful check has an empty
`diagnostics` array. Without a dataset manifest, a matching, unambiguous
immutable Run's file hashes can supply the reference; without a reference the
check returns `valid:false`, not a claim of byte verification. Conversion
preview, Factor variant creation and Session start each check the actual
bytes independently and refuse a same-size substitution in bound data.

## Run history and comparison

Open `?view=runs` for every verified immutable Run across the Workspace. Lane
tabs with counts (All Runs, then one tab per lane present, in Core's lane order)
split the list; inside a tab, filter by object kind, asset class, retained Core
verdict, Project and inclusive UTC date range; search
Run/Study/subject/metric/Project/source identities and sort table columns. The
asset class is the one the Run's own dataset block records; its filter is left
out while no Run publishes one. A Dataset column shows the Run's dataset id
and, when the Run records one, its base interval. Each history row carries both
as `assetClass` and `baseInterval` (null when the Run records none). History
loads bounded pages rather than fetching every Project's diagnostic tree.
Workspace diagnostics remain available alongside verified measurements.

Run objects (`projects[].runs[]`) and history rows (`runs[].history` and
`/api/v1/runs` rows) carry `endedAt` from the immutable Run's `completedAt`.
Library `updatedAt` refers to the completion time of the represented Run, not
the file write time. An absent recorded time is `null`.

Portfolio rows and `library.strategies[]` publish `sharpe` separately: validation
net Sharpe, or `null` when unavailable. When their Run publishes a growth path,
they also return `curveKind:"portfolio-net-growth"` and compact points such as
`{"timestamp":"2025-01-02","split":"validation","value":1.013}`. These are the
explorer's `path.developmentPoints`: cumulative net growth after costs, sampled
only from train and validation, not rebased at the validation boundary. Test
bars do not affect the sample dates. With no curve, `curveKind` is absent and
`points` is empty or absent. See the compact sampling rule below.

Select two to four comparable Runs to enable **Compare N Runs**. If Core refuses
the comparison, **View protocol differences** opens the same selection without
metric comparisons or charts. Picks are lettered A to D
in order; before Core answers, every other row marks the published protocol
fields on which it is not on A's evaluation baseline, and a toggle hides those
Runs (picked Runs stay listed). A visible reason explains an incomplete
selection, pending verification or, per Run, every protocol field that differs
from the first (reference) Run.
The server requires matching object kind, lane, exact Study authority, dataset
identity and bytes, split windows, horizon, cost policy and objective. Different
candidate sources are allowed. Missing authority refuses comparison. Old Runs
keep their own Experiment verdict or direct-run status, never the latest object's
scientific verdict.

Compare displays baseline and subject metrics with subject-minus-baseline deltas,
catalogue help, a paired primary-metric figure and paired Factor cumulative group
curves. Grey identifies baseline and accent identifies subject; only the primary
validation delta has sign colour. Both protocols remain inspectable and differences
are highlighted even on a refused comparison. Test values require the published
audit and visible-diagnostic role; test metric pairs require both Runs to pass the
gate. Comparison is read-only development evidence, without selection, promotion
or trading authority. See [[docs/design/run-comparability]].

When the selected Factor audit is withheld, the Project returns
`factorExplorer:null` and `factorExplorerWithheld:{code:"studio.audit-withheld",runId}`.
The full Factor Run endpoint returns HTTP 409 with the same code. A legacy
Factor Run that predates `research_integrity` keeps its full verified Factor
page if the explorer contains its published audit. This exception does not
expose its test numbers on cards, history rows or comparisons. Studio withholds
mixed-period Portfolio and RL explorers without a visible audit, and redacts
a hidden Run's free-text summary even when it has no known metric layers.
`runs[].history.validationDiagnosis` can retain a diagnosis that explicitly
excludes test. A matrix comparison to a hidden baseline cannot disclose its audit.

`?view=compare&project=P&a=A&b=B[&c=C][&d=D]` (with optional `projectB`,
`projectC`, `projectD` owners) compares up to four Runs in one column each.
Every metric row names its declared direction and marks the best and worst
value for display only; there is no overall winner or combined score, and
volatility, observation counts and the two-sided HAC p-value are not marked.
Two Runs keep the subject-minus-baseline delta column. Cumulative group curves
overlay all Runs: grey for the reference, one accent for subjects, dashed for C
and dotted for D. The desk trial count of the compared family sits above the
table. A refused set lists, per Run, the fields that differ from Baseline (A)
and still shows the trial count and every protocol value.

## Price and signal chart

Open `?view=chart&project=P&id=RUN` (the **Price and signal** link on a Run page)
to read one Run on its own frozen bars. Core re-hashes the Run's dataset file
against the RunResult identity and refuses the chart when the bytes changed
(`run-chart.dataset-changed`). A multi-interval snapshot is drawn at its base
interval. The page draws:

- candlesticks of the frozen OHLCV bars, with split boundaries;
- regime shading from the published signal state (+1 long, −1 short; flat is
  unshaded): a Portfolio Run's `signal_state`, or a Factor Run's factor when
  it is published only as directions;
- the published factor score and any published component series in a second
  pane, and the declared component names;
- executed-position entries (▲ long, ▼ short) and exits (×) from
  `position-episodes.csv`;
- compounded net equity from `daily-portfolio.csv` in a linked pane.

A layer the Run did not publish says so with Core's reason; Studio never fills
one in. Factor Runs publish per-bar factor values for the validation split only
(`factor-validation-pairs.json`). Test-split evidence is withheld until the Run
publishes a visible test audit, as everywhere else.

Wheel or `+`/`−` zooms, drag or Page Up/Page Down pans, arrow keys move the
readout bar and Home resets. The canvas keeps every pixel column's exact
high/low envelope, so no extreme disappears when many bars share a pixel
([[plans/studio-price-signal-chart]] records the measurement). Choose **Side by
side with** (or the link on a comparable Compare page) to draw two Runs on the
same bars; Core uses the same comparability rule as Compare and otherwise lists
every differing field.

**Replay bars** steps through the Run bar by bar from a chosen UTC start bar,
with play, pause, step and speed controls. At the cursor the chart receives only
bars, signals, markers, components and equity at or before that bar; values are
cut, never recomputed. With motion off or reduced, playback is step by step.

**Similar earlier windows.** On a single-Run chart, Shift-drag across the
price pane (or focus the chart and press `[` then `]` at two bars, or type a
start and end in the side panel) to select a range. Studio sends the range to
`GET /api/v1/run-analogs`, the `aq analogs --run` payload, and draws Core's
matches on the chart (outlined and numbered by Core's rank, with the forward
bars dashed) beside a panel with the median forward path, its interquartile
band, the share of paths ending higher and each match's distance. Clicking a
match brings it into view (eased only when motion plays). The panel copy says
what the evidence is: earlier history with no forecast, selection or trading
authority. During replay a range cannot extend past the cursor, and a result
whose selection lies after the cursor is hidden. Every match ends before the
selection starts; Core owns the search ([[plans/similar-pattern-analogs]]).

A trade-list link from the strategy report opens the chart on that episode
(`&at=ENTRY&to=EXIT`).

The same payloads are available without Studio:

```bash
aq run chart . --project P --run RUN [--asset A] [--compare RUN_B] --json
aq analogs . --project P --run RUN --asset A --start S --end E [--k N] [--forward-bars H] [--distance D] --json
```

## Strategy report

Open `?view=report&project=P&id=RUN[&split=train|validation|test]` (the
**Strategy report** action on the Portfolio page, or the link on the Price and
signal page of a Portfolio Run) to read one Portfolio Run's strategy report.
Studio draws `GET /api/v1/run-report`, the exact `aq run report --json`
payload, and recomputes nothing. The header states how many reconciliation
checks passed. Tabs:

- **Performance**: headline numbers, cumulative P&L (net, gross, Mandate
  benchmark) with a percent or regular (reference-NAV currency) scale,
  drawdown and run-up beneath it, decision-bar excursion bars for the
  episodes on the current trade-list page, and the gross/net/benchmark layer
  table.
- **Trades analysis**: the complete-episode histogram with mean and median,
  win/loss/flat, streaks, all/long/short columns and weekday, month and hour
  tables.
- **Run-ups and drawdowns**: Core's close-to-close tables with depth,
  duration and recovery.
- **Periodic returns**: day to year, with the benchmark comparison and
  correlation.
- **Trade list**: one page of episodes with paging, a CSV export served from
  `GET /api/v1/run-report/episodes.csv` (the same bytes as `aq run report
  --episodes-csv`), and a link from each episode to the price chart.

A section Core marks unavailable (a legacy Run without episodes, an hour table
on date-only bars, intrabar excursions, Deflated Sharpe outside validation)
says so with Core's reason code. Test-split numbers are drawn only when the
Run publishes its test audit as a visible diagnostic. See
[[docs/design/strategy-report]].

```bash
aq run report . --project P --run RUN [--split S] [--page N] [--page-size N] --json
```

## Feature space

Open `?view=features&project=P&id=RUN` to see a Run's feature vectors as a 3D
point cloud coloured by the label that followed each bar (up, down, flat).
The selected bar and the neighbours Core chose for it glow and are joined by
lines; the table under the view lists the same ids, distances and labels and is
the fallback when WebGL is unavailable. Click a point or enter a bar to ask Core
for that bar's neighbours. Drag orbits, the wheel zooms, and camera presets move
smoothly only when Studio motion plays.

Core owns every number: vectors and labels from the Run's
`factor-feature-space` artifact, a PCA placement, and a causal neighbour search
under the Lorentzian distance (`j + horizon <= t`). No current Judge publishes
that artifact yet, so Runs report `not-published` until the Lorentzian factor
does ([[plans/feature-space-point-cloud]]). `three` loads only on this view.

```bash
aq run feature-space . --project P --run RUN [--bar N] --json
```

## Research directions and the knowledge library

A Project may carry a Shinka research direction in `<project>/research/` and the
Workspace may carry a knowledge library in `library/`
([[docs/shinka-research/PORT]]). Studio draws both read-only; every write
(`hypothesis`, `scaffold`, `run`, `skeptic`, `verdict`, `confirm`) stays on the
`aq shinka` command line, and the one-shot lockbox opening is never a button.

- `?view=research` lists the Projects with a direction: hypothesis count,
  hypothesis states, the latest recorded verdict and the lockbox state. The same
  projection (`research` in each workspace-summary Project) is read from
  `notebook.json` alone and needs no optional extra.
  Its **RD-Agent and research candidates** reader opens a local extraction JSON.
  RD-Agent factor receipts show the reported source, excerpt hash, formula and
  variables. Research-feature receipts show the reported excerpt line when
  present, the quote, observation unit, proposed rule, inputs and gap.
  Preview does not save the file. **Save in this browser** keeps one full JSON
  receipt for the current browser profile and site. Reloading validates that
  copy again. A rejected import leaves the saved copy unchanged. **Remove
  saved copy** removes only browser storage and leaves the source file intact.
  Studio does not upload, execute or add candidates to the factor library.
  Candidates remain unverified.
- `?view=research&id=P[&h=H]` is the direction page: core numbers, the hypothesis
  table, every evaluated program against the noise frontier (record frontier,
  failed programs below the axis, dashed expected best of N pure-noise trials at
  every prefix), the selected hypothesis's claim and what was frozen before its
  trials (evaluator and data hashes, plan rule), the verdict band, the lockbox,
  the check ledger, experiments and the `results.tsv` ledger.
  **Research results** lists exact hypothesis/experiment pairs, links to the
  corresponding program inspector, and shows a verdict only for the experiment
  named in its evidence. It can filter supported or confirmed outcomes, download
  the shown rows as JSON, and expand recorded owner-grant round attempts when
  available. Select two experiments to compare: the data and evaluator hashes
  must match and both must have a finite in-sample score. The view reports the
  number of evaluations and the score difference, not an out-of-sample result.
- `?view=knowledge` shows the Workspace library: wiki pages (findings marked),
  `index.md`, raw sources not yet compiled and `log.md`.
- The Project page gains a Research direction section linking to its page.
- `?view=research&id=P&h=H&e=E[&p=PROGRAM]` is one experiment's evolution run:
  run numbers, progress by generation (running best, generation best and mean,
  success rate, spend, programs), the program lineage with a generation
  scrubber and the best ancestry drawn heavy, a program inspector (facts, why it
  failed, evaluator feedback, diff from its parent, source, model reasoning and
  log tails, offspring), the evolved system-prompt versions, meta-analysis notes,
  stage durations and the programs table. Retained source, parent diff and
  evaluator feedback can be downloaded as text from the selected program.

Routes: `GET /api/v1/project/research?id=P`, `GET /api/v1/research-library`, and
for one experiment `GET /api/v1/project/research/run|program|prompt|meta?id=P&h=H&e=E`
(with `program=`, `prompt=` or `n=`; `autoquant/studio_evolution.py`). The
evolution routes read the experiment's databases through the engine's read-only
`ProgramDatabase`/`SystemPromptDatabase`, never send private (held-out) metrics,
only whether some were recorded, and stay inside the Project's `research/`.
Both share the Project route's fingerprint cache, ETag and `304`; the Workspace
fingerprint covers `library/`. The server applies every visibility rule:
validation-segment figures and skeptic/verdict notes only once a hypothesis has
a verdict, no lockbox start date or figure until `confirm` recorded one, no local
program paths. The check ledger is built on the server with the states `pass`,
`fail`, `withheld`, `not-computed`, `n.a.` and `info` (reference rows); a
missing PBO is `not-computed`, never a pass. Studio has no Refuted word
([[docs/design/idea-verdict-card]]): a hypothesis whose frozen refutation rule
fired is shown as `rejected`, the rule's outcome, while the notebook keeps
Shinka's label. Without the `shinka` extra, or without the engine that reads
trial databases, the routes answer `state: unavailable` with the reason.
A direction or library carrying `DEMO_DATA.md` is synthetic demo data and every
page says so; `python -m tests.shinka_demo <dir>` builds such a Workspace.

## Staged data intake wizard

Use **Import data** in the Factors library or the link in **New factor** to
open `?view=data-intake`. With `--allow-actions`, its four steps select only
Workspace staging candidates, preview column mapping and declared market
clock, run deterministic quality diagnostics, and bind a new or pristine
existing Factor Project through `project.intake`. With actions off it shows
the shared read-only state and an enable command.

Quality tables expose pass/warn/fail checks and first examples for each asset,
including missing scheduled bars, zero volume, jumps, gaps, duplicate/order
errors, price/OHLC errors, delisted-universe coverage and timestamp alignment.
Unknown coverage/calendar authority remains unknown. Diagnostic inspection is
read-only and needs no confirmation; snapshot intake previews exact argv and
requires a separate acknowledgement and confirmation, then records a job audit.

CSV packaging is daily V1; existing audited package versions retain strict
Core contracts. Raw bytes remain unchanged under staging, mapping is recorded
in a content-addressed staging bundle, and Core owns the Project-local snapshot.
No Run, Session or trading action starts here. See
[[docs/design/studio-data-intake]] and [[docs/OPERATOR_GUIDE]].

## Open a Workspace

```bash
aq studio serve .
```

The server binds to `127.0.0.1:8765`, opens the default browser, and runs until
interrupted. Use a different local port or suppress browser opening with:

```bash
aq studio serve . --port 8877 --no-open
```

A direct Project path is also valid. A Workspace can be restricted to one
Project with `--project ID`.

## Hosted by a supervisor (OpenAlice)

See [Harness-managed launch](#harness-managed-launch) above for the contract.
V3 adds one optional field: under managed launch the snapshot carries
`host: {"kind": "harness", "capability": "studio"}` so the frontend can adapt
(for example hide the in-process Assistant). Standalone snapshots have no
`host` field. `GET /api/v1/workspace` carries the same `host` object. When it is
present the studio-app hides the Assistant rail and tab entry, the "Ask
Assistant" button and the Assistant route (a direct visit shows one read-only
note that research runs in the host's Agent session). Standalone Studio is
unchanged. Notes: [[docs/design/openalice-hosting]].

## Local actions (opt in)

```bash
aq studio serve . --allow-actions
```

`--allow-actions` is off by default, so the default server is byte-for-byte
the read-only server described elsewhere in this guide. When set, the startup
banner prints `Mode: local actions enabled` and the server accepts four
actions: `experiment.evaluate`, `session.start` and `session.check`, which run
the existing `aq experiment evaluate`, `aq session start` and `aq session check`
commands as child processes, and `candidate.save`, a controlled in-process
write. Studio never imports a Core mutator; the child `aq` process writes
exactly what it would write from a terminal. The only files Studio itself
writes are its append-only audit log `.autoquant/studio-actions.jsonl` under
the served directory and, through `candidate.save`, the single file
`factors/candidate.py` in a Session worktree or the eligible `initial` candidate described below. `session.start` and
`experiment.evaluate` need a second confirmation because they open or extend a
trial family; `session.check` and `candidate.save` spend no trial.

`candidate.save` replaces the candidate source only when the SHA-256 the editor
loaded still matches the file on disk, writes atomically, keeps the bytes
exactly as given, and records only hashes and byte counts in the audit log. The
read route `GET /api/v1/candidate?project=P&session=S` returns the candidate
source, its SHA-256, and whether it is editable; it also works without
`--allow-actions`, where it is always read-only. The design, exact contract,
threat model, and later slices are owned by
[[docs/design/studio-local-actions]].

**Repair after a failed first baseline.** When the bound Factor Study has only failed attempts Core classes as `repair-required` (a `scientific-limit` failure stays closed) and the Project has no Session, read `GET /api/v1/candidate?project=P&session=initial` with actions enabled. Save the corrected source (a non-trial write):

```json
{"actionId":"candidate.save","project":"timing","confirm":true,"params":{"session":"initial","source":"<corrected Python>","baseSha256":"<64 lowercase hex characters from the read>"}}
```

Success returns `data:{"sha256":"<digest of saved bytes>","bytes":123}` (example length). A changed base gives `409 studio.conflict`, an ineligible initial candidate gives `409 studio.blocked`, and missing confirmation gives `400 studio.confirm-required`. A successful Run or any Session closes this recovery path. Preview `{"actionId":"session.start","project":"timing","params":{"study":"ohlcv-factor-quality"}}` separately, then submit the same body with `confirm:true`, `secondConfirm:true` and the fresh `commandHash`. Neither reading nor saving spends a trial. The ordinary preflight, trial-family gate and failed Run history remain in force.
The initial read returns `data:{path,source,sha256,bytes,editable:true,blockedReason:null}`. `baseSha256` is the digest of the current canonical file, not the earlier Run. `409 studio.busy` denotes an occupied Project slot; `422 validation.failed` covers invalid `params` (`schema.source`, `schema.source-size`, `schema.base-sha256`, or `schema.unknown-field`). Do not supply `study` on the save.

Guards, all enforced server-side:

- `--allow-actions` is refused with a non-loopback `--host`.
- Every request (GET included) must carry a `Host` of `127.0.0.1:<port>`,
  `localhost:<port>`, or `[::1]:<port>`; anything else is `403 studio.host`.
- A random per-process token is delivered only in the snapshot, workspace, and
  project responses as `actions.token` (never written to disk). Every action
  and job route, including GETs, requires it in the `X-Studio-Token` header.
  Without the flag the responses carry no `actions` key and no token exists.
- POSTs also need `Content-Type: application/json`, an `Origin` equal to an
  allowed host when present, and `Sec-Fetch-Site` of `same-origin` or `none`
  when present.
- Nothing starts on first click: `POST /api/v1/actions/preview` returns the
  exact argv, a command hash, and trial N of M; `POST /api/v1/actions` must
  echo that hash with `confirm: true` and `secondConfirm: true`. A hash made
  stale by any change to the Project is `409 studio.stale-preview`.
- One active job per Project (`409 studio.busy`), a 15 minute timeout, output
  capped at 256 KiB per stream (the tail is kept and `truncated` is set), a
  scrubbed child environment, and cancel that terminates the whole process
  tree (`taskkill /T /F` on Windows).

Routes (all JSON; success is `{"schemaVersion":1,"ok":true,"data":...}`):
`GET /api/v1/actions`, `POST /api/v1/actions/preview`, `POST /api/v1/actions`
(`202` with `jobId`), `GET /api/v1/jobs`, `GET /api/v1/jobs/<id>`, and
`POST /api/v1/jobs/<id>/cancel`. Job state lives in server memory only. The
browser confirm dialog and progress panel are a later slice; until then the
routes are driven by the documented contract and the CLI remains the fallback.

The repository clone is already a Workspace and opens with the checked-in
`sample-research-desk`. The Workspace rail shows the effective Projects path
and labels an active `autoquant-workspace.local.json` as `LOCAL OVERRIDE`;
the top source label makes the same distinction from the checked-in Workspace
manifest. This is observation only—Studio never selects or rewrites the
configuration.

The same top source label also shows `AQ <version>@<short-commit>`, with
`+dirty` when relevant. The snapshot carries the full current Harness identity,
including `buildProvenance`; Studio formats that verified Core data and never
probes Git or package metadata independently. See
[[docs/design/distribution-build-identity]].

The default bind is intentionally loopback-only. V1 has no authentication.
Binding `--host` to a non-loopback address is an explicit operator decision.

## Harness-managed launch

The repository-root `harness.json` lets a compatible Harness discover Studio
without an AutoQuant-specific SDK. OpenAlice or another compatible supervisor
executes the same public command from the Workspace root and injects one named
loopback port. A reproducible managed launch is:

```bash
HARNESS_CAPABILITY=studio \
HARNESS_HOST=127.0.0.1 \
HARNESS_PORTS='{"http":49321}' \
HARNESS_NO_OPEN=1 \
uv run --frozen --no-sync aq studio serve . --no-open
```

After the URL announcement, readiness is:

```bash
curl --fail http://127.0.0.1:49321/api/v1/health
```

Managed mode binds exactly the injected host and `http` port. Missing,
malformed, non-integer, boolean, zero, or out-of-range port authority fails
before listening. Missing or extra port names fail because `HARNESS_PORTS` must
match the manifest exactly. The host must be `localhost` or a canonical IPv4
loopback literal in `127.0.0.0/8`; wildcard, interface/public, arbitrary-name,
IPv6, whitespace, and malformed authorities fail before server construction.
An occupied port also fails; AutoQuant never selects a replacement. Explicit
`--host` or `--port` values must equal their injected values. Outside exact
`HARNESS_CAPABILITY=studio` mode, these
environment variables do not affect standalone behavior. Older
vendor-specific environment names are not managed-launch aliases.

The checked-in command assumes the source Workspace was independently prepared
with `uv sync --frozen`. It uses `uv run --frozen --no-sync` so capability
startup selects the repository-owned environment but cannot modify the lock or
synchronize dependencies. Missing preparation is a startup error; the
supervisor does not activate `.venv`, alter `PATH`, or repair the installation.

Standalone responses retain `frame-ancestors 'none'`,
`X-Frame-Options: DENY`, and same-origin resource policy. Managed responses
omit the latter two headers and allow framing only from `app:`, loopback HTTP,
`localhost`, and localhost subdomains; they never use a wildcard ancestor.
Mode is explicit process state, not a guess from the request `Host`.

The page, packaged assets, health/snapshot APIs, and polling all use the
current origin. Studio neither reads host authentication state nor redirects
to its injected bind address. There is currently no SSE or WebSocket route;
the supervisor needs only ordinary HTTP proxying for this Studio version.
## Navigation and home

The sidebar is organised by task. At the top is **Ideas** (the home page, with a
count), then the libraries **Factors**, **Strategies**, **Runs** and **Tuning**.
Under Ideas the sidebar lists up to three recently opened Projects; the list is
kept in the browser's local storage and is never sent to the server. Fixed at the
bottom are **Attention** (with a count) and **Settings**. The theme toggle stays
in the top bar. One Project is one idea, so a card or row title is the Project
name. `?view=projects` opens the Projects page, a table of every Project in the
Workspace; it is reached by URL and is not a sidebar item.

**Factors** offers **List** and **Cards** in the same library. Both use the
same search, verdict and split filters, sorting, and links to factor analysis.
The layout preference stays in the current browser. Cards show the published
validation rank IC and HAC t when available, plus the trial count and update
time. A dash marks an unavailable metric.

**Ideas** shows a one-row status strip (ideas, need attention, immutable Runs,
last Run) above a table with one row per Project: verdict, headline metric,
latest Run, trials counted and the next step from the Project brief. The verdict
cell lists each Factor Study's development verdict and each Portfolio Study's
state, as the libraries show them. Projects that need attention come first,
then the most recent Run. **New idea** opens a
dialog that explains what it would create; its Create button stays disabled
until a `project.create` action exists, and the dialog gives the
`aq project create` command to copy.

**Attention** (`?view=attention`) lists Projects that do not verify, active
Sessions that are stale, and any Workspace diagnostics, with the reason; with
none it says nothing needs attention. A stale Session (the installed Harness
differs from the one it recorded) is a Session state, not a Project error: its
Project stays valid, the Session record carries `stale: {code, reason}`, the
summary lists it under `staleSessions`, and Tuning shows it as needing a new
Session. Every command still refuses the stale Session itself. **Settings** (`?view=settings`) is read-only: whether actions are on
and how to enable them (`aq studio serve --allow-actions`), the action catalog,
the token state (the token itself is never shown) and the audit log location;
the Workspace path and Harness identity; the fixed research rules; and a link
to the Legacy Studio.

## What the page shows

The first viewport prioritizes:

- every discovered Project and its verification state;
- each Study's explicit request and single prior-Run evidence binding, and the
  terminal continuation selected by the same Core Agent Work Brief used by
  `aq orient`;
- pre-research request intake, locked dataset/provider/adjustment claims,
  requested assets versus research universe, baseline selection/audit/stress
  metrics, and the exact lifecycle command—Session start for iterative
  templates or fixed Run execution for Book Risk and Price Event Studies;
- active Sessions and current leader values;
- delegated caller questions, assets, direction, horizon, and Brief identity;
- running external Researcher phase and turn budget;
- KEEP, REVERT, and CRASH optimization trajectories;
- recent immutable Runs, Experiments, Campaigns, Research Reports, attached
  Independent Reviews, and Project Research Dossiers;
- factor Run summaries for validation one/five-bar IC, HAC strength, tertile
  spread, weakest chronological fold, maximum fixed-style overlap, test audit
  IC, and rank turnover;
- the latest successful Factor Run's verified IC path, fixed-horizon decay,
  quantile path, fold/regime/asset stability, style overlap, a Data coverage
  table (per asset: bars, first and last bar, input coverage and factor
  coverage, as the Run published them, or a plain statement that it
  published none), and turnover tear sheet;
- for the same Run, the per-split IC distribution (rank and Pearson: standard
  deviation, share of bars beyond 0.02 either side, histogram and lag 1 to 5
  autocorrelation), mean rank turnover, and, when the Run publishes a tear
  sheet, the statistics table by group with universe and spread rows and each
  group's index relative to the universe. Studio draws these numbers as Core
  publishes them and computes none;
- portfolio Run summaries for held-out IC, net Sharpe, signal-state change,
  hysteresis transition reduction, maximum asset return/risk contribution,
  attribution reconciliation, turnover, cost stress, and contextual liquidity
  capacity;
- the latest successful Portfolio Run's verified full-history growth,
  drawdown, exposure, turnover/cost path, current historical target/executed
  book, pre/post risk-governor targets and covariance forecast, recent
  mechanical transitions, final-book compliance and risk-only overrides,
  validation/test attribution, causal 1%/5%
  participation-capacity distributions, latest binding asset, and exact
  request-derived position/risk mandate;
- the latest successful Book Risk Run's reported-position volatility,
  effective risk bets, first-PC crowding, component-risk concentration,
  lookback stability, standardized reduction ranking, pair correlations, and
  unauthenticated-position authority warning;
- the latest successful Price Event Run's fixed event/timing policy, raw,
  complete, overlap-excluded, right-censored, and primary populations,
  conditional/reference distributions, uncertainty, event ledger, and
  no-trading authority warning;
- the latest successful Book Path Stress Run's complete-window population,
  worst non-overlapping fixed-unit episodes, worst-interim paths, and exact
  per-holding terminal return contributions;
- RL Run summaries for validation/test audit Sharpe, seed/fold dispersion,
  simple-baseline advantage, failure rate, and fold × seed coverage;
- a bounded Session decision matrix comparing baseline, recent candidates, and
  current leader across fixed validation, robustness, implementation, and
  test-audit metrics;
- Session selection split, Project-family unique strategy trials, duplicate
  executions, reproducibility, visible-test role, external-holdout
  requirement, and Core-authored selection adjustment;
- request → lane Reports → Project Dossier readiness and exact copyable
  headless commands;
- the latest attached Independent Review's target Report, conclusion, four
  evidence-class counts, and exact verification command; detached Reviews stay
  outside Studio because their contract leaves the Workspace unchanged;
- the current Run Report correction's exact prior Report, governing Review,
  durable reason, and lineage depth, derived from verified append-only state
  while the superseded Report remains inspectable;
- a three-lane Research Cockpit showing Factor validation IC, costed Portfolio
  validation Sharpe, RL validation advantage versus the best selected
  baseline, lane phase, evidence-gated admission, Session progress,
  shared-source conflicts, stale evidence, and the exact recommended next
  command;
- a first-position decision brief rendered from the exact Core
  `AgentWorkBrief` and hash also returned by `aq orient`; JavaScript formats
  its review copy but does not choose the focus, edit root, reason, or next
  action; its origin label distinguishes delegated request, verified fixed
  Project request, maintained research brief, and local manifest fallback
  without rereading or trusting files in JavaScript; when fixed candidate
  preflight is available, this same object routes
  edit → bounded Check → formal Experiment and exposes the exact current Check
  id/status without granting selection or trading authority; it separately
  renders the latest immutable Experiment/verdict/Run and its preceding Check
  after leader restore or Session completion; after KEEP it
  distinguishes a settled leader from a newer worktree edit, makes executable
  guarded promotion primary only for the settled leader, and preserves the
  delegated Report gate; for a focused Factor edit it also renders the exact
  base interval, completed feature intervals, timestamp/panel/target-clock
  semantics, causal context-visibility rule, interval-authority rule, and legal
  component roles from Core's `candidateContract`, never from browser inference;
- a Research Agenda directly beneath the decision surface, rendering the exact
  Core-ordered Factor, Portfolio, or governed-RL experiment briefs from that
  same hashed work brief, including hypothesis, editable target, optional
  declared components, typed validation evidence, required checks, and stop
  conditions; a completed Book Risk or Price Event audit instead shows a
  closed descriptive agenda with no candidate moves; JavaScript never creates
  or reorders moves; it renders Core's exact `moveRole`, including an
  `OPTIONAL FOLLOW-UP` label after a completed or reviewing trial has no
  required primary action;
- a frozen external-holdout panel when present, showing the exact source
  Dossier, source-end/strictly-later-start boundary, imported lane set, and
  source-versus-later objective/delta cells from Core; it distinguishes
  `completed` Runs from an `assessed` handoff, exposes bounded comparative
  evidence, and renders the immutable Agent declaration without coloring a
  lane as a Core or production pass or converting the audit into trading
  authority;
- one selectable Book Risk, Book Path Stress, Price Event, Factor, Portfolio,
  or RL evidence
  workbench at a time, keeping the complete bounded explorer available without
  rendering all long reports into one page;
- fixed Study catalog and Project research program;
- category-level diagnostics when evidence cannot be verified.

The browser polls a bounded snapshot every four seconds while visible. Manual
refresh remains available. Running Campaign progress is visibly labelled
mutable; completed evidence is loaded and hash-verified by Core.

Every valid Project snapshot includes `agentWorkBrief` and
`agentWorkBriefHash`. The brief is the shared AI-operator/human-reviewer
contract: Studio's Current Research Decision card and the CLI cannot disagree
about the active question, reason, next lifecycle action, or bounded experiment
order. Agenda moves remain diagnostic-only and cannot execute themselves.
Their current-guidance/optional/unavailable presentation comes from the same
hashed Work Brief rather than browser inference.
Detailed Cockpit and evidence panels remain richer read models and do not
broaden its filesystem or trading authority. See
[[docs/design/evidence-driven-research-agenda]].

Run cards are diagnostic projections, not replacements for full evidence.
Factor cards show the bound return/risk outcome, strength, decay, monotonic
spread, stability, style overlap, and test audit evidence beside the headline
score. Portfolio cards show signal
churn, hysteresis effect, contribution concentration, risk-governor
activation, and reconciliation.
RL cards show implementation, dispersion, failure, and baseline comparison.
Exact nested metrics, decision ledgers, daily slices, models, training
histories, actions, and artifacts remain in the verified Run.

The Reported Book Risk Explorer is the dedicated existing-holdings view. Core
first verifies the frozen external-reported baseline, any caller-specified
hypothetical books, and every cross-artifact relationship. Studio then shows
the primary-window summary, 63/126/252-bar stability, per-asset signed and
absolute component risk, one-percentage-point reductions toward cash, pairwise
correlations, rolling crowding context, primary-window static-weight equity
and drawdown evidence, and a same-window scenario table. Runs from before
`0.8.19` remain visible with drawdown explicitly unavailable.
For every supplied book the scenario panel exposes volatility rank and delta,
HHI/effective-bet deltas, largest contributor, and primary-window per-asset
weight/risk-share changes. The rank orders only the supplied books; it does not
search or select weights. Studio never substitutes Portfolio model targets,
authenticates a supplied book, optimizes a replacement portfolio, or creates
an order. Its Handoff card terminates at an Agent-owned written answer,
reports the supplied scenario count, and offers the read-only Explorer only as
supporting evidence access; it must not
reuse an iterative template's Session affordance. Use
`aq run book-risk <path> --run ID --points N --json` for the exact read model.

The Price Event Explorer is the dedicated fixed conditional-history view.
Core verifies the immutable Run, derived event authority, exact timing and
return ledger, overlap treatment, reference population, statistics,
uncertainty, and conclusion before the browser receives data. Studio shows the
frozen event clock, sample populations, primary versus unconditional and
matched-reference comparisons, and every event row including exclusions and
right censoring. Its Handoff card terminates at read-only Run review and never
offers a Session, threshold search, event-label inference, Order, or trading
action. The Handoff has no primary CLI task and keeps the Explorer supporting.
Use `aq run event-study <path> --run ID --json` for the exact read model.

The Portfolio Decision Explorer is a bounded projection, not a browser-side
CSV reader. Core first verifies the immutable Portfolio artifacts,
reconciles the complete chronology, and then deterministically samples 180
display points. Performance and exposure are alternate views of the same
verified path. Validation is the selection split; Test audit is visibly
diagnostic and does not enter selection. The latest book is historical
research state, not account holdings or an instruction to trade. Use
`aq run portfolio <path> --run ID --points N --json` for a specific historical
Run or a different bounded point count.

The Portfolio Allocation Explorer is the dedicated fixed construction view.
Core first verifies and rederives the immutable ERC candidate and complete
fixed-weight reference paths. Studio shows validation-only comparison, solver
tolerance and cap-gap counts, validation split within-tolerance rate and latest
eligible construction decision, latest overall target/executed/reference
weights, forecast volatility, and a sampled return path. Relative-performance
status and ERC construction fidelity are visibly separate claims. Its Handoff
has no primary CLI task, explicitly asks the Agent to write and return the
answer, keeps the Explorer supporting, and never offers Factor, RL, Session,
Order, or trading actions. Use
`aq run allocation <path> --run ID --points N --json` for the exact read model.

The Strategy Viability panel leads the Portfolio detail with the ordinary
quant-research question: where did the edge stop? Its validation-only chain
shows factor rank IC, gross portfolio Sharpe, annual turnover/base and
break-even cost, and post-cost Sharpe. The supporting strip shows the
0/base/25 bps curve, positive-month breadth, maximum underwater bars,
performance without the best five days, and extra-delay Sharpe delta. Test is
shown separately as visible audit and never changes the stage or research
focus. JavaScript receives the diagnosis from Core and does not infer or tune
it.

The Signal Monetization panel starts from the same verified prediction mode.
Its disclosure names the normalized-intent construction before showing the
intent → sized → governed → executed gross → executed net additive chain.
Explicit two-asset relative value uses its capped complementary pair even when
unused budget remains Cash; ordinary cross-sectional dollar-neutral intent
still requires full side breadth. JavaScript only formats Core's reconciled
diagnosis and cannot infer a failing layer, choose parameters, or create a
trade.

The Current Mechanical Decision panel precedes the path/book detail. Its four
stages show current signal-state changes, raw-to-risk-governed gross target,
proposed one-way turnover versus the fixed no-trade band, and whether the
historical book changed. Each asset row shows current percentile/event, every
next transition permitted by its state and Mandate, the percentile-point
buffer to those boundaries, raw/governed target, drifted/executed weight, and
the actual execution reason. The buffer holds peer ranks fixed only to explain
current state; it is not a price target, trigger probability, order, or account
position.

The Position Sizing Anatomy panel then explains the unequal historical
weights. Side cards show configured and funded budget, active breadth,
strength, cap capacity, capped names, and unfunded gross. The asset table
follows score → conviction → trailing volatility → inverse-volatility
strength → uncapped proportional weight → cap/water-fill raw weight →
governed/executed weight. It keeps the simple diagonal risk-budget heuristic
separate from covariance-aware component risk and identifies concentration in
the executed book. Every value comes from the Core projection; JavaScript does
not allocate, optimize, or recommend a position.

The Diversification & Correlation Breakdown panel asks whether those names are
independent risk bets or one crowded trade. Core supplies current effective
risk bets, observed covariance volatility, and a fixed 25% / 50% / 100% ladder
toward perfect position-aligned correlation. Validation and visible test cards
show the ceiling-breach rate at each rung; the asset table separates signed
component contribution, absolute concentration share, and terminal stress-risk
share. JavaScript formats this verified object and never estimates covariance,
assigns scenario probability, selects a Run, or resizes a position.

For request-driven Portfolio evidence, the mandate strip distinguishes the
research universe from assets authorized as positions. It shows direction,
long/cash, short/cash, dollar-neutral, or explicit asset-role family, each
asset's position role, long/short side limits, gross/cap, benchmark, and locked
identity. It also shows the fixed annualized volatility ceiling. The
current book discloses raw target → governed target, forecast volatility →
governed volatility, scale, and status; the validation summary shows how often
the ceiling bound. It separately shows whether the final executed path breached
and how often risk overrode no-trade. The same summary shows the 1% capacity p10 and trade-date
coverage; the book cites the latest rebalance capacity and binding asset.
Those values are an OHLCV dollar-volume envelope, not impact, fill, or live
capital evidence. Context-only assets remain in factor/risk evidence but are
dimmed in the book and always have zero target. These values are verified by
Core; Studio does not estimate covariance or choose risk. The reported cash
field is unused research gross budget, not Broker account balance.

The Mechanical Position Lifecycle panel switches between validation selection
and visible test audit. It shows complete-episode count, win rate, median
holding bars, payoff, intent mismatch, cumulative-contribution MFE/MAE,
per-asset episode contribution/cost, and recent episode rows. Left/right
censored split segments remain visible but never enter complete-episode
win/payoff statistics. Core reconstructs and verifies the rows from the exact
decision ledger before Studio receives them; the browser never invents trades
or compounds an episode as an isolated account return.

The Mechanical Parameter Neighborhood panel switches between validation
context and visible test audit. It shows the fixed five signal profiles across
`0%`, `5%`, and `10%` one-way no-trade bands, outlines the ordinary base cell,
and reports positive-Sharpe/sign-agreement rates, worst local degradation,
turnover, cost, and signal-transition ranges. Color encodes the sign and
magnitude of each cell's net Sharpe; it does not crown a winner. All 15 cells
are predeclared, context-only evidence and cannot change KEEP/REVERT. Core
reconstructs every value from the immutable daily neighborhood artifact before
the browser receives it.

The Session Decision Matrix is also a Core projection. It verifies the
immutable Session/Experiment/Run chain, then compares a bounded set of
baseline, candidate, and leader trials using a fixed family-specific metric
dictionary. Preference arrows make lower-is-better risk and cost fields
explicit. The Selection view excludes test rows from the comparison; the Test
audit view reveals them without changing verdicts, leader choice, or the
validation-only non-dominated set. Context such as hysteresis policy state,
position lifecycle, liquidity capacity, and executed-risk intervention is
display-only, and
failed trials remain visible as
unavailable evidence.

The Studies & Runs catalog also preserves failed baseline attempts. Each card
shows the Core-verified `failureDisposition`, summary, and error codes. The
shared Agent Work Brief distinguishes `scientific-limit` from
`repair-required`, exposes the same immutable Run id as CLI orientation, and
never converts either state into a browser-inferred retry. A reported
scientific limit is terminal for that exact fixed Study; its failed status does
not open a Factor/Portfolio/RL gate.

The Session rail, handoff board, trajectory disclosure, and Inspector share
one Project-wide research-family projection. Starting another Session cannot
reset the unique-source count. The browser formats Factor family-wise p-values
or Portfolio PSR/DSR evidence supplied by Core; it does not derive trial
families, calculate corrections, or turn a diagnostic pass into a trading
verdict. Governed RL explains why its dependent fold/seed aggregate has no
valid single-path DSR.

The Factor Evidence Explorer verifies and reconciles the fixed immutable
Factor artifacts before sampling a bounded timeline. Humans may switch between
rank/Pearson IC and fixed-tertile paths, request-bound diagnostic forward
horizons, validation and test audit, and fold/regime/asset/style stability.
The Run-bound `factorOutcome` labels each path as forward return or forward
realized risk; Studio does not infer target meaning from the candidate.
The same verified projection exposes the Factor Population's
prediction/context roles, evaluation mode, and explicit evaluation-only
authority. It never infers Factor targets from Portfolio position roles, and a
standalone Factor Run need not contain a Portfolio Mandate.
For cross-sectional evaluation, the projection declares fixed tertiles
available. For single-asset temporal or two-asset relative-value evaluation,
Studio labels Quantiles as protocol-unavailable, exposes the Core reason, and
disables that tab rather than presenting null tertiles as a data failure.
The primary horizon is marked explicitly. Those controls format the Core
object; JavaScript never parses CSV, re-bins assets, selects a horizon, or
turns diagnostic evidence into an acceptance gate. The exact headless
`aq run factor` command is copyable from the disclosure footer.

When the exact current Factor leader has an absolute primary-horizon
train/validation mean rank-IC gap of at least `0.20`, the decision brief shows
both values and the disclosed visibility threshold. Core supplies that field;
Studio neither computes the contrast nor turns it into a gate. Validation
remains the selection split.

Declaring Runs also show a component panel sourced from the verified Core
projection: validation raw IC, closest train peer and residual IC, fixed-blend
removal delta, test audit, and strongest/redundant summaries. The panel labels
metadata as candidate-declared and says that leave-one-out applies only to the
fixed equal-rank diagnostic blend. It cannot infer pandas column use, alter the
final-factor score, create RL actions, or authorize a position.

The RL Policy Evidence Explorer verifies and reconciles the governed RL
artifacts before showing a claim. It leads with validation value-add versus the
fixed Judge's selected baseline rather than raw Sharpe. Humans may switch among
fold/seed performance, complete training histories, and fixed-sleeve action
allocation, and may reveal test as visibly audit-only evidence. All declared
seeds and their executed-book compliance remain present. New Runs also expose
that the Harness learner was frozen by a train-only blocked stability audit
before validation; legacy Runs label the learner without inventing this
provenance. The headline seed statistic is the maximum within-fold seed
standard deviation; exact-consensus fold count is reconstructed from complete
validation action paths, not score equality. It does not confuse cross-fold
regime differences with seed instability. JavaScript never
selects a seed, substitutes a baseline,
trains a model, or interprets absent state. The exact headless `aq run rl`
command is copyable from the disclosure footer.

New rationale evidence adds a Policy Behavior & Decision Rationale panel. It
shows split-bounded action-run persistence, transitions/retention, one-bar
churn, uncalibrated Q-margin/tie evidence, action-conditioned outcomes,
dominant linear margin drivers, and representative low/high-margin choices.
Every chosen-versus-runner-up contribution is rechecked against frozen model
weights and the immutable action ledger. It is not probability, confidence,
causal importance, or promotion/trading authority; legacy Runs state that the
evidence is unavailable.

The delivery cards and Inspector distinguish optional caller-supplied host
context from authenticated provenance. The current schema can preserve
OpenAlice origin fields, but Studio does not require them for local work. Copy
buttons only write an exact Core-generated CLI string to the local clipboard.
They do not invoke the command or mutate the Project.

When a delegated lane has a current Report and retains its baseline, Studio
shows Core's exact `session complete --report ...` command. The browser only
copies it. After CLI completion, the Session is terminal, active-writer counts
and Program conflicts fall away, and its Report/Dossier evidence remains
immutable and visible. A KEEP lane exposes promotion instead; Studio never
chooses between source adoption and baseline retention.

For a canonical request-driven Research Program, the delivery board is
Project-level even when a Session is selected. It shows current lane Report
coverage, dynamically required blockers, gated/optional omission, and whether
the immutable Dossier is blocked, ready for Agent synthesis, or already
current. Studio loads this state through the same Core Dossier functions used
by CLI. It never composes Reports or authors the synthesis in JavaScript.

The Research Cockpit consumes Core's `progression` projection. It labels the
current Factor focus, Portfolio locked by Factor evidence, and RL locked by the
simple Portfolio baseline without deriving pass/fail from metric signs. A weak
Factor can therefore produce a published one-lane early-stop Dossier while the
downstream workbenches remain locked (read-only evidence views). Once both required gates pass, the
deliverable is complete and governed RL is presented as an optional complexity
challenge rather than mandatory program completion.

When the latest Portfolio Report contains frozen leader-decision support,
Studio shows a compact proof strip with the historical decision timestamp,
state-change count, proposed turnover versus the no-trade band, final gate,
cap count, component-risk HHI and largest contributor, and `authority none`.
When present, the next line freezes the validation viability stage, research
focus, and gross/net Sharpe.
This is the Report summary projection, not a browser calculation or a live
market/account state. Full per-asset conditions and weights stay in the
canonical Report/Dossier Markdown and Portfolio explorer. Reports predating
newer snapshots show only the proof they actually froze; legacy Reports show
no invented strip.

For a multi-Study Project, the hero and Inspector use comparable cross-lane
validation readouts instead of promoting the latest Run's absolute headline.
In particular, RL is summarized by value-add versus the Judge-selected
baseline, not raw RL Sharpe. Negative values can be labelled adverse; positive
signs remain descriptive and are never treated as browser-authored acceptance
or promotion decisions. The recommended next lane and command are projected by
Core.

Selecting Factor, Portfolio, or Adaptive Policy evidence also aligns the
Inspector to that lane's latest Session and Report. This prevents a Portfolio
chart from appearing beside RL Session authority while preserving the
Project-level Dossier delivery above it.

The Portfolio explorer also shows target-translation robustness. Temporal and
relative-value Runs present the fixed 40/60/120 validation profiles, their
active-state agreement, target-weight delta, and net Sharpe beside an explicit
no-window-selection disclosure. Cross-sectional Runs show not applicable;
older Runs show unavailable. The browser consumes the strict Core projection
and never recomputes or promotes a profile.

For a request-driven Project with no Session, the delivery board shows
`research mandate → dataset → immutable baseline → report or iterate`. The hero promotes
the latest verified Run's decision metrics over generic object counts, and the
Inspector presents request scope, dataset authority, baseline evidence, and a
copy-only Run-report or Session-start command before the long research program.
If a Project-owned Run Report already exists, Studio projects it as immutable
decision support while truthfully showing zero Sessions, Checks, and
Experiments. Positive values are not coloured as success without a fixed pass
threshold; negative return/risk evidence is visibly adverse. Once the
delegated Session exists, its established `request → governed evidence →
decision-support report` projection takes precedence over an older Run Report.

### Metric definitions and reading order

Every number on the Factor workbench and answer card, the Factor evidence tabs,
the Run page, the Portfolio page, the library cards and the headline stat
chips has a "?" that opens its definition in the shared `Info` popover. The
definitions live in one bilingual catalogue,
`studio-app/src/metrics/catalogue.ts`, keyed by stable metric id: a short
label, a one-sentence definition, how to read it (direction, typical ranges,
caveats), how AutoQuant Core computes it, and optional reference libraries
(Alphalens, JoinQuant `jqfactor_analyzer`). The wording is AutoQuant's own and
states where Core differs from those libraries, for example the Newey–West
lag of 5 in cross-sectional mode. Core publishes annualized long-short and
tear-sheet figures only when the Study froze bars per year. The optional Bars
per year field on the data-binding step overrides the intake clock default;
Studio scales nothing. The popover adds
the page's own context (protocol semantics, minimum observations, benchmark
value) beneath the static definition. Catalogue text is static, so an
explanation never quotes a Run value and cannot reveal a hidden test number.
Verdict reasons carry the definition of the number they quote.

The Factor answer card has a collapsed "How to read this answer" disclosure
with a fixed order: the verdict word, what was tested and on which split, the
focal numbers, trials and the family-wise adjustment, and what is hidden and
why. It uses only values the card already shows.

`node studio-app/tests/run-idea-answer.cjs` renders the main pages in English
and Chinese and fails when a rendered metric tile, stat chip, numeric table
column or metric row lacks a catalogue entry with complete English and Chinese
text, or when a catalogue entry is unused.

## Machine-readable snapshot

Agents and scripts can inspect the same normalized observation without
starting a server:

```bash
aq studio snapshot . --json
aq schema studio-snapshot --json
aq schema campaign-progress --json
aq schema factor-diagnostics --json
aq schema factor-population --json
aq schema portfolio-diagnostics --json
aq schema portfolio-mandate --json
aq schema rl-policy-diagnostics --json
aq schema research-program-status --json
aq schema dossier-status --json
aq schema session-completion --json
aq schema session-decision-matrix --json
```

Read-only HTTP routes include:

- `GET /`
- `GET /assets/studio.css`
- `GET /assets/studio.js`
- `GET /api/v1/health`
- `GET /api/v1/snapshot`
- `GET /api/v1/workspace`
- `GET /api/v1/project?id=P`
- `GET /api/v1/project-data-check?project=P` (fresh market-data verification)
- `GET /api/v1/run-chart?project=P&id=RUN[&b=RUN_B][&asset=A][&maxBars=N]`
  (the `aq run chart` payload)
- `GET /api/v1/run-feature-space?project=P&id=RUN[&bar=N][&asset=A]`
  (the `aq run feature-space` payload)
- `GET /api/v1/run-report?project=P&id=RUN[&split=S][&page=N][&pageSize=N][&points=N]`
  (the `aq run report` payload)
- `GET /api/v1/run-report/episodes.csv?project=P&id=RUN[&split=S]`
  (the `aq run report --episodes-csv` bytes)
- `GET /api/v1/run-analogs?project=P&id=RUN&start=S&end=E[&asset=A][&k=N][&forwardBars=N][&distance=D]`
  (the `aq analogs` payload)
- `GET /api/v1/experiment-sources?project=P&session=S&experiment=E`
  (`autoquant-experiment-sources`: for every file the verified Experiment's
  change record lists, the text its leader Run and its candidate Run froze
  under `sources/`. Each parameter is required exactly once. A side over
  256 KiB, a file past the 1 MiB response budget or non-UTF-8 bytes is marked
  `withheld` rather than truncated. An unknown or out-of-scope Project, Session
  or Experiment, a Run whose source hash differs from the Experiment, a file
  whose bytes differ from the change record and a path that resolves outside
  its Run, through a symlink or a directory junction, are refused with 422
  `validation.failed`)
- `GET /api/v1/run-sources?project=P&run=R` (read-only; no action token).
  The response is the Run's complete sorted candidate inventory, including
  unchanged files. It can be empty. Each parameter is required exactly once.

```json
{"schemaVersion":1,"kind":"autoquant-run-sources","project":"timing","run":"run-example","files":[{"path":"factors/empty.py","sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","size":0,"text":""}]}
```

`path` is relative to the frozen `sources/` tree; `sha256` and `size` describe
the original bytes. A withheld row retains all four keys, sets `text:null`
and adds `"withheld":"too-large"` (over 262144 bytes), `"over-budget"`
(over the remaining 1048576-byte response budget) or `"not-utf8"`, in that
order. Withheld files spend no budget and are never truncated. These are
presentation limits, not limits on Core's integrity verification. Studio
returns no Judge, dependency, data file, split metrics or live source.

| HTTP | `error.code` | Condition |
| --- | --- | --- |
| 404 | `run-sources.not-found` | Unknown or out-of-scope Project, or unknown Run. |
| 409 | `run-sources.tampered` | Existing Run fails verification, including missing recorded bytes, inconsistent hashes and links. No partial inventory. |
| 422 | `validation.failed` | Invalid or repeated required query parameter; `error.issues[].code` is `run-sources.query`. |

404 and 409 use `{"schemaVersion":1,"ok":false,"error":{"code":"run-sources.tampered","message":"Frozen Run evidence did not verify","issues":[]}}`
(409 example). A 422 issue is `{"path":"run","code":"run-sources.query","message":"Exactly one run is required"}`.

There is no arbitrary file, shell, command, mutation, Experiment, or promotion
endpoint. Browser responses use a restrictive Content Security Policy and do
not enable cross-origin access.

## Authority

Studio is not an evaluator. It calls the same Core loaders used by CLI:

- invalid completed evidence is omitted and diagnosed rather than displayed as
  fact;
- Session authority issues remain visible;
- mutable progress cannot create a metric or verdict;
- the browser cannot author analysis or publish a Research Report or Dossier;
- the browser cannot bind, execute, or reinterpret a frozen holdout; it only
  renders Core status, the verified Agent Assessment, and copyable CLI
  authority;
- without `--allow-actions` no browser interaction changes a Project; with it,
  only the allowlisted action layer can start the existing `aq` command and the
  browser still computes no metric or verdict.

The durable boundary and known gaps are in
[[docs/design/studio-observation-surface]].

Shared page building blocks (two-pane workbench shell, tabs, action row, chart card,
metric grid) and the `?view=kit` gallery are described in
[[docs/design/studio-workbench-kit]].

## Surface gallery for a UI review

A Studio UI review covers secondary surfaces (menus, filter panels, column
choosers, dialogs, drawers, popovers, the command palette), not only pages.
The surface gallery opens every route and every secondary surface on it at the
review widths and writes one browsable page of screenshots:

```
pnpm --dir studio-app gallery                                  # serves this checkout's Workspace itself
pnpm --dir studio-app gallery --workspace D:\path\to\workspace # another Workspace, with this checkout's code
pnpm --dir studio-app gallery --routes factors,tuning          # re-check a few routes, views or Projects
```

Without `--url` the gallery starts `aq studio serve --allow-actions` from this
checkout (built bundle included, so run `pnpm build` first), and dialogs show
their real action previews; it clicks only openers, never a confirm button.
`--url <origin>` must be such a Studio too: through a Vite dev proxy Studio
refuses action previews (another origin), and the gallery reports each refused
preview as a failure.

Defaults: desktop widths `1440,1280,900,800` at height 900, `--lang zh-CN`,
`--theme dark`, output in `D:\tmp\studio-gallery\<timestamp>` on Windows (else
the system temp folder). `--projects a,b` keeps the Workspace pages and those
Projects' pages; `--routes` limits the run to routes, views or Projects;
`--include-help` also opens
every "?" help popover; `--concurrency` sets how many widths run at once
(default 2). Page shots are full-page (the window grows until neither the page
nor a pane scrolls, 6000 px at most); surface shots are the window. Nothing is
pictured while it still says "Loading…": that is a failure, and a Studio
timeout gets one more try first. Open the printed `index.html`: routes and
their surfaces on the left, one row of widths per surface, click to enlarge.

An element that opens a secondary surface carries `data-surface="<id>"`
(kebab-case; buttons that open the same surface share it and only the first
visible one is opened). Help popovers add `data-surface-kind="help"`; shell
surfaces that look the same everywhere (palette, Display, New factor) add
`data-surface-scope="shell"` and are captured once per width. Any dialog, menu,
listbox, popover or drawer that never became visible on a route is listed as an
unreached surface: an opener without `data-surface`, a disabled opener, or a
dialog that only opens later in a flow. The command exits 1 when a surface is
unreached or failed, and prints the gallery path either way.

## Assistant (in development)

The assistant is OpenAlice. The Assistant page and the current-object drawer
open OpenAlice's AutoQuant desk in a new tab: the link uses `AQ_OPENALICE_URL`
when set, else OpenAlice's configured web port, else 47331, and the default
AutoQuant desk from OpenAlice's preferences (else its AutoQuant page). Start
OpenAlice with `openalice up` first. A Studio hosted by OpenAlice shows no
assistant. See [[docs/design/studio-assistant]].

**Host deep-link parameters.** `GET /api/v1/openalice` is read-only. With no query it still opens the plain desk URL. A contextual example (identifiers abbreviated):

```json
{"schemaVersion":1,"kind":"autoquant-studio-openalice-handoff","workspaceId":"desk","originSource":"configured-port","url":"http://127.0.0.1:3005/auto-quant/workspaces/desk?project=timing&study=ohlcv-factor-quality&run=run-EXAMPLE&intent=optimise","context":{"project":"timing","study":"ohlcv-factor-quality","run":"run-EXAMPLE","intent":"optimise"}}
```

Read `project`, `study`, `run`, `session`, `intent` and `check` from the URL query. Only supplied, verified identifiers appear. `intent` is `optimise`, `fix` or `build`. `check` identifies a recorded failing code on the selected Run or, without a Run, the current candidate's failed Session preflight. Messages, figures, source and test-split data are not parameters. IDs must resolve together in the served scope; when both Session and Run are given the Run must belong to that Session. Unknown, mismatched, sealed, repeated, blank or otherwise invalid inputs return `422 validation.failed`, issue `openalice.invalid-context`, without reflecting the input. Opening the URL does not create a chat, change code or authorize a trial.

Without a query the `context` key is absent. Intent alone is valid. Object IDs without a Project must resolve to one unambiguous Project. A safe failure code must both match the selected evidence and be one of these literals (braces list suffixes, not wildcards):

| Source | `check` codes |
| --- | --- |
| Either | `factor.{api,execution,mutation,type,alignment,numeric,non-finite,empty,nondeterministic,lookahead,components-api,components-nondeterministic,components-lookahead}`, `policy.{api,encoder,features,mutation,alignment,non-finite,bounds,nondeterministic}` |
| Failed Run only | `judge.{exit,timeout,spawn,output-missing,output-type}`, `factor.temporal-primary-{observations,candidate-variation,target-variation}` |
| Current failed candidate preflight only | `preflight.{exit,timeout,spawn,error}`, `preflight-error`, `process`, `output-contract`, `data.{universe,reference-contract}` |

Folded under it, a developer fallback uses local authenticated
Claude Code/Codex adapters, persistent conversations and inspectable aq actions.
They require local actions to be enabled. No provider API key is collected.

This is not yet an accepted full-automation release. Codex remains unavailable
until its tool closure is verified; arbitrary Python candidate execution is
blocked until process isolation exists. Supported candidate source writes use
aq candidate show/save. Live streaming/login/isolation canaries are still
pending. See [[docs/design/studio-assistant]] and [[plans/studio-assistant]].

## Factor overlap diagnostics

Factor answers and library cards show the strongest comparable Workspace peer's
validation correlation and residual rank IC, with bilingual catalogue help.
The Factor Evidence tab lists all peers and their immutable Run identities.
“Possible duplicate” is a display heuristic, never a Judge verdict. Historical
Runs without published validation pairs disclose unavailable evidence; Studio
does not rerun them. See [[docs/design/factor-redundancy]].

## Evaluated cross-section

Before binding, **Load table preview** shows the source, retrieval date, coverage
and available sections. Select a named universe to see how many dataset symbols
match, how many interval boundaries fall inside the window and how many observed
asset-days fall outside membership. **Confirm dataset** lists the rules Core accepted.

After binding, **Analysis parameters** shows the frozen settings before the
first Run. The split policy is known at this point; dated split results and
actual removal counts require Run evidence.

On a Factor result, open **Evaluated cross-section** to see the frozen protocol
under **Provenance**. Idea results also show the panel directly. It names the
universe, membership history, exclusions, listing-age threshold, winsorization
per tail and group label set. When a table was used, the panel shows its source,
retrieval date, fingerprint and section coverage. AutoQuant verifies the bytes,
not the historical accuracy of caller-supplied data.

Read the split tables from observed cells through first-removal reasons to
evaluated cells and finally cells paired with an outcome. Dropped bars are a
separate count from removed cells. Each numeric header has a keyboard-operated
definition. Counts and shares come from Core and are diagnostic only. A
positive Factor result can still have **Build strategy** disabled: Portfolio
does not carry the declared population or score transform.

The split-overlap report distinguishes earlier test dates used for selection
from earlier selection dates in this Run's test. An empty bounded Workspace
scan does not establish independence. **Compare** lists frozen protocol
differences separately from metrics; matching these fields is not a
comparability decision.

**New idea with these parameters** opens a new Project rather than changing the
original Study. Review the copied question, prediction assets and effective
window, select the staged data, and confirm Core's preview. Table-backed
settings can only be copied from a staged table with the frozen digest.

Studio shows measured evaluation stages for both a candidate Run and a fresh
Session baseline Run. Baseline marks cover the Run only: preflight is separate,
and Session creation can still fail after the Run is recorded. When Core reuses
an exact baseline it does not evaluate it again, so the job shows command-level
progress. A missing mark is not a completed stage. Runs started outside Studio
have no Studio stage timings. See [[docs/design/studio-local-actions]].

## Factor chart points on compact read surfaces

`GET /api/v1/runs` rows, `/api/v1/workspace` `projects[].library.factors[]`
and `/api/v1/run-compare` `factors[]` carry the exact Run's `curveKind` and
`points`, when available. Branch on `curveKind` **before** choosing axes:

- `long-short-growth`: compact points are `{timestamp,split,value}`. On a Run
  with a tear sheet, `value` is the published `grossCumulative`: a growth
  multiple before costs, starting from one **within each split**. `groups`,
  `long` and `short` beside the points identify the partition (for example
  `5`, `"Q5"`, `"Q1"`). Legacy-only Runs keep the three-group index compounded
  across splits. Compare retains its three-group `spread`, `low`, `middle` and
  `high` points from `quantilePath.cumulative`, explicitly marked `groups:3`.
- `rank-ic-by-horizon`: single-asset points are `{horizon,split,meanRankIc}`
  from `horizonProfile`, the bars of the Run hero. There is **no** timestamp,
  spread, growth multiple or P&L. Compare IC against zero, not one.

Test points require both an actual audit and its visible-diagnostic role. The
server filters splits before sampling. Declared curves keep up to 60 points,
including both drawable endpoints of each permitted split. Legacy curves keep
their evenly spaced sample through 60 points. Compare keeps the longer Run
path. Missing evidence yields no curve kind and absent or empty points.
The Project snapshot includes compact history figures only for its selected
Factor and Portfolio explorers. Use `/api/v1/runs?offset=…&limit=…` for older rows: only Runs
on the requested page need their explorer evidence. An old Run without that
evidence remains in history without a curve.

### Restart a stale Session with an editor draft

Use `session.start` with `{study,request?,restartFrom,source,baseSha256}`.
The last three fields travel together; `baseSha256` is from the stale
Session's candidate read. Preview substitutes `sourceSha256` and `sourceBytes`
for the text. Confirm with the same inputs, `commandHash`, `confirm:true` and
`secondConfirm:true`. The ordinary start job reuses or evaluates the canonical
baseline, then saves the draft **only** to the new Session worktree before it
releases the Project. It does not evaluate the draft. Poll `createdRefs.sessionId`
and `runId`, then GET the new candidate. If the save fails after start, the job
fails but its created refs remain valid; save to that Session rather than restarting.

### Latest prediction values

`GET /api/v1/factor-values?project=P&run=R&offset=0&limit=20` returns
`{kind:"autoquant-factor-values",projectId,runId,status,timestamp,split,rows,total,offset,limit}`.
Each row is `{timestamp,asset,factor}`; sorting is descending factor, then
ascending asset. `offset` is nonnegative; `limit` is 1–200. The anchor is the
last permitted bar with a finite primary-horizon rank IC or temporal contribution.
`published` means every prediction asset has a retained value at that bar.
`not-published` returns no rows (`total:0`), not an earlier validation bar or a
recomputed score. Without an evaluated bar `timestamp` and `split` are null.
A page beyond a published population retains `status:"published"` and its true total.

### Validation long-short figures

`validationSpread` on Factor library cards, history rows and Session trial
rows copies the validation row of the Run's `spreadSummary`. The header and
compact readers all use `tearSheet.splits.validation.derived.spread.gross`
when the Judge published a tear sheet, even when a reported value is null.
Those statistics cover every eligible bar, not just the sampled points.
Without a tear sheet the spread is the legacy three-group high minus low.
A compact long-short curve carries `compounding`: `"split-local"` when each
split's index restarts at one (tear sheet partition), `"continuous"` for the
legacy three-group path that compounds across splits. Draw split-local curves
one split at a time.

The block carries `groups`, `long`, `short`, `observations`, `meanPerBar`,
`sharpePerBar`, `totalReturn`, `maximumDrawdown`, `annualizedReturn` and
`annualizedSharpe`. Returns and drawdown are fractions. The `annualization`
object is `{"status":"declared","periodsPerYear":8760}` for an hourly 24/7
return Study that froze 8,760 bars per year. New fixed Factor intakes default
to the verified continuous base interval or the Portfolio session-clock
convention. Explicit declarations take precedence. Observed clocks without
a verified calendar do not supply a default, and neither does a session
package that covers a single session date. Existing Runs are not backfilled:
without a frozen basis the annualized fields are null and the status is
`not-declared`. A declared basis on a non-return outcome has status
`not-return-outcome`. History omits `validationSpread` without a spread;
the library field is null.

### Library cards are research lines

`/api/v1/workspace` and the Project snapshot publish
`projects[].library = {factors:[...], strategies:[...], factorReferences?}`.
`factors[]` has one card per Factor Study (`validation_mean_ic`) and
`strategies[]` one card per Portfolio Study (`validation_net_sharpe`), in the
Project's Study declaration order; each card names its `studyId` and
`studyName`. The Factor library and the Strategy library list these cards
across every Project, so a desk with both lanes appears in both. RL Studies
are in neither. A Study that is a research-program lane without a current Run
shows no other Run's evidence. The Ideas page reports each lane of a Project
separately.

### Which Run a Factor card describes

`library.factors[].runId` identifies the Run for its verdict, validation
figures, curve and completion time. The card uses the leader of its Study's
last verified Session in Core's Session list order.
The source is the same `session.leader.runId` that supplies
`decisionMatrix.session.leaderRunId`. A retained baseline has `role:"baseline"`;
another leader has `role:"leader"`. Without a Session the card uses the latest
Run (`role:"latest"`). An untested card has null `runId` and `role`.
When the leader differs from the latest attempt, `latestRunId` and
`latestVerdict` describe that attempt separately. Both verdict words use the
Core development rule with the adjustment for the respective Run.

Factor `runs[].history` and `/api/v1/runs` rows each carry their own `runId`.
History uses `roleScope:"attempt"`: `role` is `baseline` for the Session
baseline, `leader` for a candidate that became leader at its recorded `KEEP`,
and `latest` for the measured attempt otherwise. If a later Session reuses
the Run, its last Session reference supplies this context. `currentRole`
separately identifies the Study's **current** baseline, leader or latest Run;
it is null for an older non-anchor. For example an earlier REVERT is
`{"role":"latest","roleScope":"attempt","currentRole":null}`. Do not use
attempt roles to locate today's leader.
The history endpoint keeps the recorded Experiment verdict (e.g. `KEEP`),
not the library's development verdict (e.g. `Supported`).

### Archive or restore a Factor Project

`GET /api/v1/workspace` on a Workspace-wide server lists **all** archived
Projects separately from active `projects`. `GET /api/v1/project?id=P` reads
only `P`: its archive list contains `P` if archived, otherwise it is empty.
`kind` is the value in the Project's `autoquant.json`, or `null` when an older
manifest has none. For example:

```json
{"archivedProjects":[{"id":"timing","name":"BTC timing","kind":"factor","archivedAt":"2026-12-08T02:00:00Z"}]}
```

`name` uses the display override, then the manifest name. `archivedAt` is the
confirmed archive time in UTC, or `null` for a legacy archive with no recorded
time. Restore clears it. Neither operation moves evidence or changes trial counts.

Send `Content-Type: application/json` and `X-Studio-Token` on both requests.
For **archive**, POST this body to `/api/v1/actions/preview`:

```json
{"actionId":"project.archive","project":"timing","params":{}}
```

After the operator types the id and confirms, POST to `/api/v1/actions`:

```json
{"actionId":"project.archive","project":"timing","params":{},"commandHash":"<archive preview data.commandHash>","confirm":true,"secondConfirm":true,"confirmationText":"timing"}
```

For **restore**, use the same two endpoints with these respective bodies:

```json
{"actionId":"project.restore","project":"timing","params":{}}
```

```json
{"actionId":"project.restore","project":"timing","params":{},"commandHash":"<restore preview data.commandHash>","confirm":true,"secondConfirm":true,"confirmationText":"timing"}
```

Both previews return `data.confirmation:{"kind":"typed","expected":"timing"}`
alongside `requiresSecondConfirm:true` and the hash. `confirmationText` in the
confirm body is the operator's input, not an automatic echo. Missing or wrong
text or a missing second confirmation fails with `studio.second-confirm-required`.
An active Project job refuses the change (`409 studio.busy`).
Only `.autoquant/studio-projects/<projects-directory-key>/<id>.json` changes;
`writes` in the preview names its exact Workspace-relative location.

`project.describe` changes the Studio `name` and `description` of a Project,
not its manifest question or immutable Run labels. Preview with
`{project:P,actionId:"project.describe",params:{name,description}}`, then echo
the inputs, `confirm:true` and `commandHash`. The synchronous response contains
`{actionId,project,name,description}` and the current `archived` flag if set.
Both strings are single-line plain text (name 1–120, description 0–500).
An invalid or unreadable sidecar has no display or archive effect. The Workspace
returns one diagnostic with `category:"project-metadata:<id>"`, `path:<id>` and
`code:"studio.invalid-project-metadata"`. Describe or restore replaces corrupt
JSON atomically. Restore on a healthy, unarchived Factor Project is refused.
Archive and restore require a Factor Study. A Portfolio Study editing Factor
source belongs to the Portfolio lane and does not qualify.

### Session trial evidence

`GET /api/v1/session-trials?project=P&session=S` returns
`{kind:"autoquant-session-trials",projectId,studyId,sessionId,trials}`. A Session
tests candidate source revisions against a single fixed Study; it does not
publish a grid of candidate hyperparameters. `sequence:0` is the baseline,
followed by every Experiment, including REVERT and CRASH, not just the leader.
Run history and Session trials keep verified rows when optional figures cannot
be read. A failed integrity check drops the figures and adds
`diagnostic:{code:"studio.run-evidence-invalid",path,cause}` with Core's path
and error code. A reader failure without a Core issue uses the exception type
as `cause` and the Run id as `path`; an unavailable reader uses
`studio.run-evidence-unavailable`. A Run that never declared explorer evidence
has no curve **and no diagnostic**. Readable trial parameters remain available.
Each row has `trial:{session,run}`, `sequence`, `experimentId` (null for the
baseline), `role` (`baseline` or `candidate`), `verdict` (null or the Experiment
verdict), Run `status`, `sourceHash`, `objective:{metric,direction,minimumImprovement}`,
and `objectiveValue` (null for an unscored Run or any objective not named
`validation_*`). `parameters` comes from that
Run's frozen inputs: `window`, `universe`, and, when declared, `quantiles`,
`periodsPerYear`, `crossSection`, `primaryForwardBars`, `diagnosticForwardBars`
(including primary), `predictionAssets`, `evaluationMode`, and `costModel`.
Optional `curveKind`, `points` and `validationSpread` follow the compact Factor
contract above. There is no published Factor spread Sortino or temporal equity
to normalize. Applying a row passes its exact `trial` reference to `factor.variant`.
Portfolio trial rows with published performance instead carry `validationNet`
(`totalReturn`, `sharpe`, `maximumDrawdown`, `sortino`) and
`curveKind:"portfolio-net-growth"` with compact `{timestamp,split,value}`
points from the Run's train/validation net growth path. Like the Strategy
library, Portfolio trials withhold the test split even when a Run records a
visible audit. Portfolio rows are not Factor variant inputs.

`hypothesis` on each row is the decision-matrix label: `Fixed Session baseline`
or the Experiment's recorded hypothesis. When this server's job runner knows
of a queued or running evaluation for this exact Session, `liveTrial` carries
its `jobId`, `status` and `hypothesis` separately from the immutable `trials`.
No Run id, verdict or trial number is assigned in advance. CLI evaluations
have no Studio job state. Core's Session manifest has no `maxTrials` field;
`budget` is absent, not inferred from a desk-family, Campaign or Assistant limit.

### Create and run a Factor variant

`factor.variant` uses the same confirmed-action endpoints as `session.start`.
Example preview body:

```json
{"actionId":"factor.variant","project":"timing","params":{"study":"ohlcv-factor-quality","newProject":"timing-h5","changes":{"horizon":5,"referenceHorizons":[1,20]},"trial":{"session":"session-…","run":"run-…"},"confirmTrial":true}}
```

`project` is the source. `newProject` must be unused unless resuming the same
variant as described below. `trial` selects that
Session's frozen baseline or candidate (including reverted/failed candidates);
`session` instead selects a working candidate. Without either, the unique
active Session of the Study supplies the candidate, otherwise the canonical
Project does. Multiple active Sessions require an explicit selection. The
whole Factor source closure is carried, not just `candidate.py`.
Optional `params.title` sets the new Project's display name and request title
(1–120 single-line plain characters); otherwise it inherits the source request
title. The id is independent of this name. The runner deletes the staged
source-bearing job input before publishing a terminal job status.

`changes` is optional. Unchanged settings come from the bound Factor Lab
request and Study. All six Factor package schemas support variants:

| Field | Meaning |
| --- | --- |
| `window:{start?,end?}` | Override a requested bound; `window:null` clears requested bounds. |
| `horizon`, `referenceHorizons` | Primary forward bars (1–60) and additional sorted horizons. An empty array requests the primary only. |
| `quantiles`, `periodsPerYear` | Fixed group count and annualization basis. Null clears an explicit override; new intake applies its clock default where available. |
| `predictionAssets`, `assets`, `source` | Explicit prediction symbols, strict request asset records and an optional replacement staged package manifest. Otherwise the source package and original asset hashes must match. The package owns the full research universe. |
| `crossSection` | Complete replacement using the wizard's `table`, `universe`, `universeCoverage`, `allowStaticUniverse`, `exclude`, `minListedDays`, `winsorizeTailBps` and `neutralizeGroups` keys; null clears it. Inheritance requires a matching staged table digest when table-backed. |
| `costModel` | Null removes costs; `{model:"linear-traded-notional-v1",baseCostBps,portfolioPolicy?}` binds the rate. Supply a complete caller-owned `portfolioPolicy` if the source request has none. Only the new explicitly costed Study locks the request dependency. |

**Parameter availability.** `GET /api/v1/idea?project=P` returns `data.parameterSupport`.
`GET /api/v1/actions?project=P` returns the same object on the `factor.variant`
entry (`data.actions[].parameterSupport`). It is `null` without a bound Factor Lab,
or on the global catalog without a selected Project. These reads describe the
recorded binding; the action still verifies the actual bytes. Both the intake
and variant previews return `data.parameterSupport` for the proposed inputs.
For a cross-sectional V2 or V3 idea with 20 prediction assets:

```json
{"parameterSupport":{"windowSupported":{"supported":true,"reason":null},"crossSectionSupported":{"supported":false,"reason":"study.cross-section-daily"},"horizonSupported":{"supported":true,"reason":null},"groupsSupported":{"supported":true,"reason":null,"choices":[3,5,10,20]}}}
```

`GET /api/v1/idea-datasets` returns `data.datasets[]` with `schemaVersion`
(integer 1–6) and `parameterSupport` in the same shape, before a population
is selected. The existing `frequency` string is the base interval (`1d` for
V1/V4). The `provider` string on V6 lists its source provider names in manifest
order, separated by `", "`. Each request asset uses its declared class and
venue. A new horizon counts completed base bars, e.g. `"8 completed 1h bars"`.

The picker also returns declared market descriptors. Example row fields:

```json
{"assetClass":"crypto","venue":"CRYPTO-COMPOSITE","market":{"clock":"continuous","calendar":"24/7","timezone":"UTC"}}
```

`assetClass` is the package's validated class summary (`"mixed"` for differing declared asset classes). `venue` is the common declared asset venue, or `null` when there is no single venue. `market` is the package's declared clock object, not an exchange guessed from a ticker. Missing descriptors are `null`; invalid packages remain in `unavailable` rather than receiving inferred metadata.

| Capability | When disabled (`reason`) |
| --- | --- |
| `windowSupported` | All six Factor Project package versions support bounds. V1/V4 use inclusive dates; V2/V3/V5/V6 use inclusive UTC base-close instants, including when the interval is `1d`. |
| `crossSectionSupported` | `study.cross-section-daily` on V2/V3/V5/V6. On V1/V4: `study.cross-section-universe` above 256 dataset assets, or `intake.cross-section-mode` without four prediction assets. |
| `horizonSupported` | No package-level refusal. Studio accepts a new primary horizon of 1–60 bars (`horizon.policy`); Core checks the largest evaluated horizon against the purged splits (`horizon.insufficient-history`). |
| `groupsSupported` | `study.quantile-population` and `choices:[]` for a temporal population on V2/V3/V5/V6, including all V5/V6 packages. A temporal V1/V4 population keeps accepting 3, 5 or 10 up to its dataset asset count (Core ignores the count); with fewer than three dataset assets it is unsupported too. Otherwise `choices` is `[3,5,10,20]` filtered by prediction breadth. Other counts give `schema.choice`; insufficient names give `study.quantile-population`. An omitted declaration still means three groups. |

A supported row has `reason:null`; support does not guarantee a particular
value, table or selection passes strict intake. Parameter refusals use HTTP 422,
`error.code:"validation.failed"` and a field code in `error.issues[].code`.
`crossSection` is a dated eligibility declaration, not the `predictionAssets`
list. V5/V6 require exactly one explicit prediction asset (`request.observed-bar-target`).
Only a `decision-signal` claim may choose prediction assets (`request.factor-prediction-assets-claim`).
When that asset differs from the legacy availability clock, the new intake
snapshot records, for example, `"availability":{"predictionAsset":"SPY","eligibleFactorObservations":240}`
(excerpt). An unmarked historical snapshot retains its original verification rule.

**Timestamp window example.** Preview this body at `POST /api/v1/actions/preview`:

```json
{"actionId":"factor.variant","project":"hourly","params":{"study":"ohlcv-factor-quality","newProject":"hourly-january","changes":{"window":{"start":"2026-01-02T01:00:00Z","end":"2026-01-12T00:00:00Z"}},"confirmTrial":true}}
```

`start <= close <= end`. Either bound may be omitted. Core accepts UTC timestamps ending in `Z` with seconds and optional fractional seconds (up to nine digits). Studio also accepts the date picker's `YYYY-MM-DD` shorthand for a whole UTC day: midnight for `start`, `23:59:59.999999999Z` for `end`. The preview reports the normalized `requestedWindow` and the first and last actual retained closes in `effectiveWindow`, e.g. `{"start":"2026-01-02T01:00:00Z","end":"2026-01-12T00:00:00Z"}`. The new Study freezes the effective span in `dataset.time_range`; `intake.json` preserves the requested bounds. The source Project is unchanged. A window alone does not open a fresh trial budget.

V2/V3 rebuild feature bars from the retained, aligned base closes; incomplete UTC buckets are not carried in from outside the window. XNYS retains only complete regular sessions, including early closes. V5/V6 keep the prediction asset's observed clock: context rows stay ragged and are limited to its retained span. No clock changes, missing bars, warm-up rows, or split metrics are supplied by the preview.

| Window issue (`422 validation.failed`) | Condition |
| --- | --- |
| `intake.window-date`, `intake.window-timestamp` | Invalid daily date or invalid UTC close bound, respectively. |
| `intake.window-order` | Start follows end. |
| `interval.session-panel` | Cut would leave an incomplete XNYS session. |
| `dataset.panel-misaligned` | Source aligned panels differ. |
| `intake.window-feature-empty` | No complete bar remains at a declared feature interval. |
| `dataset.observations`, `dataset.asset-observations` | Fewer than 180 retained Factor observations, or fewer than 120 rows for a V4/V5/V6 asset, respectively. |
| `horizon.insufficient-history` | The retained timeline cannot supply the minimum purged observations in every chronological split for the declared horizons. |

These refusals create no Project, Run, Session or trial. Confirm an accepted preview with the two acknowledgements and unchanged `commandHash` as below. For 20 groups submit `"changes":{"quantiles":20}` (or `"quantiles":20` in `project.intake.params`); validation spread is Q20 minus Q1. The legacy low/middle/high statistic is still a tertile diagnostic.

`changes.direction` is not supported. The Factor Lab fixes its objective to
maximize `validation_mean_ic` and binds score orientation to the outcome
(higher factor predicts higher outcome). Neither is a caller-declared Factor
polarity. The request's trade direction is a separate Portfolio concept.

The preview returns `newProject`, `sourceHash`, the exact `request`, wizard
window/cross-section preview, `argv`, `commandHash`, `resume`, and
`trial:{notice,confirmTrial,familyId,otherProjects,otherProjectTrials,nextTrial}`.
The preview checks the **target** family's live and registered trials. If
cross-Project repetition requires acknowledgement, preview returns HTTP 409
`trial-gate.confirmation-required` without creating anything. Preview again
with `params.confirmTrial:true` to acknowledge; it cannot override a required
family declaration or an exhausted budget. Confirm with `confirm:true`, `secondConfirm:true` and
the unchanged hash. Follow the returned `{project,jobId,status,commandHash}`;
`project` is now the **target**. A successful job publishes
`createdRefs:{sessionId,runId}`. If Core refuses after intake, preview the
same `newProject` with the same source and construction inputs. `resume:true`
means confirm will start the baseline in the unchanged intake, not rebuild it.
A digest-only receipt is published with the new Project. A mismatched receipt,
changed inputs or an existing Session prevents reuse. No Runs are deleted.
Resume also compares every governed `factors/**` path and its bytes with the
previewed source; added, missing or edited files refuse resume rather than
being overwritten. Python's `__pycache__` directories and compiled `*.pyc`
files are not candidate source and do not prevent resume.

**When the target needs a family declaration:** A 409
`trial-gate.family-declaration-required` creates nothing. Preview the same
inputs with `params.intakeOnly:true`, then confirm that new preview with its
hash, `confirm:true` and `secondConfirm:true`. This recovery step creates the
exact seeded target (including explicit costs), but no Run or Session. Its
`trial` is `null`. From the Workspace, declare the caller's answer on the
now-existing target. For example, for an existing family:

```sh
aq family declare . --project timing-h5 --study ohlcv-factor-quality --same-family FAMILY_ID
```

For a repetition of the source question, use its actual family id. Use
`--new-hypothesis` only for a caller-declared distinct hypothesis. Remove
`intakeOnly` and preview again. A resolved target can resume with a fresh
hash; the ordinary repetition acknowledgement and budget still apply.
A source declaration never declares for its target. If the append-only
target declaration leaves another family unresolved, inspect `aq family show
. --project timing-h5 --json`. No acknowledgement bypasses that conflict.

### IC lag diagnostics already available

For a cross-sectional tear sheet, `tearSheet.splits[split].icDecay[]` changes
the forward horizon (`horizon`), while v2 `signalDelay[]` delays the factor
(`delay`) against the same primary outcome. Each reports `value`, `observations`
and `shortSample`. `icDistribution.splits[].rank.autocorrelation[]` and
`.pearson.autocorrelation[]` instead correlate the primary IC series with
itself at `lag` 1–5 within one split. For temporal evaluation the underlying
series consists of correlation contributions. The tear sheet's own
`splits[split].autocorrelation[]` measures persistence of **asset ranks**, not IC.

### Validation turnover in Run history

`GET /api/v1/runs` may return `{"annualizedOneWayTurnover":61.16201553054912}` directly on a `data.rows[]` entry. A Portfolio row copies `metrics.implementation.validation.annualized_one_way_turnover` only with that Run's positive integer `metrics.portfolio.validation.net.annualization_periods`. A Factor row requires its own `metrics.validation.annualized_one_way_turnover` and frozen `judge.periods_per_year`. Group membership changes and rank turnover are not trading turnover. A published zero stays zero; a missing or invalid figure or basis omits the key, without an error. Neither path uses the test split or another Run.

### Strategy mandate and desk-leader fork boundary

`library.strategies[].lineage.mandate` adds `question` from the desk's bound request. Example excerpt: `{"question":"Does the costed long-only book retain the factor's validation signal?","direction":"long"}`; `positionRoles`, `benchmarkPolicy` and `portfolioPolicy` are unchanged. `lineage` remains `null` on a desk with no Factor conversion lineage.

`strategy.build` is unchanged: `{"actionId":"strategy.build","project":"parent","params":{}}` starts the admitted Portfolio Study on an existing desk. It does not accept `newProject` or `mandate` there. To create a different strategy, preview **`strategy.fork`** on a non-holdout desk with Factor lineage and a kept Portfolio candidate. Supply `actionId`, `project` and `params:{session,newProject,mandate}`; `mandate` is the same complete `autoquant-strategy-mandate` object used by Factor conversion.

The action envelope's `data` has this shape (types shown; `mandate` and
`request` are the complete Core objects):

```text
{actionId:"strategy.fork", project, params:{session,newProject,mandate},
 argv:[string,...], display, commandHash, writes, requiresSecondConfirm:true,
 timeoutSeconds:300, trial:{inheritedSourceTrials,notice}, mandate, mandateSha256,
 request, parentDesk:{projectId,studyId,sessionId,leaderRunId,resultHash,sourceHash,lineageHash},
 fork:{newProject,sourceProjectId,sourceRunId,fingerprint}}
```

A successful launch returns HTTP 202 with `data:{jobId,status,commandHash,project}`;
`project` is the **new** desk id. The initial response acknowledges a job, not a
successful construction. Read that job's terminal result before opening the child.


Launch the previewed body with `confirm:true`, its unchanged `commandHash`, and `secondConfirm:true`. The confirmed job creates the target but no Run, Session, gate decision or verdict. A separate `session.start` preview enforces the ordinary trial-family gate. `library.strategies[].lineage.sourceProjectId` and `sourceRunId` still identify the original Factor. On a fork only, the additional `parentDesk` object publishes `projectId`, `studyId`, `sessionId`, `leaderRunId`, `resultHash`, `sourceHash`, and `lineageHash`; `lineage.sourceHash` identifies the new seed. No code is read from a draft or inferred from a score.

The action returns `400 studio.confirm-required` or `400 studio.second-confirm-required` for missing confirmations, `409 studio.stale-preview` for a changed command hash, and `409 studio.busy` for a conflicting job. A Core refusal is `409 studio.blocked` with its cause in `error.issues[].code`, e.g. `fork.no-leader`, `fork.parent`, or `conversion.data-mismatch`. A worker whose fingerprint no longer matches refuses with `fork.stale-preview`. See [[docs/design/factor-to-portfolio-conversion]].

### Single-asset Factor returns

The temporal Factor Judge does not publish a signed-position cumulative
return. `daily-factor-evidence.csv` contains correlation contributions;
`factor-validation-pairs.json` contains factor scores and evaluation targets.
Neither specifies an executed position. The temporal hero's `meanRankIc` is
not P&L, and a separate Portfolio Run's `netGrowth` cannot fill that gap.
