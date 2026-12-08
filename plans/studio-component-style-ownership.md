# Studio component style ownership

- Status: `completed`
- Updated: `2026-12-09`
- Related design: [[docs/design/studio-design/DESIGN]]

## Outcome

A component's CSS and the theme tokens define its final appearance without seven successive override stylesheets.

## Context

The stylesheets imported after the components compete on source order and specificity. Phase A of #73 changes ownership, not appearance.

## Scope

Move screen declarations and theme tokens. Preserve the DOM, interaction states, responsive and print behavior; do not redesign components.

## Acceptance and work

- [x] Compare two independent full-route captures of the unchanged real workspace at 1440×900 in both themes.
- [x] Merge tokens and component rules in batches, rebuilding and comparing to the original capture before each commit.
- [x] Remove obsolete imports, selectors and documentation references. Run Studio checks and record the final evidence.

## Verification

Each capture used the built CSS on the read-only service and waited for the route and its initial workspace response. Only subsequent workspace polls were excluded from the one-second network idle window. Captures ran serially.

The workspace tuning page pins the first arriving Project. Selecting the first card after the list settles makes its detail panel repeatable without ignoring any style. Two serial captures of the unchanged build matched exactly: 72 routes and 46,409 visible elements per theme.

The token batch moved the final screen and paper palettes, typography, spacing, radii and sign switch into `design/tokens.css`. Its rebuilt package matched the baseline on all 72 routes in both themes; no properties or elements were excluded.

The chart and library batch and the final shared-component batch also matched the original capture. The latter initially differed at two Project Session identifier headings per theme; the page now preserves their monospace face. All seven overlay imports are gone, with no fallback override sheet.

The final Studio build, typecheck, localization and 515 UI tests passed; smoke passed 24/24 routes. Chrome measured one Project action-grid column at 1100px and a reserved 320px action column at 1101px and 1440px. In print media the Factor Checks tab showed its Run identity, hid the rail and kept the first section's top margin at zero.
