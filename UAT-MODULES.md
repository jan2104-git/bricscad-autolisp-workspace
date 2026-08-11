# UAT Testing — Module Structure

How this app hands out scoped access to external UAT testers who have no company/Azure login,
and how their inputs get back to the admin for review.

## How it works

1. Admin generates a tester link from **Settings → UAT Tester Links → New Link** (Tools →
   Settings in the app header). This prompts for the tester's name, a **UAT Module** (which tabs
   they'll be able to see — see below), and creates their record on the server.
2. The link looks like `https://<your-deployment>/p/<name>-<random-suffix>` — the random suffix
   (6 characters) keeps it unguessable; the slug itself is the tester's only credential, there is
   no separate login/password. Links are built off the server's LAN IP instead of `localhost`
   whenever the admin happens to be browsing via `localhost` (see `/api/server-address` in
   `server.ts`), so a link generated during local dev testing still works when handed to someone
   else on the same network.
3. Opening that link drops the tester straight into their own workspace, scoped to whichever
   tabs their assigned **UAT Module** lists — no other tabs are reachable, including Settings and
   the admin's project switcher.
4. A tester's ONE link can hold MULTIPLE named projects — they get their own "New Project" /
   Projects switcher in the header (mirroring the admin's own Projects menu) to create, switch
   between, and delete projects, all without ever getting a second URL.
5. Every keystroke auto-saves the currently-open project to the server
   (`projects-data/<slug>.json`), debounced ~800ms. Nothing lives only in the tester's browser.
6. Admin reviews any tester's work from **Settings → UAT Tester Links** — each row lists that
   tester's module and every project they've created as a clickable chip; clicking one loads it
   into the admin's own full editor (all tabs), so Inputs and the generated LISP Code tab can both
   be inspected directly, no separate viewer needed. Their generated LISP code is also archived
   server-side per project name (`projects/<slug>.lsp`, via `projectCommandSlug`).
7. The full project list (`GET /api/projects`) is admin-only, gated by the `ADMIN_ACCESS_CODE`
   env var when set. A tester's own slug is not admin-gated — it's their own credential. Deleting
   a tester's entire link (`DELETE /api/projects/:slug`) is also admin-gated; deleting a single
   project within a tester's list (`DELETE /api/projects/:slug/:projectId`) is not — a tester can
   clean up their own projects, and the admin can trim one bad project without wiping the tester.

## UAT Modules

**Status:** Live, data-driven — no code changes needed to add one.

Modules are defined in `src/config/uatModules.json`: `{ id, name, description, visibleTabs }`,
where `visibleTabs` is any subset of `sequence` (Layouts) / `blocks` (Sheet Manager) / `general`
(General Inputs) / `electrical` (Electrical Inputs) / `lisp` (LISP Code). `settings` is never
assignable — that tab is always admin-only.

Add one from the UI: **Settings → UAT Tester Links → + Module**, name it, describe it, tick the
tabs it should expose, save. It's immediately selectable in the New Link form's Module dropdown.
Under the hood this writes straight to `uatModules.json` through the app's existing generic
config-file API (`/api/config-file/:name`) — the same mechanism the "JSON CONFIG" sub-tab under
LISP CODE already uses for every other `src/config/*.json` file.

There's no hardcoded "default" module id — the fallback (for a tester record that predates UAT
modules, or a request/lookup whose `moduleId` doesn't resolve to anything in the catalog) is
always **whichever module is first in `uatModules.json`**, resolved dynamically
(`getDefaultModuleId()` in `server.ts`, and `uatModules[0]` on the client side) rather than a
literal string that has to be kept in sync with the file by hand — that mismatch is exactly what
used to happen here (a hardcoded `"electrical-calcs"` no longer matched any real module id) and is
why this is data-driven now instead.

**One exception, deliberately punched through:** Maximum Ambient Temperature normally lives in
General Inputs → Site Conditions, which is hidden whenever a module doesn't expose `general`.
Since Wire Sizer needs it, the Wire Size tab's Ambient Temp field is directly editable for testers
instead of read-only-with-a-link-to-General-Inputs (see `onMaxAmbientTempChange` in
`WireSizer.tsx`). Same pattern to follow for any other field a module needs from a tab it doesn't
otherwise expose: rather than partially un-hiding that tab, surface just the one field inline
where the module actually needs it.

## How the gating actually works (for anyone touching this code)

The gating variable is `testerSlug` in `App.tsx` (truthy = tester mode, parsed once from the URL
path `/p/<slug>`). A tester's resolved module lookup (`testerModuleId` + `uatModules` state) feeds
`testerVisibleTabs`, a derived array computed right before the component's `return (` — `null` for
the admin (nothing hidden), or the assigned module's `visibleTabs` (falling back to the catalog's
own first module, `uatModules[0]`, if `testerModuleId` doesn't resolve) for a tester. Every
tab-pill button in `tab-pill-container` checks
`!testerVisibleTabs || testerVisibleTabs.includes("<tab-key>")` individually, rather than the old
single `{!testerSlug && (...)}` block that hid a fixed set of four tabs — so a module can expose
any combination, not just "everything except Electrical".

Two things this doesn't (yet) do, if a future module needs them:
- **Keyboard shortcuts.** Ctrl+Left/Right tab-cycling is still an all-or-nothing block
  (`!testerSlug`, not module-aware) — fine while it fully blocks every tester regardless of
  module, but would need to become module-aware if a tester should ever be allowed to cycle
  between their own visible tabs with the shortcut.
- **Per-project module overrides.** A module is set once per tester link (at "New Link" time) and
  applies to every project that tester creates — there's no way for one tester's different
  projects to run under different modules. Revisit if that's ever actually needed.

## Known gaps (not yet addressed)

- **Export PDF / Update Lisp** are still visible to testers and operate on their whole
  currently-open project (all sheets), not just whatever their module's tabs cover.
- **Reset Inputs** (within the Electrical tab) lets a tester wipe their own project's electrical
  data — intentional (it's their own data), flagged here in case that's not desired.
