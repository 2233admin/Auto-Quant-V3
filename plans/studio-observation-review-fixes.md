# Studio observation review fixes

- Status: `active`
- Updated: `2026-12-08`
- Related design: [[docs/design/studio-observation-surface]]

## Outcome and scope

Studio distinguishes the recorded market-data identity from a fresh byte check, and hidden or invalid Run evidence from evidence never published. PR #108 changes the backend and records file sizes and Project kinds on new manifests. It does not change Judges, existing evidence or the application bundle.

## Acceptance and work

- [ ] Qualify snapshots and recorded currentness, check file sizes and expose the strict single-Project byte check. Prove all three actions still reject changed data.
- [ ] Keep verified History and Trial rows on optional evidence failure; preserve the Core cause. Explain withheld Factor explorers, preserve legacy access and redact hidden summaries independent of metric layers.
- [ ] Ignore only compiled candidate caches and derive archive summaries from Project manifests; check Workspace versus Project archive scope.
- [ ] Verify the documented HTTP contracts, serial unittest modules, repository formatting and documentation links.

## Findings and decisions

Snapshots must not parse or hash normalized bars. File metadata can disprove the recorded identity, but matching names and sizes cannot prove it. An explicit check or an action is the boundary for byte verification.

The earlier snapshot formats have hashes but no lengths. New materializations
record lengths; older manifests are not rewritten or guessed. Project manifests
likewise lacked a display kind: a new optional field preserves explicit values,
including a null archive classification when a legacy manifest has no field.
The Factor-page legacy exception does not change compact audit gates.
