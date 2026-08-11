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

## No walkthrough/tutorial text in the UI

Don't add always-visible explanatory paragraphs that describe how a feature works or narrate what
the tool just calculated (e.g. "Each row is one circuit run… Resistance and %V.Drop are calculated
automatically from X's formulas — Circuit Length is the only field you need to fill in by hand.").
This reads as onboarding copy and clutters schedules/editors that are used daily, not encountered
once.

- A short `title` attribute (hover tooltip) on the specific control it explains is fine — e.g.
  "Right-click to override manually." Anything longer that sits permanently on-screen as its own
  paragraph/line is not.
- If a value's provenance needs explaining (auto vs. manual, which NEC table it's sourced from),
  put that in the field's own `title` tooltip, not a standalone sentence above/below the table.
- This applies to new UI; don't go rewrite every existing helper paragraph unless asked, but don't
  add new ones and remove one if you're already touching that section for another reason.
