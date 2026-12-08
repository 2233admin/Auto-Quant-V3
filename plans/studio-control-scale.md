# Studio control scale and primitives

- Status: `active`
- Updated: `2026-12-09`
- Related design: [[docs/design/studio-design/DESIGN]], [[docs/design/pandaai-frontend-study]]

## Outcome

Studio controls use one geometry scale without changing which actions, values or evidence a researcher can access. Issue #73 follows the component stylesheet ownership cutover in [[plans/studio-component-style-ownership]].

## Scope

The scale, base UI components, Studio call sites and CI style gate are in scope. Brand, fonts, data, routes, Core contracts and mobile layouts are not.

## Acceptance and work

- [x] Replace legacy button classes, native selects and date fields; keep native links, forms, calendar input precision, dialog behavior and radio/tab semantics.
- [x] Reject unapproved styles and control regressions with source locations in CI.
- [ ] Pass the Studio checks, build and route smoke. Compare both desktop themes against the unchanged Phase A snapshot, account for changed DOM and inspect populated routes plus an open selector.

## Findings and decisions

Phase A captured 72 routes per theme at 1440 × 900. Its comparator reports every changed or missing DOM path: a new tag or wrapper can change descendant paths without removing their content. Preserve that raw comparison alongside a categorized audit.

The standalone Chromium probe exercised hit-tested pointer selection inside a native modal, keyboard navigation and cancellation, form submission and denied native pickers. Studio smoke also exercises consuming screens. `check:styles` rejected a temporary `border-radius: 7px` declaration with the source line and a repair, then passed after its removal.
