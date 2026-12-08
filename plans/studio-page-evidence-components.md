# Studio page and evidence components

- Status: `completed`
- Updated: `2026-12-09`
- Related design: [[docs/design/studio-design/DESIGN]], [[docs/design/pandaai-frontend-study]]

## Outcome

Every Studio route uses the same compact page and evidence vocabulary. At 1440px, the Strategy and Run lists expose the last default column without horizontal scrolling.

## Scope

Presentation only. The top bar, research data, Core verdict authority, route identities and selected split must not change.

## Work and acceptance

- [x] Replace page heads, preserving actions, editing and navigation.
- [x] Fit tables and label native-backed checkboxes.
- [x] Use one quiet, keyboard-accessible metric help control.
- [x] Remove Direction H decoration without deleting evidence.
- [x] Center the collapsed rail on a 40px pitch.
- [x] Consolidate verdicts, metrics and facts by role.
- [x] Verify the six Studio gates, desktop captures, full route snapshot and validation net return.

## Verification

The six Studio commands passed, including 523 UI tests and 24 smoke routes. The populated read-only workspace passed 22 browser cases: ten routes in both themes plus collapsed navigation at 1440 and 800px. Every page header measured 56px. The Strategy and Run tables measured 33px headers and 37px rows, with their final columns inside the card. The selected validation split still showed −8.27% net return.

Two instances of the 14-column per-group Factor statistics matrix retain local scrolling. Their 1498px of published data can be inspected in 621px and 587px panes. Both exposed the final turnover column and returned to the starting position without document overflow.

The B1 comparison retained all 144 theme/route destinations, 190 tables, 5594 table rows and 146 figures. The three optional Run columns account for the reduction in table cells. The 23 PNGs, geometry report, full snapshot and classified differences are recorded in the local B2 evidence directory and status file.
