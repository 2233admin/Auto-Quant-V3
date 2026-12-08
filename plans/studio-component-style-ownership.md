# Studio component style ownership

- Status: `active`
- Updated: `2026-12-08`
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
- [ ] Remove obsolete imports, selectors and documentation references. Run Studio checks and record the final evidence.

## Verification

The read-only server serves the unchanged built CSS. Each capture waits for the route and an initial workspace response; only subsequent workspace polls are excluded from the one-second network idle window. The two full captures run serially against the same service.

The workspace tuning page pins the first arriving Project. Selecting the first card after the list settles makes its detail panel repeatable without ignoring any style. Two serial captures of the unchanged build matched exactly: 72 routes and 46,409 visible elements per theme.

The token batch moved the final screen and paper palettes, typography, spacing, radii and sign switch into `design/tokens.css`. Its rebuilt package matched the baseline on all 72 routes in both themes; no properties or elements were excluded.

The chart and library batch and the final shared-component batch also matched the original capture. The latter initially differed at two Project Session identifier headings per theme; the page now preserves their monospace face. All seven overlay imports are gone, with no fallback override sheet.
