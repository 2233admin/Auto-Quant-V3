# Studio Factor workbench review

- Status: `active`
- Updated: `2026-12-08`
- Related design: [[docs/design/studio-local-actions]], [[docs/design/studio-observation-surface]], [[docs/design/core-trial-gate]]

## Outcome and scope

Repair the backend contracts from [[plans/studio-factor-functions]]. Studio must not lose the Workspace listing to a sidecar, a Session trial table to one optional explorer, or a target Project id to a refused baseline. No front-end, Judge, evidence or trial-accounting change is in scope.

## Acceptance and work

- [x] Isolate and repair invalid presentation metadata. The 14 metadata tests passed, including eleven invalid content/schema cases and both repair actions.
- [ ] Check the proposed target's family at preview. Preserve evidence and allow safe same-id retry after intake.
- [ ] Isolate optional trial figures and exercise the HTTP and Portfolio branches.
- [ ] Parse at most one Factor explorer per Project snapshot and enrich only paged history; compare cold and warm HTTP reads.
- [ ] Align split disclosure, variant input lifetime and display titles. Verify guard cases and the focused regression suites.

## Findings and decisions

- A baseline can publish a Run before Session creation fails. Resume matching intake instead of deleting a Project based on Session count.
- The latest explorer is already needed for the library. Old Runs only need curves when their history page is requested.

## Real Workspace HTTP measurements

Five fresh read-only servers per endpoint and revision served `lorentzian-knn-btc-1h` (11 Runs). The first GET starts with an empty HTTP snapshot cache, **after** constructor verification. Each repeat was a full HTTP 200 body. Median elapsed milliseconds:

| GET | Before: first / repeat | After: first / repeat |
| --- | ---: | ---: |
| `/api/v1/project?id=lorentzian-knn-btc-1h` | 3,327 / 31 | 5,128 / 21 |
| `/api/v1/runs?offset=0&limit=5` | 5,954 / 82 | 10,317 / 121 |

The project payload carried one history curve instead of ten. All five requested history rows retained their curves; the page was byte-identical. The first paged history read populated four additional Factor cores, and repeat reads populated none. The shared Windows host had overlapping before/after wall-time ranges; these samples demonstrate the work moved, not an end-to-end speedup.
