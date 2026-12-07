# Studio Factor page latency

- Status: `active`
- Updated: `2026-12-07`
- Related design: [[docs/design/studio-observation-surface]]

## Outcome

Opening a retained Factor Run serves verified evidence before the browser times out, including when the Run, candidate and idea requests overlap.

## Context and scope

The Run view repeatedly verifies peers from listing, redundancy and split overlap. Candidate and idea read paths also traverse immutable history. Only the Python read paths may change; the real Workspace is read-only. Judge inputs, evidence, action authority and browser payloads must not change.

## Acceptance and work

- [ ] Capture the three real responses, timings and profiles before changing the readers.
- [ ] Share expensive reads only while the complete verified file set is unchanged. Preserve live peer and Session state.
- [ ] Exercise the unchanged, changed-file and concurrent cold cases in synthetic Projects.
- [ ] Compare response bytes and measure cold (<5 s) and warm (<1 s) requests, including a second Run. Run the affected tests and the format check.
