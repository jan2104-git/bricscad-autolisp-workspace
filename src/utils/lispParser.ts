// Reverse of lispGenerator.ts: reconstructs a project's structured field data from a .lsp
// file this app previously generated (via generateAutoLispCode). Not a general AutoLISP
// parser — it only recognizes the specific, closed set of call shapes lispGenerator.ts
// itself emits, so a file this app didn't generate will simply come back mostly empty
// (surfaced via `warnings`), not throw.
//
// Recoverability is tiered (see the plan this was built from):
//   Tier 1 (parsed here, high confidence): ProjectInfo scalars, layout list/titles/scales,
//     block visibility, generic/conduit table data, G-01 notes/scope/vicinity text.
//   Tier 2 (detected, flagged, not reconstructed into editable fields): Applicable Codes
//     text, Wire Sizing / OCPD calculation text, Voltage Drop tables.
//   Tier 3 (never recoverable, always flagged): Load Schedule circuit-level detail,
//     Equipment/SLD node attributes, images, full revision history.
import {
  DWG_PROP_FIELDS,
  DEFAULT_LAYOUTS_CONFIG,
  type ProjectInfo,
  type ProjectScopeItem,
  type LayoutConfig,
  type BlockConfig,
  type CustomTableProps,
} from "./lispGenerator";

export interface ParsedLispImport {
  projectInfo: Partial<ProjectInfo>;
  layouts: LayoutConfig[];
  warnings: string[];
}

// ---------------------------------------------------------------------------------------
// Low-level primitives
// ---------------------------------------------------------------------------------------

// Reverses the generator's string escaping (`.replace(/\\/g,"\\\\").replace(/"/g,'\\"')`):
// a backslash followed by any character collapses to just that character. Left un-decoded:
// `%%d` (AutoCAD's degree control code) — decoding it to "°" here would just get re-escaped
// wrong on the next generate, so it's left as-is and only ever shown back verbatim.
function unescapeLispString(s: string): string {
  return s.replace(/\\(.)/g, "$1");
}

// Strips the surrounding quotes off one already-isolated argument token (e.g. from
// splitTopLevelArgs) and unescapes its content. Returns "" if the token isn't a quoted string.
function parseLispQuotedString(arg: string): string {
  const m = arg.trim().match(/^"((?:[^"\\]|\\.)*)"$/);
  return m ? unescapeLispString(m[1]) : "";
}

// `(list "A" "B")` -> ["A","B"]; `nil` -> null.
function parseLispStringList(arg: string): string[] | null {
  const trimmed = arg.trim();
  if (trimmed === "nil") return null;
  const m = trimmed.match(/^\(list([\s\S]*)\)$/);
  if (!m) return null;
  const items: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"/g;
  let mm: RegExpExecArray | null;
  while ((mm = re.exec(m[1]))) items.push(unescapeLispString(mm[1]));
  return items;
}

// `(list 2.9688 4.0938)` -> [2.9688, 4.0938].
function parseLispNumberList(arg: string): number[] {
  const m = arg.trim().match(/^\(list([\s\S]*)\)$/);
  if (!m) return [];
  return m[1]
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(Number)
    .filter(n => !Number.isNaN(n));
}

// A small paren-depth + in-string scanner — needed because a table's rowsData argument can
// itself contain `)`/`"` inside cell text, which breaks any single non-nested regex spanning
// a whole call. `startIndex` must point at the opening `(`.
function extractBalancedLispCall(text: string, startIndex: number): { raw: string; endIndex: number } | null {
  if (text[startIndex] !== "(") return null;
  let depth = 0;
  let inString = false;
  for (let i = startIndex; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") { i++; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return { raw: text.slice(startIndex, i + 1), endIndex: i + 1 };
    }
  }
  return null;
}

// Splits a full balanced call `(FnName arg1 arg2 ...)` into its positional argument tokens
// (each token still carries its own quotes/parens intact), splitting only on whitespace at
// paren-depth 0 outside strings.
function splitTopLevelArgs(callRaw: string): string[] {
  const inner = callRaw.slice(1, -1);
  const firstSpace = inner.search(/\s/);
  const argsText = firstSpace === -1 ? "" : inner.slice(firstSpace + 1);
  const args: string[] = [];
  let depth = 0;
  let inString = false;
  let start = 0;
  for (let i = 0; i < argsText.length; i++) {
    const ch = argsText[i];
    if (inString) {
      if (ch === "\\") { i++; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (/\s/.test(ch) && depth === 0) {
      if (i > start) args.push(argsText.slice(start, i));
      start = i + 1;
    }
  }
  if (start < argsText.length) args.push(argsText.slice(start));
  return args.map(a => a.trim()).filter(Boolean);
}

// Every call to `fnName` in `text`, as full balanced raw text (e.g. every
// `(InsertCustomTableAt ...)` on a sheet).
function findAllCalls(text: string, fnName: string): string[] {
  const calls: string[] = [];
  const marker = `(${fnName} `;
  let idx = text.indexOf(marker);
  while (idx !== -1) {
    const extracted = extractBalancedLispCall(text, idx);
    if (extracted) {
      calls.push(extracted.raw);
      idx = text.indexOf(marker, extracted.endIndex);
    } else {
      idx = text.indexOf(marker, idx + marker.length);
    }
  }
  return calls;
}

// Grabs a named `defun`'s body up to the next top-level `defun` — the ~3,600 lines of
// boilerplate function definitions are byte-identical across every generated file, so the
// parser only ever needs to look inside a couple of named ones.
function findDefunBody(text: string, defunName: string): string | null {
  const marker = `(defun ${defunName}`;
  const idx = text.indexOf(marker);
  if (idx === -1) return null;
  const nextIdx = text.indexOf("\n(defun ", idx + marker.length);
  return nextIdx === -1 ? text.slice(idx) : text.slice(idx, nextIdx);
}

// Splits InsertLayoutBlocks' body into one chunk of LISP per sheet, keyed by the sheet's
// (uppercased) name, using each `((= name "X")` / `((or (= name "X") ...)` cond-branch as
// the split point — no real LISP parsing needed since branches are never nested at this level.
function splitIntoSheetChunks(body: string): Map<string, string> {
  const re = /\(\(=\s*name\s*"([^"]+)"\)|\(\(or\s*\(=\s*name\s*"([^"]+)"\)/g;
  const matches: { name: string; index: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) matches.push({ name: (m[1] ?? m[2]) as string, index: m.index });
  const chunks = new Map<string, string>();
  matches.forEach((cur, i) => {
    const end = i + 1 < matches.length ? matches[i + 1].index : body.length;
    chunks.set(cur.name, body.slice(cur.index, end));
  });
  return chunks;
}

function normalizeBlockTitle(name: string): string {
  return name.replace(/\s*\((Table|MText)\)\s*$/i, "").trim().toUpperCase();
}

// ---------------------------------------------------------------------------------------
// Category parsers
// ---------------------------------------------------------------------------------------

// The single best source in the file: SetCustomDwgProp is a direct key/value dump of every
// ProjectInfo scalar field, in fixed order, with original casing preserved (unlike almost
// everything else the generator writes, which is uppercased for the drawing).
function parseDwgProps(text: string): Partial<ProjectInfo> {
  const info: Record<string, unknown> = {};
  for (const [key, propName] of DWG_PROP_FIELDS) {
    const re = new RegExp(`\\(SetCustomDwgProp "${propName}" "((?:[^"\\\\]|\\\\.)*)"\\)`);
    const m = text.match(re);
    if (!m) continue;
    const value = unescapeLispString(m[1]);
    if (key === "maxAmbientTemp" || key === "minAmbientTemp") {
      if (value !== "" && !Number.isNaN(Number(value))) info[key] = Number(value);
    } else {
      info[key] = value;
    }
  }
  return info as Partial<ProjectInfo>;
}

// `(setq targetLayouts '("G-01" "G-02" ...))` — the ordered, always-present list of every
// sheet in the project. Defines which sheets exist and in what order; nothing else overrides it.
function parseTargetLayouts(text: string): string[] {
  const m = text.match(/\(setq targetLayouts '\(\s*([\s\S]*?)\)\)/);
  if (!m) return [];
  const names: string[] = [];
  const re = /"([^"]+)"/g;
  let mm: RegExpExecArray | null;
  while ((mm = re.exec(m[1]))) names.push(mm[1]);
  return names;
}

// The commented-out `;; (AddTextToLayout "name" "TITLE" 18.0 12.0 1.5)` / `;; ... "Scale: X"
// 18.0 10.0 0.8)` pairs — guard-free (never skipped by a CustomTableAtCoordinateExists re-run
// check the way live table/text inserts can be), so this is the primary title/scale source.
function parseTitleScalePairs(text: string): Map<string, { title: string; scale: string }> {
  const result = new Map<string, { title: string; scale: string }>();
  const re =
    /;;\s*\(AddTextToLayout "([^"]+)" "((?:[^"\\]|\\.)*)" 18\.0 12\.0 1\.5\)[\s\S]*?;;\s*\(AddTextToLayout "\1" "Scale: ((?:[^"\\]|\\.)*)" 18\.0 10\.0 0\.8\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    result.set(m[1], { title: unescapeLispString(m[2]), scale: unescapeLispString(m[3]) });
  }
  return result;
}

// Sheet Catalog table's literal `(foreach item '(("G-01" "COVER SHEET") ...) ...)` list —
// used only as a cross-check against parseTitleScalePairs, never as a primary source (it has
// no scale, and its title is a second independent copy that can theoretically drift).
function parseSheetCatalog(text: string): Map<string, string> {
  const body = findDefunBody(text, "InsertSheetCatalogTable");
  const result = new Map<string, string>();
  if (!body) return result;
  const re = /\("([^"]+)" "((?:[^"\\]|\\.)*)"\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) result.set(m[1], unescapeLispString(m[2]));
  return result;
}

// Plain `EraseElementAtCoordinate layoutName x y` with literal numeric coordinates — only
// true for NON-G-01 sheets (G-01's own erase calls mix a fixed x with a runtime LISP
// variable for y, e.g. `y_notes`, so they're handled separately by parseG01Visibility).
function parseBlockVisibility(
  chunk: string,
  skeletonBlocks: BlockConfig[]
): { hiddenNames: Set<string>; unmatchedCount: number } {
  const hiddenNames = new Set<string>();
  let unmatchedCount = 0;
  const re = /\(EraseElementAtCoordinate layoutName ([\d.]+) ([\d.]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(chunk))) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    const match = skeletonBlocks.find(b => Math.abs(b.x - x) < 1e-3 && Math.abs(b.y - y) < 1e-3);
    if (match) hiddenNames.add(match.name);
    else unmatchedCount++;
  }
  return { hiddenNames, unmatchedCount };
}

// G-01's visibility erase calls use a fixed x paired with a named LISP variable for y (e.g.
// `EraseElementAtCoordinate layoutName 5.8750 y_notes`), not a literal number — so they're
// matched as literal marker substrings instead of parsed as coordinates.
const G01_ERASE_MARKERS: Array<[string, string[]]> = [
  ["EraseElementAtCoordinate layoutName 5.8750 23.6250", ["TITLE BLOCK (Table)"]],
  ["EraseElementAtCoordinate layoutName 0.3750 21.1250", ["SHEET CATALOG"]],
  ["EraseElementAtCoordinate layoutName 5.8750 y_map", ["LOCATION MAP"]],
  ["EraseElementAtCoordinate layoutName 5.8750 y_notes", ["GENERAL NOTES"]],
  ["EraseElementAtCoordinate layoutName 15.46875 y_notes", ["ENGINEERING SCOPE OF WORK"]],
  ["EraseElementAtCoordinate layoutName 25.0625 y1", ["LOCATION INFORMATION"]],
  ["EraseElementAtCoordinate layoutName 25.0625 y2", ["APPLICABLE CODES AND COMPLIANCE"]],
  ["EraseElementAtCoordinate layoutName 25.0625 y3", ["PROJECT SCOPE OF WORK"]],
  ["EraseElementAtCoordinate layoutName 25.0625 y4", ["VICINITY MAP"]],
];
function parseG01Visibility(chunk: string): Set<string> {
  const hidden = new Set<string>();
  for (const [marker, names] of G01_ERASE_MARKERS) {
    if (chunk.includes(`(${marker})`)) names.forEach(n => hidden.add(n));
  }
  return hidden;
}

// G-01's special fixed blocks aren't handled by the generic table scan below — they're
// recognized by name here so the generic scan can skip them cleanly.
const G01_SPECIAL_TITLES = new Set([
  "LOCATION MAP",
  "GENERAL NOTES",
  "ENGINEERING SCOPE OF WORK",
  "LOCATION INFORMATION",
  "APPLICABLE CODES AND COMPLIANCE",
  "PROJECT SCOPE OF WORK",
  "VICINITY MAP",
]);

// Scans a (non-G-01) sheet chunk's `InsertCustomTableAt` calls for headers/rowsData, matching
// each one back to a known block name by its table title. Conduit Schedule tables are pulled
// out separately into `conduitTableData` (verbatim, no reformatting needed). A table whose
// title doesn't match any block already on the sheet's skeleton becomes a new custom block.
function parseSheetTables(
  chunk: string,
  skeletonBlocks: BlockConfig[]
): { tableUpdates: Map<string, CustomTableProps>; newBlocks: BlockConfig[]; conduitTableData?: string[][] } {
  const tableUpdates = new Map<string, CustomTableProps>();
  const newBlocks: BlockConfig[] = [];
  let conduitTableData: string[][] | undefined;

  for (const call of findAllCalls(chunk, "InsertCustomTableAt")) {
    const args = splitTopLevelArgs(call);
    if (args.length < 11) continue;
    const [, titleArg, xArg, yArg, , , numRowsArg, numColsArg, colWidthsArg, headersArg, rowsDataArg] = args;

    const rawTitle = parseLispQuotedString(titleArg);
    const cleanTitle = rawTitle.replace(/^\{\\fArial\|b0;(.*)\}$/, "$1").toUpperCase();
    if (G01_SPECIAL_TITLES.has(cleanTitle)) continue;

    const headers = parseLispStringList(headersArg) || [];
    const rowsData = parseLispRowsList(rowsDataArg) || undefined;

    if (cleanTitle.includes("CONDUIT") && rowsData) {
      conduitTableData = rowsData;
      continue;
    }

    const colWidths = parseLispNumberList(colWidthsArg);
    const numRows = Number(numRowsArg) || (rowsData ? rowsData.length + 2 : 2);
    const numCols = Number(numColsArg) || headers.length || 1;
    const props: CustomTableProps = { numRows, numCols, colWidths, headers, rowsData };

    const skeleton = skeletonBlocks.find(b => normalizeBlockTitle(b.name) === cleanTitle);
    if (skeleton) {
      tableUpdates.set(skeleton.name, props);
    } else {
      newBlocks.push({
        name: rawTitle || cleanTitle,
        x: Number(xArg) || 0,
        y: Number(yArg) || 0,
        scale: 1,
        visible: true,
        isCustomTable: true,
        customTableProps: props,
      });
    }
  }

  return { tableUpdates, newBlocks, conduitTableData };
}

// Nested `(list (list "a" "b") (list "c" "d"))` -> string[][]; `nil` -> null.
function parseLispRowsList(arg: string): string[][] | null {
  const trimmed = arg.trim();
  if (trimmed === "nil") return null;
  const m = trimmed.match(/^\(list([\s\S]*)\)$/);
  if (!m) return null;
  const rows: string[][] = [];
  let i = 0;
  const inner = m[1];
  while (i < inner.length) {
    const idx = inner.indexOf("(list", i);
    if (idx === -1) break;
    const extracted = extractBalancedLispCall(inner, idx);
    if (!extracted) break;
    rows.push(parseLispStringList(extracted.raw) || []);
    i = extracted.endIndex;
  }
  return rows;
}

// G-01's General Notes / Engineering Scope of Work free text, Vicinity Map leader text, and
// Project Scope of Work table rows — each anchored on a fixed coordinate/variable-name
// literal that's unique to that one block, not on any table title text.
function parseG01Block(chunk: string): {
  generalNotesText?: string;
  engScopeText?: string;
  vicinityLeaderText?: string;
  projectScope: ProjectScopeItem[];
} {
  const result: {
    generalNotesText?: string;
    engScopeText?: string;
    vicinityLeaderText?: string;
    projectScope: ProjectScopeItem[];
  } = { projectScope: [] };

  const notesMatch = chunk.match(
    /\(setq infoTable \(GetTableAtCoordinate layoutName 5\.8750 y_notes\)\)\s*\n\s*\(if infoTable \(vl-catch-all-apply 'vla-SetText \(list infoTable 1 0 "((?:[^"\\]|\\.)*)"\)\)\)/
  );
  if (notesMatch) result.generalNotesText = unescapeLispString(notesMatch[1]).replace(/\\P/g, "\n");

  const scopeTextMatch = chunk.match(
    /\(setq infoTable \(GetTableAtCoordinate layoutName 15\.46875 y_notes\)\)\s*\n\s*\(if infoTable \(vl-catch-all-apply 'vla-SetText \(list infoTable 1 0 "((?:[^"\\]|\\.)*)"\)\)\)/
  );
  if (scopeTextMatch) result.engScopeText = unescapeLispString(scopeTextMatch[1]).replace(/\\P/g, "\n");

  const leaderMatch = chunk.match(
    // Old files: fixed 28.5625 3.3125 29.2000 3.9000; newer: arrow on y_vicCenter.
    /\(InsertMLeaderAt layoutName (?:28\.5625 3\.3125 29\.2000 3\.9000|28\.5938 y_vicCenter 29\.2313 \(\+ y_vicCenter 0\.5875\)) "((?:[^"\\]|\\.)*)"\)/
  );
  if (leaderMatch) result.vicinityLeaderText = unescapeLispString(leaderMatch[1]);

  const scopeRe =
    /\(vla-SetText scopeTable (\d+) 0 "((?:[^"\\]|\\.)*)"\)\s*\n\s*\(vla-SetText scopeTable \1 1 "((?:[^"\\]|\\.)*)"\)/g;
  const rows: { row: number; scope: string; details: string }[] = [];
  let sm: RegExpExecArray | null;
  while ((sm = scopeRe.exec(chunk))) {
    rows.push({ row: Number(sm[1]), scope: unescapeLispString(sm[2]), details: unescapeLispString(sm[3]) });
  }
  rows.sort((a, b) => a.row - b.row);
  result.projectScope = rows.map(r => ({ scope: r.scope, details: r.details }));

  return result;
}

// ---------------------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------------------

export function parseLispProject(lspText: string): ParsedLispImport {
  const text = lspText.replace(/\r\n/g, "\n");
  const warnings: string[] = [];

  const projectInfo: Partial<ProjectInfo> = parseDwgProps(text);

  const targetLayoutNames = parseTargetLayouts(text);
  const titleScale = parseTitleScalePairs(text);
  const catalog = parseSheetCatalog(text);
  for (const [name, catalogTitle] of catalog) {
    const ts = titleScale.get(name);
    if (ts && ts.title !== catalogTitle) {
      warnings.push(
        `Sheet ${name}: title appears two different ways in the file ("${ts.title}" vs "${catalogTitle}") — used "${ts.title}".`
      );
    }
  }

  const blocksBody = findDefunBody(text, "InsertLayoutBlocks") || "";
  const chunks = splitIntoSheetChunks(blocksBody);

  const sheetNames = targetLayoutNames.length > 0 ? targetLayoutNames : Array.from(chunks.keys());

  const layouts: LayoutConfig[] = sheetNames.map(name => {
    const skeleton = DEFAULT_LAYOUTS_CONFIG.find(d => d.name.toUpperCase() === name.toUpperCase());
    let layout: LayoutConfig;
    if (skeleton) {
      layout = JSON.parse(JSON.stringify(skeleton)) as LayoutConfig;
    } else {
      layout = { name, title: "", scale: "1:1", blocks: [] };
      warnings.push(
        `Sheet "${name}" isn't one of the standard template sheets — recovered its title/scale only; its block layout will need to be rebuilt in Sheet Manager.`
      );
    }

    const ts = titleScale.get(name);
    if (ts) {
      layout.title = ts.title;
      layout.scale = ts.scale;
    }
    layout.titleAuto = false;

    const chunk = chunks.get(name.toUpperCase()) || "";
    const isG01 = name.toUpperCase() === "G-01";

    if (isG01) {
      const hidden = parseG01Visibility(chunk);
      layout.blocks = (layout.blocks || []).map(b => (hidden.has(b.name) ? { ...b, visible: false } : b));

      const g01 = parseG01Block(chunk);
      layout.blocks = (layout.blocks || []).map(b => {
        const upper = b.name.toUpperCase();
        if (upper === "GENERAL NOTES" && g01.generalNotesText !== undefined) return { ...b, textContent: g01.generalNotesText };
        if (upper === "ENGINEERING SCOPE OF WORK" && g01.engScopeText !== undefined) return { ...b, textContent: g01.engScopeText };
        if (upper === "VICINITY MAP" && g01.vicinityLeaderText !== undefined) return { ...b, leaderText: g01.vicinityLeaderText };
        return b;
      });
      if (g01.projectScope.length > 0) projectInfo.projectScope = g01.projectScope;
      if (chunk.includes("APPLICABLE CODES AND COMPLIANCE") && !hidden.has("APPLICABLE CODES AND COMPLIANCE")) {
        warnings.push(
          "Applicable Codes text on G-01 was found but not split back into Code Standard/years — please re-select those and review the free-text note."
        );
      }
    } else {
      const { hiddenNames, unmatchedCount } = parseBlockVisibility(chunk, layout.blocks || []);
      layout.blocks = (layout.blocks || []).map(b => (hiddenNames.has(b.name) ? { ...b, visible: false } : b));
      if (unmatchedCount > 0) {
        warnings.push(
          `Sheet ${name}: ${unmatchedCount} hidden element(s) at a position that doesn't match a known block — may not carry over correctly.`
        );
      }

      const { tableUpdates, newBlocks, conduitTableData } = parseSheetTables(chunk, layout.blocks || []);
      layout.blocks = (layout.blocks || []).map(b =>
        tableUpdates.has(b.name)
          ? { ...b, customTableProps: { ...(b.customTableProps as CustomTableProps), ...tableUpdates.get(b.name)! } }
          : b
      );
      if (newBlocks.length > 0) layout.blocks = [...(layout.blocks || []), ...newBlocks];
      if (conduitTableData) layout.conduitTableData = conduitTableData;

      if (chunk.includes("(InsertWireCalculation ")) {
        warnings.push(
          `Sheet ${name}: Wire Sizing calculation text found, but its original calculator inputs can't be recovered — only the old computed result text existed in the file.`
        );
      }
      if (chunk.includes("(InsertOcpdCalculation ")) {
        warnings.push(
          `Sheet ${name}: OCPD calculation text found, but its original calculator inputs can't be recovered — only the old computed result text existed in the file.`
        );
      }
      if (chunk.includes("(InsertLoadScheduleTable ")) {
        warnings.push(
          `Sheet ${name}: a Load Schedule panel was found, but circuit-level detail (circuit numbers, feed type, per-circuit values) can't be recovered from the file — please re-enter that panel.`
        );
      }
    }

    return layout;
  });

  if (text.includes("InsertEquipmentSldNode")) {
    warnings.push(
      "Equipment Details (SLD) diagram data was found, but most node fields can't be recovered — only connectivity and whatever happened to be exposed as a drawing attribute survives."
    );
  }
  if (text.includes("@@IMAGE_DIR@@")) {
    warnings.push(
      "This project had reference images (Location Map / Vicinity Map) — images are never stored in the .lsp file itself and will need to be re-uploaded."
    );
  }
  warnings.push("Revision history: only the most recent revision entry can ever be recovered from a .lsp file, not the full history.");

  return { projectInfo, layouts, warnings };
}
