# Project Rules

## No hardcoding — use JSON config for default/static info

Never bake default text, labels, dimensions, coordinates, fonts, or other static/default values
directly into source code (`.ts`/`.tsx`/`.lsp` generator templates). Instead, store them in a
JSON file under `src/config/` and import/reference it from the code.

- Existing convention: `src/config/coordinates.json`, `font.json`, `pageSetup.json`,
  `labels.json`, `sampleDefaults.json`, `generalNotes.json`, `applicableCodes.json`. Add a new
  JSON file (or a new key in an existing one) for any new default/static value instead of
  writing it as a literal in code.
- If a value is genuinely per-project data (something the user enters, like project name or
  address), it belongs in `ProjectInfo`/`LayoutConfig` (web-editable), not a JSON config file or
  a hardcoded literal.
- Before adding a new literal string/number to `lispGenerator.ts` or any component, check
  whether it's (a) real per-project data → wire it to a web input field, or (b) a fixed
  default/label/dimension → put it in a JSON config file under `src/config/`.

## Backend complexity is fine — the UI must stay smooth

Calculation logic, LISP generation, and data wiring (`src/utils/*.ts`) can be as complex as the
domain requires. The web UI itself must remain fast and responsive regardless — no janky
re-renders, blocking calculations, or laggy inputs on the schedule/editor tables.

- Keep expensive computation out of the render path; derive/memoize instead of recalculating on
  every keystroke.
- Table/editor interactions (typing in a cell, adding/removing a row, switching tabs) must feel
  instant. If a backend operation is slow, don't let it block the UI thread — the interface
  should never stutter because the underlying logic is complex.
- Complexity belongs in the generator/calculator layer, not leaked into component render logic.
