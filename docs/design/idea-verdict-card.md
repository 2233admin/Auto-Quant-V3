# Idea-first Factor verdict card

Status: a bounded Studio development-evidence slice. Related contracts:
[[docs/design/studio-local-actions]], [[docs/design/hypothesis-and-idea-verdict]],
[[docs/design/research-selection-integrity]], [[docs/design/factor-diagnostics]],
[[docs/design/research-intake-and-dataset-snapshots]].

Ideas creates a dedicated Project with the caller's original question in its
description and research.md, using an allowlisted `aq project create` argv.
The Factor workbench opens before any Run exists. It binds a caller-selected
staged V1–V6 Factor package through `aq project intake`, including an explicit
prediction population and primary forward-return horizon. Unselected assets
are context. The fixed additional five-bar diagnostic (twenty when primary is
five) is displayed before binding and has no selection authority. This slice
accepts only a decision-signal ranking claim; it does not translate arbitrary
prose into an executable scientific hypothesis.

The first candidate is authored explicitly, never silently taken from the
template demonstrator. A small expression entry produces the ordinary pandas
candidate API, with the existing CodeField available for Python. Saving uses
the local action layer's compare-and-swap guard. The initial canonical file
can be saved after intake and before any Run or Session exists. If only failed Runs of that initial Factor Study exist and no Session was created, the same hash-checked save can repair the canonical candidate before the next confirmed start. Other edits use Session candidate save, check and evaluate.
The first `session.start` runs Core's preflight before the baseline. A failed
guard spends no trial and is not research evidence. A failed Run remains a
counted immutable execution. Before a candidate evaluation, confirmation names
the next Session candidate ordinal and the effective family count if the source
is new. Neither is a search budget.

The card uses four words, with deliberately limited reach. Supported means
the existing Core projection publishes the exact `decision-signal-positive`
diagnosis for the declared forward-return claim and the Session's
selectionAdjustment for that exact Run passes (a Session's leader adjustment
must never be reused for a different candidate). It is qualified as development evidence, never
confirmation. Inconclusive means an applicable completed diagnosis does not
establish that claim, or the trial adjustment is absent or does not pass.
Non-positive IC and failure to qualify for Portfolio are not falsification.
Refuted is reserved for an explicit Core refutation protocol; no current
diagnosis in this slice permits it. Could not be tested means the attempt
failed execution/preflight, or an applicable Factor protocol is unavailable.
Studio computes no significance test, threshold, portfolio verdict or new
scientific decision. The detailed Factor page now also avoids “Does not hold”
for failed qualification.

The library card follows the current leader of the last Session on its Factor
Study. It names a different latest Run and its own development verdict
separately. History and the Run selector retain each Run's own figures.

Each result keeps the original question in the left card and names the
validation range and retained trial count in the answer. The question SHA-256,
original wording, Core diagnosis and immutable Run link live in the existing
Question identity and evidence disclosure. The action's started
audit record stores the exact UTF-8 question hash, original text, fixed wording, policy id
`factor-idea-development-v1`, and any later Experiment hypothesis and hash.
The question is fixed in this UI at creation, before the first Run starts.
A different original question creates another dedicated Project. A later
candidate explanation is visibly a trial-family note; it neither rewrites
the original question nor resets or removes any Core trial. The operational
audit is not immutable research evidence and cannot authorize a verdict.

The desktop workbench keeps a full-width title card above two floating cards.
The title contains the Factors return link, idea name, frozen question and Factor
badge. The left card remains an editor after an answer exists. Its fixed header
contains Factor and History tabs, a quiet Save, the primary Run analysis action
and counts of recorded Session candidate attempts (excluding baseline) and
distinct family sources (including baseline). Neither count is a budget.
The question wraps to three lines and can expand;
its lock Info holds the frozen-question rule and support/refutation wording.
An Analysis parameters panel, open by default and foldable, lists what the
Study froze, one row each with a "?" and a lock: analysis window, dataset, bar
interval, universe, forward horizon, groups, direction, cost model and split
protocol. Values wrap completely, with identifiers in monospace. The answer
card's Parameters action keeps the six summary rows (Dataset, Horizon, Assets,
Validation window, Test role and Selection).
The line-numbered CodeField with Python highlighting fills the remaining pane
height. Expression and Python are always visible tabs because the expression
adapter produces the candidate Python; in Expression mode a "?" beside them
lists the names and columns an expression may use. Arbitrary Python remains
Python rather than being guessed back into an expression. The source status
distinguishes Saved, Unsaved changes, Needs check, Check passed, Check failed,
Check did not finish and Check result unreadable. Studio retains the verdict
only if the file hash after the check matches the saved hash. Core reads the
file on disk, not a pinned copy: an intervening edit restored before the
post-check read is undetectable. After the first attempt a pinned one-line trial
note accepts 8–500 characters; the first attempt uses the frozen question.
Ctrl+Enter in either editor or note invokes the enabled Run action.
Save alone does not spend a trial; Run
still saves, checks and opens the counted confirmation. Cancelling confirmation
does not discard the saved candidate. A blocked or stale Session remains visibly
read-only, with its exact reason and a Restart session action above the editor.
The action previews session.start and discloses the family count if a new baseline source is evaluated.
It starts from the canonical candidate, preserving old Session worktrees and
every immutable Run; it does not migrate unsaved stale candidate edits. An active
Session with valid authority still blocks another start. With actions disabled,
the same area displays the exact enable command and a copy button.

The right card orders the Run selector and facts, action chips, progress line,
one-line verdict, existing FactorHero chart and MetricGrid. The chart uses the published
`quantilePath.cumulative` group growth curves, including the gross high-minus-low
spread. Single-asset temporal Runs and Runs without drawable quantiles fall
back to the existing Rank IC chart. Failed, protocol-unavailable, untested and
in-progress attempts show no chart or metric grid. Execution failures show
their actual error message when available. A retained receipt without process
output explicitly discloses the missing error details rather than inventing
the original exception or substituting a scientific conclusion.

The grid reuses six validation tiles (mean rank IC, HAC t, HAC p, hit rate,
rank IC IR and observations) and all six validation long-short tiles from
`spreadSummary`. It performs no new calculations. Trials appear once in the
answer facts; detailed IC statistics and test-audit tiles remain in Factor
diagnostics. The chart may include published test diagnostics, but they never
change the development-only meaning of Supported. Test visibility uses the
shared `testGate.ts` predicate: both an actual audit and `visible-diagnostic`
protocol role are necessary. Hidden test points are removed before chart
scales, boundaries, hover readouts and data tables are constructed; the Rank IC
fallback uses the same gate. No test or holdout metric is needed for this card.

The selector opens each retained Run's own evidence. A historical Run never
borrows the latest Run's passing family adjustment. Parameters opens a locked
facts dialog; Open diagnostics links to the exact Run. Export JSON downloads
the selected development evidence and validation summary, without exporting a
hidden test payload. Declare another trial appears only when the existing
active Session has an editable candidate and no analysis is running; it focuses
the pinned trial note and never executes a trial. All result actions are
secondary. Run analysis always owns the sole primary action in the editor.
The status line uses recorded stages and duration; absent stage counts are
explicitly unknown, and whole-action jobs never imply measured stage progress.

At desktop widths of 1000px and above, the editor stays left and the wider
answer card scrolls independently. Geometry follows the supplied 1534 by 847
reference: an 8px canvas margin, 240px sidebar, 56px title, 16px column gap,
35:65 editor/result split and 22px card corners. The chart occupies 49 percent
of viewport height. Metrics follow with an 11px gap and three-column tiles;
their remaining rows and the small conclusion scroll inside the result card.
The editor's Analysis parameters panel trades code height for fully readable
values; Hide folds it to its heading.
The action-chip row is naturally shorter when fewer operations are
available; it contains no placeholder actions. Chart and metric sizing are local
to the idea page and preserve shared colours, typography and tokens. Factors
is now the landing library; its compact Project cards open this same workbench.
The library projection and visibility contract are defined in
[[docs/design/studio-information-architecture]].

The flow never opens a holdout, and explicitly says
that sealed-tail intake and confirmation are not built. The full H1-H17 Core
Hypothesis object, frozen success/refutation criteria, immutable Verdict
Records, semantic validation of prose versus candidate, cross-idea family
correction, and hidden-tail implementation remain proposed in
[[docs/design/hypothesis-and-idea-verdict]]. A stored text hash does not claim
those capabilities.

Staged packages must be under the served Workspace's staging directory.
Discovery ignores links and rejects escaped asset paths; strict Core intake
still validates the full package. With no supported package, Studio shows an
exact PowerShell command to copy a complete manifest-and-CSV directory into
staging. Studio never downloads or manufactures market data. The bound package
and prediction population determine parameter support. Intraday packages can
seed a new Project without acquiring date-only window or eligibility semantics.
