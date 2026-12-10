# qa.md - AutoQuant Studio review record

## Critique

2026-12-07. Guide: design-pipeline `web-direction.md`, "Critique on request". Asked by the owner ("the content does not match our reference; our functions are not right either; completeness and experience"). No file was changed while judging.

Target: four pages of Studio at main `1bd8838`, served by `aq studio serve` on the owner's Workspace (3 Factor Projects, about 25 retained Runs), zh-CN, dark, 1440x900.

| Page | Render judged | Reference |
| --- | --- | --- |
| Factor library | `shots/2026-12-07-critique/factor-library.png` | `reference/panda-factor-library-20261207.png` |
| Factor page | `shots/2026-12-07-critique/factor-detail-timeout.png`, `factor-detail-loaded.png` | `reference/panda-factor-detail-20261207.png` |
| Run history | `shots/2026-12-07-critique/run-history.png` | `reference/panda-run-history-20261207.png` |
| Run compare | not captured yet | no Panda counterpart |

Captures and the Panda reference screenshots are kept in the local design workspace, not in the repository (the reference is third-party material).

Not judged: phone width, light theme, the creation form, the compare page. W2 to W5 and motion are n/a (application screens, not a scrolling page).

Owner decisions this critique reads against: structure and density follow Panda, the look stays ours (2026-12-07); DESIGN.md page templates 1 and 2; direction H; the Panda alignment layer of 2026-12-01.

### Scores

| Dimension | Score | Evidence |
| --- | --- | --- |
| 0 Concept | 7 | "Panda's factor workbench that also tells you how far to trust the number" is clear and the verdict, trial count and frozen protocol are ours alone; it is not yet visible on the first screen of the Factor page. |
| 1 Direction fidelity | 6 | Tokens, square corners and the two-pane frame follow DESIGN.md; the library is a list where template 1 and the 2026-12-01 layer describe cards, and run history is a flat table where the reference is object-then-runs. |
| 2 Hierarchy | 4 | On the Factor page the eye lands on paragraphs: between the verdict (y 205) and the first chart (y 640 of 900) sit a build-strategy block, two disclosures, a tab strip, a full-width button and two paragraphs of protocol text. Panda's chart starts at y 239. |
| 3 Craft | 6 | One spacing scale and one type system hold; the library toolbar is three rows (72 + 40) where one is specified; raw English engine sentences sit in Chinese panes. |
| 4 Function | 3 | With the owner's Workspace the Factor page does not load: three requests take 11 to 40 s and the page gives up at 15 s. A person cannot see a chart or a metric. |
| 5 Originality | 6 | Direction H is recognisably ours; nothing on these four pages is a stock look. |

### Findings

Blocking (the page does not do its job):

- F1. Factor page never finishes loading on a real Workspace. `GET /api/v1/run` 19 to 22 s, `/api/v1/candidate` 40 s, `/api/v1/idea` 11 to 15 s; the client stops at 15 s ("Studio did not answer within 15 seconds") and every field stays "loading". Profile: `load_run` runs 102 times per request and rehashes every Run file each time; cross-Project redundancy and split overlap are recomputed per request. Backend. Dispatched to a worker 2026-12-07 (branch `fix/studio-run-page-latency`).
- F2. While those requests are pending the run selector labels the selected Run "in progress" even when the option chosen is a completed trial, and the nine analysis parameters read "published after a successful run" although ten Runs succeeded. Loading is shown as a false state.
- F3. The default selected Run is the newest trial even when it never finished (trial 11, 2026-11-30, still "in progress" a week later). The page should open on the newest Run that has evidence and mark an abandoned trial as such.

Content does not match the reference (Factor page):

- F4. First screen of the result pane. Reference order: run selector, run actions, one-line status, hero chart, first metric rows. Ours: selector, status, verdict and one focal number, overlap sentence, build-strategy block with a refusal paragraph, two disclosures, tab strip, "new idea with these parameters" button, declared-cross-section paragraph, split-overlap paragraph, then the chart. The chart and the metric grid are below the fold.
- F5. No core-metric grid near the top. Reference shows 14 tiles in three columns directly under the hero chart. Ours shows one focal number; the rest are further down.
- F6. Run actions are scattered: "parameters" beside the selector, "build strategy" as a block, "new idea with these parameters" as a full-width button under the tabs, export elsewhere. Reference: one action row under the selector.
- F7. Protocol facts (declared cross-section, split overlap, redundancy) are prose paragraphs in the reading path. They are ours and must stay, as a compact fact row that opens to the detail.
- F8. Left pane shows the same engine sentence three times, in English: "Blocked: Session session-2026... is stale; run aq session show to see why (Installed Harness differs from the Session baseline)". One plain sentence in the page language with one action (restart the Session) is enough; ids go in a tooltip.
- F9. Parameter rows are read-only text with a lock, which is right for a frozen Study, but nothing on the pane says how to change one (new idea with these parameters). The reference's parameter grid is the place a person goes to change a setting.

Content does not match the reference (Factor library):

- F10. List rows 105 px tall with eight columns; the reference and DESIGN.md's card structure (name, tag, one metric line, sparkline, footer) give three objects per row at 137 to 188 px. At three Factors the page is mostly empty table chrome. Both views exist (list, cards) but the list is the default.
- F11. Toolbar takes three rows: search and sorts, then two filter groups and density, then a caption line. Reference: one 32 px row (create, segmented filter with counts, search). Content starts at y 307; reference at y 112.
- F12. "Validation curve" column reads "no curve" for all three Factors. Whether a curve is published for these single-asset Runs is not checked yet; if none is, the column should not be there for them.
- F13. The duplicate-check column holds a sentence with a full Run id ("overlaps another Run of this Project (run-2026...): 0.05, residual IC -"). It should be a number with the sentence in a tooltip.
- F14. Create and import buttons sit at the far right of the toolbar row; the reference puts create first.

Content does not match the reference (Run history):

- F15. One flat table of every Run in the Workspace with six filter fields above it; first row at y 428. Reference: objects on the left, the selected object's Runs on the right, first row at about y 110.
- F16. No curve sparkline column; the reference has one per Run.
- F17. Verdict words differ from the library: here "keep, revert, success, failed, crashed", there "supported, inconclusive". One vocabulary, or the page says which question each answers (Session decision versus Factor verdict).
- F18. Run id and dataset id take two of ten columns in full; DESIGN.md batch 2 already says they sit at the far right, faint and truncated. They are truncated but still take about 30 percent of the width.

Carried from issue #98 (creation form and compare page), implemented by workers on branches `fix/studio-declared-content-98` and `-98b`, not yet reviewed or merged: confirmation summary, universe counts, table preview provenance, untranslated sentences, parameters before the first Run, checkbox names, protocol-differences entry, compare picker labels, non-Studio Run wording, Session-start stage progress.

### Fix order

1. F1 (backend latency), then F2 and F3, because nothing else can be judged while the page does not load.
2. F4 to F9: the Factor page's result pane and left-pane messages.
3. F10 to F14: library defaults to cards, one toolbar row.
4. F15 to F18: run history as object-then-runs.
5. Review and merge the #98 branches, then capture the compare page and the phone width.

This critique is not Visual Acceptance and not Component Conformance. Acceptance is the owner's.

### Result, 2026-12-07 (same Workspace, 1440x900, zh-CN)

- F1: with the latency fix the three requests return in 0.1 to 1.3 s in the browser (was 11 to 40 s) and the page loads.
- F2: loading a finished Run's evidence no longer reads as an analysis in progress; the selector keeps the Run's own state.
- F3: not a defect once F1 and F2 are fixed; the newest trial was complete and only looked unfinished while loading.
- F4, F5, F7: result pane order is now selector with actions, status, verdict, reading-order line, chart, core metrics; chart top moved from y 640 to y 292 and the first metric row is on the first screen; cross-section and split overlap sit in one disclosure that is open for a declared Run.
- F8: the stale-Session message appears once with its cause, in the page language, beside the restart action; buttons carry one short sentence.
- F10, F14: the library opens on cards (three per row) and create comes first in the toolbar; the list stays one click away.
- Open: F6, F9, F11 to F13, F15 to F18, the compare page, phone width, light theme.

### Result, second round, 2026-12-07

- F11: the library toolbar is one 32 px row (create, import, verdict filter with counts, search, layout); asset class, split, sort, density and grouping sit in a second row behind "Filter and sort", which opens with the page when any of them is off its default. First card top moved from y 307 to y 213.
- F15: Run history lists objects on the left (newest first, with Run counts under the active filters) and the selected object's Runs on the right; the Project and object-kind selects are gone and the Project column drops once an object is chosen. Table and filters fit the panel at 1440 with no sideways scroll.
- F17: the column and filter are named Session decision; the library keeps Verdict for the Factor's own verdict.
- F18: Run id column 200 px to 88 px, dataset id 28ch to 13ch beside the list.
- Open: F6, F9, F12, F13, F16 (needs published curve points on history rows), the compare page, phone width, light theme.

## Owner reviews

Live reviews of Studio UI changes, newest last. An entry is written after the
owner has looked at the served pages; the `Owner:` line is their own words, never
an Agent's judgment. `scripts/check_ui_owner_review.py` requires one for every
pull request that changes `studio-app/src/` or `studio-app/index.html`
(AGENTS.md, "Studio UI changes").
