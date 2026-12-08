# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A web app (React + Express) that lets an electrical designer configure a permit-drawing sheet
set (layouts, title block info, load schedules, wire sizing, voltage drop, SLD equipment, etc.)
in the browser, then compiles that configuration into a single AutoLISP script
(`generate_sheets.lsp`) that BricsCAD/AutoCAD loads and runs to actually build the drawing
layouts, tables, and blocks in a DWG. It also independently renders the same sheet set as a
downloadable PDF (`src/utils/pdfGenerator.ts`), and can reverse-parse a previously generated
`.lsp` back into editable web state.

## Commands

```
npm run dev     # tsx server.ts — Express + Vite middleware (dev), http://localhost:3000
npm run build   # vite build (client) + esbuild bundle of server.ts -> dist/server.cjs
npm start       # node dist/server.cjs — serves the production build
npm run lint    # tsc --noEmit (no separate linter configured)
npm run clean   # rm -rf dist server.cjs
```

There is no automated test suite (no `test` script, no `*.test.*`/`*.spec.*` files). Verification
has historically been done with ad-hoc Playwright/node scripts dropped in a gitignored `.shots/`
directory and run directly (e.g. `node .shots/verify_lisp.mjs`) — see the allowed-command list in
`.claude/settings.json` for examples of the pattern if you need to script a UI check. Otherwise,
verify changes by running `npm run dev`, exercising the relevant tab in the browser, and — for
anything touching `lispGenerator.ts` — inspecting the generated LISP CODE tab / `generate_sheets.lsp`
output directly.

## Architecture

### The core pipeline: web state → AutoLISP text → BricsCAD

- `src/App.tsx` holds the top-level state (`LayoutConfig[]`, `ProjectInfo`, saved panels, SLD
  equipment nodes, etc.) edited across the app's tabs (Layouts, Sheet Manager, General Inputs,
  Electrical Inputs, LISP Code, Feedback).
- `src/utils/lispGenerator.ts` (~5000 lines) is the compiler: `generateAutoLispCode(layouts,
  projectInfo, devMode)` walks that state and emits the entire AutoLISP script as a string —
  layout/page-setup commands, title block field writes, load schedule / voltage drop / conduit
  table grids, notes blocks, SLD block inserts, etc. Almost every other util
  (`necCalculator.ts`, `sldTopology.ts`, `voltageDropCalculator.ts`) exists to compute values that
  eventually get baked into this generated text.
- The generated code is POSTed to `/api/save-lisp` (`server.ts`), which writes it to the fixed
  path `generate_sheets.lsp` (the one path BricsCAD's `(load ...)` / APPLOAD shortcut always
  points at) and also archives a per-project copy at `projects/<slug>.lsp` (named via
  `projectCommandSlug`), so multiple projects' saved LISP don't clobber each other.
  `/api/open-in-bricscad` then drives a running BricsCAD instance via COM (through a throwaway
  pywin32 script) to load that file and run the project's registered `<SLUG>_MAIN` command.
- `devMode` controls whether emitted command names are the plain `MAIN`/`RL` (convenient while
  iterating on one machine) or project-scoped `<SLUG>_MAIN`/`<SLUG>_RL` (needed once more than one
  project's LISP can be loaded/open at once).
- `src/utils/lispParser.ts` is the reverse direction: reconstructs `ProjectInfo`/`LayoutConfig`
  from a `.lsp` file this app previously generated. It only recognizes the specific call shapes
  `lispGenerator.ts` itself emits (not general AutoLISP), and recovery is explicitly tiered —
  some data (circuit-level load schedule detail, SLD node attributes, images, revision history)
  is flagged as unrecoverable rather than guessed at.
- `src/utils/pdfGenerator.ts` is a **separate, parallel** rendering path (via `pdf-lib`) that
  reproduces the same sheet layout as a PDF for direct download, using the same inch-based
  coordinate conventions as the LISP paper space output. It does not share rendering code with
  `lispGenerator.ts` — changes to one sheet layout generally need to be mirrored in both.
- `generate_sheets.lsp` at the repo root is itself a checked-in, hand-authored AutoLISP engine
  (layout creation, page setup, title block/property helpers) — it's both a real artifact the app
  overwrites via `/api/save-lisp` *and* the file you'd read to understand what AutoLISP
  primitives/commands are actually available to `lispGenerator.ts`'s output.

### Server: dev/prod split and config read/write paths

`server.ts` runs Vite in middleware mode in dev and serves the static `dist/` build in prod
(`NODE_ENV=production`), behind one Express app. Two path concepts matter when touching it:

- `DATA_DIR` (default: cwd) — where the server writes everything at runtime: the live
  `generate_sheets.lsp`, per-project archives, uploaded images, and tester project JSON. On a
  deploy where the app folder itself is read-only at runtime (e.g. Azure App Service zip deploy),
  this is set to a writable persistent path outside it.
- `CONFIG_DIR` / `DATA_CONFIG_DIR` — `src/config/*.json` ships bundled with the app
  (`CONFIG_DIR`, potentially read-only at runtime); the generic `/api/config-file/:name` endpoint
  writes edits to `DATA_CONFIG_DIR` instead and reads check the data copy first, falling back to
  the bundled one. This is why editing a JSON config file from the app's own "JSON CONFIG" UI is
  safe on a read-only deploy but still reflects immediately.

### Multi-tenant UAT tester mode

The app can hand out scoped links (`/p/<name>-<suffix>`) to external testers with no login. Full
mechanics are documented in [UAT-MODULES.md](./UAT-MODULES.md) — read it before touching tester
gating, `uatModules.json`, or the Feedback tab. Key points:

- A tester's data lives at `projects-data/<slug>.json` (gitignored — real project/client data),
  autosaved ~800ms after edits. Deleting a tester's whole link is soft (moved to `.trash/`);
  deleting one of their projects is not.
- Which tabs a tester can see is entirely data-driven via `src/config/uatModules.json`
  (`{ id, name, visibleTabs, requiredSections, visibleSubTabs }`) — no code changes needed to add
  a module. The gating variable is `testerVisibleTabs` in `App.tsx`, derived from the tester's
  assigned module; `null` (admin) means nothing is hidden.
- Admin-only endpoints (`GET /api/projects`, `DELETE /api/projects/:slug`) are gated by the
  `ADMIN_ACCESS_CODE` env var when set, checked via `x-admin-code` header or `adminCode` query
  param — a tester's own slug is their credential and isn't gated the same way.

### Domain calculators (NEC electrical code)

`src/utils/necCalculator.ts`, `necTables.ts`, `ocpdCalculator.ts`, and `voltageDropCalculator.ts`
implement NEC ampacity/wire-sizing/voltage-drop/conduit-fill logic (temperature correction,
conduit fill tables, copper/aluminum ampacity, grounding conductor sizing, etc.), consumed by the
Wire Sizer, OCPD Sizer, and Voltage Drop schedule components and ultimately by
`lispGenerator.ts`'s table generation. `src/utils/sldTopology.ts` models the single-line-diagram
equipment graph (transformers, panels, EV chargers, connections) that drives both the SLD preview
and the load schedule panel hierarchy.

### CAD_Automation/

This directory is a separate, nested git repository (its own `.git/`), not part of this project's
source tree — don't edit it expecting changes to show up in the app, and don't `git add` inside it
as though it were a normal subfolder of this repo.

## Project Rules

### No hardcoding — use JSON config for default/static info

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

### Backend complexity is fine — the UI must stay smooth

Calculation logic, LISP generation, and data wiring (`src/utils/*.ts`) can be as complex as the
domain requires. The web UI itself must remain fast and responsive regardless — no janky
re-renders, blocking calculations, or laggy inputs on the schedule/editor tables.

- Keep expensive computation out of the render path; derive/memoize instead of recalculating on
  every keystroke.
- Table/editor interactions (typing in a cell, adding/removing a row, switching tabs) must feel
  instant. If a backend operation is slow, don't let it block the UI thread — the interface
  should never stutter because the underlying logic is complex.
- Complexity belongs in the generator/calculator layer, not leaked into component render logic.

### No walkthrough/tutorial text in the UI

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
