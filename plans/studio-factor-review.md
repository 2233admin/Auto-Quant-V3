# Studio Factor workbench review

- Status: `completed`
- Updated: `2026-12-08`
- Related design: [[docs/design/studio-local-actions]], [[docs/design/studio-observation-surface]], [[docs/design/core-trial-gate]]

## Outcome and scope

Repair the backend contracts from [[plans/studio-factor-functions]]. Studio must not lose the Workspace listing to a sidecar, a Session trial table to one optional explorer, or a target Project id to a refused baseline. No front-end, Judge, evidence or trial-accounting change is in scope.

## Acceptance and work

- [x] Isolate and repair invalid presentation metadata. The 14 metadata tests passed, including eleven invalid content/schema cases and both repair actions.
- [x] The target family is checked at preview. The real-child test retains the selected source; a separate injected Core refusal resumes the same intake without calling Project creation again.
- [x] Session trials isolate optional evidence per row. A malformed Factor report returned a diagnostic over HTTP without changing the healthy baseline; Portfolio rows matched the retained net figures.
- [x] The cold two-Run snapshot parsed one explorer. A one-row page returned the older Run's exact curve/spread and tolerated old explorer evidence being unavailable.
- [x] Withhold Portfolio test points and non-validation scores; remove terminal job inputs and preserve a caller title. Exercise metadata, restart and non-Factor guards.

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

## Verification

The focused Core gate, family and template suites passed 41 cases. The Studio
selection included HTTP trial reads, real-child variant confirmation and retry,
historical page reads, visibility gates, the data wizard and server copy. Four
action cases that timed out in a concurrent run passed together in a serial
rerun (4 tests and 4 subtests). The formatter and documentation links passed.
