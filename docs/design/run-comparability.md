# Immutable Run history and comparability

Status: implemented for issue #6; two-to-four Run sets for issue #60.

Related: [[docs/STUDIO]], [[docs/design/studio-information-architecture]],
[[docs/design/session-decision-matrix]], and
[[docs/design/research-selection-integrity]].

A Run is an immutable measurement, not an editable research object. History
includes all verified Runs across Projects, objects and lanes, including failed
Runs and old measurements. Its verdict is the retained Core Experiment word
when one exists; a direct or baseline Run without an Experiment retains its
Core execution status. History does not manufacture a scientific verdict or
borrow the latest object's verdict for an older Run.

`autoquant/run_compare.py` owns the shared protocol check. Both Runs must have
the same object kind, lane, exact Study id/hash, Judge/program/dependency hashes,
dataset id and content hash, complete split windows, research horizon, cost
contract and objective. Candidate source hashes may differ: that is the change
being measured. Study equivalence is not inferred; this version has no explicit
equivalent-protocol registry. Even across Projects, matching dataset names or
Study names alone cannot establish equivalence. The dataset content hash
includes the intake snapshot's request fields, so the same market bytes under
two different Research Requests are deliberately not comparable here. Factor
redundancy uses a separate request-independent market-data identity for its
diagnostic peer set ([[docs/design/factor-redundancy]]); that relaxation never
flows back into this protocol check.

All differing fields are returned as `not-comparable` reasons. Missing required
authority also refuses comparison, even when both values are missing. Factor
measurements have no cost model; strategy measurements with an unknown cost
contract are refused. A cost identity hashes the entire recorded implementation
policy, preserving rates and execution assumptions rather than trusting a label.
Custom analysis lanes without recorded split/horizon authority remain in history
but cannot establish an equivalent baseline.

`GET /api/v1/runs?offset=0&limit=200` returns at most 200 rows per page, with a
total, provenance and diagnostics. Studio loads all pages before filtering and
sorting, so facets do not silently cover only the first page. An optional
`project=<id>` restricts rows, `total` and Project diagnostics to one Project. Workspace/Session
diagnostics remain visible without hiding independent verified Runs. Invalid Run
evidence follows the existing snapshot diagnostic contract. All identity reads
use the verified Run reader, never raw unverified JSON. Project-restricted Studio
instances retain their source restriction.

`GET /api/v1/run-compare?project=P&a=A&b=B[&projectB=Q]` rechecks protocol authority
on the server. Refusal publishes facts and reasons without delta rows or figures;
selecting the same exact Run twice is also refused. Source ownership is explicit
for both Runs. Neither endpoint executes research or changes evidence.

## Two to four Runs (issue #60)

`autoquant/run_set_compare.py` owns the set comparison that CLI JSON
(`aq run compare`) and Studio (`GET /api/v1/run-compare?project=P&run=A&run=B…`,
one `project` per `run` or one shared) read as one payload,
`autoquant-run-set-comparison`. The set holds two to four Runs; one or five is
rejected. The first Run is the reference. `compare_protocol_set` checks every
later Run with the unchanged pairwise `compare_protocols(reference, run)`, so
`runDifferences` lists, per Run, exactly the fields that differ and the same
`different`/`missing` reason words; a two-Run set repeats the two-Run decision.
A Run repeated in the set is refused as `same-run` at that position. The
field-level `differences` union gives every Run's value and the Runs whose own
authority is missing or whose value differs from the reference. Any difference
refuses the whole set: no metric row, mark or figure is published.

A comparable set publishes `metrics`: one row per measure with each Run's
value, a declared `direction` (`higher`, `lower` or none) and `best`/`worst`
Run indices. The objective row follows `objective.direction`; returns, the
non-positive drawdown, rank IC, ICIR, HAC t and hit rate are `higher`.
Volatility, observation counts and the two-sided HAC p-value carry no
direction and are never marked. Equal values and rows with fewer than two
finite values are not marked. Test-audit rows require every Run to pass the
audit gate, keep their direction and are never marked. Marks are
`markAuthority: display-only`: there is no overall winner, aggregate score or
cross-row ranking, and selection stays validation-only through the fixed Judge
and Experiment verdicts ([[docs/design/research-selection-integrity]]).

`trialFamilies` puts the desk trial count beside the numbers: for each
distinct desk family among the compared Runs, `family_state` supplies
`deskTrialCount` and the Runs it covers; Runs outside a Workspace or without a
question fingerprint are `unresolvedRuns`
([[docs/design/desk-trial-families]]). The Python `compare_protocols` and
`compare_runs` decisions are unchanged.

## Frozen parameters and split overlap

History reads `declaredProtocol` from the Run's `inputs/study.json` and the
published `research_horizon.primaryForwardBars`. It includes the window,
declared quantiles, periods per year and each leaf of `judge.cross_section`.
It never substitutes the current Study for an unreadable frozen copy.
The pair endpoint returns `protocolDifferences` as `{path, a, b}` rows. The
set endpoint returns one list per later Run, in request order, against the
first Run. An empty list means the recorded parameters match; `null` means
one of the frozen Studies could not be read. These rows explain differences
even for refused comparisons. They never establish comparability.

`split_overlap` orders terminal Run manifests by start time across the owning
Workspace. It reads at most the newest 200 strictly earlier results through
the verified Run reader; `truncated` means older results were not examined.
For each other Factor Study with a shared dataset symbol and published split
ranges, it checks two inclusive intersections independently: this Run's train
or validation range against the earlier test, and this Run's test against the
earlier train or validation. Either flag can be true for any scanned Run in
the group. The window and asset counts describe the newest matching Run in
that Project and Study. Family identity labels entries; it does not filter
them. The comparison cannot detect symbol aliases, Runs outside the Workspace
or actual use of visible evidence. A standalone Project returns `unavailable`.
Overlap changes neither verdicts nor trial budgets
([[docs/design/declared-factor-cross-section]]).

## Metric and protocol presentation

History's numeric headline is an explicitly validation-scoped objective; unknown
scope and non-finite values are unavailable. Factor comparison allow-lists only
the selected summaries and bounded published cumulative points. The shared
two-part audit gate requires an actual test audit and `visible-diagnostic` role
before any test number or point is serialized, and the browser applies testGate
again. Paired test metric rows require both audits. Test windows remain protocol
facts and are checked even when numerical audits are hidden.

Protocol facts render one readable row per fact (issue #17): Study id, 8-character
hashes with the full value on hover and a copy action, dataset id, split windows
as `Train start → end · Validation … · Test …`, horizon, cost model and objective.
`studio-app/src/pages/compare/protocolFacts.ts` only formats the published payload;
it never re-decides comparability. Rows whose values differ (or whose authority is
missing) are highlighted and expand to both complete values. A test window is
written only when that Run passes testGate; otherwise it reads as hidden, in the
row, its hover text and its expansion.

Compare shows subject minus baseline, with a plus or minus glyph for every finite
delta. Only the primary validation delta receives sign colour; all other values
remain neutral. Catalogue help defines every metric. Paired figures use grey for
baseline and one accent for subject, retain published timestamps and never fill
observations. Cumulative groups are gross research diagnostics with overlapping
forward-return limitations, not executed Portfolio wealth. Deltas do not select,
promote, rewrite verdicts or provide independent holdout confirmation.
