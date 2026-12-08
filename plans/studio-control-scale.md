# Studio control scale and primitives

- Status: `completed`
- Updated: `2026-12-09`
- Related design: [[docs/design/studio-design/DESIGN]], [[docs/design/pandaai-frontend-study]]

## Outcome

Studio controls use one geometry scale without changing which actions, values or evidence a researcher can access. Issue #73 follows the component stylesheet ownership cutover in [[plans/studio-component-style-ownership]].

## Scope

The scale, base UI components, Studio call sites and CI style gate are in scope. Brand, fonts, data, routes, Core contracts and mobile layouts are not.

## Acceptance and work

- [x] Replace legacy button classes, native selects and date fields; keep native links, forms, calendar input precision, dialog behavior and radio/tab semantics.
- [x] Reject unapproved styles and control regressions with source locations in CI.
- [x] Pass the Studio checks, build and route smoke. Compare both desktop themes against the unchanged Phase A snapshot, account for changed DOM and inspect populated routes plus an open selector.

## Findings and decisions

Phase A captured 72 routes per theme at 1440 × 900. Its comparator reports every changed or missing DOM path: a new tag or wrapper can change descendant paths without removing their content. Preserve that raw comparison alongside a categorized audit.

The standalone Chromium probe exercised hit-tested pointer selection inside a native modal, keyboard navigation and cancellation, form submission and denied native pickers. Studio smoke also exercises consuming screens. `check:styles` rejected a temporary `border-radius: 7px` declaration with the source line and a repair, then passed after its removal.

## Completion

At `ded40348`, all 98 legacy class sites, 45 native selects and eight native date-input sites had moved to the shared UI. The final build passed typecheck, localization, style checks, 517 UI tests and all 24 smoke routes. Thirteen Chromium screenshots cover the six required routes in both themes and an open selector.

The final computed-style comparison paired 72 routes per theme and retained all destinations. The 251,974 raw differences include path changes from new control markup. The inspected six-route inventory found no missing headings, actions, charts or table data. In the Runs filters a legacy width cap clipped the default asset-class caption; its text box now fits all 72px. Replacing invalid chart-slot wrappers changed 86 tags without changing a single measured style across the 93,046 nodes in the final capture.
