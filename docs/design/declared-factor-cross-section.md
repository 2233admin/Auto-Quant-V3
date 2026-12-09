# Declared Factor cross-section

Status: approved design. [[plans/declared-factor-cross-section]] tracks implementation and verification.

A daily Factor Study may declare which prediction assets are eligible at each signal close and how to transform their scores before evaluation. The distinction between **observed**, **evaluated** and **paired** matters: a name can have a bar but fail a membership rule, or have an evaluated score but no outcome at the primary horizon. The Judge fits transforms on evaluated names and computes the information coefficient (IC) on paired names. Candidate inputs and outcome prices do not change.

## What the Study freezes

`judge.cross_section` is optional. Omitting it preserves the existing serialized Study bytes and `studyHash`, returns the original factor panel unchanged, and adds neither a metric nor an artifact. No template emits a default declaration. A minimal table-free declaration is:

```json
{"method": "declared-cross-section-v1", "winsorize_tail_bps": 250}
```

| Field | Contract |
| --- | --- |
| `method` | Required literal `declared-cross-section-v1`. It fixes the removal order, transform order and numerical constants. A change of semantics requires a new method. |
| `table` | Exactly `path` and `sha256`. The path is `strategies/factor-cross-section.json`; Core fills the 64-character lowercase hexadecimal digest of its canonical bytes. |
| `universe` | Exactly `name`, `coverage` (`complete` or `partial`) and `membership` (`changes-in-window` or `constant-in-window`). Core derives membership from the named table intervals, not from a caller label. |
| `exclude` | A nonempty, sorted list without duplicates, drawn from `limit-locked`, `newly-listed`, `one-price-bar`, `special-treatment`, `suspended`. List order does not set removal precedence. |
| `min_listed_days` | Exactly one of 30, 60, 90, 180 or 365 calendar days, present if and only if `newly-listed` is declared. |
| `winsorize_tail_bps` | Exactly 100, 250 or 500 basis points per side, applied separately on each bar. |
| `neutralize` | Exactly `groups`, the name of a label set. Universe and label-set selector names match `^[a-z0-9][a-z0-9-]{0,31}$`. |

The Study parser validates shape without opening files. It rejects unknown or missing fields (`schema.unknown`, `schema.missing`) and invalid types or choices (`schema.choice`). Integer parameters require integers, not booleans, decimal numbers or numeric strings. Absence is the only off state; `null`, `false`, `0`, `"none"` and `{}` are not defaults. The remaining `study.cross-section-` refusals are:

| Suffix | Invalid declaration |
| --- | --- |
| `empty` | Only the method, or the method and a table; neither changes evaluation. |
| `table` | Missing table for a universe, label set or table-backed exclusion; unused table otherwise. Only `one-price-bar` needs no table among the exclusions. |
| `dependency` | The table path is not in `dependencies.paths`, or is listed there without a table declaration. |
| `listed-days` | Threshold and `newly-listed` do not occur together. |
| `subject`, `daily`, `universe` | Non-Factor subject, `dataset.time_range` not expressed in `YYYY-MM-DD` dates, or more than 256 dataset assets. The cap here applies only when the key is present. |

The existing `dataset.time_range` is the window; there is no second Study key. For daily V1 and V4 `ohlcv-factor-lab` intake, `--start` and `--end` independently bound an inclusive date trim before alignment, row-count and split-capacity checks. Timestamped Factor intake instead trims UTC base closes under its own clock ([[docs/design/research-intake-and-dataset-snapshots]]); it does not accept a dated cross-section declaration. Optional `requestedWindow` in `intake.json` preserves the bounds. The first and last retained closes on the evaluation timeline set the snapshot and Study windows. No pre-window warm-up rows remain. No bounds means no change to snapshot or intake bytes.

The entire declaration, including the table digest, enters `studyHash`. The table also enters `dependencyHash` and every Run's `inputs/dependency-sources`; Sessions lock both hashes. Before recording another Run of the same Study id, the harness compares the declaration (including absence) and window with `inputs/study.json` from its earliest recorded Run, whatever its status. A difference yields `run.study-protocol-changed` without recording a Run, inside or outside a Session. A variant starts a new Project and Study; it never refreshes a pinned Judge or edits the source result.

## Caller table and binding

The caller supplies a version-1 JSON object of kind `autoquant-factor-cross-section-table`. The header contains `schemaVersion`, `kind`, `name`, `source` (`name`, `retrievedAt`, `sourceUri`, `terms`) and `coverage` (`start`, `end`). At least one of the following sections is required. The table may contain assets absent from the dataset; they matter to the coverage denominator.

| Section | Contents | Meaning of an absent row |
| --- | --- | --- |
| `universes.<name>.members` | Rows `{asset, from, to}` and optional `snapshotDates` | Not a member on that date, within section coverage only. |
| `status.<reason>.intervals` | Dated `{asset, from, to}` rows for `suspended`, `special-treatment` or `limit-locked`; no undated reasons or `other` bucket | No such status reported within that reason's coverage. |
| `listed` | Map from asset to listing date | Unknown age excludes the asset if `newly-listed` is active. |
| `groups.<name>.labels` | Rows `{asset, label, from, to}` and optional `asOf` | No group; the Judge does not impute a label. |

Each universe, status reason and label set may narrow the table's coverage; otherwise it inherits it. Each declared section must cover the entire Study window. Dates are `YYYY-MM-DD`; both interval ends are inclusive, `to` is mandatory, and `from <= to`. Intervals must lie within their section's coverage. Within one section, rows sort by asset then `from`. Intervals for the same asset must not overlap. Merge consecutive intervals for the same membership, status or group label. When a label changes, the new label may start the day after the old label ends; no gap is required. Group labels match `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`. Unknown fields, numeric data columns such as exposures or weights, more than 100,000 intervals, or files larger than 8 MiB are refused.

If `snapshotDates` is present, every snapshot is within universe coverage. An interval starts on a snapshot date and ends the day before a snapshot or at coverage end. Membership before the first snapshot is never backfilled. Across the Study window the member set is constant if no intersecting interval starts after the window opens or ends before it closes. Even a genuinely unchanged index requires explicit `--allow-static-universe` consent; Core freezes `constant-in-window` and reports the limitation. For each named section, `changesInWindow` counts interval boundaries strictly inside the window; it is not a caller-supplied history claim.

`aq schema factor-cross-section-table --json` describes the exchange format. `aq data table check FILE [--dataset PKG] [--start D --end D]` validates and previews section coverage, changes, matched assets and counts removable on observed rows. For an index member the package cannot hold, it distinguishes missing assets from those with fewer than 120 in-window rows, with names and member-days. An offline composer can turn interval or dated-snapshot CSVs into the same table. Studio selects a staged table; it neither edits nor uploads one. Intake writes canonical bytes to the fixed dependency path and fills the digest; the caller does not type a hash.

Intake and `aq study create` apply these binding refusals. The executing Judge rehashes its copy and rechecks the content bindings, including derived membership; a violation fails the Run with `factor.cross-section-binding`. The parser alone cannot establish any of these facts.

| Refusal | Condition |
| --- | --- |
| `intake.cross-section-hash`, `intake.cross-section-table` | Digest mismatch, invalid table or missing named universe, status reason or group set. |
| `intake.cross-section-window` | Any declared section lacks coverage for part of the Study window. A missing status outside coverage is unknown, not a negative observation. |
| `intake.cross-section-coverage` | `complete` requires the dataset to hold every member at any time in the window. Each dataset asset needs at least 120 rows in the window. Report missing members and identify members in the package that fail the minimum. |
| `intake.cross-section-membership`, `intake.cross-section-static` | Stored membership differs from the derived value, or creation through CLI/Studio lacks consent to constant membership. The second check obtains consent; the Judge rechecks the value. |
| `intake.cross-section-symbols` | A declared rule matches no dataset asset, or a prediction asset has no membership interval in the window when a universe is declared. |
| `intake.cross-section-claim`, `intake.cross-section-mode` | Known-style validation allows membership and exclusions but not value transforms; they could break identity with the declared style. Only cross-sectional evaluation with at least four prediction assets is supported. |
| `intake.cross-section-breadth` | At creation, let H be the largest diagnostic horizon. Remove the last H rows of **each** chronological 60/20/20 block. Each remaining block, including test, must have at least `20 + H` bars with at least `max(4, quantiles)` observed, member, non-table-excluded names; when demeaning, count only labelled groups of at least two. |
| `intake.cross-section-judge` | Creation inspects the installed template for a new Project or the actual pinned Judge for an existing one. Its source must import `autoquant.factor.factor_cross_section`; use a new Project rather than patching a pinned Judge. |

Breadth is a necessary precondition, not a promise of a successful Run. Candidate NaNs, ties and missing exit closes can still leave too few valid IC dates. The existing `judge.population` check needs at least 20 valid dates for both rank and Pearson IC at each diagnostic horizon in **every** split. Test can therefore cause a population failure, not select a better candidate.

## Evaluation at the signal close

The candidate sees the full dataset and its original lookback history within the snapshot. The Judge changes only the prediction-asset factor panel downstream of candidate evaluation. Raw source panels and coverage still describe candidate output. The unchanged close panel supplies the outcomes. Masking prices would discard an earlier signal because of a later status.

Start a bar with prediction assets whose own close is present. Do not count an absent row. Remove each observed cell under its **first** applicable reason, in this order:

| Order | Count | Removal rule |
| --- | --- | --- |
| 1 | `notMember` | Outside the declared universe on the signal date. |
| 2–4 | `suspended`, `specialTreatment`, `limitLocked` | A selected status interval contains that date, tested in the order shown. |
| 5 | `newlyListed` | Age in calendar days is strictly less than `min_listed_days`, or the caller supplied no listing date. |
| 6 | `onePriceBar` | The selected rule finds `high == low` on the asset's own completed signal bar. |
| 7 | `candidateMissing` | Candidate score is NaN. |
| 8–9 | `unlabelled`, `smallGroup` | Demeaning requires a current label and at least two surviving names with that label. |
| 10 | `belowMinimum` | Fewer than four names survive; remove all remaining cells on the bar. |

The remaining cells form the evaluated set E. For each bar, fit only on E. Without a transform, keep the surviving raw values `v`. With a symmetric tail `b`, sort the `n` values in E as `x[0] ... x[n-1]` and compute:

```text
k = b * (n - 1); j = k // 10000; g = (k % 10000) / 10000
lo = x[j]     + g * (x[j+1]   - x[j])
hi = x[n-1-j] - g * (x[n-1-j] - x[n-2-j])
clip(v) = min(max(v, lo), hi)
```

With winsorization alone the result is `clip(v)`. With demeaning alone the centre inputs are `v`. With both transforms the centre inputs are `c = clip(v)`. For each surviving group G, compute `m = math.fsum(centre inputs in G) / len(G)` and subtract that centre from each **raw** score: `r = v - m`. Set `r` to exactly zero when `abs(r) <= 1e-12 * max(abs(centre inputs in G))`. There is no absolute floor: small-scale factors must not lose real variation merely because of their units. Demeaning alone returns `r`. With both operations, compute fresh bounds across all surviving residuals on the bar and return `clip(r)` with those bounds. The first clip protects the group mean; the second clips the values actually ranked. There is no standardization or configurable order.

Every bar is a signal. For a close-to-close return the holding spans close(t) to close(t+h); the primary horizon is an overlapping outcome length, not a rebalance stride. No rule consults tomorrow's status or removes a signal because its exit bar is flagged. An absent outcome still drops the pair without filling. `exitBarFlagged` counts evaluated cells flagged at the primary exit as a diagnostic only. Component panels take the eligibility mask but retain raw component values and raw component coverage. Their associations with the declared factor are not a decomposition of its transformed scores.

Rank IC uses average ranks. The tear sheet sorts and partitions the **paired** names, not E; it refuses a bar with fewer names or distinct scores than requested groups. With distinct inputs, the final clip can tie `j + 1` names at an extreme. For `p` paired names and `q` groups (3, 5, 10 or 20), those ties stay inside an extreme group if `j + 1 <= floor(p/q)`. This holds when all evaluated names pair, but not always otherwise. At 21 evaluated names and 500 bps, two can tie at the top; with 19 paired and 10 groups the top group has only one place. Column order can then affect group membership. Count ties from *any* cause on the primary, undelayed paired set; do not claim that clipping never changes groups. The schema-2 tear-sheet identities still hold: refused bars plus path rows equal split rows minus primary horizon, and group sizes cannot sum to more than the population.

## Published evidence and verification

Only a declared Run adds `factor-cross-section.json` (kind `factor-cross-section`, `schemaVersion: 1`, at most 8 MiB and 100,000 bar rows, no NaN). The file binds `inputHash` to the Run and stores `evidence`. The Run metric `metrics.factor_cross_section` equals that evidence without `barColumns` and `bars`.

| Evidence | Interpretation |
| --- | --- |
| `declared`, `method`, `order`, `constants`, `authority` | Verbatim Study declaration; fixed removal and transform order; `minimumNames: 4`, `minimumGroupNames: 2`, `relativeZeroTolerance: 1e-12`. Authority is `protocol-accounting; counts are diagnostic-only`. |
| `statusBar`, `components`, `tieAccounting` | `signal-bar-equals-entry-bar-close-to-close`, `eligibility-mask-only-raw-values`, `primary-horizon-undelayed-paired-set`. |
| `table`, `limits`, `population` | Null table for table-free rules; otherwise path, digest, name, source, coverage by section, snapshot dates, group `asOf`, boundary counts and `authenticated: false`. Population gives dataset and prediction asset counts. |
| `barColumns`, `bars` | Timestamp and Judge primary split (`purged` in gaps); `observed`, the ten removal counts in order, `evaluated`, `paired`, `tableMembers`, `coveredMembers`, `clippedLow`, `clippedHigh`, `tied`, `tieCut`, `zeroed`, `exitBarFlagged`. |
| `splits` | Bar counts (`bars`, `barsEvaluated`, `barsBelowMinimum`), `observedCells`, `removed` by reason, `evaluatedCells`, `pairedCells` and `lossShare = 1 - evaluatedCells / observedCells`. Membership reports `tableMemberCells`, `coveredMemberCells` and their ratio; clip, tie, zero and exit counts retain their own totals, including `tieCutBars`. |

The harness accepts a successful declared Judge output only if the metric echoes the exact declaration and the output lists the artifact. Otherwise it records `judge.cross-section-not-applied`. An undeclared Study emitting either fails with `judge.cross-section-unexpected`. An echo is necessary but not sufficient: independent verification must reproduce the validation primary-horizon mean rank IC from the declared panel.

The reader starts with the Run's frozen Study, not the current Project. If key, metric and artifact are all absent, `crossSection.status` is `not-declared`; no historical evidence is recomputed. Otherwise it returns `available` only after the following checks, or rejects the evidence with `factor.cross-section`:

1. Require metric and manifest-listed artifact together, within caps, with the expected version, method, Run input hash and exact declaration.
2. Validate and hash the frozen dependency, reconcile the echoed header and coverage, and independently derive membership, boundary counts and limit strings from that table and the frozen window.
3. Require nonnegative integer counts per bar. `observed` equals the sum of first-removal counts plus `evaluated`; `paired <= evaluated`. Each clip, zero and exit count is at most `evaluated`; `tied <= paired`. `tieCut` is 0 or 1, and must be 0 when no names tie. Recompute `tableMembers` and `coveredMembers` from dated membership and the Run's prediction assets.
4. Sum the bar rows into the split totals; match the metric to the artifact summary. At each timestamp, `paired` must equal the availability artifact's `paired_assets_h<primary>`, the count used for IC. Require `evaluated <= factor_assets`, **not equality**: `factor_assets` counts raw source values across the dataset.

The top-level `crossSection` is protocol accounting, distinct from `tearSheet.crossSection`, which ranks names on the latest bar. The declaration changes what the existing objective evaluates, not the objective itself: selection still uses validation primary-horizon mean rank IC. No accounting count, cutoff or limit enters qualification thresholds or KEEP/REVERT.

Portfolio consumes the raw candidate on its own population. For a declared Run, the top-level `portfolioHandoff` is blocked with `declared-population-not-carried-to-portfolio` for masks alone or `declared-value-transform-not-carried-to-portfolio` for either transform. Where qualification exists, `diagnosis.qualifiesForPortfolio` is false. `aq project from-factor` checks the anchor Study and refuses `conversion.declared-cross-section` even without diagnostics. `handoff.json` adds `evaluated-under-declared-cross-section` to `reasons`. The qualification `stage`, `qualificationStage` and development verdict still describe the declared factor. An undeclared Run has no such block. Redundancy comparisons include the declaration only when present; a different declaration is not a numerical peer.

CLI and Studio expose the same Core protocol. Creation echoes requested and effective windows, the table name, digest, coverage and rule preview. Results show the locked facts, evaluation step and overlapping outcome length. `protocolDifferences` compares each later Run with the reference by `path`, `a` and `b` across window endpoints, `judge.quantiles`, `judge.periods_per_year`, every declaration leaf and the primary horizon. History supplies `declaredProtocol` from frozen inputs; unreadable input gives null, not an inferred match. Comparability rules do not change. Studio renders Core's figures without computing coverage, loss or any other statistic.

Before binding, Studio displays Core's preview of the selected universe, including the count of dataset symbols matched by name. After binding and before the first Run, it displays the verified Study declaration and dataset settings as configuration, not measured eligibility. A retained Run never borrows missing evidence from the current Study.

## Leakage and interpretation limits

Core derives the following evidence strings; a caller cannot turn any of them off by renaming a table.

| Limit string | What the evidence does not establish |
| --- | --- |
| `caller-supplied-not-authenticated` | Shape, digest and interval consistency do not authenticate historical facts. Core cannot detect back-dated statuses, fabricated changes or a label assigned with hindsight. |
| `candidate-context-includes-non-members` | With a universe, the dataset contains names selected using membership across the window. A candidate can see a future entrant before it joins; only the Judge's own fits exclude non-members. |
| `candidate-process-can-read-table` | A fixed table cannot be edited by a governed candidate, but it is readable in the Judge process, including future rows. The causality check withholds panel rows, not table or dataset files. |
| `universe-membership-constant-in-window` | A constant member set may be today's survivors projected into the past. Consent records that risk; it does not certify historical membership. |
| `membership-held-constant-between-snapshots` | With dated snapshots, changes between snapshots take effect at the later snapshot, not on a verified change date. |
| `group-labels-constant-in-window` | No label interval starts or ends strictly inside the window. Earlier reclassifications may be missing. |
| `partial-universe-coverage` | Use “Dataset subset” with its fraction of member-days and the universe name, never the index name alone. The 256-name cap and 120-row minimum can exclude short-lived members. Do not move the window past a delisting to claim complete coverage. |
| `one-price-bar-is-not-a-limit-test` | A flat bar may be illiquid or a provider artifact; it proves neither a limit lock nor a suspension. |
| `suspended-rule-needs-observed-rows` | An omitted suspended-day row has no score to remove. Zero suspended removals do not prove that trading was possible. |
| `winsorize-alone-moves-rank-ic-only-through-ties` | A monotone clip alone can change values and Pearson IC; rank IC changes only through ties and group assignments can change only on tie-cut bars. |

Moving a window moves its chronological splits. A variant can train or validate on a previous test period, or report a test IC over dates previously used to select that candidate. `splitOverlap` reports `selectionOverlapsEarlierTest` and `testOverlapsEarlierSelection` separately. Core scans at most 200 earlier Runs, newest first, comparing published split date ranges for Factor Runs with at least one shared dataset symbol. Entries group by Project and Study and give their window, shared and total asset counts, family id and `sameFamily`. The result discloses truncation; it is `unavailable` outside a Workspace. Matching symbol strings and date ranges cannot identify aliases, unseen desks or actual use of visible evidence. Overlap neither blocks a Run nor changes a verdict.

Window and declaration are not trial-family keys. A variant shares its budget only with the same normalized question and unchanged dataset and prediction asset lists; changing either list or rewording the question can open a fresh budget. “New idea with these parameters” copies the question, prediction assets, window and declaration rather than mutating an evaluated Study. If the matching table digest is not staged, table-backed fields remain empty with a reason. Neither a new family nor a clean overlap display makes a test an external holdout.

Measured progress is operational telemetry, not evidence. Studio evaluation jobs poll marks emitted by the harness and by code reached during Judge execution. A missing stage is not done; no marks retain whole-action mode. Marks live outside the Project and Run, alter neither stdout nor result hashes, and a candidate in the same process could forge one. No verdict consumes progress.

## Boundaries

The protocol does not infer calendars, membership, suspension, special treatment, listing dates or limit prices from symbols, gaps, volume or prices. It does not fetch constituents or support futures chains, contract rolls, intraday declarations or temporal/two-asset modes. A partial table can describe an index larger than the dataset cap; it cannot make a complete 300-name Study fit. CLI and Studio can bind ragged V4 packages with the same declaration checks.

There is no style, size or numeric-exposure regression, z-score key, free or asymmetric tail, MAD/sigma clip, loss budget, tie-aware grouping, delayed-path tie count, next-open entry, rebalance stride, direction switch or “apply best”. The existing style diagnostic remains separate from group demeaning. No default, on-disk historical Run, pinned Judge, sample Project or tear-sheet schema is rewritten. The declaration grants no Portfolio, RL, preflight or trading authority.
