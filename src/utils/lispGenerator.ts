import { getActiveNotesLines } from "../components/NotesEditor";
import { SavedCalculation, SavedOcpdCalculation, SavedVoltageDropRow, SavedPanel } from "../types/nec";
import { SldEquipmentDiagram, SldEquipmentKind, SldEquipmentNode } from "../types/sld";
import { layoutSldEquipmentTree } from "./sldTopology";
import sldEquipmentLayoutConfig from "../config/sldEquipmentLayout.json";
import sldBlocksConfig from "../config/sldBlocks.json";
import { DEFAULT_SLD_SYMBOLS_CONFIG, SldSymbol, symbolAttributeDefs, sldTemplateValues, fillSldTemplate, buildSldDrawing } from "./sldDrawing";

// sldSymbols.json symbol as the LISP data DefineWebSldBlock takes: (list shapes attdefs).
// Every shape is (list TYPE geometry... PROPS) with PROPS = (list color fill "linetype"), nil = ByBlock /
// no fill / continuous:
//   ("L" x1 y1 x2 y2 props) ("P" closed (x y ...) (bulge ...) props) ("C" cx cy r props)
//   ("A" cx cy r start end props) ("T" x y h "text" left rotation props)
// Attdefs: ("tag" x y h "default" left rotation). left T = left-aligned.
function webSldBlockLisp(sym: SldSymbol): string {
  const n = (v: number) => v.toFixed(4);
  const opt = (v?: number) => (v === undefined ? "nil" : String(v));
  const str = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const props = (s: { color?: number; fill?: number; linetype?: string }) =>
    `(list ${opt(s.color)} ${opt(s.fill)} ${s.linetype ? str(s.linetype) : "nil"})`;
  const shapes = sym.shapes.map(s => {
    switch (s.type) {
      case "line": return `(list "L" ${n(s.x1)} ${n(s.y1)} ${n(s.x2)} ${n(s.y2)} ${props(s)})`;
      case "polyline": return `(list "P" ${s.closed ? "T" : "nil"} (list ${s.points.map(p => `${n(p[0])} ${n(p[1])}`).join(" ")}) (list ${s.points.map((_, i) => n(s.bulges?.[i] || 0)).join(" ")}) ${props(s)})`;
      case "rect": return `(list "P" T (list ${n(s.x)} ${n(s.y)} ${n(s.x + s.w)} ${n(s.y)} ${n(s.x + s.w)} ${n(s.y + s.h)} ${n(s.x)} ${n(s.y + s.h)}) (list 0 0 0 0) ${props(s)})`;
      case "circle": return `(list "C" ${n(s.cx)} ${n(s.cy)} ${n(s.r)} ${props(s)})`;
      case "arc": return `(list "A" ${n(s.cx)} ${n(s.cy)} ${n(s.r)} ${n(s.start)} ${n(s.end)} ${props(s)})`;
      case "text": return `(list "T" ${n(s.x)} ${n(s.y)} ${n(s.h)} ${str(s.text)} ${s.align === "left" ? "T" : "nil"} ${n(s.rotation || 0)} ${props(s)})`;
    }
  });
  const ph = DEFAULT_SLD_SYMBOLS_CONFIG.placeholder;
  const attdefs = symbolAttributeDefs(sym).map(a =>
    `(list ${str(a.tag)} ${n(a.x)} ${n(a.y)} ${n(a.h)} ${str(fillSldTemplate(a.template, {}, ph))} ${a.align === "left" ? "T" : "nil"} ${n(a.rotation || 0)})`);
  return `(list (list ${shapes.join(" ")}) (list ${attdefs.join(" ")}))`;
}
import mtextFormatsConfig from "../config/mtextFormats.json";

// Wraps a whole MTEXT block's content with bold/underline MTEXT format codes per
// src/config/mtextFormats.json — applied as an outer format group, so the block's own internal
// per-line codes (e.g. the Verdana bold section headers) still take effect within it.
function wrapMtextBlock(text: string, entry: { bold?: boolean; underline?: boolean }): string {
  let wrapped = text;
  if (entry.underline) wrapped = `\\L${wrapped}\\l`;
  if (entry.bold) wrapped = `{\\fVerdana|b1|i0|c0|p34;${wrapped}}`;
  return wrapped;
}

// Insertion scale + terminal points per Equipment Details kind. Every SLD block is built in the
// drawing from its sldSymbols.json symbol — no external .dwg block library is used.
export interface SldBlockMappingEntry {
  scale?: number;
  paramValue?: string; // Dynamic block property value to apply on insert (e.g. Transformer's "TRANSFORMERS" lookup — "277/480V SECONDARY" etc.), matched against the block's own allowed-values list by SetDynamicBlockPropertyAuto.
  inputPoint?: [number, number]; // This block's real incoming-terminal location, [dx,dy] inches relative to ITS OWN insertion point (measured in the Block Editor). When set AND the parent kind has outputPoint set, positioning is exact math instead of a bounding-box guess.
  outputPoint?: [number, number]; // This block's real outgoing-terminal location, [dx,dy] inches relative to its own insertion point — where a CHILD with a declared inputPoint attaches.
}
export type SldBlockMapping = Partial<Record<SldEquipmentKind, SldBlockMappingEntry>>;
import { resolveCircuitVA, getCircuitPhases, getCircuitPoles, buildPanelScheduleGrid, buildPanelBannerText, computePanelTotals, buildVoltageDropDisplayRows, resolveVoltageDropDisplayInputs, computeVoltageDropPaths } from "./necCalculator";
import coordinatesConfig from "../config/coordinates.json";
import fontConfig from "../config/font.json";
import pageSetupConfig from "../config/pageSetup.json";
import labelsConfig from "../config/labels.json";
import sampleDefaultsConfig from "../config/sampleDefaults.json";
import generalNotesConfig from "../config/generalNotes.json";
import applicableCodesConfig from "../config/applicableCodes.json";
import conductorKeyConfig from "../config/conductorKey.json";
import legendConfig from "../config/legend.json";
import legendSymbolsConfig from "../config/legendSymbols.json";
import projectScopeConfig from "../config/projectScope.json";
import aerialViewConfig from "../config/aerialView.json";

// Global text height/style — edit src/config/font.json to change everywhere at once.
const FONT_HEIGHT = fontConfig.defaultTextHeight;
const FONT_FACE = fontConfig.defaultFontFace;
const TABLE_TEXT_HEIGHT = fontConfig.tableTextHeight; // every table cell's text height (font.json)
const FONT_STYLE = fontConfig.defaultTextStyle;
const MLEADER_TEXT_HEIGHT = fontConfig.exceptions.find(e => e.location.includes("MLeader"))?.textHeight ?? FONT_HEIGHT;
const FONT_HEIGHT_LARGE =fontConfig.exceptions.find(e => e.location.includes("AddTextToLayout"))?.textHeight ?? 0.1875;

// Plot/page setup — edit src/config/pageSetup.json to change plotter, paper, scale, and plot
// options applied to every layout (see ConfigurePageSetup below).
const PAPER_UNITS_CODE = pageSetupConfig.paperUnits === "Millimeters" ? 1 : 0; // AutoCAD acPaperUnits: 0 = Inches, 1 = Millimeters
const PLOT_ROTATION_CODE = (Math.round(pageSetupConfig.orientationDegrees / 90) % 4 + 4) % 4; // acPlotRotation: 0/1/2/3 = 0/90/180/270 deg

// Strips a trailing " (Table)"/" (MText)" suffix and a trailing " N" occurrence index
// (e.g. "Ref point 2" -> "REF POINT") so entries in coordinates.json line up with the
// differently-suffixed names used in BLOCK_COORDINATE_MAPS / DEFAULT_LAYOUTS_CONFIG below.
function normalizeEntityName(name: string): string {
  return name
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s+\d+$/, "")
    .trim()
    .toUpperCase();
}

// Applies x/y/scale overrides from src/config/coordinates.json onto a literal array of
// coordinate entries, matched by (sheet, normalized name, occurrence index) so repeated
// names ("Ref point", "pick point", ...) still line up positionally within their group.
function applyCoordinateOverrides<T extends { name: string; x: number; y: number; scale?: number }>(
  sheetName: string,
  entries: T[]
): T[] {
  const overrides = (coordinatesConfig.sheets as Record<string, Array<{ name: string; x: number; y: number; scale?: number }>>)[sheetName];
  if (!overrides) return entries;
  const occurrence: Record<string, number> = {};
  return entries.map(entry => {
    const key = normalizeEntityName(entry.name);
    const matches = overrides.filter(o => normalizeEntityName(o.name) === key);
    if (matches.length === 0) return entry;
    const idx = (occurrence[key] = (occurrence[key] ?? -1) + 1);
    const match = matches[idx] ?? matches[matches.length - 1];
    return { ...entry, x: match.x, y: match.y, ...(entry.scale !== undefined ? { scale: match.scale ?? entry.scale } : {}) };
  });
}

export interface ProjectScopeItem {
  scope: string;
  details: string;
}

export interface ProjectInfo {
  projectName: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  siteCoordinates?: string;
  siteCoordinatesAuto?: boolean; // false once typed by hand; otherwise auto-filled from the address (US Census geocoder)
  county?: string;
  permittingAuthority?: string;
  utility?: string;
  projectScope?: ProjectScopeItem[];
  evChargerName?: string;
  evChargerModel?: string;
  manufacturer?: string;
  transformerStatus?: "New" | "Existing";
  transformerRating?: string; // e.g. "1000 KVA"
  transformerPhase?: "1PH" | "3PH";
  transformerVoltage?: string; // e.g. "480/277V"
  meterStatus?: "New" | "Existing";
  meterRating?: string; // e.g. "800A"
  meterPhase?: "1PH" | "3PH";
  meterVoltage?: string;
  codeStandard?: string;
  necYear?: 2014 | 2017 | 2020 | 2023; // Only relevant when codeStandard === "NEC"
  maxAmbientTemp?: number; // Design ambient temperature (°C) — sourced by wire sizing instead of a per-tag field
  calcSyncMode?: "auto" | "manual"; // Whether Wire Size/Voltage Drop/Load Schedule re-derive their saved outputs from Equipment Details automatically as it changes, or only when the Refresh Now button (Electrical Calculations sub-nav) is clicked. Defaults to "auto" when unset.
  cecYear?: 2016 | 2019 | 2022 | 2025; // California Electrical Code year — G-01 Applicable Codes block, when codeStandard === "CEC"
  cbcYear?: 2016 | 2019 | 2022 | 2025; // California Building Code year — G-01 Applicable Codes block, when codeStandard === "CEC"
  cfcYear?: 2016 | 2019 | 2022 | 2025; // California Fire Code year — G-01 Applicable Codes block, when codeStandard === "CEC"
  ibcYear?: 2015 | 2018 | 2021 | 2024; // International Building Code year — G-01 Applicable Codes block, when codeStandard === "NEC"
  ifcYear?: 2015 | 2018 | 2021 | 2024; // International Fire Code year — G-01 Applicable Codes block, when codeStandard === "NEC"
  additionalCodeNotes?: string; // G-01 Applicable Codes block — freeform text; line 1 sits above the code/year lines, remaining lines sit below. Defaults to DEFAULT_ADDITIONAL_CODE_NOTES so existing projects render unchanged until edited.
  projectSubtitle?: string; // G-01 watermark title text, sandwiched between project name and address (e.g. "ELECTRIC VEHICLE CHARGING STATION"). Defaults to DEFAULT_PROJECT_SUBTITLE.
  dwgSubject?: string; // DWG file property (File > Drawing Properties > Subject). Defaults to DEFAULT_DWG_SUBJECT.
  dwgAuthor?: string; // DWG file property (File > Drawing Properties > Author). Defaults to DEFAULT_DWG_AUTHOR.
  adaRequired?: "Yes" | "No"; // Whether the project must meet ADA accessibility requirements — set in Template Details
  numEvcs?: string;
  evcsMfgModel?: string;
  evcsMounting?: string;
  pedestalQty?: string;
  bollardQty?: string;
  signageQty?: string;
  numAccessibleEvcs?: string;
  asce?: string;
  asceAuto?: boolean; // true while ASCE still tracks the building code edition (IBC/CBC year) — false once the user picks it by hand
  windSpeed?: string;
  snowLoad?: string;
  windExposureCat?: string;
  riskCategory?: string;
  projectScopeHidden?: string[]; // Field keys hidden from the Project Scope of Work block/preview
  electricalService?: string; // G-01 Project Scope of Work — e.g. EXISTING / NEW (options in projectScope.json)
  wheelstopQty?: string; // G-01 Project Scope of Work
  notesLibrary?: string[]; // Predefined note points, managed centrally in Template Manager > Notes Library
  mleaderLibrary?: string[]; // Predefined MLeader label texts, managed centrally in the Library tab > M-Leaders Library
  defaultsLibrary?: Record<string, string[]>; // Reusable preset values per field (Designer Name, Reviewer/QC Name, ...), keyed by category — see src/config/defaultsLibraryCategories.json. Managed in the Library tab > Defaults Library, consumed as <datalist> suggestions on the matching input.
  defaultsLibraryHidden?: Record<string, string[]>; // Per-category list of defaultsLibrary values temporarily hidden from consumers (datalist/dropdown) without deleting them from the library — same keys as defaultsLibrary.
  legendHidden?: string[]; // G-02 legend items (block names from src/config/legend.json) left out of this project's legend table
  legendImages?: Record<string, string>; // G-02 legend symbol images (Data URI) keyed by legend.json block name — replaces that row's CAD block (see legendImageFileName)
  conductorKey?: ConductorKeyData; // G-02 General Conductor Insulation Key content — edited in General Inputs > General Notes. Defaults to DEFAULT_CONDUCTOR_KEY (src/config/conductorKey.json).


  minAmbientTemp?: number; // Site design minimum ambient temperature (°C) — pairs with maxAmbientTemp
  projectNum?: string;
  apn?: string; // Assessor's Parcel Number
  designerName?: string;
  reviewerName?: string;
  revType?: string; // e.g. "Issued for Permit", "Revision 1"
  clientLogoImage?: string; // Data URI — client's logo (the currently active selection; see clientLogoLibrary for other saved choices)
  clientLogoAspectRatio?: number; // naturalWidth / naturalHeight, captured on upload — lets the AutoLISP output fit the raster image inside the fixed-size logo box (BricsCAD's -IMAGEATTACH only takes a width, not a bounding box) the same way the PDF/browser preview already do via object-contain
  clientLogoLibrary?: LogoLibraryEntry[]; // Saved Client Logo choices (Template Details) — lets a logo be reused on a later project without re-uploading it. Managed inline in Template Details, not the generic Library tab (needs an image, not just a string).
  companyInfoText?: string;
  companyLogoImage?: string; // Data URI — this design firm's own logo (distinct from the client's logo; the currently active selection — see companyLogoLibrary)
  companyLogoAspectRatio?: number; // naturalWidth / naturalHeight, captured on upload — see clientLogoAspectRatio
  companyLogoLibrary?: LogoLibraryEntry[]; // Saved Company Logo choices — same idea as clientLogoLibrary, typically just the one firm logo reused across every project.
  titleBlockNoteText?: string; // Right-side title block's bottom info table, row 2 (4x a normal row)
  revisionHistory?: { id: string; rev: string; date: string; description: string }[];
  defaultRevisionDescription?: string; // Auto-filled Description for the first Revision History row when adding it
  specSheets?: any[]; // Equipment Cut Sheets & Specification Documents
  feedback?: string; // Legacy free-text notes a UAT tester leaves for the admin — superseded by tabFeedback below for new entries, kept readable for projects saved before it existed
  tabFeedback?: TabFeedback; // Structured per-workspace-tab UAT sign-off — see FeedbackTab.tsx (Feedback workspace tab) and Settings > Project Info (admin review)
  entityFeedback?: EntityFeedback; // Structured per-BricsCAD-entity UAT sign-off — see FeedbackTab.tsx. Entity names come from the tester's assigned UAT module (uatModules.json's bricscadEntities), a developer-authored free-text list, not derived from actual sheet blocks (that's BlockConfig.uatStatus, a separate mechanism — see Settings > Inputs (Blocks)).
  quickFeedback?: QuickFeedbackEntry[]; // General, not-tied-to-any-tab feedback log — see FeedbackTab.tsx
}

// Structured UAT sign-off for one workspace tab (Layouts / Sheet Manager / General Inputs /
// Electrical Inputs / LISP Code — see src/config/workspaceTabs.json) — keyed by that tab's id on
// ProjectInfo.tabFeedback. Distinct from BlockConfig.uatStatus (which reviews individual sheet
// elements, not whole tabs) and from the legacy single free-text ProjectInfo.feedback.
export type TabFeedbackStatus = "pass" | "fail";

export interface TabFeedbackEntry {
  status?: TabFeedbackStatus; // Did this tab's data/inputs work correctly?
  note?: string; // What went wrong — expected once status is "fail"
  feedback?: string; // General notes for the admin about this tab, independent of pass/fail
}

export type TabFeedback = Record<string, TabFeedbackEntry>; // keyed by workspace tab id (sequence/blocks/general/electrical/lisp)

// Structured UAT sign-off for one BricsCAD entity — a developer-authored checklist item (e.g.
// "Title Block", "SLD Diagram", "Panel Schedule Table") from the tester's assigned UAT module's
// bricscadEntities list, keyed by that entity's own name string on ProjectInfo.entityFeedback.
// Replaces the old per-tab bricscadAlignment toggle, which only asked "does BricsCAD look right"
// once per whole tab instead of once per actual thing to check.
export type EntityFeedbackStatus = "pass" | "fail";

export interface EntityFeedbackEntry {
  status?: EntityFeedbackStatus;
  note?: string; // What's wrong in BricsCAD — expected once status is "fail"
  feedback?: string; // General notes for the admin about this entity, independent of pass/fail
}

export type EntityFeedback = Record<string, EntityFeedbackEntry>; // keyed by entity name

// One entry in ProjectInfo.quickFeedback — general feedback a user leaves that isn't about any
// one tab or sheet element, unlike TabFeedbackEntry (scoped to a tab) or BlockConfig.uatStatus
// (scoped to a sheet element). Appended to, not overwritten, so the admin sees a running log.
export interface QuickFeedbackEntry {
  id: string;
  message: string;
  createdAt: string; // ISO timestamp
}

export const DEFAULT_PROJECT_SCOPE: ProjectScopeItem[] = [];

// One saved entry in ProjectInfo.companyLogoLibrary / clientLogoLibrary — a named logo a user can
// pick again later (Template Details) instead of re-uploading the same image on every new project.
export interface LogoLibraryEntry {
  id: string;
  name: string;
  image: string; // Data URI
  aspectRatio?: number; // naturalWidth / naturalHeight — see ProjectInfo.clientLogoAspectRatio
}

export interface ProjectImageAsset {
  layoutName: string;
  blockName: string;
  fileName: string; // e.g. "g-01-location-map.png" — written under the images/ folder next to generate_sheets.lsp
  dataUri: string;
}

function imageAssetSlug(s: string): string {
  return s.toLowerCase().replace(/\s*\((table|mtext)\)/i, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// A-01's Map View image block (aerialView.json targets) — no geometry of its own; its frame is
// coordinates.json sitePlanMap.
export const SITE_PLAN_MAP_BLOCK = "SITE PLAN MAP";

/**
 * A-01 "SCALE: ..." label text (without prefix): the Site Plan tab's chosen scale, with or without
 * an image yet; until one is picked, the tab's default (aerialView.json defaultScale — what its
 * dropdown shows). "" (Zoom, not to scale), a hidden block, or an image saved without a scale = none.
 */
export function sitePlanScaleOf(layout: LayoutConfig): string | undefined {
  const blk = layout.blocks?.find(b => b.name.toUpperCase() === SITE_PLAN_MAP_BLOCK);
  const def = (aerialViewConfig.targets.find(t => t.blockName === SITE_PLAN_MAP_BLOCK) as { defaultScale?: string } | undefined)?.defaultScale;
  if (!blk) return def;
  if (blk.visible === false) return undefined;
  return (blk.aerialScale ?? (blk.imageData ? undefined : def)) || undefined;
}

export function imageAssetFileName(layoutName: string, blockName: string): string {
  return `${imageAssetSlug(layoutName)}-${imageAssetSlug(blockName)}.png`;
}

// The client/company logos are each one shared image reused in the same spot on every sheet (not
// a per-layout BlockConfig.imageData) — single fixed file names, not derived per-layout/block
// like the others.
export const CLIENT_LOGO_ASSET_FILE_NAME = "client-logo.png";
export const COMPANY_LOGO_ASSET_FILE_NAME = "company-logo.png";

// G-02 legend symbol image for one legend.json block (ProjectInfo.legendImages).
export function legendImageFileName(block: string): string {
  return `${legendConfig.imageFilePrefix}${imageAssetSlug(block)}.png`;
}

// Whether a legend.json item's condition is met for this project (no condition = always).
export function legendConditionMet(condition: string | undefined, layoutsList: LayoutConfig[], info?: ProjectInfo): boolean {
  if (!condition) return true;
  if (condition === "ada") return info?.adaRequired === "Yes";
  const levels = new Set((layoutsList.find(l => l.name === "E-03")?.sldEquipment?.nodes || [])
    .filter(n => n.kind === "evCharger" && n.chargerPoles != null).map(n => n.chargerPoles));
  if (condition === "evChargerLevel2") return levels.has(2);
  if (condition === "evChargerLevel3") return levels.has(3);
  return true;
}

// G-02 legend blocks left out of this project's table: the user's own hidden list plus every
// item whose legend.json condition isn't met.
export function legendHiddenBlocks(layoutsList: LayoutConfig[], info?: ProjectInfo): Set<string> {
  const hidden = new Set(info?.legendHidden || []);
  legendConfig.columns.flat().forEach((it: { block: string; condition?: string }) => {
    if (!legendConditionMet(it.condition, layoutsList, info)) hidden.add(it.block);
  });
  return hidden;
}

// One entry per BlockConfig.imageData set anywhere in the project (currently G-01's Location Map /
// Vicinity Map reference images), plus the project's own Client Logo / Company Logo when set —
// shared by the LISP generator (to compute the same file names it references via @@IMAGE_DIR@@)
// and the app's save flow (to actually write the files to disk).
// Right title block Company Information cell (bottom table row 1): sized to what's actually in
// it — the logo at its real aspect ratio plus one line per company-info line — instead of a fixed
// tall row, so there's no empty band above/below the logo. Shared by the LISP and the PDF.
export function companyInfoCellLayout(info: ProjectInfo, cellWidth: number): { rowH: number; logoH: number; margin: number } {
  const { margin, maxHeight, logoTextGap, textLineHeight } = coordinatesConfig.companyLogo;
  const lines = (info.companyInfoText || "").split("\n").filter(l => l.trim() !== "").length;
  const logoW = cellWidth - 2 * margin;
  const logoH = info.companyLogoImage
    ? Math.min(maxHeight, info.companyLogoAspectRatio ? logoW / info.companyLogoAspectRatio : maxHeight)
    : 0;
  const rowH = margin + (logoH > 0 ? logoH + (lines > 0 ? logoTextGap : 0) : 0) + lines * textLineHeight + margin;
  return { rowH, logoH, margin };
}

// Appends a unit (MPH, PSF...) unless the value already ends with it — the Wind Speed / Snow Load
// inputs save "123MPH", so blindly appending printed "123MPHMPH". "-" (blank) gets no unit.
export function withUnit(value: string, unit: string): string {
  if (!unit || !value || value === "-") return value;
  return value.toUpperCase().endsWith(unit.toUpperCase()) ? value : `${value}${unit}`;
}

// Site Coordinates with every number limited to aerialView.json geocodeAutofill.decimals places
// (rounded) — applied on input and again on output so older, longer saved values print short too.
export function formatSiteCoordinates(value: string | undefined): string {
  const d = aerialViewConfig.geocodeAutofill.decimals;
  return (value || "").replace(new RegExp(`-?\\d+\\.\\d{${d + 1},}`, "g"), n => Number(n).toFixed(d));
}

// Raster Fade (0-100) actually applied to an Aerial View image block — 0 for any target whose
// aerialView.json entry isn't fadeable (Vicinity Map), whatever a stale block.imageFade says.
export function effectiveImageFade(block: BlockConfig): number {
  const target = aerialViewConfig.targets.find(t => t.blockName === block.name.toUpperCase());
  if (target && !target.fadeable) return 0;
  return Math.max(0, Math.min(100, Math.round(block.imageFade ?? 0)));
}

// (DrawImageMarkups ...) call for one placed image — always emitted, even with no markups, so
// shapes the user has since deleted are cleared from the drawing on the next MAIN run.
export function imageMarkupsLisp(fileName: string, block: BlockConfig): string {
  const r = (n: number) => n.toFixed(5);
  const items = (block.imageMarkups || [])
    .filter(m => (m.points || []).length >= 2)
    .map(m => `(list ${m.kind === "rect" ? "T" : "nil"} ${m.points.map(([x, y]) => `${r(x)} ${r(y)}`).join(" ")})`)
    .join(" ");
  return `     (DrawImageMarkups layoutName "${fileName}" (list ${items}))\n`;
}

// Location/Vicinity Map MLeader label — the block's own leaderText, else labels.json default; LISP-escaped.
export function mapLeaderText(block: BlockConfig | undefined): string {
  return (block?.leaderText || labelsConfig.mapLeaderDefaultText).toUpperCase().replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

// MLeader whose arrow sits on the block's Pin (Aerial View Pin tool), mapped onto the placed
// raster image at run time; text lands up-right of it by aerialView.json markup.leaderOffset.
export function imageLeaderLisp(fileName: string, block: BlockConfig, text: string): string {
  const [px, py] = block.leaderPin || [0.5, 0.5];
  const { dx, dy } = aerialViewConfig.markup.leaderOffset;
  return `     (InsertImageMLeader layoutName "${fileName}" ${px.toFixed(5)} ${py.toFixed(5)} ${dx} ${dy} "${text}")\n`;
}

export function collectProjectImages(layoutsList: LayoutConfig[], projectInfo?: ProjectInfo): ProjectImageAsset[] {
  const assets: ProjectImageAsset[] = [];
  layoutsList.forEach(l => {
    (l.blocks || []).forEach(b => {
      if (b.imageData) {
        assets.push({ layoutName: l.name, blockName: b.name, fileName: imageAssetFileName(l.name, b.name), dataUri: b.imageData });
      }
    });
  });
  if (projectInfo?.clientLogoImage) {
    assets.push({ layoutName: "_project", blockName: "CLIENT LOGO", fileName: CLIENT_LOGO_ASSET_FILE_NAME, dataUri: projectInfo.clientLogoImage });
  }
  if (projectInfo?.companyLogoImage) {
    assets.push({ layoutName: "_project", blockName: "COMPANY LOGO", fileName: COMPANY_LOGO_ASSET_FILE_NAME, dataUri: projectInfo.companyLogoImage });
  }
  Object.entries(projectInfo?.legendImages || {}).forEach(([block, dataUri]) => {
    if (dataUri) assets.push({ layoutName: "_project", blockName: block, fileName: legendImageFileName(block), dataUri });
  });
  return assets;
}

// Default text for ProjectInfo.additionalCodeNotes — matches the boilerplate the Applicable
// Codes block always used to emit verbatim, now editable in General Inputs instead.
export const DEFAULT_ADDITIONAL_CODE_NOTES = "NFPA 70E - STANDARD FOR ELECTRICAL SAFETY IN THE WORKFORCE\nADDITIONALLY, CONFORM TO ALL LOCAL ORDINANCES AND REQUIREMENTS";

// Default for ProjectInfo.projectSubtitle — the G-01 watermark title's middle segment.
export const DEFAULT_PROJECT_SUBTITLE = "ELECTRIC VEHICLE CHARGING STATION";

// Defaults for ProjectInfo.dwgSubject/dwgAuthor — DWG file properties (File > Drawing Properties).
export const DEFAULT_DWG_SUBJECT = "EVCS DESIGN & SIZING";
export const DEFAULT_DWG_AUTHOR = "CAD AUTOMATION ENGINE";

// Splits additionalCodeNotes into the line that goes above the dynamic code/year lines and the
// lines that go below — line 1 above, everything else below — so the default (2 lines) reproduces
// the original fixed layout exactly, while still being fully user-editable/removable.
export function splitCodeNotes(notes: string | undefined): { before: string[]; after: string[] } {
  const lines = (notes ?? DEFAULT_ADDITIONAL_CODE_NOTES).split("\n").map(l => l.trim()).filter(Boolean);
  return { before: lines.slice(0, 1), after: lines.slice(1) };
}

// Auto-adds the custom-table block a Load Schedule / Voltage Drop sheet needs so it shows up in
// Sheet Manager and gets emitted into AutoLISP the moment the corresponding data is created in
// the calc tab — no separate manual "Create Custom CAD Table" step required. No-ops if a
// matching block (by the same name-substring match the LISP emitter itself uses) already exists.
export function ensureCustomTableBlock(
  layout: LayoutConfig,
  matchWords: string[],
  block: { name: string; x: number; y: number; customTableProps: CustomTableProps }
): BlockConfig[] {
  const blocks = layout.blocks || [];
  const alreadyExists = blocks.some(b => {
    const upper = b.name.toUpperCase();
    return b.isCustomTable && matchWords.every(w => upper.includes(w));
  });
  if (alreadyExists) return blocks;
  return [
    ...blocks,
    { name: block.name, x: block.x, y: block.y, scale: 1.0, visible: true, isCustomTable: true, customTableProps: block.customTableProps }
  ];
}

// Voltage Drop's "Title" MText block — E-03.2's own template ships with this baked in, but no
// other sheet's does (see DEFAULT_LAYOUTS_CONFIG_BASE). A sheet that ends up owning the real
// voltageDropRows some other way (VoltageDropSchedule's "Move to Sheet", or a sheet that never had
// this block to begin with) still needs it added, or its table prints with no heading above it.
function voltageDropTitleBlockDefault(): BlockConfig {
  return { name: "Voltage Drop Title (MText)", textContent: sampleDefaultsConfig.e03_1.voltageDropTitleText, x: 1.375, y: 13.0625, scale: 1.0, visible: true };
}

// Ensures a sheet that owns real Voltage Drop rows has BOTH its Title and Table blocks — call
// this instead of ensureCustomTableBlock alone for Voltage Drop, or the table can end up printed
// with no "VOLTAGE DROP CALCULATIONS" heading above it (ensureCustomTableBlock only ever knows
// about the table). Also migrates a table block still carrying the pre-rename registered name
// ("...SCHEDULE (Table)") to tableDefaults.name — that name IS the text printed on the drawing
// for this generic-custom-table path, so a project saved before the rename would otherwise keep
// printing the old banner forever, no matter what tableDefaults itself now says. Same idea for a
// block still carrying the pre-"AC VOLTAGE DROP CALCULATION" 13-column shape (with CONDUIT TYPE)
// — ensureCustomTableBlock no-ops once a matching block exists, so a project saved before that
// column rework would otherwise keep printing the old 13-column layout forever; refreshed to
// tableDefaults' current customTableProps whenever the column count no longer matches.
export function ensureVoltageDropBlocks(
  layout: LayoutConfig,
  tableDefaults: { name: string; x: number; y: number; customTableProps: CustomTableProps }
): BlockConfig[] {
  const migratedBlocks = (layout.blocks || []).map(b => {
    if (!b.isCustomTable) return b;
    if (b.name.toUpperCase() === "VOLTAGE DROP CALCULATIONS SCHEDULE (TABLE)") {
      return { ...b, name: tableDefaults.name, customTableProps: tableDefaults.customTableProps };
    }
    if (b.name.toUpperCase() === tableDefaults.name.toUpperCase() && b.customTableProps?.numCols !== tableDefaults.customTableProps.numCols) {
      return { ...b, customTableProps: tableDefaults.customTableProps };
    }
    return b;
  });
  const withTable = ensureCustomTableBlock({ ...layout, blocks: migratedBlocks }, ["VOLTAGE", "DROP"], tableDefaults);
  const hasTitle = withTable.some(b => b.name.toUpperCase().includes("VOLTAGE DROP TITLE"));
  return hasTitle ? withTable : [voltageDropTitleBlockDefault(), ...withTable];
}

// Strips both the Title and Table blocks — call whenever a sheet's voltageDropRows become empty
// (last row deleted, or the whole table moved off to another sheet via "Move to Sheet"), or the
// sheet keeps printing an empty, header-only Voltage Drop table with no real data behind it.
export function stripVoltageDropBlocks(blocks: BlockConfig[]): BlockConfig[] {
  return blocks.filter(b => !b.name.toUpperCase().includes("VOLTAGE DROP"));
}

export interface CustomTableProps {
  numRows: number;
  numCols: number;
  colWidths: number[];
  headers: string[];
  rowsData?: string[][];
}

// A Line (2 points) or Rectangle (4 corners, already squared up and possibly rotated) drawn over a
// block's reference image. Points are 0-1 fractions of the FULL image (x right, y DOWN, as drawn
// in the browser) so they survive any fit/scale/clip in BricsCAD.
export interface ImageMarkup {
  id: string;
  kind: "line" | "rect";
  points: [number, number][];
}

export interface BlockConfig {
  name: string;
  x: number;
  y: number;
  scale: number;
  textContent?: string; // NEC version (and the only version for non-notes text)
  textContentCec?: string; // CEC version of a notes block — printed when Code Reference = CEC; blank = reuse textContent
  visible?: boolean;
  locked?: boolean;
  isCustomTable?: boolean;
  customTableProps?: CustomTableProps;
  imageData?: string; // Data URI — G-01 Location Map / Vicinity Map reference image
  imageFade?: number; // BricsCAD raster Fade 0-100 for imageData (Aerial View tab); undefined = no fade
  aerialZoom?: number; // Google zoom level imageData was fetched at (Aerial View tab), so the tab reopens on it
  aerialMapType?: string; // Google map type imageData was fetched as (aerialView.json mapTypes id)
  aerialScale?: string; // Drawing scale label imageData was fetched at (aerialView.json target scales), e.g. 1" = 20'
  imageMarkups?: ImageMarkup[]; // Line/Rectangle markups drawn over imageData in the Aerial View tab
  leaderPin?: [number, number]; // MLeader arrow point on imageData (0-1 fractions, y down), set with the Aerial View Pin tool
  leaderText?: string; // MLeader + MText label content, e.g. "SITE LOCATION"
  // UAT sign-off for this entity — set from the Sheet Manager "Inputs (Blocks)" table or the
  // standalone Project Status page, once someone has actually checked this element rendered
  // correctly in BricsCAD. undefined = not yet reviewed.
  uatStatus?: "pass" | "fail";
}

export interface LayoutConfig {
  name: string;
  title: string;
  titleAuto?: boolean; // true while title still tracks deriveAutoSheetTitle() — false once the user types a custom title by hand
  scale: string;
  notes?: string;
  blocks?: BlockConfig[];
  conduitTableData?: string[][];
  voltageDropSplitByCharger?: boolean; // Voltage Drop Schedule view mode — when true, an EV Charger row is expanded into one row per physical unit (same tag/circuit spec repeated) instead of one combined row. Affects both the web tab and this sheet's printed VOLTAGE DROP CALCULATIONS table (see buildVoltageDropTableRows, computed fresh from voltageDropRows at generation time — no separate cache field).
  voltageDropSplitBySubPanel?: boolean; // Same idea as voltageDropSplitByCharger above, but for a combined Sub Panel row (termination starting "SUB PANEL") — independent toggle, either/both/neither can be on.
  wireCalculationText?: string;
  ocpdCalculationText?: string;
  ocpdCalculations?: SavedOcpdCalculation[]; // Tag-based, like Wire Sizing — one per EV Charger / Panel Breaker
  calculations?: SavedCalculation[];
  voltageDropRows?: SavedVoltageDropRow[]; // E-03.x — one row per circuit run (source -> termination equipment)
  voltageDropFooterNote?: string; // Optional free-text note, printed as its own row at the bottom
                                   // of this sheet's Voltage Drop Calculations table — blank by
                                   // default, never added unless the user types one
  loadSchedulePanel?: SavedPanel; // LEGACY single-panel field — a sheet with old data may still have this; getLoadSchedulePanels() below reads/migrates it into loadSchedulePanels
  loadSchedulePanels?: SavedPanel[]; // E-03.x — a sheet can stack more than one panel schedule (e.g. two Load Schedules on one sheet if space allows); circuits may feed other sheets' panels
  generalNotesColumns?: GeneralNotesColumn[]; // G-02 — 3-column general notes/tables layout
  sldEquipment?: SldEquipmentDiagram; // E-03 only — manual equipment/connection editor (Equipment Details tab + Single-Line Preview)
}

// A panel schedule that feeds another panel ALSO on this same sheet (via a Downstream Panel
// circuit) should list before it — an upstream Main/Distribution panel read top-to-bottom before
// its own downstream sub panels, matching real electrical hierarchy — instead of whichever order
// the two schedules happened to be CREATED in (a brand new schedule is just appended wherever the
// user clicked its tab first, see handleSelectNode in PanelLoadSchedule.tsx, with no hierarchy
// awareness). Only relationships where BOTH ends live in this same panels array count; a sub panel
// fed from a panel schedule elsewhere on another sheet is left exactly where it already was.
// Stable otherwise — panels with no feed relationship to each other keep their original relative
// order, including two unrelated top-level panels.
function sortPanelsByFeedOrder(panels: SavedPanel[]): SavedPanel[] {
  if (panels.length < 2) return panels;
  const idToPanel = new Map(panels.map(p => [p.id, p]));
  const parentOf = new Map<string, string>(); // childPanelId -> parentPanelId
  panels.forEach(p => {
    p.circuits.forEach(c => {
      if (c.feedType === 'Downstream Panel' && c.downstreamPanelId && idToPanel.has(c.downstreamPanelId)) {
        parentOf.set(c.downstreamPanelId, p.id);
      }
    });
  });
  if (parentOf.size === 0) return panels;

  const depthOf = (id: string, seen: Set<string> = new Set()): number => {
    if (seen.has(id)) return 0; // circular reference guard
    const parentId = parentOf.get(id);
    if (!parentId) return 0;
    return 1 + depthOf(parentId, new Set(seen).add(id));
  };
  return panels
    .map((p, idx) => ({ p, idx, depth: depthOf(p.id) }))
    .sort((a, b) => a.depth - b.depth || a.idx - b.idx)
    .map(x => x.p);
}

// A sheet's Load Schedule panels — reads the current loadSchedulePanels array, migrating an
// older loadSchedulePanel single-panel value into it (as its only entry) when that's all a
// sheet still has. Every consumer (web UI, LISP generation, PDF export) should go through this
// instead of reading either field directly, so a sheet's data can't silently look empty just
// because it predates the multi-panel-per-sheet change. Also re-orders parent panels before their
// own downstream sub panels (see sortPanelsByFeedOrder) so that hierarchy is consistent everywhere
// automatically, without needing the underlying stored array itself reordered.
export function getLoadSchedulePanels(layout: LayoutConfig): SavedPanel[] {
  const panels = layout.loadSchedulePanels && layout.loadSchedulePanels.length > 0
    ? layout.loadSchedulePanels
    : (layout.loadSchedulePanel ? [layout.loadSchedulePanel] : []);
  return sortPanelsByFeedOrder(panels);
}

// Every Load Schedule panel across every sheet in the project — the Downstream Panel picker and
// resolveCircuitVA's cross-sheet lookups need the full set, not just one sheet's.
export function getAllLoadSchedulePanels(layouts: LayoutConfig[]): SavedPanel[] {
  return layouts.flatMap(getLoadSchedulePanels);
}

// How many Load Schedule panels sit on sheets BEFORE this one, in project layout order — the
// running offset that keeps "LOAD CALCULATION-0N" numbering continuous across every E-03.x sheet
// (sheet 2's own first panel is project panel 4, not a fresh "panel 1") instead of restarting the
// count at each sheet's own first panel.
export function loadPanelGlobalOffset(layout: LayoutConfig, allLayouts: LayoutConfig[]): number {
  const idx = allLayouts.findIndex(l => l.name === layout.name);
  if (idx <= 0) return 0;
  return allLayouts.slice(0, idx).reduce((sum, l) => sum + getLoadSchedulePanels(l).length, 0);
}

// Sheet title, derived from what's actually placed on it rather than pinned to a fixed default —
// an E-03.x sheet's own Load Schedule/Voltage Drop tables move around freely now (PanelLoadSchedule
// and VoltageDropSchedule's own "Move to Sheet" controls), so a hardcoded title goes stale the
// moment content moves off the sheet it was written for. Returns undefined for any sheet name this
// rule doesn't cover, so the caller leaves its title exactly as-is.
export function deriveAutoSheetTitle(layout: LayoutConfig): string | undefined {
  if (/^E-03\.\d+$/.test(layout.name)) {
    const loadCount = getLoadSchedulePanels(layout).length;
    const hasVoltageDrop = (layout.voltageDropRows || []).length > 0;
    // Always "LOAD CALCULATIONS" — no per-sheet count suffix, regardless of how many panels are on it.
    if (loadCount > 0 && hasVoltageDrop) return 'LOAD CALCULATIONS AND VOLTAGE DROP';
    if (loadCount > 0) return 'LOAD CALCULATIONS';
    if (hasVoltageDrop) return 'VOLTAGE DROP';
    return 'ELECTRICAL DETAILS';
  }
  const ssMatch = layout.name.match(/^SS-(\d+)$/);
  if (ssMatch) return `SPEC SHEET-${ssMatch[1].padStart(2, '0')}`;
  return undefined;
}

// Recomputes title for every sheet still auto-managed (titleAuto !== false) — call after any
// change that could affect what belongs on an E-03.x or SS-N sheet (adding/moving a Load Schedule
// panel, adding/moving Voltage Drop rows, adding a new SS-N sheet) so titles never drift from
// real content. A sheet the user has manually retitled (titleAuto === false) is left untouched.
export function applyAutoSheetTitles(layouts: LayoutConfig[]): LayoutConfig[] {
  return layouts.map(l => {
    if (l.titleAuto === false) return l;
    const derived = deriveAutoSheetTitle(l);
    if (derived === undefined || derived === l.title) return l;
    return { ...l, title: derived };
  });
}

// One sheet can now stack more than one Load Schedule table — each panel's block gets an
// indexed name so they never collide: the first keeps the original literal name (matching
// whatever coordinates.json already has for it), later ones are suffixed "2", "3"... Shared by
// PanelLoadSchedule.tsx (creates/rebuilds the blocks), pdfGenerator.ts and the LISP block loop
// below (both need to resolve a given block back to which panel in the array it is).
export function loadScheduleBlockName(index: number): string {
  return index === 0 ? 'LOAD CALCULATIONS SCHEDULE (Table)' : `LOAD CALCULATIONS SCHEDULE ${index + 1} (Table)`;
}

function isLoadScheduleBlockName(name: string): boolean {
  const upper = name.toUpperCase();
  return upper.includes('LOAD') && upper.includes('SCHEDULE');
}

// A sheet can now stack more than one Load Schedule table (space permitting) — each panel in
// loadSchedulePanels gets its own indexed block name/default position so they never collide. The
// y default here is just a placeholder before the CAD generator's own cascading layout takes over
// — this only matters for the very first draw or for the Sheet Manager's block list.
export function loadScheduleBlockDefaults(index: number) {
  return {
    name: loadScheduleBlockName(index),
    // Matches Sheet Title/Voltage Drop Title/Voltage Drop table's own left margin (1.375") — this
    // used to sit at 0.625", 0.75" further left than everything else on the sheet, so the table's
    // own left edge stuck out past its own heading and never lined up with the Voltage Drop table
    // cascaded below it.
    x: 1.375,
    y: 19.5 - index * 8,
    customTableProps: {
      numRows: 5,
      numCols: 6,
      colWidths: [1.8, 1.8, 1.6, 1.8, 1.8, 1.6],
      headers: ["LOAD TAG / DESC", "CONNECTED (kVA)", "DEMAND FACTOR", "DEMAND LOAD (kVA)", "VOLTAGE / PHASE", "OCPD RATING"]
    }
  };
}

// Rebuilds a sheet's Load Schedule table blocks to exactly match a panels array — reuses whatever
// block already exists for a given index's name (preserving its real position/visibility), adds
// one for a newly-added panel, and drops any indexed block beyond the current count (a deleted or
// moved-away panel's table). Every persist should go through this (PanelLoadSchedule.tsx, and
// reflowLoadSchedulePanels below), so the block set can never drift out of sync with panels.length.
export function rebuildBlocksForPanels(updatedPanels: SavedPanel[], currentBlocks: BlockConfig[]): BlockConfig[] {
  const nonLoadBlocks = currentBlocks.filter(b => !isLoadScheduleBlockName(b.name));
  const loadBlocks = updatedPanels.map((_, i) => {
    const d = loadScheduleBlockDefaults(i);
    const existing = currentBlocks.find(b => b.name.toUpperCase() === d.name.toUpperCase());
    return existing || { name: d.name, x: d.x, y: d.y, scale: 1.0, visible: true, isCustomTable: true, customTableProps: d.customTableProps };
  });
  return [...nonLoadBlocks, ...loadBlocks];
}

export interface GeneralNotesSection {
  id: string;
  title: string;
  textContentCec?: string; // Plain MTEXT shown/edited when Template Details' Code Reference = CEC
  textContentNec?: string; // Plain MTEXT shown/edited when Code Reference = NEC (default)
  textContentCecAda?: string; // Overrides textContentCec, only when ADA Required = Yes. Blank = reuse textContentCec.
  textContentNecAda?: string; // Overrides textContentNec, only when ADA Required = Yes. Blank = reuse textContentNec.
  condition?: "ada"; // Only rendered/populated when this condition is met (currently just ADA required)
  titleNec?: string; // Printed heading when Code Reference = NEC (drawn above the text). title stays the block-matching name.
  titleCec?: string; // Printed heading when Code Reference = CEC.
}

export interface GeneralNotesColumn {
  id: string;
  sections: GeneralNotesSection[];
}

// Sourced from src/config/generalNotes.json — edit that file to change the NEC/CEC x ADA/non-ADA
// General Notes template text.
export const DEFAULT_G02_COLUMNS: GeneralNotesColumn[] = generalNotesConfig.columns as GeneralNotesColumn[];

// MTEXT paragraph codes (\pxi..,l..,t..) take indents/tab stops in multiples of the text height,
// not drawing units — numberIndent is configured in inches, so convert it here.
const PARA_INDENT = +(coordinatesConfig.g02StackedColumn.paragraph.numberIndent / coordinatesConfig.g02StackedColumn.textHeight).toFixed(3);
// Same indent for the other sheets' Notes blocks, which use g01NotesBox.textHeight instead of G-02's.
const NOTES_PARA_INDENT = +(coordinatesConfig.g02StackedColumn.paragraph.numberIndent / coordinatesConfig.g01NotesBox.textHeight).toFixed(3);

/**
 * LISP list of (label text level) for a NotesEditor checklist, for AddNumberedNotesToLayout:
 * only the ticked notes, numbered 1., 2., ... A note starting "A." / "b)" is a lettered sub-item
 * of the numbered note above it (level 1, printed "a.") and doesn't advance the number. Label and
 * text are MTEXT in the configured face; the text is justified per g02StackedColumn.paragraph.
 * Returns "" when no note is ticked.
 */
function numberedNotesItems(content: string): string {
  const lines = getActiveNotesLines(content);
  if (lines.length === 0) return "";
  const q = coordinatesConfig.g02StackedColumn.paragraph.justify ? "qj" : "ql";
  const esc = (t: string) => t.toUpperCase().replace(/\r/g, "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const wrap = (t: string) => `{\\\\f${FONT_FACE}|b0|i0|c0|p34;\\\\px${q};${t}}`;
  let n = 0;
  const items = lines.map(t => {
    const sub = t.match(/^([A-Za-z])[.)]\s+(.*)$/);
    const [label, text, level] = sub ? [`${sub[1].toLowerCase()}.`, sub[2], 1] : [`${++n}.`, t, 0];
    return `(list "${wrap(label)}" "${wrap(esc(text))}" ${level})`;
  });
  return `(list ${items.join(" ")})`;
}

/** Notes text a block prints for the project's code standard: its CEC version when the project
 *  is CEC and that version isn't blank, otherwise its (NEC) textContent. */
export function blockNotesText(b: Pick<BlockConfig, "textContent" | "textContentCec"> | undefined, info: Pick<ProjectInfo, "codeStandard">): string {
  if (!b) return "";
  return info.codeStandard === "CEC" && (b.textContentCec || "").trim() ? b.textContentCec! : (b.textContent || "");
}

export const ABBREV_SECTION_ID = "sec-abbrev";
export const LEGEND_SECTION_ID = "sec-legends";

// G-02 legend symbol drawn as linework (legendSymbols.json), as the LISP list DrawLegendSymbol
// takes: (list w h (list shape ...)), shapes ("L" x1 y1 x2 y2 color) ("P" closed color fill (x y ...))
// ("C" cx cy r color fill) ("A" cx cy r start end color) ("T" x y h "text" color); color/fill
// nil = ByLayer / no fill; then the layer name + color (legendSymbolLayer). "nil" when the block has
// no drawn symbol.
export type LegendSymbolShape =
  | { type: "polyline"; points: [number, number][]; closed?: boolean; color?: number; fill?: number }
  | { type: "line"; x1: number; y1: number; x2: number; y2: number; color?: number }
  | { type: "circle"; cx: number; cy: number; r: number; color?: number; fill?: number }
  | { type: "arc"; cx: number; cy: number; r: number; start: number; end: number; color?: number }
  | { type: "text"; x: number; y: number; h: number; text: string; color?: number };
export interface LegendSymbolDef { w: number; h: number; shapes: LegendSymbolShape[]; layer?: string; layerColor?: number }
export const LEGEND_SYMBOLS = legendSymbolsConfig.symbols as unknown as Record<string, LegendSymbolDef>;

/** CAD layer (name + color) a legend symbol is drawn on — its own layer unless layerPerSymbol is off. */
export function legendSymbolLayer(block: string): { name: string; color: number } {
  const sym = LEGEND_SYMBOLS[block];
  const base = legendSymbolsConfig.layer;
  if (!legendSymbolsConfig.layerPerSymbol) return base;
  return { name: sym?.layer || block.replace(/_/g, "-"), color: sym?.layerColor ?? base.color };
}

function legendSymbolLisp(block: string): string {
  const sym = LEGEND_SYMBOLS[block];
  if (!sym) return "nil";
  const n = (v: number) => v.toFixed(4);
  const opt = (v?: number) => (v === undefined ? "nil" : String(v));
  const shapes = sym.shapes.map(s => {
    switch (s.type) {
      case "line": return `(list "L" ${n(s.x1)} ${n(s.y1)} ${n(s.x2)} ${n(s.y2)} ${opt(s.color)})`;
      case "polyline": return `(list "P" ${s.closed ? "T" : "nil"} ${opt(s.color)} ${opt(s.fill)} (list ${s.points.map(p => `${n(p[0])} ${n(p[1])}`).join(" ")}))`;
      case "circle": return `(list "C" ${n(s.cx)} ${n(s.cy)} ${n(s.r)} ${opt(s.color)} ${opt(s.fill)})`;
      case "arc": return `(list "A" ${n(s.cx)} ${n(s.cy)} ${n(s.r)} ${n(s.start)} ${n(s.end)} ${opt(s.color)})`;
      case "text": return `(list "T" ${n(s.x)} ${n(s.y)} ${n(s.h)} "${s.text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}" ${opt(s.color)})`;
    }
  });
  const layer = legendSymbolLayer(block);
  return `(list ${n(sym.w)} ${n(sym.h)} (list ${shapes.join(" ")}) "${layer.name.replace(/"/g, "")}" ${layer.color})`;
}
export const CONDUCTOR_KEY_SECTION_ID = "sec-conductor-table";
export const EV_NOTES_SECTION_ID = "sec-evc-notes"; // ADA-only EV charging notes (NEC/CEC heading)

/**
 * Ids of the first visible section in each G-02 notes column (ADA-gated sections and
 * sections whose sheet block is hidden/missing are skipped). These start at the shared
 * coordinates.json g02TopY so every column's text lines up.
 */
export function g02ColumnTopSectionIds(columns: GeneralNotesColumn[], blocks: BlockConfig[], isAda: boolean): Set<string> {
  const titleOf = (n: string) => n.replace(/\s*\((MText|Table)\)/i, "").trim().toUpperCase();
  const ids = new Set<string>();
  for (const col of columns) {
    const first = col.sections.find(s => {
      if (s.condition === "ada" && !isAda) return false;
      const blk = blocks.find(b => titleOf(b.name) === s.title.toUpperCase());
      return !!blk && blk.visible !== false;
    });
    if (first) ids.add(first.id);
  }
  return ids;
}

/**
 * Printed heading for a G-02 section under the active code standard, or undefined when the
 * section has no per-standard heading. Saved projects predating titleNec/titleCec fall back to
 * the default section with the same id (generalNotes.json).
 */
export function g02SectionHeading(sec: GeneralNotesSection, isCec: boolean): string | undefined {
  const def = DEFAULT_G02_COLUMNS.flatMap(c => c.sections).find(d => d.id === sec.id);
  return isCec ? (sec.titleCec ?? def?.titleCec) : (sec.titleNec ?? def?.titleNec);
}

/**
 * G-02 abbreviation list ("CODE<TAB>MEANING" per line) for the active code standard: drops the
 * other standard's row (NEC <-> CEC, from generalNotes.json abbreviationCodeRows) and inserts
 * this one's in alphabetical position. A list that has neither row is returned unchanged.
 */
export function abbreviationsForStandard(text: string, isCec: boolean): string {
  const { NEC, CEC } = generalNotesConfig.abbreviationCodeRows;
  const [drop, add] = isCec ? [NEC, CEC] : [CEC, NEC];
  const lines = text.split("\n").filter(l => l.trim() !== "");
  const codeOf = (l: string) => l.split("\t")[0].trim().toUpperCase();
  if (!lines.some(l => codeOf(l) === drop[0] || codeOf(l) === add[0])) return text;
  const kept = lines.filter(l => codeOf(l) !== drop[0] && codeOf(l) !== add[0]);
  const at = kept.findIndex(l => codeOf(l).localeCompare(add[0]) > 0);
  kept.splice(at === -1 ? kept.length : at, 0, `${add[0]}\t${add[1]}`);
  return kept.join("\n");
}

export interface ConductorKeySection { heading: string; rows: [string, string][]; }
export interface ConductorKeyData { title: string; sections: ConductorKeySection[]; note: { label: string; text: string }; }
export const DEFAULT_CONDUCTOR_KEY: ConductorKeyData = {
  title: conductorKeyConfig.title,
  sections: conductorKeyConfig.sections as ConductorKeySection[],
  note: conductorKeyConfig.note,
};

const BLOCK_COORDINATE_MAPS_BASE: Record<string, Array<{ name: string; x: number; y: number; scale: number; w?: number; h?: number }>> = {
  "G-01": [
    { name: "TITLE BLOCK", x: 5.875, y: 23.625, scale: 1.0, w: 19.1875, h: 2.5 },
    { name: "SHEET CATALOG", x: 0.375, y: 21.125, scale: 1.0, w: 5.5, h: 11.0 },
    { name: "LOCATION MAP", x: 5.875, y: 21.125, scale: 1.0, w: 19.1875, h: 11.0 },
    { name: "GENERAL NOTES", x: 5.875, y: 10.125, scale: 1.0, w: 9.59375, h: 9.75 },
    { name: "ENGINEERING SCOPE OF WORK", x: 15.46875, y: 10.125, scale: 1.0, w: 9.59375, h: 9.75 },
    { name: "LOCATION INFORMATION", x: 25.0625, y: 21.125, scale: 1.0, w: 7.0625, h: 3.4375 },
    { name: "APPLICABLE CODES AND COMPLIANCE", x: 25.0625, y: 17.6875, scale: 1.0, w: 7.0625, h: 5.375 },
    { name: "PROJECT SCOPE OF WORK", x: 25.0625, y: 12.3125, scale: 1.0, w: 7.0625, h: 5.625 },
    { name: "VICINITY MAP", x: 25.0625, y: 6.6875, scale: 1.0, w: 7.0625, h: 6.3125 }
  ],
  "E-01": [
    { name: "Sheet Title (MText)", x: 6.25, y: 23.0, scale: 1.0 },
    { name: "NOTES (MText)", x: 0.625, y: 23.0, scale: 1.0 }
  ],
  "E-02": [],
  "E-03": [
    { name: "Calculation_2023", x: 0.0, y: 0.0, scale: 1.0 },
    { name: "Calculation_2020", x: 0.0, y: 0.0, scale: 1.0 },
    { name: "calculation_2017", x: 0.0, y: 0.0, scale: 1.0 },
    { name: "CONDUIT TABLE", x: 10.22, y: 7.7138, scale: 1.0 },
    { name: "WIRE CALCULATION", x: 0.5, y: 7.7, scale: 1.0 },
    { name: "OCPD CALCULATION (MText)", x: 22.0, y: 7.5, scale: 1.0 }
  ],
  "E-03.1": [
    { name: "Sheet Title (MText)", x: 1.375, y: 22.875, scale: 1.0 },
    { name: "Voltage Drop Title (MText)", x: 1.375, y: 13.0625, scale: 1.0 },
    { name: "LOAD CALCULATIONS SCHEDULE (Table)", x: 1.375, y: 19.5, scale: 1.0 },
    { name: "VOLTAGE DROP CALCULATIONS (Table)", x: 14.5, y: 19.5, scale: 1.0 }
  ],
  "E-03.2": [],
  "SS": [],
  "A-01": [
    { name: "Sheet Title (MText)", x: 0.625, y: 23.1875, scale: 1.0 }
  ]
};

export const BLOCK_COORDINATE_MAPS: Record<string, Array<{ name: string; x: number; y: number; scale: number; w?: number; h?: number }>> =
  Object.fromEntries(
    Object.entries(BLOCK_COORDINATE_MAPS_BASE).map(([sheet, entries]) => [sheet, applyCoordinateOverrides(sheet, entries)])
  );

// Column shape for the printed AC VOLTAGE DROP CALCULATION table (E-03.x) — shared by every
// place a "VOLTAGE DROP CALCULATIONS (Table)" block is created/defaulted (this file and
// VoltageDropSchedule.tsx's voltageDropBlockDefaults) so the three can't drift out of sync with
// each other or with buildVoltageDropTableRows/buildVoltageDropFooterRows below. Total width kept
// at 2'-5 11/16" (29.6875"), same convention as before CONDUIT TYPE was dropped from the table.
export const VOLTAGE_DROP_TABLE_HEADERS = ["SOURCE", "TERMINATION", "TAG", "CURRENT", "VOLTAGE", "#SET OF PARALLEL CONDUCTOR", "CONDUCTOR", "CONDUCTOR MATERIAL", "RESISTANCE AT 75 DEG C", "RESISTANCE AT 2%DB", "MAX CONDUCTOR LENGTH(ft)", "%V.DROP"];
export const VOLTAGE_DROP_TABLE_COL_WIDTHS = [3.7, 3.7, 1.3, 1.6, 1.6, 2.6, 2.9, 1.9, 2.6, 2.6, 2.5, 2.6875];

const DEFAULT_LAYOUTS_CONFIG_BASE: LayoutConfig[] = [
  { 
    name: "G-01", 
    title: "COVER SHEET", 
    scale: "1:1",
    blocks: [
      { name: "TITLE BLOCK (Table)", x: 5.875, y: 23.625, scale: 1.0, visible: true },
      { name: "SHEET CATALOG", x: 0.375, y: 21.125, scale: 1.0 },
      { name: "LOCATION MAP", x: 5.875, y: 21.125, scale: 1.0 },
      { name: "GENERAL NOTES", x: 5.875, y: 10.125, scale: 1.0 },
      { name: "ENGINEERING SCOPE OF WORK", x: 15.46875, y: 10.125, scale: 1.0 },
      { name: "LOCATION INFORMATION", x: 25.0625, y: 21.125, scale: 1.0 },
      { name: "APPLICABLE CODES AND COMPLIANCE", x: 25.0625, y: 17.6875, scale: 1.0 },
      { name: "PROJECT SCOPE OF WORK", x: 25.0625, y: 12.3125, scale: 1.0 },
      { name: "VICINITY MAP", x: 25.0625, y: 6.6875, scale: 1.0 }
    ]
  },
  {
    name: "G-02",
    title: "GENERAL NOTES",
    scale: "1:1",
    blocks: [
      { name: "GENERAL NOTES (MText)", x: 0.625, y: 23.0, scale: 1.0, visible: true },
      { name: "EQUIPMENT (MText)", x: 0.625, y: 18.4, scale: 1.0, visible: true },
      { name: "WIRING AND WIRING METHODS (MText)", x: 0.625, y: 13.8, scale: 1.0, visible: true },
      { name: "GROUNDING (MText)", x: 0.625, y: 9.2, scale: 1.0, visible: true },
      { name: "CONTRACTOR PROCEDURAL NOTES (MText)", x: 0.625, y: 4.6, scale: 1.0, visible: true },
      { name: "ELECTRICAL ABBREVIATIONS (MText)", x: 11.125, y: 23.0, scale: 1.0, visible: true },
      { name: "GENERAL CONDUCTOR TABLE (Table)", x: 11.125, y: 15.33, scale: 1.0, visible: true },
      { name: "LEGENDS (MText)", x: 11.125, y: 7.67, scale: 1.0, visible: true },
      { name: "ELECTRICAL VEHICLE CHARGING NOTES (MText)", x: 21.625, y: 23.0, scale: 1.0, visible: true }
    ]
  },
  { 
    name: "A-01",
    title: "SITE PLAN",
    scale: "1/4\" = 1'-0\"",
    blocks: [
      { name: "Sheet Title (MText)", textContent: sampleDefaultsConfig.a01.sheetTitleText, x: 0.625, y: 23.1875, scale: 1.0, visible: true }
    ]
  },
  {
    name: "E-01",
    title: "ENLARGED SITE PLAN",
    scale: "N.T.S.",
    blocks: [
      { name: "Sheet Title (MText)", textContent: sampleDefaultsConfig.e01.sheetTitleText, x: 6.25, y: 23.0, scale: 1.0, visible: true }
    ]
  },
  {
    name: "E-02",
    title: "MOUNTING DETAILS",
    scale: "1/2\" = 1'-0\"",
    blocks: []
  },
  {
    name: "E-03",
    title: "ELECTRICAL DIAGRAM AND CALCULATIONS",
    scale: "N.T.S.",
    // Sample calculation data (src/config/sampleDefaults.json) — lets a fresh project show
    // something in Sheet Manager's read-only "Computed Tables" preview before anyone touches
    // Electrical Inputs. Fully overwritten once Wire Size/OCPD/Notes are used.
    ocpdCalculationText: sampleDefaultsConfig.e03.ocpdCalculationText,
    conduitTableData: sampleDefaultsConfig.e03.conduitTableData,
    blocks: [
      { name: "Sheet Title (MText)", textContent: sampleDefaultsConfig.e03.sheetTitleText, x: 0.625, y: 23.1875, scale: 1.0, visible: true },
      {
        name: "NOTES (MText)",
        textContent: "",
        x: 0.625,
        y: 22.500,
        scale: 1.0,
        visible: true
      },
      {
        name: "ELECTRICAL WIRE CALCULATIONS (MText)",
        textContent: sampleDefaultsConfig.e03.wireCalculationText,
        x: 0.625,
        y: 7.500,
        scale: 1.0,
        visible: true
      },
      {
        name: "CONDUIT SCHEDULE (Table)",
        x: 10.625,
        y: 7.0,
        scale: 1.0,
        visible: true,
        isCustomTable: true,
        customTableProps: {
          numRows: 5,
          numCols: 6,
          // Kept in sync with App.tsx's own "correctColWidths" migration and ConduitSchedule.tsx's
          // ensureCustomTableBlock default — TAG ID/PARALLEL RUNS only ever hold a one/two-digit
          // number, so both are trimmed down and the freed width goes to GROUND.
          colWidths: [1.7, 2.5, 3.0638, 3.7446, 3.7446, 4.3095],
          headers: ["TAG ID", "PARALLEL RUNS", "CONDUIT SIZE", "CONDUCTOR", "NEUTRAL", "GROUND"]
        }
      },
      {
        name: "OCPD CALCULATION (MText)",
        x: 22.0,
        y: 7.5,
        scale: 1.0,
        visible: true
      }
    ]
  },
  {
    // Two Load Schedule tables stacked (space allowing) — no Voltage Drop table on this sheet
    // any more; that (plus a 3rd Load Schedule, when needed) moves to E-03.2 below, following
    // the exact same cascading gap convention.
    name: "E-03.1",
    title: "LOAD SCHEDULE CALCULATIONS",
    scale: "N.T.S.",
    blocks: [
      { name: "Sheet Title (MText)", textContent: sampleDefaultsConfig.e03_1.loadTitleText, x: 1.375, y: 22.875, scale: 1.0, visible: true },
      {
        name: "LOAD CALCULATIONS SCHEDULE (Table)",
        x: 1.375,
        y: 19.5,
        scale: 1.0,
        visible: true,
        isCustomTable: true,
        customTableProps: {
          numRows: 5,
          numCols: 6,
          colWidths: [1.8, 1.8, 1.6, 1.8, 1.8, 1.6],
          headers: ["LOAD TAG / DESC", "CONNECTED (kVA)", "DEMAND FACTOR", "DEMAND LOAD (kVA)", "VOLTAGE / PHASE", "OCPD RATING"]
        }
      },
      {
        name: "LOAD CALCULATIONS SCHEDULE 2 (Table)",
        x: 1.375,
        y: 11.5,
        scale: 1.0,
        visible: true,
        isCustomTable: true,
        customTableProps: {
          numRows: 5,
          numCols: 6,
          colWidths: [1.8, 1.8, 1.6, 1.8, 1.8, 1.6],
          headers: ["LOAD TAG / DESC", "CONNECTED (kVA)", "DEMAND FACTOR", "DEMAND LOAD (kVA)", "VOLTAGE / PHASE", "OCPD RATING"]
        }
      },
    ]
  },
  {
    // One Load Schedule + the Voltage Drop table that used to live on E-03.1 — same cascading
    // gap convention (table -> 1.375" -> divider line -> 1.375" -> Voltage Drop Title -> 1.375"
    // -> Voltage Drop table), just anchored on this sheet instead.
    name: "E-03.2",
    title: "LOAD SCHEDULE AND VOLTAGE DROP CALCULATIONS",
    scale: "N.T.S.",
    blocks: [
      { name: "Sheet Title (MText)", textContent: sampleDefaultsConfig.e03_1.loadTitleText, x: 1.375, y: 22.875, scale: 1.0, visible: true },
      { name: "Voltage Drop Title (MText)", textContent: sampleDefaultsConfig.e03_1.voltageDropTitleText, x: 1.375, y: 13.0625, scale: 1.0, visible: true },
      {
        name: "LOAD CALCULATIONS SCHEDULE (Table)",
        x: 1.375,
        y: 19.5,
        scale: 1.0,
        visible: true,
        isCustomTable: true,
        customTableProps: {
          numRows: 5,
          numCols: 6,
          colWidths: [1.8, 1.8, 1.6, 1.8, 1.8, 1.6],
          headers: ["LOAD TAG / DESC", "CONNECTED (kVA)", "DEMAND FACTOR", "DEMAND LOAD (kVA)", "VOLTAGE / PHASE", "OCPD RATING"]
        }
      },
      {
        name: "VOLTAGE DROP CALCULATIONS (Table)",
        x: 14.5,
        y: 19.5,
        scale: 1.0,
        visible: true,
        isCustomTable: true,
        customTableProps: {
          numRows: 5,
          numCols: VOLTAGE_DROP_TABLE_HEADERS.length,
          colWidths: VOLTAGE_DROP_TABLE_COL_WIDTHS,
          headers: VOLTAGE_DROP_TABLE_HEADERS
        }
      },
    ]
  },
  {
    name: "SS",
    title: "SPEC SHEETS",
    scale: "N.T.S.",
    blocks: []
  }
];

export const DEFAULT_LAYOUTS_CONFIG: LayoutConfig[] = DEFAULT_LAYOUTS_CONFIG_BASE.map(layout => ({
  ...layout,
  blocks: layout.blocks ? applyCoordinateOverrides(layout.name, layout.blocks) : layout.blocks
}));

// Builds the real row data for the LOAD CALCULATIONS SCHEDULE table (E-03.x) from the same
// panel/circuit data the Load Schedule tab already uses — one row per circuit, matching that
// table's headers: LOAD TAG/DESC, CONNECTED (kVA), DEMAND FACTOR, DEMAND LOAD (kVA),
// VOLTAGE/PHASE, OCPD RATING.
export function buildLoadScheduleRows(panel: SavedPanel, allPanels: SavedPanel[]): string[][] {
  const voltageLabel = `${panel.header.voltageLL || "-"}/${panel.header.voltageLN || "-"}V`;
  const factor = panel.header.continuousFactor ?? 1.25;
  const phaseConfig = panel.header.phaseConfig || '3PH 4W';
  return panel.circuits.map(c => {
    const phaseLabel = getCircuitPhases(c, phaseConfig).join('/');
    if (c.isSpace) {
      return [c.name || "SPACE", "-", "-", "-", `${voltageLabel} / ${phaseLabel}`, "-"];
    }
    const connectedVA = resolveCircuitVA(c, allPanels, new Set([panel.id]));
    const demandVA = connectedVA * factor;
    return [
      c.name || "-",
      (connectedVA / 1000).toFixed(2),
      factor.toFixed(2),
      (demandVA / 1000).toFixed(2),
      `${voltageLabel} / ${phaseLabel}`,
      c.ocpdRatingAmps ? `${c.ocpdRatingAmps}A/${getCircuitPoles(c)}P` : "-"
    ];
  });
}

// Merge range in table-relative (row, col) coordinates, 0-indexed from this table's own top-left
// (row 0 = title, row 1 = column headers) — [topRow, bottomRow, leftCol, rightCol], inclusive.
export type TableMergeRange = [number, number, number, number];

export interface LoadScheduleTableGrid {
  bannerText: string;       // e.g. "(N) 1200A EV DISTRIBUTION PANEL 480Y/277V, 3PH, 4W"
  columnHeaders: string[];  // full header row: Circuit, Name, OCPD Rating, Poles, Connected Load, [phases], mirrored back
  dataRows: string[][];     // one row per physical bus position — same grid buildPanelScheduleGrid computes for the web table
  summaryRows: string[][];  // Connected/Demand/Line Current x phase, plus Total Demand/Max Line Current
  mergeRanges: TableMergeRange[]; // every rowSpan/colSpan the real drawing needs, pre-resolved
  numCols: number;
  numRows: number; // total including title + header + data + summary
}

/**
 * Builds the exact same mirrored double-column panel schedule the web Load Schedule tab renders
 * (see buildPanelScheduleGrid in necCalculator.ts — same function, same numbers, so the CAD
 * table can never drift from what's shown on screen) as a flat grid + merge-range list, ready
 * for InsertLoadScheduleTable to draw with real merged cells via vla-MergeCells.
 */
export function buildLoadScheduleTableGrid(panel: SavedPanel, allPanels: SavedPanel[]): LoadScheduleTableGrid {
  const header = panel.header;
  const phaseConfig = header.phaseConfig || '3PH 4W';
  const isThreePhase = phaseConfig.startsWith('3PH');
  const phaseCols = isThreePhase ? ['A', 'B', 'C'] : phaseConfig === '1PH 2W' ? ['A'] : ['A', 'B'];
  const P = phaseCols.length;
  const numCols = 10 + P;

  const bannerText = buildPanelBannerText(header);
  const columnHeaders = ['CIRCUIT', 'NAME', 'OCPD RATING', 'POLES', 'CONNECTED LOAD', ...phaseCols, 'CONNECTED LOAD', 'POLES', 'OCPD RATING', 'NAME', 'CIRCUIT'];

  const grid = buildPanelScheduleGrid(panel, allPanels);
  const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
  const mergeRanges: TableMergeRange[] = [];

  const dataRows = grid.map(({ row, left, right }, i) => {
    const absRow = 2 + i; // row 0 = title, row 1 = headers, data starts at row 2
    if (left && left.isFirstRowOfSide && left.sideSpan > 1) {
      const bottom = absRow + left.sideSpan - 1;
      mergeRanges.push([absRow, bottom, 1, 1], [absRow, bottom, 2, 2], [absRow, bottom, 3, 3]);
    }
    if (right && right.isFirstRowOfSide && right.sideSpan > 1) {
      const bottom = absRow + right.sideSpan - 1;
      const rNameCol = 6 + P, rOcpdCol = 7 + P, rPolesCol = 8 + P;
      mergeRanges.push([absRow, bottom, rPolesCol, rPolesCol], [absRow, bottom, rOcpdCol, rOcpdCol], [absRow, bottom, rNameCol, rNameCol]);
    }
    const leftPoles = left ? getCircuitPoles(left.circuit) : 0;
    const rightPoles = right ? getCircuitPoles(right.circuit) : 0;
    const phaseVals = phaseCols.map(p => {
      const rowPhase = left?.phase ?? right?.phase;
      if (rowPhase !== p) return '';
      return fmt((left?.legVA || 0) + (right?.legVA || 0));
    });
    return [
      left ? String(left.slotNum) : '-',
      left ? (left.circuit.isSpace ? 'SPACE' : left.circuit.name) : '-',
      left ? (left.circuit.ocpdRatingAmps ? `${left.circuit.ocpdRatingAmps}A` : '-') : '-',
      left ? String(leftPoles) : '-',
      left ? fmt(left.legVA) : '-',
      ...phaseVals,
      right ? fmt(right.legVA) : '-',
      right ? String(rightPoles) : '-',
      right ? (right.circuit.ocpdRatingAmps ? `${right.circuit.ocpdRatingAmps}A` : '-') : '-',
      right ? (right.circuit.isSpace ? 'SPACE' : right.circuit.name) : '-',
      right ? String(right.slotNum) : '-'
    ];
  });

  const summaryStartRow = 2 + dataRows.length;
  const totals = computePanelTotals(panel, allPanels);
  const phaseTotals = { A: totals.phaseA, B: totals.phaseB, C: totals.phaseC } as const;
  // Right-hand summary cell used to be one merged span holding "LABEL: value" as a single
  // concatenated string — split into a label sub-cell and a value sub-cell so the number reads as
  // its own column instead of being glued onto the label text. The phase columns between the left
  // label and the right total are left individually unmerged (each its own plain cell, same as
  // the circuit data rows above) so the CAD table shows the exact same per-phase breakdown the web
  // Load Schedule tab does, instead of leaving the CAD print silently thinner on data.
  //
  // The label merge directly touches the value merge (no gap column between them) — requested
  // despite the risk noted below, so this needs verifying after every regenerate. Every other
  // touching-merge attempt on this row (a label merge ending exactly where a value merge began,
  // or a 3-row phase-blank merge landing flush against this row's own label merge) has previously
  // blanked out the label AND value text of whichever merge sat downstream — vla-MergeCells is
  // already flagged UNVERIFIED elsewhere in this file, and this adjacency is the concrete failure
  // mode that surfaced each time. The phase columns still keep their own gap (unmerged) before
  // the label merge starts.
  mergeRanges.push(
    [summaryStartRow, summaryStartRow, 0, 4], [summaryStartRow, summaryStartRow, 5 + P, 7 + P], [summaryStartRow, summaryStartRow, 8 + P, 9 + P],
    [summaryStartRow + 1, summaryStartRow + 1, 0, 4], [summaryStartRow + 1, summaryStartRow + 1, 5 + P, 7 + P], [summaryStartRow + 1, summaryStartRow + 1, 8 + P, 9 + P],
    [summaryStartRow + 2, summaryStartRow + 2, 0, 4], [summaryStartRow + 2, summaryStartRow + 2, 5 + P, 7 + P], [summaryStartRow + 2, summaryStartRow + 2, 8 + P, 9 + P]
  );
  const blankPad = (n: number) => Array(n - 1).fill('');
  // Inline MTEXT bold run (same {\fVerdana|b1|...;} convention necCalculator.ts's WIRE SIZING
  // headers already use) — these summary/total labels are Data-type rows (FormatTableRows only
  // bolds Title/Header row types), so bolding just the label needs a per-cell format-code
  // override rather than a row-type style.
  const bold = (text: string) => `{\\fVerdana|b1|i0|c0|p34;${text}}`;
  const summaryRows = [
    [bold('CONNECTED LOAD (VA)'), ...blankPad(5), ...phaseCols.map(p => fmt(phaseTotals[p as 'A'].connectedVA)), bold('TOTAL DEMAND (VA)'), '', '', fmt(totals.totalDemandVA), ''],
    [bold('DEMAND LOAD (VA)'), ...blankPad(5), ...phaseCols.map(p => fmt(phaseTotals[p as 'A'].demandVA)), bold('TOTAL DEMAND (A)'), '', '', totals.totalDemandA.toFixed(2), ''],
    [bold('LINE CURRENT (A)'), ...blankPad(5), ...phaseCols.map(p => phaseTotals[p as 'A'].lineCurrentA.toFixed(2)), bold('MAX LINE CURRENT (A)'), '', '', totals.maxLineCurrentA.toFixed(2), '']
  ];

  // Optional footer note — one extra full-width row merged across every column, appended only
  // when the user actually typed one (see PanelLoadSchedule.tsx's Footer Note field), so a blank
  // note never wastes space in the printed table.
  const footerNote = header.footerNote?.trim();
  if (footerNote) {
    const noteRow = summaryStartRow + 3;
    mergeRanges.push([noteRow, noteRow, 0, numCols - 1]);
    summaryRows.push([`${bold('NOTE:')} ${footerNote.toUpperCase()}`, ...Array(numCols - 1).fill('')]);
  }

  return {
    bannerText,
    columnHeaders,
    dataRows,
    summaryRows,
    mergeRanges,
    numCols,
    numRows: 2 + dataRows.length + 3 + (footerNote ? 1 : 0)
  };
}

export interface LoadScheduleCascadeLayout {
  loadTableYs: number[];         // Y (inches, paper space) of each Load Schedule table's top edge
  tableHeights: number[];        // real height of each table, same math InsertLoadScheduleTable uses
  dividerLineYs: number[];       // Y of the divider line directly below each table
  loadLabelYs: (number | undefined)[]; // Y of the "LOAD CALCULATION-0N" label above table i (i >= 1 only)
  dynamicVoltageDropTitleY: number | null;
  dynamicVoltageDropTableY: number | null;
  tableWidth: number;            // fixed 29.6875" regardless of circuit count
  hasVoltageDropOnSheet: boolean;    // this sheet also cascades a Voltage Drop title/table below the last Load Schedule table
  voltageDropTableHeight: number | null; // estimated height of that table, when hasVoltageDropOnSheet
  contentBottomY: number;        // Y where the last piece of cascaded content (last divider, or the Voltage Drop table's bottom edge) actually ends
  sheetBottomMarginY: number;    // the sheet border's own bottom edge (fixed per template — see "Universal Sheet Border" in generateAutoLispCode)
  overflowIn: number;            // how far past sheetBottomMarginY the content extends, 0 if it fits
  fitsOnSheet: boolean;
}

// Where every Load Schedule table (and the Voltage Drop title/table below the LAST one) actually
// lands on a sheet — same cascade math generateAutoLispCode's block loop uses to emit real LISP
// coordinates, factored out here so LoadSchedulePreview.tsx can render an accurate mockup that
// can never drift from the real CAD output. Returns null for a sheet with no Load Schedule table
// (nothing to cascade) or whose first table has no resolvable starting Y (a brand new sheet with
// no coordinate override and no stored block position yet).
export function computeLoadScheduleCascadeLayout(layout: LayoutConfig, allLayouts: LayoutConfig[]): LoadScheduleCascadeLayout | null {
  const sheetLoadPanels = getLoadSchedulePanels(layout);
  if (sheetLoadPanels.length === 0) return null;
  const CASCADE_GAP = 1.0;
  const blocksList = layout.blocks || [];
  const allPanelsForGrid = getAllLoadSchedulePanels(allLayouts);
  // Gap between the "LOAD CALCULATIONS" heading and its first table, for a sheet with no explicit
  // coordinate-map override of its own to say otherwise — matches E-03.1's own manually-tuned
  // coordinates.json override (title y=22.875, table y=21.5), the established correct-looking gap,
  // instead of a sheet just falling through to whatever raw/stale y its block happened to be
  // created with (e.g. a brand new sheet's default template value, which used a much bigger gap).
  const TITLE_TO_FIRST_TABLE_GAP = 1.375;
  const mappedPre = BLOCK_COORDINATE_MAPS[layout.name];
  const firstBlockName = loadScheduleBlockName(0);
  const firstBlockDef = blocksList.find(b => normalizeEntityName(b.name) === normalizeEntityName(firstBlockName));
  let cursorY: number | null = firstBlockDef ? firstBlockDef.y : null;
  let firstTableHasOverride = false;
  if (mappedPre && firstBlockDef) {
    const m = mappedPre.find(m => normalizeEntityName(m.name) === normalizeEntityName(firstBlockDef.name));
    if (m) {
      cursorY = m.y;
      firstTableHasOverride = true;
    }
  }
  // This sheet's own first (local index 0) table is a numbering CONTINUATION of panels already
  // counted on earlier sheets — its heading text itself gets renumbered to "LOAD CALCULATION-0N"
  // instead (see generateInsertLayoutBlocks' Sheet Title emission), not a separate small label
  // stacked below the plain "LOAD CALCULATIONS" heading — that read as two overlapping headings
  // squeezed into the tight gap meant for just one. No extra vertical space needed here as a
  // result: table 0 always sits the plain TITLE_TO_FIRST_TABLE_GAP below the heading, whatever
  // that heading currently says.
  if (!firstTableHasOverride) {
    const sheetTitleDef = blocksList.find(b => b.name.toUpperCase().includes("SHEET TITLE"));
    if (sheetTitleDef) {
      let sheetTitleY = sheetTitleDef.y;
      const mTitle = mappedPre?.find(m => normalizeEntityName(m.name) === normalizeEntityName(sheetTitleDef.name));
      if (mTitle) sheetTitleY = mTitle.y;
      cursorY = sheetTitleY - TITLE_TO_FIRST_TABLE_GAP;
    }
  }
  if (cursorY === null) return null;

  const loadTableYs: number[] = [];
  const tableHeights: number[] = [];
  const dividerLineYs: number[] = [];
  const loadLabelYs: (number | undefined)[] = [];
  sheetLoadPanels.forEach((p, i) => {
    if (cursorY === null) return;
    loadTableYs[i] = cursorY;
    const grid = buildLoadScheduleTableGrid(p, allPanelsForGrid);
    const gridTableHeight = 0.4375 + (grid.numRows - 1) * 0.3;
    tableHeights[i] = gridTableHeight;
    const lineY = cursorY - gridTableHeight - CASCADE_GAP;
    dividerLineYs[i] = lineY;
    if (i + 1 < sheetLoadPanels.length) {
      const labelY = lineY - CASCADE_GAP;
      loadLabelYs[i + 1] = labelY;
      cursorY = labelY - CASCADE_GAP;
    } else {
      cursorY = lineY - CASCADE_GAP;
    }
  });

  // Whether this sheet ALSO draws a Voltage Drop title/table cascaded below the last Load
  // Schedule table — mirrors the exact condition generateAutoLispCode's block loop uses to give
  // that block *CascadeY* (see its own "VOLTAGE DROP TITLE" resolvedYExpr branch, and the
  // isCustomTable-gated one right after it for the table itself): a Voltage Drop table block
  // registered on this sheet, AND this layout's own voltageDropRows are non-empty (an empty one
  // prints nothing, so it can't overflow anything).
  const hasVoltageDropBlock = blocksList.some(b => b.isCustomTable && b.name.toUpperCase().includes("VOLTAGE DROP"));
  const voltageDropRows = layout.voltageDropRows || [];
  const hasVoltageDropOnSheet = hasVoltageDropBlock && voltageDropRows.length > 0;

  let voltageDropTableHeight: number | null = null;
  let contentBottomY = dividerLineYs[dividerLineYs.length - 1];
  if (hasVoltageDropOnSheet) {
    voltageDropTableHeight = estimateVoltageDropTableHeight(voltageDropRows, layout.voltageDropSplitByCharger, layout.voltageDropSplitBySubPanel, layout.voltageDropFooterNote);
    contentBottomY = (cursorY - CASCADE_GAP) - voltageDropTableHeight;
  }

  // Sheet border's own bottom edge — the same (0.375, 0.375)-(35.625, 23.625) rectangle
  // InsertLayoutBlocks draws on every sheet ("Universal Sheet Border" in generateAutoLispCode).
  const SHEET_BOTTOM_MARGIN_Y = 0.375;
  const overflowIn = Math.max(0, SHEET_BOTTOM_MARGIN_Y - contentBottomY);

  return {
    loadTableYs,
    tableHeights,
    dividerLineYs,
    loadLabelYs,
    dynamicVoltageDropTitleY: cursorY,
    dynamicVoltageDropTableY: cursorY - CASCADE_GAP,
    tableWidth: 29.6875,
    hasVoltageDropOnSheet,
    voltageDropTableHeight,
    contentBottomY,
    sheetBottomMarginY: SHEET_BOTTOM_MARGIN_Y,
    overflowIn,
    fitsOnSheet: overflowIn === 0
  };
}

// Finds (or synthesizes) the sheet that should receive OVERFLOW content pushed off
// "afterSheetName" — the next E-03.N in the numbered sequence. Returns the layouts array
// unchanged if that sheet already exists; otherwise appends a freshly-created one (from its own
// DEFAULT_LAYOUTS_CONFIG template when one exists, e.g. E-03.2). Beyond that (E-03.3 and up have
// no template of their own), a generic shell is built with E-03.1's own Sheet Title block
// borrowed onto it — every E-03.x sheet's basic frame is the same regardless of number — so a
// brand new sheet created MID-SESSION by the reflow below prints correctly right away instead of
// needing a page reload before App.tsx's own mount-time normalizer would otherwise backfill it.
function ensureNextE03Sheet(layouts: LayoutConfig[], afterSheetName: string): { layouts: LayoutConfig[]; name: string } {
  const m = afterSheetName.match(/^E-03\.(\d+)$/);
  const n = m ? parseInt(m[1], 10) : 1;
  const nextName = `E-03.${n + 1}`;
  if (layouts.some(l => l.name === nextName)) return { layouts, name: nextName };
  const template = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === nextName);
  let newLayout: LayoutConfig;
  if (template) {
    newLayout = { ...template };
  } else {
    const frameBlocks = (DEFAULT_LAYOUTS_CONFIG.find(d => d.name === "E-03.1")?.blocks || [])
      .filter(b => b.name.toUpperCase().includes("SHEET TITLE"))
      .map(b => ({ ...b }));
    newLayout = { name: nextName, title: "ELECTRICAL DETAILS", scale: "N.T.S.", blocks: frameBlocks };
  }
  return { layouts: [...layouts, newLayout], name: nextName };
}

// Auto-paginates a project's Load Schedule panels across E-03.x sheets — whenever a sheet's own
// cascade of stacked panel tables would overflow its bottom margin, the LAST panel on it moves
// onto the next E-03.x sheet (created from template if it doesn't exist yet), same idea a word
// processor uses for page breaks. Call after any edit that can change a sheet's cascade height
// (circuit added/removed, panel added/removed/moved, footer note toggled, ...) instead of
// persisting the raw updated layouts directly, or a sheet can silently print past its own bottom
// margin. Keeps re-checking the SAME sheet number (a panel might still be too tall even alone, or
// a sheet might need to shed more than one panel) until nothing more needs to move; a sheet with
// only one panel that alone overflows is left as-is — there's nothing smaller left to push forward.
export function reflowLoadSchedulePanels(layouts: LayoutConfig[]): LayoutConfig[] {
  let result = layouts.map(l => ({ ...l }));
  let n = 1;
  let guard = 0;
  while (guard++ < 200) {
    const sheetName = `E-03.${n}`;
    const idx = result.findIndex(l => l.name === sheetName);
    if (idx < 0) break;
    const sheetPanels = getLoadSchedulePanels(result[idx]);
    if (sheetPanels.length <= 1) { n++; continue; }
    const cascade = computeLoadScheduleCascadeLayout(result[idx], result);
    if (!cascade || cascade.fitsOnSheet) { n++; continue; }
    const overflowPanel = sheetPanels[sheetPanels.length - 1];
    const remaining = sheetPanels.slice(0, -1);
    result[idx] = { ...result[idx], loadSchedulePanels: remaining, blocks: rebuildBlocksForPanels(remaining, result[idx].blocks || []) };
    const { layouts: withNext, name: nextName } = ensureNextE03Sheet(result, sheetName);
    result = withNext;
    const nextIdx = result.findIndex(l => l.name === nextName);
    const nextPanels = [...getLoadSchedulePanels(result[nextIdx]), overflowPanel];
    result[nextIdx] = { ...result[nextIdx], loadSchedulePanels: nextPanels, blocks: rebuildBlocksForPanels(nextPanels, result[nextIdx].blocks || []) };
    // Re-check the SAME sheet number (don't increment n) — it might still overflow, or the panel
    // just moved might overflow ITS destination too, which this loop catches once n reaches it.
  }
  return result;
}

// Whether a sheet's Voltage Drop table (rows.length > 0) overflows past the sheet's bottom margin
// — covers BOTH cases: cascaded below this sheet's own Load Schedule table(s) (reads
// computeLoadScheduleCascadeLayout's own hasVoltageDropOnSheet/fitsOnSheet), and a
// Voltage-Drop-only sheet with no Load Schedule table to cascade off of (computeLoadScheduleCascadeLayout
// returns null then — height estimated directly off the "Voltage Drop Title" block's own stored Y,
// 1" above where the table itself starts, same convention every cascade on this sheet type uses).
// Shared by VoltageDropSchedule.tsx's own overflow warning and reflowVoltageDropTable below, so
// the two can never disagree about whether a sheet's table needs to move.
export function computeVoltageDropOverflow(layout: LayoutConfig, allLayouts: LayoutConfig[]): { overflowsSheet: boolean; overflowAmountIn: number } {
  const rows = layout.voltageDropRows || [];
  if (rows.length === 0) return { overflowsSheet: false, overflowAmountIn: 0 };
  const loadCascade = computeLoadScheduleCascadeLayout(layout, allLayouts);
  if (loadCascade?.hasVoltageDropOnSheet) {
    return { overflowsSheet: !loadCascade.fitsOnSheet, overflowAmountIn: loadCascade.overflowIn };
  }
  const vdTitleBlock = layout.blocks?.find(b => b.name.toUpperCase().includes("VOLTAGE DROP TITLE"));
  if (!vdTitleBlock) return { overflowsSheet: false, overflowAmountIn: 0 };
  const tableHeight = estimateVoltageDropTableHeight(rows, layout.voltageDropSplitByCharger, layout.voltageDropSplitBySubPanel, layout.voltageDropFooterNote);
  const contentBottomY = (vdTitleBlock.y - 1.0) - tableHeight;
  const SHEET_BOTTOM_MARGIN_Y = 0.375;
  const overflowAmountIn = Math.max(0, SHEET_BOTTOM_MARGIN_Y - contentBottomY);
  return { overflowsSheet: overflowAmountIn > 0, overflowAmountIn };
}

// Auto-paginates a sheet's Voltage Drop table forward, same idea as reflowLoadSchedulePanels —
// when a sheet's Voltage Drop table would overflow the sheet's bottom margin, the WHOLE table
// moves to the next E-03.x sheet (Voltage Drop is one table per sheet, not per-panel, so there's
// nothing smaller to move instead). This is also what keeps a project's sheet order "every Load
// Schedule panel, THEN Voltage Drop" — Voltage Drop only ever advances forward past Load Schedule
// content it doesn't fit alongside, never the reverse.
export function reflowVoltageDropTable(layouts: LayoutConfig[]): LayoutConfig[] {
  let result = layouts.map(l => ({ ...l }));
  const voltageDropTableDefaults = {
    name: "VOLTAGE DROP CALCULATIONS (Table)",
    x: 14.5,
    y: 19.5,
    customTableProps: {
      numRows: 5,
      numCols: VOLTAGE_DROP_TABLE_HEADERS.length,
      colWidths: VOLTAGE_DROP_TABLE_COL_WIDTHS,
      headers: VOLTAGE_DROP_TABLE_HEADERS
    }
  };
  let n = 1;
  let guard = 0;
  while (guard++ < 200) {
    const sheetName = `E-03.${n}`;
    const idx = result.findIndex(l => l.name === sheetName);
    if (idx < 0) break;
    const rows = result[idx].voltageDropRows || [];
    if (rows.length === 0) { n++; continue; }
    const { overflowsSheet } = computeVoltageDropOverflow(result[idx], result);
    if (!overflowsSheet) { n++; continue; }
    result[idx] = { ...result[idx], voltageDropRows: [], blocks: stripVoltageDropBlocks(result[idx].blocks || []) };
    const { layouts: withNext, name: nextName } = ensureNextE03Sheet(result, sheetName);
    result = withNext;
    const nextIdx = result.findIndex(l => l.name === nextName);
    const nextLayout = result[nextIdx];
    const targetRows = [...(nextLayout.voltageDropRows || []), ...rows];
    result[nextIdx] = { ...nextLayout, voltageDropRows: targetRows, blocks: ensureVoltageDropBlocks(nextLayout, voltageDropTableDefaults) };
    // Re-check the SAME sheet number — its destination might overflow too, caught once n reaches it.
  }
  return result;
}

// Builds the real row data for the printed AC VOLTAGE DROP CALCULATION table (E-03.x) from
// layout.voltageDropRows: SOURCE, TERMINATION, TAG, CURRENT, VOLTAGE, #SET OF PARALLEL
// CONDUCTOR, CONDUCTOR, CONDUCTOR MATERIAL, RESISTANCE AT 75 DEG C, RESISTANCE AT 2%DB, MAX
// CONDUCTOR LENGTH(ft), %V.DROP — CONDUIT TYPE isn't printed (still edited on the web tab, just
// not part of this table), and LENGTH is the last data column, right before %V.DROP. Includes
// the same splitByCharger/splitBySubPanel expansion (see buildVoltageDropDisplayRows) when
// layout.voltageDropSplitByCharger/voltageDropSplitBySubPanel is on.
export function buildVoltageDropTableRows(rows: SavedVoltageDropRow[], splitByCharger: boolean = false, splitBySubPanel: boolean = false): string[][] {
  return buildVoltageDropDisplayRows(rows, splitByCharger, splitBySubPanel).map(display => {
    const { displayTermination } = display;
    // Per-unit length override (see VoltageDropRowInputs.unitLengthOverridesFt) — same resolver
    // the web Voltage Drop tab uses, so a split row's printed LENGTH/%V.DROP/resistance always
    // match what's on screen instead of drifting to the shared row's single length.
    const i = resolveVoltageDropDisplayInputs(display);
    return [
      i.source || "-",
      displayTermination || "-",
      i.tagId || "-",
      i.current !== undefined ? `${i.current} A` : "-",
      i.voltage !== undefined ? `${i.voltage}V` : "-",
      i.numParallelSets !== undefined ? `${i.numParallelSets}` : "-",
      i.conductorSize || "-",
      i.material === 'Aluminum' ? "AL" : i.material === 'Copper' ? "CU" : "-",
      i.baseResistanceOhmsPerFt !== undefined ? i.baseResistanceOhmsPerFt.toFixed(6) : "-",
      i.resistanceAdjustedOhmsPerFt !== undefined ? i.resistanceAdjustedOhmsPerFt.toFixed(6) : "-",
      i.circuitLengthFt !== undefined ? `${i.circuitLengthFt} FT` : "-",
      i.percentVDrop !== undefined ? `${i.percentVDrop.toFixed(2)}%` : "-"
    ];
  });
}

/**
 * Summary rows appended to the printed AC VOLTAGE DROP CALCULATION table — MAX VOLTAGE DROP and
 * AVERAGE VOLTAGE DROP, the worst-case/average full root-to-leaf path total (see
 * computeVoltageDropPaths in necCalculator.ts), so the printed drawing carries the same
 * end-to-end pass/fail number an engineer reviewing the web tab's Cumulative Path panel sees, not
 * just the bare per-segment %V.DROP values.
 *
 * The label sits in the column immediately before the value (MAX CONDUCTOR LENGTH(ft), right
 * next to %V.DROP) rather than SOURCE — every column before it is left as a true empty string
 * ('', not "-") so the caller (generateAutoLispCode's b.isCustomTable branch) can vla-MergeCells
 * that whole blank span into one cell instead of printing a row of "-"s, same convention
 * buildConduitTableGrid already uses to mark its own merged NEUTRAL/GROUND cells.
 */
export function buildVoltageDropFooterRows(rows: SavedVoltageDropRow[], splitByCharger: boolean = false, splitBySubPanel: boolean = false): string[][] {
  const numCols = 12;
  // Inline MTEXT bold run — this row is a Data-type row (FormatTableRows only bolds Title/Header
  // row types), so bolding just the label needs a per-cell format-code override, same convention
  // buildLoadScheduleTableGrid's own bold() helper uses for its TOTAL DEMAND/MAX LINE CURRENT labels.
  const summaryRow = (label: string, valuePercent: number): string[] => {
    const row = new Array(numCols).fill('');
    row[numCols - 2] = `{\\fVerdana|b1|i0|c0|p34;${label}}`;
    row[numCols - 1] = `${valuePercent.toFixed(2)}%`;
    return row;
  };

  const pathValues = computeVoltageDropPaths(rows, splitByCharger, splitBySubPanel)
    .map(p => p.totalPercentVDrop)
    .filter((v): v is number => v !== undefined);
  if (pathValues.length === 0) return [];

  return [
    summaryRow('MAX VOLTAGE DROP', Math.max(...pathValues)),
    summaryRow('AVERAGE VOLTAGE DROP', pathValues.reduce((a, b) => a + b, 0) / pathValues.length)
  ];
}

// Height estimate for a Voltage Drop Calculations Schedule table on ANY sheet — title + header +
// data rows (+1 more for an optional footer note), then InsertCustomTableAt's own
// (> numRows 3) row-height formula — the exact math generateAutoLispCode's b.isCustomTable branch
// emits, factored out here so a solo Voltage-Drop-only sheet's own overflow check
// (VoltageDropSchedule.tsx) and computeLoadScheduleCascadeLayout's own estimate (when Voltage Drop
// cascades below Load Schedule tables on the SAME sheet) share one formula that can't drift apart.
export function estimateVoltageDropTableHeight(rows: SavedVoltageDropRow[], splitByCharger?: boolean, splitBySubPanel?: boolean, footerNote?: string): number {
  const dataRows = buildVoltageDropTableRows(rows, splitByCharger, splitBySubPanel);
  const footerSummaryRows = buildVoltageDropFooterRows(rows, splitByCharger, splitBySubPanel);
  const effectiveNumRows = 2 + dataRows.length + footerSummaryRows.length + (footerNote?.trim() ? 1 : 0);
  return effectiveNumRows > 3
    ? 0.4375 + (effectiveNumRows - 1) * 0.35
    : 0.5 + effectiveNumRows * 0.35;
}

function lispStringList(items: string[]): string {
  return "(list " + items.map(s => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" ") + ")";
}

// A list of rows, each row itself a lispStringList — e.g. table data rows.
function lispRowsList(rows: string[][]): string {
  return "(list " + rows.map(row => lispStringList(row)).join(" ") + ")";
}

// A list of plain-integer 4-tuples — e.g. TableMergeRange entries [topRow bottomRow leftCol rightCol].
function lispIntTupleList(tuples: number[][]): string {
  return "(list " + tuples.map(t => "(list " + t.join(" ") + ")").join(" ") + ")";
}

// A list of real numbers — e.g. per-row heights.
function lispRealList(nums: number[]): string {
  return "(list " + nums.map(n => n.toFixed(4)).join(" ") + ")";
}

// A list of AcCellAlignment codes (1-9) or nil per row — e.g. per-row text alignment overrides.
function lispAlignList(aligns: (number | null)[]): string {
  return "(list " + aligns.map(a => a === null ? "nil" : String(a)).join(" ") + ")";
}

function generateInsertLayoutBlocks(layouts: LayoutConfig[], projectInfo?: ProjectInfo): string {
  const info: ProjectInfo = projectInfo || { projectName: "", address: "", city: "", state: "", zip: "" };
  // Same Client Logo image, in the same spot, on every sheet's right-side title block — one
  // shared file (CLIENT_LOGO_ASSET_FILE_NAME), not a per-layout image. x/y/width are computed
  // here (object-contain against the logo box, same math the PDF/browser preview use via
  // pdf-lib's/the DOM's own real image dimensions) since BricsCAD's -IMAGEATTACH only takes a
  // width to scale by, not a bounding box — passing a pre-fit width/insertion point is the only
  // way the image ends up actually contained in the box instead of overflowing it.
  const logoImagePathExpr = info.clientLogoImage ? `"@@IMAGE_DIR@@/${CLIENT_LOGO_ASSET_FILE_NAME}"` : "nil";
  let logoXExpr = "nil", logoYExpr = "nil", logoWidthExpr = "nil";
  if (info.clientLogoImage) {
    const boxX = 32.1250, boxTopY = 23.6250, boxSize = 3.5000, margin = coordinatesConfig.clientLogo.margin;
    const maxDim = boxSize - margin * 2;
    const aspect = info.clientLogoAspectRatio && info.clientLogoAspectRatio > 0 ? info.clientLogoAspectRatio : 1;
    const logoW = Math.min(maxDim, maxDim * aspect);
    const logoH = logoW / aspect;
    const insertX = boxX + (boxSize - logoW) / 2;
    const insertY = (boxTopY - boxSize) + (boxSize - logoH) / 2;
    logoXExpr = insertX.toFixed(4);
    logoYExpr = insertY.toFixed(4);
    logoWidthExpr = logoW.toFixed(4);
  }

  // NORMAL_ROW_H is the shared unit every row-height multiplier ("6x", "4x", ...) is measured
  // against, matching what InsertCustomTableAt itself already uses for a plain row.
  const NORMAL_ROW_H = 0.3500;

  // Right-side info table, below the logo box — 7 rows, every row merged into one full-width
  // cell except the last (kept split into two separate columns). Row 1: "SYSTEM INFORMATION".
  // Row 2: EV charger count/name, then "EV CHARGING STATIONS" on its own line (\\P = MTEXT
  // paragraph break, same convention stripMText/pdfGenerator already parse). Rows 3-6 and the
  // last row's two columns are still blank, pending further rows.
  // Rows (labels from labels.json systemInformation, values from ProjectInfo, "-" when blank):
  //   0 SYSTEM INFORMATION title
  //   1 "(N) <CHARGER NAME>" bold + " EV CHARGING STATIONS"
  //   2 WIND SPEED / SNOW LOAD / EXPOSURE CAT (three lines)
  //   3 AHJ: <STATE>-<PERMITTING AUTHORITY>
  //   4 UTILITY: <UTILITY>
  //   5 MIN. TEMP. | MAX. TEMP. (split into two columns)
  const si = labelsConfig.systemInformation;
  const siVal = (v: unknown) => (v === undefined || v === null || String(v).trim() === "" ? "-" : String(v).trim().toUpperCase());
  const topInfoTitleExpr = `"${si.title}"`;
  const evcsCount = siVal(info.numEvcs).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const evcsChargerName = siVal(info.evChargerName).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  // Header is written straight into LISP source (not via lispRowsList), so it's escaped here.
  // Count + charger name bold; the "EV CHARGING STATIONS" suffix explicitly not bold (the header
  // row's own style is bold, so it has to be switched off inline).
  const topInfoHeaderText = `{\\\\f${FONT_FACE}|b1|i0|c0|p34;(${evcsCount}) ${evcsChargerName}} {\\\\f${FONT_FACE}|b0|i0|c0|p34;${si.chargingStationsSuffix}}`;
  const topInfoHeaderExpr = `(list "${topInfoHeaderText}" "")`;
  const ahjParts = [info.state, info.permittingAuthority].map(v => (v || "").trim().toUpperCase()).filter(Boolean);
  const topInfoRowsDataExpr = lispRowsList([
    [`${si.windSpeed}${withUnit(siVal(info.windSpeed), si.windSpeedUnit)}\\P${si.snowLoad}${withUnit(siVal(info.snowLoad), si.snowLoadUnit)}\\P${si.exposureCat}${siVal(info.windExposureCat)}`, ""],
    [`${si.ahj}${ahjParts.length ? ahjParts.join("-") : "-"}`, ""],
    [`${si.utility}${siVal(info.utility)}`, ""],
    [`${si.minTemp}${siVal(info.minAmbientTemp)}\\U+00B0C`, `${si.maxTemp}${siVal(info.maxAmbientTemp)}\\U+00B0C`],
  ]);
  // Row 5 (temperatures, last row) stays split; every other row is one full-width cell.
  const topInfoMergeRangesExpr = lispIntTupleList([[0, 0, 0, 1], [1, 1, 0, 1], [2, 2, 0, 1], [3, 3, 0, 1], [4, 4, 0, 1]]);
  // Every row set to the minimum — a table row never shrinks below its own content, so each row
  // ends up exactly as tall as its text (multi-line rows grow, one-liners stay tight, no gaps).
  const topInfoRowHeights = Array(6).fill(coordinatesConfig.titleBlockMinRowHeight);
  const topInfoRowHeightsExpr = lispRealList(topInfoRowHeights);
  // Title centered (InsertCustomTableAt default); every content row Middle Left like the template.
  const topInfoRowAlignsExpr = lispAlignList([null, 4, 4, 4, 4, 4]);

  // A second 7-row info table, anchored to the sheet's bottom margin instead of stacked below
  // the top one — same shape, but the LAST TWO rows stay split into two columns (only rows 1-5
  // merge into one full-width cell). Row 1 is 6x a normal row (holds the Company Logo, drawn as
  // a raster overlay in its top portion, and the Company Information text, bottom-aligned below
  // it). Row 2 is 4x a normal row (a free-text Note, titleBlockNoteText). Row 3: "PAPER SIZE: 24
  // X 36"" (labels.json — fixed shell text, every sheet is the same ARCH D size). Row 4 is 2x a
  // normal row — this sheet's own name/title (e.g. "G-01 - COVER SHEET"), so it varies per layout
  // and is built inside the layouts.forEach loop below via buildBottomInfoRowsDataExpr. Row 5 is
  // also 2x — "DESIGNED BY/CHECKED BY:" label, then the designer/reviewer names on the next line
  // (\P). The last row's two columns are still blank, pending further rows.
  const BOTTOM_ROW1_H = companyInfoCellLayout(info, 3.5).rowH; // Company Logo + Company Information, sized to content
  const BOTTOM_ROW2_H = coordinatesConfig.titleBlockNoteRowHeight; // Note — sized to its text (coordinates.json)
  const BOTTOM_ROW4_H = NORMAL_ROW_H * 2; // Sheet Name
  const BOTTOM_ROW5_H = NORMAL_ROW_H * 2; // Designed By/Checked By
  const bottomInfoRowHeights = [BOTTOM_ROW1_H, BOTTOM_ROW2_H, NORMAL_ROW_H, BOTTOM_ROW4_H, BOTTOM_ROW5_H, NORMAL_ROW_H, NORMAL_ROW_H];
  const bottomTableTotalH = bottomInfoRowHeights.reduce((sum, h) => sum + h, 0);
  const bottomTableTopY = 0.3750 + bottomTableTotalH;

  // Project block + revision history, right above the bottom info table (every sheet):
  // EVCS PROJECT:<project no.> / project name / address / site coordinates / REVISION HISTORY /
  // REV|DATE|DESCRIPTION header / one row per revision (at least revisionMinRows).
  // Labels in labels.json projectBlock, sizes in coordinates.json titleBlockProject.
  const pbLabels = labelsConfig.projectBlock;
  const pbCfg = coordinatesConfig.titleBlockProject;
  const pbText = (v: unknown) => (v === undefined || v === null || String(v).trim() === "" ? "-" : String(v).trim().toUpperCase());
  const cityStateZip = [info.city, [info.state, info.zip].filter(v => v && String(v).trim()).join(" ")].filter(v => v && String(v).trim()).join(", ");
  const addressLine = [info.address, cityStateZip].filter(v => v && String(v).trim()).join(", ");
  // Revision dates shown as MM.DD.YYYY when stored as an ISO date (YYYY-MM-DD).
  const fmtRevDate = (d: string) => {
    const m = (d || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[2]}.${m[3]}.${m[1]}` : (d || "").toUpperCase();
  };
  const revRows: string[][] = (info.revisionHistory || []).map(r => [(r.rev || "").toUpperCase(), fmtRevDate(r.date), (r.description || "").toUpperCase()]);
  while (revRows.length < pbCfg.revisionMinRows) revRows.push(["", "", ""]);
  const projectBlockCall = `     (InsertTitleBlockProjectAt layoutName 32.1250 ${bottomTableTopY.toFixed(4)} "${pbLabels.projectLabel.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}" ${lispStringList([
    `${pbLabels.projectLabel}${pbText(info.projectNum)}`,
    pbText(info.projectName),
    addressLine ? addressLine.toUpperCase() : "-",
    pbText(formatSiteCoordinates(info.siteCoordinates)),
    pbLabels.revisionTitle,
  ])} ${lispStringList(pbLabels.revisionHeaders)} ${lispRowsList(revRows)} ${lispRealList(pbCfg.colWidths)} ${lispRealList(pbCfg.rowHeights)} ${pbCfg.revisionRowHeight.toFixed(4)} ${pbCfg.textHeight.toFixed(4)} ${pbCfg.nameTextHeight.toFixed(4)} "${FONT_STYLE}${pbCfg.revisionRowsBold ? "-Bold" : ""}")\n`;
  // "\\\\P" = \\P inside the LISP string literal, which LISP reads as \P — the MTEXT line break.
  const companyInfoText = (info.companyInfoText || "").toUpperCase().replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\\\P");
  const bottomInfoTitleExpr = `"${companyInfoText}"`;
  const noteText = (info.titleBlockNoteText || "").toUpperCase().replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\\\P");
  // Property/disclosure note: own size and weight (font.json titleBlockNote*) — inline MTEXT codes
  // override the table's bold header style for this one cell.
  const noteFormatted = noteText
    ? `{\\\\f${FONT_FACE}|b${fontConfig.titleBlockNoteBold ? 1 : 0}|i0|c0|p34;\\\\H${fontConfig.titleBlockNoteTextHeight};${noteText}}`
    : "";
  const bottomInfoHeaderExpr = `(list "${noteFormatted}" "")`;
  // Title block cell text stays plain here — lispRowsList/lispStringList escapes it once for LISP
  // (escaping here as well printed inch marks as \" on the sheet).
  const designedByNames = ([info.designerName, info.reviewerName].filter(Boolean).join("/") || "-").toUpperCase();
  const designedByText = `DESIGNED BY/CHECKED BY:\\P${designedByNames}`;
  // Same REV resolution the old web preview used — an explicit revType overrides, otherwise the
  // most recent Revision History entry's letter, "-" when neither is set.
  const latestRev = info.revisionHistory && info.revisionHistory.length > 0 ? info.revisionHistory[info.revisionHistory.length - 1] : undefined;
  const revLabel = (info.revType || latestRev?.rev || "-").toUpperCase();
  // Explicit M/D/YY (2-digit year) instead of toLocaleDateString()'s M/D/YYYY — this cell is only
  // 1.75" wide and even a much-reduced text height still wrapped "DATE: M/D/YYYY" onto 2 lines;
  // shaving the year down is what actually keeps it on one line instead of chasing font size
  // further down toward illegibility.
  const nowForTitleBlock = new Date();
  const dateText = `${nowForTitleBlock.getMonth() + 1}/${nowForTitleBlock.getDate()}/${String(nowForTitleBlock.getFullYear()).slice(-2)}`;
  const buildBottomInfoRowsDataExpr = (l: LayoutConfig): string => {
    // Sheet title only ("COVER SHEET"), no "G-01 - " prefix.
    const sheetNameText = (l.title || l.name).toUpperCase();
    const scaleLine = labelsConfig.rightTitleBlockScale; // same on every sheet
    return lispRowsList([
      [labelsConfig.rightTitleBlockPaperSize, ""],
      [sheetNameText, ""],
      [designedByText, ""],
      [scaleLine, `REV:${revLabel}`],
      [`DATE: ${dateText}`, l.name.toUpperCase()],
    ]);
  };
  const bottomInfoMergeRangesExpr = lispIntTupleList([[0, 0, 0, 1], [1, 1, 0, 1], [2, 2, 0, 1], [3, 3, 0, 1], [4, 4, 0, 1]]);
  const bottomInfoRowHeightsExpr = lispRealList(bottomInfoRowHeights);
  // row 1: Bottom Center, so its text sits below the Company Logo overlay; row 2 (Note): Middle Left.
  const bottomInfoRowAlignsExpr = lispAlignList([8, 4, null, null, null, null, null]);

  const companyLogoImagePathExpr = info.companyLogoImage ? `"@@IMAGE_DIR@@/${COMPANY_LOGO_ASSET_FILE_NAME}"` : "nil";
  let companyLogoXExpr = "nil", companyLogoYExpr = "nil", companyLogoWidthExpr = "nil", companyLogoHeightExpr = "nil";
  if (info.companyLogoImage) {
    // Fit box (lower-left x/y, width, height) at the top of the bottom table's Company Information
    // cell (x 32.125, 3.5 wide, top at bottomTableTopY), exactly the logo's own height (the row
    // is sized around it — companyInfoCellLayout); the LISP scales the attached image into it by
    // its real bounding box and centers it there.
    const boxX = 32.1250, boxW = 3.5000;
    const { logoH, margin } = companyInfoCellLayout(info, boxW);
    companyLogoXExpr = (boxX + margin).toFixed(4);
    companyLogoYExpr = (bottomTableTopY - margin - logoH).toFixed(4);
    companyLogoWidthExpr = (boxW - 2 * margin).toFixed(4);
    companyLogoHeightExpr = logoH.toFixed(4);
  }

  const siteCoord = formatSiteCoordinates(info.siteCoordinates).toUpperCase().replace(/"/g, '\\"');
  const addr = (info.address || "").toUpperCase().replace(/"/g, '\\"');
  const city = (info.city || "").toUpperCase().replace(/"/g, '\\"');
  const state = (info.state || "").toUpperCase().replace(/"/g, '\\"');
  const zip = (info.zip || "").toUpperCase().replace(/"/g, '\\"');
  const county = (info.county || "").toUpperCase().replace(/"/g, '\\"');
  const auth = (info.permittingAuthority || "").toUpperCase().replace(/"/g, '\\"');
  const util = (info.utility || "").toUpperCase().replace(/"/g, '\\"');
  

  let lisp = `;; ==========================================================================\n`;
  lisp += `;; FUNCTION: InsertLayoutBlocks\n`;
  lisp += `;; Description: Inserts layout-specific template blocks dynamically.\n`;
  lisp += `;; ==========================================================================\n`;
  lisp += `(defun InsertLayoutBlocks (layoutName / name y1 y2 y3 y4 h1 h2 h3 y_map h_map y_notes h_notes tbRef scopeTable infoTable labels r c gt label)
  (setq name (strcase layoutName))
  ;; Universal Sheet Border & Right Title Block Divider Line on ALL Sheets
  (DrawSheetBorderRect layoutName 0.3750 0.3750 35.6250 23.6250)
  (DrawVerticalLineAt layoutName 32.1250 0.3750 23.6250)
  (EraseElementAtCoordinate layoutName 0.3750 23.6250)
\n`;
  // Per-sheet vertical column dividers (coordinates.json "columnDividers") — skipped if already drawn.
  const columnDividers = (coordinatesConfig as { columnDividers?: Record<string, Array<{ x: number; yTop: number; yBottom: number }>> }).columnDividers || {};
  Object.entries(columnDividers).forEach(([sheet, lines]) => {
    if (!layouts.some(l => l.name === sheet) || lines.length === 0) return;
    lisp += `  (if (= name "${sheet.toUpperCase()}")\n    (progn\n`;
    lines.forEach(d => {
      lisp += `      (DrawLineOnLayoutIfMissing layoutName ${d.x.toFixed(4)} ${d.yTop.toFixed(4)} ${d.x.toFixed(4)} ${d.yBottom.toFixed(4)})\n`;
    });
    lisp += `    )\n  )\n`;
  });
  lisp += `
  (cond\n`;

  layouts.forEach(l => {
    if (l.name === "G-01") {
      const isBlockVisible = (bName: string) => {
        const blk = l.blocks?.find(b => b.name.toUpperCase() === bName.toUpperCase());
        return !blk || blk.visible !== false;
      };

      lisp += `    ((= name "G-01")\n`;
      lisp += `     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 ${logoImagePathExpr} ${logoXExpr} ${logoYExpr} ${logoWidthExpr} ${topInfoTitleExpr} ${topInfoHeaderExpr} ${topInfoRowsDataExpr} ${topInfoMergeRangesExpr} ${topInfoRowHeightsExpr} ${topInfoRowAlignsExpr} ${bottomInfoTitleExpr} ${bottomInfoHeaderExpr} ${buildBottomInfoRowsDataExpr(l)} ${bottomInfoMergeRangesExpr} ${bottomInfoRowHeightsExpr} ${bottomInfoRowAlignsExpr} ${companyLogoImagePathExpr} ${companyLogoXExpr} ${companyLogoYExpr} ${companyLogoWidthExpr} ${companyLogoHeightExpr})\n`;
      lisp += projectBlockCall;

      const mainTitleBlk = l.blocks?.find(b => b.name.toUpperCase().includes("TITLE BLOCK") && !b.name.toUpperCase().includes("RIGHT"));
      if (!mainTitleBlk || mainTitleBlk.visible !== false) {
        const tx = mainTitleBlk ? mainTitleBlk.x : 5.8750;
        const ty = mainTitleBlk ? mainTitleBlk.y : 23.6250;
        lisp += `     (setq tbRef (InsertBlockAt layoutName "TITLE BLOCK" ${tx.toFixed(4)} ${ty.toFixed(4)} 1.0000))\n`;
        lisp += `     (if tbRef\n`;
        lisp += `       (vl-catch-all-apply 'vla-put-XScaleFactor (list tbRef 0.8264))\n`;
        lisp += `     )\n`;
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 5.8750 23.6250)\n`;
        lisp += `     (EraseElementAtCoordinate layoutName 5.8750 21.1250)\n`;
      }
      
      if (isBlockVisible("SHEET CATALOG")) {
        lisp += `     (InsertSheetCatalogTable layoutName)\n`;
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 0.3750 21.1250)\n`;
      }
      lisp += `     (EraseElementAtCoordinate layoutName 0.3750 0.3750)\n`;
      lisp += `     (setq y_map 21.1250)\n`;
      if (isBlockVisible("LOCATION MAP")) {
        lisp += `     (InsertSimpleTitledBoxAt layoutName 5.8750 y_map 19.1875 11.0000 "${labelsConfig.locationMapTitle}" nil nil)\n`;
        const locationMapImg = l.blocks?.find(b => b.name.toUpperCase() === "LOCATION MAP" && b.imageData);
        if (locationMapImg) {
          // Fitted/centered in the box's image area (below the 0.4375" title band) and faded.
          const fileName = imageAssetFileName(l.name, locationMapImg.name);
          lisp += `     (InsertRasterImage layoutName "@@IMAGE_DIR@@/${fileName}" 5.8750 (- y_map 11.0000) 19.1875)\n`;
          lisp += `     (FillLayoutImagesByFile layoutName "${fileName}" 5.8750 (- y_map 11.0000) 19.1875 10.5625)\n`;
          lisp += `     (SetLayoutImagesFadeByFile layoutName "${fileName}" ${effectiveImageFade(locationMapImg)})\n`;
          lisp += imageMarkupsLisp(fileName, locationMapImg);
          lisp += `     ;; MLeader: EVCS Location label on the Location Map's Pin\n`;
          lisp += imageLeaderLisp(fileName, locationMapImg, mapLeaderText(locationMapImg));
        }
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 5.8750 y_map)\n`;
      }
      // A plain box is always exactly the requested height (no Table auto-fit drift), so this is
      // now a fixed constant rather than something measured back off the drawing.
      lisp += `     (setq h_map 11.0000)\n`;
      lisp += `     \n`;
      lisp += `     (setq y_notes (- y_map h_map))\n`;
      // GENERAL NOTES / ENGINEERING SCOPE OF WORK land exactly flush with the sheet border (zero
      // gap) — skipBottomEdge=T on both since a plain box can't selectively hide just one of its
      // own edges the way a Table's grid lines can, so the bottom segment is simply never drawn;
      // the sheet border's own line is the only line there.
      lisp += `     (setq h_notes (- y_notes 0.3750))\n`;
      // Ticked notes only, numbered (no "[X]" markers), laid out by AddNumberedNotesToLayout in
      // the coordinates.json g01NotesBox columns.
      const stackCfgG01 = coordinatesConfig.g02StackedColumn;
      // x kept as the exact literal lispParser.ts matches on ("5.8750" / "15.46875").
      const g01NotesBox = (name: string, xStr: string) => {
        const x = parseFloat(xStr);
        if (!isBlockVisible(name)) {
          lisp += `     (EraseElementAtCoordinate layoutName ${xStr} y_notes)\n`;
          return;
        }
        const blk = l.blocks?.find(b => b.name.toUpperCase() === name);
        const items = numberedNotesItems(blockNotesText(blk, info));
        lisp += `     (InsertSimpleTitledBoxAt layoutName ${xStr} y_notes 9.59375 h_notes "${name}" nil T)\n`;
        if (items) {
          const nb = coordinatesConfig.g01NotesBox;
          const h = coordinatesConfig.g01NotesBox.textHeight;
          const ls = stackCfgG01.lineSpacingFactor;
          // Gap between one note's last line and the next note's first = one normal line gap
          // (MTEXT line pitch is 5/3 x height x spacing factor, minus the text height itself).
          const itemGap = (5 / 3) * h * ls - h;
          lisp += `     (AddNumberedNotesToLayout layoutName ${items} ${x.toFixed(5)} (- y_notes ${(0.4375 + nb.topGap).toFixed(4)}) 9.59375 ${h.toFixed(4)} ${ls.toFixed(2)} ${lispRealList([nb.numberX, nb.textX, nb.subNumberX, nb.subTextX, nb.rightMargin])} ${itemGap.toFixed(4)})\n`;
        }
      };
      g01NotesBox("GENERAL NOTES", "5.8750");
      g01NotesBox("ENGINEERING SCOPE OF WORK", "15.46875");
      lisp += `     (setq y1 21.1250)\n`;
      if (isBlockVisible("LOCATION INFORMATION")) {
        lisp += `     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y1))\n`;
        lisp += `       (InsertCustomTableAt layoutName "{\\\\f${FONT_FACE}|b1;LOCATION INFORMATION}" 25.0625 y1 7.0625 3.375 9 3 (list 2.96875 0.3000 3.79375) nil nil nil nil)\n`;
        lisp += `     )\n`;
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 25.0625 y1)\n`;
      }
      lisp += `     (setq h1 (GetTableHeightOrFallback layoutName 25.0625 y1 3.375))\n`;
      lisp += `     \n`;
      lisp += `     ;; Format LOCATION INFORMATION table (2 columns: Label, Details) with hidden inside gridlines\n`;
      lisp += `     (setq infoTable (GetTableAtCoordinate layoutName 25.0625 y1))\n`;
      lisp += `     (if infoTable\n`;
      lisp += `       (progn\n`;
      lisp += `         ;; Title + 8 rows (Site Coordinates..Utility). A table drawn before the EV charger rows\n`;
      lisp += `         ;; were dropped still has 12 rows — delete the extras so it matches.\n`;
      lisp += `         (if (> (vla-get-Rows infoTable) 9) (vl-catch-all-apply 'vla-DeleteRows (list infoTable 9 (- (vla-get-Rows infoTable) 9))))\n`;
      lisp += `         ;; Set row 1 type to Data row\n`;
      lisp += `         (vl-catch-all-apply 'vla-SetRowType (list infoTable 1 4))\n`;
      lisp += `         ;; Title bold (re-set so existing tables update); row 1 is a header row, so force its cells to the regular style\n`;
      lisp += `         (vla-SetText infoTable 0 0 "{\\\\f${FONT_FACE}|b1;LOCATION INFORMATION}")\n`;
      lisp += `         (setq c 0)\n`;
      lisp += `         (while (<= c 2)\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetCellTextStyle (list infoTable 1 c "${FONT_STYLE}"))\n`;
      lisp += `           (setq c (1+ c))\n`;
      lisp += `         )\n`;
      lisp += `         \n`;
      lisp += `         (vla-SetText infoTable 1 0 "SITE COORDINATES")\n`;
      lisp += `         (vla-SetText infoTable 1 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 1 2 "${siteCoord}")\n`;
      lisp += `         (vla-SetText infoTable 2 0 "ADDRESS")\n`;
      lisp += `         (vla-SetText infoTable 2 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 2 2 "${addr}")\n`;
      lisp += `         (vla-SetText infoTable 3 0 "CITY")\n`;
      lisp += `         (vla-SetText infoTable 3 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 3 2 "${city}")\n`;
      lisp += `         (vla-SetText infoTable 4 0 "STATE")\n`;
      lisp += `         (vla-SetText infoTable 4 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 4 2 "${state}")\n`;
      lisp += `         (vla-SetText infoTable 5 0 "ZIP")\n`;
      lisp += `         (vla-SetText infoTable 5 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 5 2 "${zip}")\n`;
      lisp += `         (vla-SetText infoTable 6 0 "COUNTY")\n`;
      lisp += `         (vla-SetText infoTable 6 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 6 2 "${county}")\n`;
      lisp += `         (vla-SetText infoTable 7 0 "PERMITTING AUTHORITY")\n`;
      lisp += `         (vla-SetText infoTable 7 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 7 2 "${auth}")\n`;
      lisp += `         (vla-SetText infoTable 8 0 "UTILITY")\n`;
      lisp += `         (vla-SetText infoTable 8 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 8 2 "${util}")\n`;
      lisp += `         \n`;
      lisp += `         ;; Hide every gridline on rows 1-8, then restore only the outer perimeter.\n`;
      lisp += `         ;; SetCellGridVisibility takes an AcCellEdgeMask (1=top 2=right 4=bottom 8=left);\n`;
      lisp += `         ;; SetGridVisibility2 (fallback) takes an AcGridLineType mask (1=top 4=bottom 8=left 32=right, 63=all).\n`;
      lisp += `         ;; Table-level first (gridLineTypes rowTypes vis): hide inside H+V (18) on header+data rows (5),\n`;
      lisp += `         ;; plus header-bottom (4 on 4) and data-top (1 on 1) — the row 1/row 2 boundary.\n`;
      lisp += `         (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable 18 5 :vlax-false))\n`;
      lisp += `         (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable 4 4 :vlax-false))\n`;
      lisp += `         (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable 1 1 :vlax-false))\n`;
      lisp += `         (defun _infoEdge (r c cellMask gridMask vis)\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetCellGridVisibility (list infoTable r c cellMask vis))\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetGridVisibility2 (list infoTable r c gridMask vis))\n`;
      lisp += `         )\n`;
      lisp += `         (setq r 1)\n`;
      lisp += `         (while (<= r 8)\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetCellAlignment (list infoTable r 0 4))\n`;
      lisp += `           (setq c 0)\n`;
      lisp += `           (while (<= c 2)\n`;
      lisp += `             (_infoEdge r c 15 63 :vlax-false)\n`;
      lisp += `             (setq c (1+ c))\n`;
      lisp += `           )\n`;
      lisp += `           (setq r (1+ r))\n`;
      lisp += `         )\n`;
      lisp += `         (setq c 0)\n`;
      lisp += `         (while (<= c 2)\n`;
      lisp += `           (_infoEdge 1 c 1 1 :vlax-true)\n`;
      lisp += `           (_infoEdge 8 c 4 4 :vlax-true)\n`;
      lisp += `           (setq c (1+ c))\n`;
      lisp += `         )\n`;
      lisp += `         (setq r 1)\n`;
      lisp += `         (while (<= r 8)\n`;
      lisp += `           (_infoEdge r 0 8 8 :vlax-true)\n`;
      lisp += `           (_infoEdge r 2 2 32 :vlax-true)\n`;
      lisp += `           (setq r (1+ r))\n`;
      lisp += `         )\n`;
      lisp += `         (vl-catch-all-apply 'vla-RecomputeTable (list infoTable))\n`;
      lisp += `         (vl-catch-all-apply 'vla-Update (list infoTable))\n`;
      lisp += `       )\n`;
      lisp += `     )\n`;
      lisp += `     \n`;
      lisp += `     (setq y2 (- y1 h1))\n`;
      if (isBlockVisible("APPLICABLE CODES AND COMPLIANCE")) {
        // Sourced from src/config/applicableCodes.json — codeLabels pair positionally with the
        // year fields on ProjectInfo; adaLine is appended for both NEC and CEC when required.
        const isCecCode = info.codeStandard === "CEC";
        const codeYears = isCecCode
          ? [info.cecYear || 2025, info.cbcYear || 2025, info.cfcYear || 2025]
          : [info.necYear || 2023, info.ibcYear || 2021, info.ifcYear || 2021];
        const codeLabels = (isCecCode ? applicableCodesConfig.cec : applicableCodesConfig.nec).codeLabels;
        const codeLines = codeLabels.map((label, i) => `${codeYears[i]} ${label}`);
        if (info.adaRequired === "Yes") {
          codeLines.push(applicableCodesConfig.adaLine);
        }
        const { before: codeNotesBefore, after: codeNotesAfter } = splitCodeNotes(info.additionalCodeNotes);
        const codesText = [
          ...codeNotesBefore,
          ...codeLines,
          ...codeNotesAfter,
        ].join("\n").toUpperCase().replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\\\P");
        // Plain rectangle + left-aligned MTEXT (not a table) — remove any table left by older versions.
        lisp += `     (setq infoTable (GetTableAtCoordinate layoutName 25.0625 y2))\n`;
        lisp += `     (if infoTable (vl-catch-all-apply 'vla-delete (list infoTable)))\n`;
        const codesBody = applicableCodesConfig.bodyText;
        lisp += `     (InsertSimpleTitledBoxAt layoutName 25.0625 y2 7.0625 5.3750 "APPLICABLE CODES AND COMPLIANCE" "{\\\\f${FONT_FACE}|b0|i0|c0|p34;${codesText}}" nil)\n`;
        lisp += `     (StyleMText *LastTitledBoxBody* ${codesBody.textHeight.toFixed(4)} ${codesBody.lineSpacingFactor.toFixed(2)})\n`;
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 25.0625 y2)\n`;
      }
      lisp += `     (setq h2 5.3750)\n`;
      lisp += `     \n`;
      lisp += `     (setq y3 (- y2 h2))\n`;
      // PROJECT SCOPE OF WORK rows: projectScope.json fields (minus projectScopeHidden) as
      // LABEL | VALUE, no header row. Rebuilt every run so the row count follows the fields.
      const scopeHidden = new Set(info.projectScopeHidden || []);
      const scopeRows = projectScopeConfig.fields
        .filter(fd => !scopeHidden.has(fd.field))
        // omitWhenBlank fields (e.g. Wheelstop Qty) drop their whole row when not filled in.
        .filter(fd => !("omitWhenBlank" in fd && fd.omitWhenBlank) || String((info as unknown as Record<string, unknown>)[fd.field] ?? "").trim() !== "")
        .map(fd => {
          const raw = String((info as unknown as Record<string, unknown>)[fd.field] ?? "").trim().toUpperCase();
          return [fd.label, raw ? withUnit(raw, "suffix" in fd && fd.suffix ? fd.suffix : "") : "-"];
        });
      if (isBlockVisible("PROJECT SCOPE OF WORK") && scopeRows.length > 0) {
        const scopeTitle = `{\\\\f${FONT_FACE}|b1;${projectScopeConfig.title}}`;
        lisp += `     (setq scopeTable (GetTableAtCoordinate layoutName 25.0625 y3))\n`;
        lisp += `     (if scopeTable (vl-catch-all-apply 'vla-delete (list scopeTable)))\n`;
        lisp += `     (InsertCustomTableAt layoutName "${scopeTitle}" 25.0625 y3 7.0625 ${(0.4375 + scopeRows.length * 0.35).toFixed(4)} ${1 + scopeRows.length} 2 (list 2.96875 4.09375) ${lispStringList(scopeRows[0])} ${scopeRows.length > 1 ? lispRowsList(scopeRows.slice(1)) : "nil"} nil nil)\n`;
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 25.0625 y3)\n`;
      }
      lisp += `     (setq h3 (GetTableHeightOrFallback layoutName 25.0625 y3 5.6250))\n`;
      lisp += `     \n`;
      lisp += `     ;; Populate PROJECT SCOPE OF WORK table dynamic rows\n`;
      lisp += `     (setq scopeTable (GetTableAtCoordinate layoutName 25.0625 y3))\n`;
      lisp += `     (if scopeTable\n`;
      lisp += `       (progn\n`;
      // Row 1 is InsertCustomTableAt's header slot (bold by default) — it's the first data row
      // here, so it gets the regular style like the rest; every label/value cell left aligned.
      lisp += `         (setq r 1)\n`;
      lisp += `         (while (<= r ${scopeRows.length})\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetCellTextStyle (list scopeTable r 0 "${FONT_STYLE}"))\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetCellTextStyle (list scopeTable r 1 "${FONT_STYLE}"))\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable r 0 4))\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable r 1 4))\n`;
      lisp += `           (setq r (1+ r))\n`;
      lisp += `         )\n`;

      lisp += `         ;; Enable table breaks for PROJECT SCOPE OF WORK table\n`;
      lisp += `         (vl-catch-all-apply 'vla-put-EnableBreak (list scopeTable :vlax-true))\n`;
      lisp += `         (vl-catch-all-apply 'vla-put-TableBreakHeight (list scopeTable 10.0625))\n`;
      lisp += `         (vl-catch-all-apply 'vla-put-TableBreakFlowDirection (list scopeTable 2)) ; 2 = Left\n`;
      lisp += `         (vl-catch-all-apply 'vla-put-BreakSpacing (list scopeTable 1.0))\n`;
      lisp += `         (vl-catch-all-apply 'vla-put-RepeatTopLabels (list scopeTable :vlax-false))\n`;
      lisp += `         (vl-catch-all-apply 'vla-put-RepeatBottomLabels (list scopeTable :vlax-false))\n`;
      lisp += `         (vl-catch-all-apply 'vla-RecomputeTableBlock (list scopeTable :vlax-true))\n`;
      lisp += `         (vl-catch-all-apply 'vla-RecomputeTable (list scopeTable))\n`;
      lisp += `         (vl-catch-all-apply 'vla-Update (list scopeTable))\n`;
      lisp += `       )\n`;
      lisp += `     )\n`;
      lisp += `     \n`;
      lisp += `     (setq y4 (- y3 h3))\n`;
      if (isBlockVisible("VICINITY MAP")) {
        // Lands exactly flush with the sheet border (zero gap) — skipBottomEdge=T since a plain
        // box can't selectively hide just its bottom edge the way a Table's grid lines can, so
        // that segment is simply never drawn; the sheet border's own line is the only line there.
        lisp += `     (InsertSimpleTitledBoxAt layoutName 25.0625 y4 7.0625 (- y4 0.3750) "${labelsConfig.vicinityMapTitle}" nil T)\n`;
        const vicinityMapImg = l.blocks?.find(b => b.name.toUpperCase() === "VICINITY MAP" && b.imageData);
        if (vicinityMapImg) {
          // Fitted/centered between the title band (y4 - 0.4375) and the sheet border (0.375) — its
          // center stays under the MLeader's arrow point below. Never faded (Fade forced to 0 so a
          // previously faded image is reset).
          const fileName = imageAssetFileName(l.name, vicinityMapImg.name);
          lisp += `     (InsertRasterImage layoutName "@@IMAGE_DIR@@/${fileName}" 25.0625 0.3750 7.0625)\n`;
          lisp += `     (FillLayoutImagesByFile layoutName "${fileName}" 25.0625 0.3750 7.0625 (- y4 0.8125))\n`;
          lisp += `     (SetLayoutImagesFadeByFile layoutName "${fileName}" ${effectiveImageFade(vicinityMapImg)})\n`;
          lisp += imageMarkupsLisp(fileName, vicinityMapImg);
        }
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 25.0625 y4)\n`;
      }
      lisp += `     ;; -----------------------------------------------------------------------------------\n`;
      lisp += `     ;; MLeader: EVCS Location label in Vicinity Map detail area\n`;
      {
        const vicinityMapBlock = l.blocks?.find(b => b.name.toUpperCase().includes("VICINITY MAP"));
        const leaderText = mapLeaderText(vicinityMapBlock);
        if (vicinityMapBlock?.imageData) {
          // Arrow on the Aerial View Pin (image center when unpinned), mapped onto the placed image.
          lisp += imageLeaderLisp(imageAssetFileName(l.name, vicinityMapBlock.name), vicinityMapBlock, leaderText);
        } else {
          // No image: arrow on the center of the box's image area, which moves with y4; the text
          // lands up and to the right of it.
          lisp += `     (setq y_vicCenter (/ (+ 0.3750 (- y4 0.4375)) 2.0))\n`;
          lisp += `     (InsertMLeaderAt layoutName 28.5938 y_vicCenter 29.2313 (+ y_vicCenter 0.5875) "${leaderText}")\n`;
        }
      }
      lisp += `    )\n`;
    } else {
      const isSS = l.name === "SS" || /^SS(-?\d+)?$/.test(l.name);
      if (isSS) {
        lisp += `    ((or (= name "${l.name.toUpperCase()}") (= name "SS-01") (= name "SS"))\n`;
      } else {
        lisp += `    ((= name "${l.name.toUpperCase()}")\n`;
      }

      const blockIndexMap: Record<string, number> = {};
      // Voltage Drop Title/Table are moved to the END of processing order (their relative order
      // to each other kept as-is, Title before Table) regardless of where they sit in the
      // sheet's own stored blocks[] array (some default templates register the title before the
      // Load Schedule table(s) it's meant to visually follow) — the LISP each block emits below
      // runs in this exact order, and Voltage Drop's own position needs to read *CascadeY*
      // AFTER a Load Schedule table has had the chance to set it (see InsertLoadScheduleTable).
      const rawBlocksList = l.blocks || [];
      const blocksList = [
        ...rawBlocksList.filter(b => !b.name.toUpperCase().includes("VOLTAGE DROP")),
        ...rawBlocksList.filter(b => b.name.toUpperCase().includes("VOLTAGE DROP"))
      ];
      lisp += `     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 ${logoImagePathExpr} ${logoXExpr} ${logoYExpr} ${logoWidthExpr} ${topInfoTitleExpr} ${topInfoHeaderExpr} ${topInfoRowsDataExpr} ${topInfoMergeRangesExpr} ${topInfoRowHeightsExpr} ${topInfoRowAlignsExpr} ${bottomInfoTitleExpr} ${bottomInfoHeaderExpr} ${buildBottomInfoRowsDataExpr(l)} ${bottomInfoMergeRangesExpr} ${bottomInfoRowHeightsExpr} ${bottomInfoRowAlignsExpr} ${companyLogoImagePathExpr} ${companyLogoXExpr} ${companyLogoYExpr} ${companyLogoWidthExpr} ${companyLogoHeightExpr})\n`;
      lisp += projectBlockCall;

      // Fixed per-sheet lines (coordinates.json sheetLines), e.g. E-01's vertical divider.
      const sheetLines = (coordinatesConfig.sheetLines as Record<string, { x1: number; y1: number; x2: number; y2: number }[]>)[l.name] || [];
      sheetLines.forEach(ln => {
        lisp += `     (DrawLineOnLayoutIfMissing layoutName ${ln.x1.toFixed(4)} ${ln.y1.toFixed(4)} ${ln.x2.toFixed(4)} ${ln.y2.toFixed(4)})\n`;
      });

      // A-01: site plan rectangle (coordinates.json sitePlanMap), with the Map View "Site Plan"
      // image fitted inside it plus its markups and MLeader — same pipeline as G-01's Location Map.
      if (l.name === "A-01") {
        const sp = coordinatesConfig.sitePlanMap;
        const bottom = sp.y - sp.h;
        lisp += `     (DrawRectIfMissing layoutName ${sp.x.toFixed(4)} ${bottom.toFixed(4)} ${(sp.x + sp.w).toFixed(4)} ${sp.y.toFixed(4)})\n`;
        const sitePlanImg = l.blocks?.find(b => b.name.toUpperCase() === SITE_PLAN_MAP_BLOCK && b.imageData);
        if (sitePlanImg && sitePlanImg.visible !== false) {
          const fileName = imageAssetFileName(l.name, sitePlanImg.name);
          lisp += `     (InsertRasterImage layoutName "@@IMAGE_DIR@@/${fileName}" ${sp.x.toFixed(4)} ${bottom.toFixed(4)} ${sp.w.toFixed(4)})\n`;
          lisp += `     (FillLayoutImagesByFile layoutName "${fileName}" ${sp.x.toFixed(4)} ${bottom.toFixed(4)} ${sp.w.toFixed(4)} ${sp.h.toFixed(4)})\n`;
          lisp += `     (SetLayoutImagesFadeByFile layoutName "${fileName}" ${effectiveImageFade(sitePlanImg)})\n`;
          lisp += imageMarkupsLisp(fileName, sitePlanImg);
          lisp += `     ;; MLeader: label on the Site Plan's Pin\n`;
          lisp += imageLeaderLisp(fileName, sitePlanImg, mapLeaderText(sitePlanImg));
        }
        const sitePlanScale = sitePlanScaleOf(l);
        if (sitePlanScale) {
          const sl = coordinatesConfig.sitePlanScaleLabel;
          const st = fontConfig.sheetTitle;
          const scaleText = `${labelsConfig.sitePlanScalePrefix}${sitePlanScale}`.toUpperCase().replace(/\\/g, "\\\\").replace(/"/g, '\\"');
          lisp += `     (AddTextToLayout layoutName "{\\\\f${st.fontFace}|b${sl.bold ? 1 : 0}|i0|c0|p34;${scaleText}}" ${sl.x.toFixed(4)} ${sl.y.toFixed(4)} ${st.textHeight} 9.5)\n`;
          lisp += `     (EnsureTextStyleNotes)\n`;
          lisp += `     (if *LastAddedText* (vl-catch-all-apply 'vla-put-stylename (list *LastAddedText* "${st.textStyle}")))\n`;
          lisp += `     (if *LastAddedText* (vl-catch-all-apply 'vla-put-width (list *LastAddedText* ${Number(sl.boxWidth).toFixed(4)})))\n`;
          if (sl.backgroundMask) lisp += `     (if *LastAddedText* (vl-catch-all-apply 'vla-put-BackgroundFill (list *LastAddedText* :vlax-true)))\n`;
        }
      }

      // Cascading layout: a sheet's Load Schedule table(s) stack — table i sits the same 1.375"
      // below table i-1's divider line that the line itself sits below table i-1's real
      // (height-dependent) bottom edge, exactly the gap the Load->Voltage Drop cascade already
      // used, just chained across every Load Schedule table the sheet has (loadSchedulePanels
      // can now hold more than one, e.g. two Load Schedules on one sheet if space allows). Only
      // the FIRST table keeps its own configured/overridable position (BLOCK_COORDINATE_MAPS);
      // every later one is fully derived. If the sheet also has a Voltage Drop title/table block
      // (currently just E-03.2), that cascades the SAME way below the LAST Load Schedule table's
      // own divider line — this isn't gated to a specific sheet name; it simply has no effect on
      // a sheet (like E-03.1) that has no such block. Computed here (ahead of the block loop
      // below) since all of these are registered before the Load Schedule table(s) in the blocks
      // array. Shared with LoadSchedulePreview.tsx via computeLoadScheduleCascadeLayout above, so
      // the web preview and this real LISP output can never disagree about where a table lands.
      const sheetLoadPanels = getLoadSchedulePanels(l);
      const cascadeLayout = computeLoadScheduleCascadeLayout(l, layouts);
      const loadTableYs: number[] = cascadeLayout?.loadTableYs || [];
      // loadLabelYs[0] is only ever set when this sheet's own first panel is a numbering
      // CONTINUATION of panels already counted on earlier sheets (see loadPanelGlobalOffset) —
      // a project's true first-ever panel relies on the sheet's "LOAD CALCULATIONS" heading
      // instead, same as every 2nd/3rd/... panel WITHIN a sheet always has.
      const loadLabelYs: (number | undefined)[] = cascadeLayout?.loadLabelYs || [];
      const loadPanelGlobalOffsetForSheet = loadPanelGlobalOffset(l, layouts);
      const dynamicVoltageDropTitleY: number | null = cascadeLayout?.dynamicVoltageDropTitleY ?? null;
      const dynamicVoltageDropTableY: number | null = cascadeLayout?.dynamicVoltageDropTableY ?? null;
      // Set when the "VOLTAGE DROP TITLE" block is processed below (always before the table one —
      // see blocksList's own reordering above) so the table's X can follow it when cascading.
      let voltageDropTitleResolvedX: number | null = null;
      // Set when "Sheet Title (MText)" is processed below (always before the Load Schedule
      // table(s) — DEFAULT_LAYOUTS_CONFIG_BASE/rebuildBlocksForPanels both register it first) so
      // the FIRST Load Schedule table's Y can fall back to a gap below it, matching
      // computeLoadScheduleCascadeLayout's own TITLE_TO_FIRST_TABLE_GAP fallback, whenever this
      // sheet has no coordinate-map override of its own for that table.
      let sheetTitleResolvedY: number | null = null;
      const TITLE_TO_FIRST_TABLE_GAP = 1.375;
      let g02StackEmitted = false; // G-02 stacked column is emitted once, at its first block
      const g02DrawnSectionIds = new Set<string>(); // two blocks matching one section draw it once
      let g02TablesEmitted = false; // G-02 table stack is emitted once, at its first table block

      // G-02 table stack (coordinates.json g02TableStack): abbreviations / legend / conductor key,
      // drawn in configured order, each placed a fixed gap below the previous table's real bottom
      // edge (*G02TableY*, advanced by StackAfterLastTable). The first starts on g02TopY.
      const g02TableSectionIds: string[] = coordinatesConfig.g02TableStack.order;
      const emitG02TableStack = (): string => {
        const cfg = coordinatesConfig.g02TableStack;
        const escT = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        const titleOf = (n: string) => n.replace(/\s*\((MText|Table)\)/i, "").trim().toUpperCase();
        const isCec = info.codeStandard === "CEC";
        const sections = (l.generalNotesColumns || DEFAULT_G02_COLUMNS).flatMap(c => c.sections);
        const sheetCoords = (coordinatesConfig.sheets as Record<string, Array<{ name: string; x: number }>>)["G-02"] || [];
        const boldTitle = (t: string) => `{\\\\f${FONT_FACE}|b1|i0|c0|p34;\\\\L${escT(t)}\\\\l}`;
        let out = "";
        let first = true;
        for (const id of cfg.order) {
          const sec = sections.find(s => s.id === id);
          if (!sec) continue;
          const blk = blocksList.find(bb => titleOf(bb.name) === sec.title.toUpperCase());
          if (!blk || blk.visible === false) continue;
          const x = (sheetCoords.find(e => e.name === blk.name)?.x ?? blk.x).toFixed(4);
          let call = "";
          let firstY = coordinatesConfig.g02TopY;
          if (id === ABBREV_SECTION_ID) {
            const at = generalNotesConfig.abbreviationTable;
            const text = abbreviationsForStandard((isCec ? sec.textContentCec : sec.textContentNec) || "", isCec);
            const rows = text.split("\n").filter(ln => ln.trim() !== "").map(ln => {
              const i = ln.indexOf("\t");
              return i === -1 ? [ln, ""] : [ln.slice(0, i), ln.slice(i + 1)];
            });
            // Title text is middle-aligned in its row: raise by half the spare row height so
            // the text top (not the table edge) sits on g02TopY.
            firstY = coordinatesConfig.g02TopY + (at.titleRowHeight - at.textHeight) / 2;
            call = `(InsertBorderlessListTableAt layoutName ${x} YPOS "${boldTitle(at.title)}" "${escT(at.title)}" ${at.fitColumns ? "nil" : `(list ${at.colWidths.map(w => w.toFixed(4)).join(" ")})`} ${at.titleRowHeight.toFixed(4)} ${at.rowHeight.toFixed(4)} ${at.textHeight.toFixed(4)} ${at.cellMarginV.toFixed(4)} ${at.cellMarginH.toFixed(4)}\n       (list\n${rows.map(([a, m]) => `         (list "${escT(a.trim())}" "${escT(m.trim().toUpperCase())}")\n`).join("")}       ))`;
          } else if (id === LEGEND_SECTION_ID) {
            const lg = legendConfig;
            const hidden = legendHiddenBlocks(layouts, info);
            const cols = lg.columns.map(col => col.filter(it => !hidden.has(it.block))).filter(col => col.length > 0);
            if (cols.length === 0) continue;
            const nRows = 1 + Math.max(...cols.map(c => c.length));
            // tableHeight (when set) wins over rowHeight: every row gets an equal share.
            const rowH = lg.tableHeight != null ? lg.tableHeight / nRows : lg.rowHeight;
            call = `(InsertLegendTableAt layoutName ${x} YPOS "${boldTitle(lg.title)}" "${escT(lg.title)}" ${lg.textHeight.toFixed(4)} ${rowH.toFixed(4)} ${lg.symbolColumnWidth.toFixed(4)} ${lg.columnGap.toFixed(4)} ${lg.cellMarginV.toFixed(4)} ${lg.cellMarginH.toFixed(4)} ${lg.tableWidth != null ? lg.tableWidth.toFixed(4) : "nil"}\n       (list\n${cols.map(col => `         (list ${col.map(it => {
              // Drawn linework (legendSymbols.json) wins over an uploaded image, which wins over the block.
              const drawn = legendSymbolLisp(it.block);
              const image = drawn === "nil" && info.legendImages?.[it.block] ? `"@@IMAGE_DIR@@/${legendImageFileName(it.block)}"` : "nil";
              return `(list "${escT(it.block)}" "${escT(it.label.toUpperCase())}" ${image} ${drawn})`;
            }).join(" ")})\n`).join("")}       ))`;
          } else if (id === CONDUCTOR_KEY_SECTION_ID) {
            const ck = { ...conductorKeyConfig, ...(info.conductorKey || DEFAULT_CONDUCTOR_KEY) };
            // tableHeight (when set): the note row keeps noteRowHeight, title + every other row
            // share the rest equally.
            const otherRows = 1 + ck.sections.reduce((n, ks) => n + 1 + ks.rows.length, 0);
            const rowH = ck.tableHeight != null ? (ck.tableHeight - ck.noteRowHeight) / otherRows : ck.rowHeight;
            const titleH = ck.tableHeight != null ? rowH : ck.titleRowHeight;
            const rowEntries: string[] = [];
            ck.sections.forEach(ks => {
              rowEntries.push(`(list "S" "${escT(ks.heading)}" "" ${rowH.toFixed(4)})`);
              ks.rows.forEach(([label, color]) => rowEntries.push(`(list "D" "${escT(label)}" "${escT(color)}" ${rowH.toFixed(4)})`));
            });
            rowEntries.push(`(list "N" "{\\\\f${FONT_FACE}|b1|i0|c0|p34;${escT(ck.note.label)}} ${escT(ck.note.text)}" "" ${ck.noteRowHeight.toFixed(4)})`);
            call = `(InsertKeyTableAt layoutName ${x} YPOS nil "${escT(ck.title)}" ${ck.fitColumns ? "nil" : `(list ${ck.colWidths.map(w => w.toFixed(4)).join(" ")})`} ${titleH.toFixed(4)} ${ck.textHeight.toFixed(4)} ${ck.cellMarginV.toFixed(4)} ${ck.cellMarginH.toFixed(4)} ${ck.tableWidth != null ? ck.tableWidth.toFixed(4) : "nil"}\n       (list\n         ${rowEntries.join("\n         ")}\n       ))`;
          } else {
            continue;
          }
          out += `     ${call.replace("YPOS", first ? firstY.toFixed(4) : "*G02TableY*")}\n`;
          out += `     (StackAfterLastTable ${cfg.gap.toFixed(4)})\n`;
          first = false;
        }
        return out;
      };

      blocksList.forEach(b => {
        if (b.name.toUpperCase() === SITE_PLAN_MAP_BLOCK) return; // drawn with A-01's frame above
        if (b.visible === false) {
          lisp += `     (EraseElementAtCoordinate layoutName ${b.x.toFixed(4)} ${b.y.toFixed(4)})\n`;
          return;
        }

        const bName = b.name;
        if (blockIndexMap[bName] === undefined) {
          blockIndexMap[bName] = 0;
        }
        const occurrenceIndex = blockIndexMap[bName];
        blockIndexMap[bName]++;

        let resolvedX = b.x;
        let resolvedY = b.y;
        let resolvedScale = b.scale;
        let hadCoordinateOverride = false;

        const mapKey = BLOCK_COORDINATE_MAPS[l.name] ? l.name : (isSS ? "SS" : "");
        const mappedBlocks = mapKey ? BLOCK_COORDINATE_MAPS[mapKey] : null;
        if (mappedBlocks) {
          // Exact (case-insensitive) match first — preserves existing occurrence-index behavior
          // for legitimately-repeated names ("Ref point", "pick point", ...). Falls back to a
          // normalized match (strips "(MText)"/"(Table)" suffixes, trailing numbers, whitespace)
          // so a coordinate override can't silently no-op just because the block's stored name
          // drifted slightly from BLOCK_COORDINATE_MAPS_BASE's literal string.
          let matches = mappedBlocks.filter(m => m.name.toLowerCase() === bName.toLowerCase());
          if (matches.length === 0) {
            const normalizedBName = normalizeEntityName(bName);
            matches = mappedBlocks.filter(m => normalizeEntityName(m.name) === normalizedBName);
          }
          if (matches[occurrenceIndex]) {
            resolvedX = matches[occurrenceIndex].x;
            resolvedY = matches[occurrenceIndex].y;
            resolvedScale = matches[occurrenceIndex].scale;
            hadCoordinateOverride = true;
          } else if (bName.toUpperCase().includes("OCPD")) {
            // Diagnostic for the recurring "coordinate override doesn't take effect" report —
            // logs exactly why the fallback (this block's own stored x/y) was used instead.
            lisp += `     (LogMsg "\\n[COORD] NOTE: '${bName.replace(/"/g, '\\"')}' on ${l.name} has no coordinates.json match (occurrence ${occurrenceIndex} of ${matches.length} found) — using its own stored position (${b.x.toFixed(4)}, ${b.y.toFixed(4)}) instead.")\n`;
          }
        }
        if (bName.toUpperCase().includes("SHEET TITLE")) {
          sheetTitleResolvedY = resolvedY;
        }
        // resolvedYExpr is the LISP text actually emitted for this block's Y argument — almost
        // always just resolvedY as a literal number, EXCEPT Voltage Drop Title/Table below,
        // which reference the *CascadeY* global instead so they chain off a Load Schedule
        // table's REAL measured position (see InsertLoadScheduleTable) rather than this
        // sheet-level estimate (dynamicVoltageDropTitleY/TableY), which stays only as the
        // fallback for a sheet with no Load Schedule to cascade from at all.
        let resolvedYExpr: string = resolvedY.toFixed(4);
        if (bName.toUpperCase().includes("VOLTAGE DROP TITLE")) {
          if (sheetLoadPanels.length > 0) {
            // 1" below the Load Schedule cascade's divider line — *CascadeY* already IS that
            // Y (see InsertLoadScheduleTable's own trailing setq), no further math needed here.
            resolvedYExpr = "*CascadeY*";
          } else if (dynamicVoltageDropTitleY !== null) {
            resolvedY = dynamicVoltageDropTitleY;
            resolvedYExpr = resolvedY.toFixed(4);
          }
          voltageDropTitleResolvedX = resolvedX;
        }
        if (bName.toUpperCase().includes("VOLTAGE DROP") && b.isCustomTable) {
          if (sheetLoadPanels.length > 0) {
            // 1" below the Voltage Drop Title placed just above (in this reordered blocksList —
            // see its own comment) — that title's own emission decremented *CascadeY* by 1"
            // right after using it, so it's already sitting at this table's correct Y. X follows
            // the Title's own resolvedX too (captured just above, Title is always processed
            // first) instead of staying at this block's own stored X — that stored X is a leftover
            // from the table's older "beside the Load Schedule table" layout (e.g. x=14.5), which
            // strands the table far right of the Title/Load Schedule column once it cascades
            // BELOW them instead, on a sheet with no per-sheet BLOCK_COORDINATE_MAPS override to
            // paper over it (coordinates.json's E-03.2 entry, for one, is empty).
            resolvedYExpr = "*CascadeY*";
            if (voltageDropTitleResolvedX !== null) resolvedX = voltageDropTitleResolvedX;
          } else if (dynamicVoltageDropTableY !== null) {
            resolvedY = dynamicVoltageDropTableY;
            resolvedYExpr = resolvedY.toFixed(4);
          }
        }
        // Which panel (if any) in this sheet's stack a Load Schedule block belongs to — index 0
        // keeps whatever resolvedY the coordinate map/stored position already gave it above;
        // every later one is fully cascade-derived (see loadTableYs above). Must be an EXACT
        // (case-insensitive) match, not normalizeEntityName — that helper strips trailing digits
        // (for coordinate-override drift matching), which would collapse "...SCHEDULE 2 (Table)"
        // and "...SCHEDULE 3 (Table)" onto the same string as index 0's "...SCHEDULE (Table)" and
        // make every panel on the sheet resolve to index 0 (wrong position AND wrong data, since
        // both loadTableYs and buildLoadScheduleTableGrid below are keyed off this index).
        const loadPanelIndex = sheetLoadPanels.findIndex((_, i) => loadScheduleBlockName(i).toUpperCase() === bName.toUpperCase());
        if (loadPanelIndex > 0 && loadTableYs[loadPanelIndex] !== undefined) {
          resolvedY = loadTableYs[loadPanelIndex];
        } else if (loadPanelIndex === 0 && !hadCoordinateOverride && loadTableYs[0] !== undefined) {
          // No per-sheet coordinate-map override for this table (e.g. E-03.2, which has none —
          // BLOCK_COORDINATE_MAPS_BASE only covers E-03.1) — reuse computeLoadScheduleCascadeLayout's
          // OWN resolved Y for table 0 (already accounts for the Sheet Title fallback gap AND
          // whether a "LOAD CALCULATION-0N" continuation label needs room above the table) instead
          // of re-deriving it independently here, where the two could silently drift apart.
          resolvedY = loadTableYs[0];
        } else if (loadPanelIndex === 0 && !hadCoordinateOverride && sheetTitleResolvedY !== null) {
          // cascadeLayout came back null (e.g. no "Sheet Title" block found by IT either) — last
          // resort, same base formula, just without the continuation-label adjustment above.
          resolvedY = sheetTitleResolvedY - TITLE_TO_FIRST_TABLE_GAP;
        }

        if (b.isCustomTable && b.customTableProps && loadPanelIndex >= 0) {
          // Mirrored double-column panel schedule (real merged cells) — same numbers as the web
          // Load Schedule tab, since both read off buildPanelScheduleGrid/computePanelTotals.
          const allPanelsForGrid = getAllLoadSchedulePanels(layouts);
          const grid = buildLoadScheduleTableGrid(sheetLoadPanels[loadPanelIndex], allPanelsForGrid);
          // Total table width fixed at 2'-5 11/16" (29.6875") regardless of circuit count —
          // InsertLoadScheduleTable derives its own per-column width as (width / numCols).
          const gridTableWidth = 29.6875;
          const gridTableHeight = 0.4375 + (grid.numRows - 1) * 0.3;
          // A 2nd/3rd/... Load Schedule table WITHIN this sheet gets its own "LOAD CALCULATION-0N"
          // label directly above it (1" below the previous table's divider line — see loadLabelYs
          // above), using the GLOBAL index so numbering never resets at a sheet boundary. Table 0
          // never gets one here — loadLabelYs[0] is never set (see computeLoadScheduleCascadeLayout)
          // — its number prints in the sheet's own "Sheet Title" heading text instead whenever it's
          // a numbering continuation (see the "LOAD CALCULATION-0N" heading rename above), so the
          // two can't ever stack redundantly.
          const globalPanelIndex = loadPanelGlobalOffsetForSheet + loadPanelIndex;
          if (globalPanelIndex >= 1 && loadLabelYs[loadPanelIndex] !== undefined) {
            const labelText = `LOAD CALCULATION-${String(globalPanelIndex + 1).padStart(2, "0")}`;
            lisp += `     (AddTextToLayout layoutName "{\\\\fVerdana|b1|i0|c0|p34;${labelText}}" ${resolvedX.toFixed(4)} ${loadLabelYs[loadPanelIndex].toFixed(4)} 0.25 9.5)\n`;
          }
          // The trailing divider line (table bottom -> 1" gap -> line, spanning the sheet
          // border to the Template Block's real left edge) is drawn INSIDE InsertLoadScheduleTable
          // itself, off the table object's own real measured Height — see there for why (a row
          // BricsCAD auto-grows past its SetRowHeight, e.g. a long wrapped NOTE row, used to leave
          // the line stranded wherever this JS-side estimate assumed the table would end instead
          // of where it actually does). When the table already exists, InsertLoadScheduleTable
          // (and its divider) is skipped — DrawLoadScheduleDividerAt covers that case so a sheet
          // whose tables were inserted before the divider line existed still gets one on a re-run.
          // Skipped entirely for the LAST Load Schedule table on a sheet when nothing cascades
          // below it (no further table, no Voltage Drop table) — otherwise it prints as a stray
          // line floating in the empty space above the sheet border, with nothing left to divide.
          const isLastLoadPanelOnSheet = loadPanelIndex === sheetLoadPanels.length - 1;
          const drawDivider = !isLastLoadPanelOnSheet || !!cascadeLayout?.hasVoltageDropOnSheet;
          const drawDividerLisp = drawDivider ? "T" : "nil";
          lisp += `     (if (not (CustomTableAtCoordinateExists layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)}))\n`;
          lisp += `       (InsertLoadScheduleTable layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${gridTableWidth.toFixed(4)} ${gridTableHeight.toFixed(4)} ${grid.numRows} ${grid.numCols} "${grid.bannerText.replace(/"/g, '\\"')}" ${lispStringList(grid.columnHeaders)} ${lispRowsList(grid.dataRows)} ${lispRowsList(grid.summaryRows)} ${lispIntTupleList(grid.mergeRanges)} ${drawDividerLisp})\n`;
          lisp += `       (DrawLoadScheduleDividerAt layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${drawDividerLisp})\n`;
          lisp += `     )\n`;
        } else if (b.isCustomTable && b.customTableProps) {
          const p = b.customTableProps;
          const bNameUpper = bName.toUpperCase();

          // Real row data, when a known table has a live data source — makes the table show
          // actual project data instead of just a title + empty headers.
          let dataRows: string[][] | undefined;
          // CONDUCTOR/NEUTRAL/GROUND merge for an "installed by others" conduit row — real
          // vla-MergeCells spans (topRow bottomRow leftCol rightCol), 0-indexed from this table's
          // own top-left (row 0 = title, row 1 = headers, data starts at row 2). buildConduitTableGrid
          // marks a merged row with '' (not '-') in the NEUTRAL/GROUND cells specifically so this can
          // tell it apart from a row that's genuinely blank there — see its own comment.
          let mergeRanges: number[][] = [];
          if (bNameUpper.includes("CONDUIT") && l.conduitTableData) {
            dataRows = l.conduitTableData;
            mergeRanges = dataRows
              .map((row, i): number[] | null => row[4] === '' && row[5] === '' ? [i + 2, i + 2, 3, 5] : null)
              .filter((r): r is number[] => r !== null);
          } else if (bNameUpper.includes("VOLTAGE DROP") && l.voltageDropRows) {
            const perTagRows = buildVoltageDropTableRows(l.voltageDropRows, l.voltageDropSplitByCharger, l.voltageDropSplitBySubPanel);
            dataRows = perTagRows;
            // MAX/AVERAGE VOLTAGE DROP — same summary the web tab's own Cumulative Path footer
            // shows, printed onto the drawing too (see buildVoltageDropFooterRows). Its label sits
            // in the column right before the value; everything before that is merged into one
            // blank cell rather than a "-"-filled row.
            const footerSummaryRows = buildVoltageDropFooterRows(l.voltageDropRows, l.voltageDropSplitByCharger, l.voltageDropSplitBySubPanel);
            if (footerSummaryRows.length > 0) {
              footerSummaryRows.forEach((_, i) => {
                const tableRow = perTagRows.length + i + 2;
                mergeRanges.push([tableRow, tableRow, 0, p.numCols - 3]);
              });
              dataRows = [...dataRows, ...footerSummaryRows];
            }
            // Optional footer note — one extra row at the bottom, appended only when the user
            // actually typed one (see VoltageDropSchedule.tsx's Footer Note field). Merged into
            // one full-width cell so a long note can wrap across the row instead of being confined
            // to SOURCE's own column width.
            const vdNote = l.voltageDropFooterNote?.trim();
            if (vdNote && dataRows) {
              const noteTableRow = dataRows.length + 2;
              mergeRanges.push([noteTableRow, noteTableRow, 0, p.numCols - 1]);
              // Bold "NOTE:" prefix only (inline MTEXT run), same convention as
              // buildLoadScheduleTableGrid's own bold() helper — the rest of the sentence stays
              // regular.
              dataRows = [...dataRows, [`{\\fVerdana|b1|i0|c0|p34;NOTE:} ${vdNote.toUpperCase()}`, ...Array(p.numCols - 1).fill('')]];
            }
          } else if (p.rowsData) {
            dataRows = p.rowsData;
          }

          // Total table rows = 1 title + 1 header + data rows — grows/shrinks with real data
          // instead of staying pinned to the static default row count.
          const effectiveNumRows = dataRows && dataRows.length > 0 ? 2 + dataRows.length : p.numRows;
          const colWidthsStr = "(list " + p.colWidths.map(w => w.toFixed(4)).join(" ") + ")";
          const headersStr = "(list " + p.headers.map(h => `"${h.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" ") + ")";
          // Cells covered by a mergeRange print their raw value (real text for the anchor cell
          // holding actual content, '' for a genuinely blank one) instead of the usual "-"
          // fallback — they're about to be vla-MergeCells'd into their neighbor anyway, so
          // stamping "-" into them first would just leave a stray dash peeking out if a merge
          // call ever fails on a given BricsCAD build. Every other cell keeps the exact "-"
          // fallback every other table (with no mergeRanges of its own) has always used.
          const mergedCellKeys = new Set<string>();
          mergeRanges.forEach(([topRow, bottomRow, leftCol, rightCol]) => {
            for (let r = topRow; r <= bottomRow; r++) {
              for (let c = leftCol; c <= rightCol; c++) mergedCellKeys.add(`${r}-${c}`);
            }
          });
          const rowsDataStr = dataRows && dataRows.length > 0
            ? "(list " + dataRows.map((row, ri) =>
                "(list " + row.map((cell, ci) => {
                  const text = mergedCellKeys.has(`${ri + 2}-${ci}`) ? cell : (cell || "-");
                  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
                }).join(" ") + ")"
              ).join(" ") + ")"
            : "nil";
          // bName is the block's own REGISTRY name (matches on it above, plus blockIndexMap's
          // occurrence-counting, need the full "… (Table)"/"(MText)" form to stay unambiguous) —
          // but that suffix is just this app's internal disambiguation between block kinds, not
          // part of the schedule's real title, so it's stripped here for the text actually drawn
          // on the sheet. Same regex pdfGenerator.ts already uses for the same reason. The Voltage
          // Drop table's printed title is "AC VOLTAGE DROP CALCULATION" — kept distinct from the
          // block's own registry name (left as "VOLTAGE DROP CALCULATIONS (Table)") so every
          // existing name-based lookup (ensureVoltageDropBlocks, coordinates.json, etc.) keeps
          // matching a project saved before this rename.
          const printedTitle = bNameUpper.includes("VOLTAGE DROP")
            ? "AC VOLTAGE DROP CALCULATION"
            : bName.replace(/\s*\((MText|Table)\)/i, '');
          const titleStr = `{\\\\f${FONT_FACE}|b1;${printedTitle.toUpperCase().replace(/"/g, '\\"')}}`;
          const tableWidth = p.colWidths.reduce((sum, val) => sum + val, 0);
          // Matches what InsertCustomTableAt's own row-height logic actually consumes for
          // numRows > 3 (0.4375 title row + 0.35 for every other row, see its (> numRows 3)
          // branch) — the old 0.5 + numRows*0.35 formula overstated the real height by a
          // constant 0.4125", which nothing currently reads downstream but would silently
          // mis-cascade the moment something is positioned relative to this table.
          const tableHeight = effectiveNumRows > 3
            ? 0.4375 + (effectiveNumRows - 1) * 0.35
            : 0.5 + effectiveNumRows * 0.35;
          const mergeRangesStr = lispIntTupleList(mergeRanges);
          lisp += `     (if (not (CustomTableAtCoordinateExists layoutName ${resolvedX.toFixed(4)} ${resolvedYExpr}))\n`;
          lisp += `       (InsertCustomTableAt layoutName "${titleStr}" ${resolvedX.toFixed(4)} ${resolvedYExpr} ${tableWidth.toFixed(4)} ${tableHeight.toFixed(4)} ${effectiveNumRows} ${p.numCols} ${colWidthsStr} ${headersStr} ${rowsDataStr} nil ${mergeRangesStr})\n`;
          lisp += `     )\n`;
        } else if (bName.toUpperCase() === "SHEET CATALOG") {
          lisp += `     (InsertSheetCatalogTable layoutName)\n`;
        } else if (bName.toUpperCase().includes("WIRE")) {
          const calculationText = l.wireCalculationText || b.textContent || "";
          if (calculationText.trim() !== "") {
            const wrapped = wrapMtextBlock(calculationText, mtextFormatsConfig.wireCalculation);
            const escapedText = wrapped
              .replace(/\\/g, "\\\\")
              .replace(/"/g, '\\"')
              .replace(/\r/g, "")
              .split("\n")
              .map(line => `"${line}"`)
              .join(` "\\n"\n      `);
            lisp += `     (InsertWireCalculation layoutName (list ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} 0.0) (strcat ${escapedText}))\n`;
          }
        } else if (bName.toUpperCase() === "OCPD CALCULATION" || bName.toUpperCase().includes("OCPD")) {
          const calculationText = l.ocpdCalculationText || b.textContent || "";
          if (calculationText.trim() !== "") {
            const wrapped = wrapMtextBlock(calculationText, mtextFormatsConfig.ocpdCalculation);
            const escapedText = wrapped
              .replace(/\\/g, "\\\\")
              .replace(/"/g, '\\"')
              .replace(/\r/g, "")
              .split("\n")
              .map(line => `"${line}"`)
              .join(` "\\n"\n      `);
            lisp += `     (InsertOcpdCalculation layoutName (list ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} 0.0) (strcat ${escapedText}))\n`;
          }
        } else if (l.name === "G-01" && bName.toUpperCase() !== "TITLE BLOCK" && !bName.toUpperCase().includes("NOTE")) {
          const meta = (labelsConfig.g01TableMetadata as Record<string, { width: number; height: number; header: string }>)[bName.toUpperCase()] || labelsConfig.g01TableDefaults;
          // Strip the registry-only "(Table)"/"(MText)" suffix from the printed title — same fix
          // as the generic custom-table title above; the metadata lookup above still needs the
          // full bName to match its config keys, so only the title text itself is cleaned up here.
          const title = `{\\\\f${FONT_FACE}|b0;${bName.replace(/\s*\((MText|Table)\)/i, '').toUpperCase()}}`;
          lisp += `     (if (not (CustomTableAtCoordinateExists layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)}))\n`;
          lisp += `       (InsertCustomTableAt layoutName "${title}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${meta.width.toFixed(4)} ${meta.height.toFixed(4)} 2 1 (list ${meta.width.toFixed(4)}) (list "${meta.header}") nil nil nil)\n`;
          lisp += `     )\n`;
        } else if (l.name === "G-02" && bName.toUpperCase().startsWith("GENERAL CONDUCTOR TABLE")) {
          // Conductor key is part of the G-02 table stack (see emitG02TableStack).
          if (!g02TablesEmitted) { g02TablesEmitted = true; lisp += emitG02TableStack(); }
        } else if (l.name === "G-02") {
          // Plain MTEXT sections, sourced from generalNotesColumns (NEC/CEC dual-version, same
          // as the Tables > General Notes editor) — not the generic MTEXT/NOTE checkbox-list
          // path below, since G-02 sections are continuous paragraphs, not note-point lists.
          const isCecG02 = info.codeStandard === "CEC";
          const columns = l.generalNotesColumns || DEFAULT_G02_COLUMNS;
          const allSections = columns.flatMap(col => col.sections);
          const bTitle = bName.replace(/\s*\((MText|Table)\)/i, "").trim().toUpperCase();
          const section = allSections.find(s => s.title.toUpperCase() === bTitle);
          const isAdaG02 = info.adaRequired === "Yes";
          // MTEXT for one section: optional bold/underlined heading (per-standard heading, or the
          // section title when forceHeading) followed by the active NEC/CEC (+ADA) text.
          const sectionMText = (s: GeneralNotesSection | undefined, fallbackText: string, forceHeading: boolean) => {
            const baseText = isCecG02 ? s?.textContentCec : s?.textContentNec;
            const adaOverride = isCecG02 ? s?.textContentCecAda : s?.textContentNecAda;
            let rawText = s ? ((isAdaG02 && adaOverride) || baseText || "") : fallbackText;
            if (s?.id === ABBREV_SECTION_ID) rawText = abbreviationsForStandard(rawText, isCecG02);
            // One MTEXT paragraph per line: "1." / "2)" lines get a hanging indent (number, tab,
            // wrapped lines aligned under the text), short lines ending in ":" become bold
            // underlined sub-headings, everything else is a plain (optionally justified) paragraph.
            const para = coordinatesConfig.g02StackedColumn.paragraph;
            const escLine = (t: string) => t.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
            // One combined paragraph code per paragraph (indent, left, justification, tab) — the
            // form AutoCAD writes itself; separate \px codes aren't all honored by BricsCAD.
            const q = para.justify ? "qj" : "ql";
            const ind = PARA_INDENT;
            const escapedText = rawText.trim() === "" ? "" : rawText
              .toUpperCase()
              .replace(/\r/g, "")
              .split("\n")
              .map(line => {
                const t = line.trim();
                if (t === "") return "\\\\pxi0,l0,ql;";
                const num = t.match(/^(\d+[.)])\s*(.*)$/);
                if (num) return `\\\\pxi-${ind},l${ind},${q},t${ind};${escLine(num[1])}\t${escLine(num[2])}`;
                if (t.endsWith(":") && t.length <= para.subHeadingMaxLength) return `\\\\pxi0,l0,ql;{\\\\f${FONT_FACE}|b1|i0|c0|p34;\\\\L${escLine(t)}\\\\l}`;
                return `\\\\pxi0,l0,${q};${escLine(t)}`;
              })
              .join("\\\\P");
            const heading = s ? (g02SectionHeading(s, isCecG02) ?? (forceHeading ? s.title : undefined)) : undefined;
            const headingText = heading
              ? `{\\\\f${FONT_FACE}|b1|i0|c0|p34;\\\\L${heading.toUpperCase().replace(/\\/g, "\\\\").replace(/"/g, '\\"')}\\\\l}`
              : "";
            // Body forced to the configured face too, even if the drawing's own text style differs.
            const bodyText = escapedText ? `{\\\\f${FONT_FACE}|b0|i0|c0|p34;${escapedText}}` : "";
            return [headingText, bodyText].filter(Boolean).join("\\\\P");
          };
          const stackCfg = coordinatesConfig.g02StackedColumn;
          const stackSections = columns[stackCfg.columnIndex]?.sections || [];
          // First visible section of each column starts at the shared g02TopY (text top).
          const g02TopY = coordinatesConfig.g02TopY;
          const isColumnTop = !!section && g02ColumnTopSectionIds(columns, blocksList, isAdaG02).has(section.id);
          if (section && g02TableSectionIds.includes(section.id)) {
            // Abbreviations / legend: part of the G-02 table stack (see emitG02TableStack).
            if (!g02TablesEmitted) { g02TablesEmitted = true; lisp += emitG02TableStack(); }
          } else if (section && stackSections.some(s => s.id === section.id)) {
            // Stacked column: every section of this column drawn once, in column order, each
            // starting a fixed gap below the previous one's actual text (*G02StackY*).
            if (!g02StackEmitted) {
              g02StackEmitted = true;
              lisp += `     (setq *G02StackY* ${g02TopY.toFixed(4)})\n`;
              stackSections.forEach(s => {
                if (s.condition === "ada" && !isAdaG02) return;
                const blk = blocksList.find(bb => bb.name.replace(/\s*\((MText|Table)\)/i, "").trim().toUpperCase() === s.title.toUpperCase());
                if (blk && blk.visible === false) return;
                lisp += `     (AddStackedTextToLayout layoutName "${sectionMText(s, "", true)}" ${stackCfg.x.toFixed(4)} ${stackCfg.textHeight.toFixed(4)} ${stackCfg.width.toFixed(4)} ${stackCfg.lineSpacingFactor.toFixed(2)} ${stackCfg.gap.toFixed(4)})\n`;
              });
            }
          } else if (section && section.condition === "ada" && !isAdaG02) {
            lisp += `     (EraseElementAtCoordinate layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)})\n`;
          } else if (section && g02DrawnSectionIds.has(section.id)) {
            lisp += `     (LogMsg "\\n[G-02] '${bName.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}' skipped: its section is already drawn by another block.")\n`;
          } else {
            if (section) g02DrawnSectionIds.add(section.id);
            // Notes added in the web app print their own title as a heading (default sections
            // only do so via titleNec/titleCec).
            const isAddedNote = !!section && !DEFAULT_G02_COLUMNS.some(c => c.sections.some(d => d.id === section.id));
            const fullText = sectionMText(section, b.textContent || "", isAddedNote);
            if (fullText) {
              // Same Verdana / text height / line spacing as the stacked column notes.
              lisp += `     (AddTextToLayout layoutName "${fullText}" ${resolvedX.toFixed(4)} ${(isColumnTop ? g02TopY : resolvedY).toFixed(4)} ${stackCfg.textHeight.toFixed(4)} 9.5)\n`;
              lisp += `     (StyleMText *LastAddedText* ${stackCfg.textHeight.toFixed(4)} ${stackCfg.lineSpacingFactor.toFixed(2)})\n`;
            }
          }
        } else if (bName.toUpperCase().includes("MTEXT") || bName.toUpperCase().includes("TITLE") || bName.toUpperCase().includes("NOTE")) {
          const rawText = b.textContent || bName.replace(/\s*\(MText\)/i, "");
          if (bName.toUpperCase().includes("NOTE")) {
            const activeLines = getActiveNotesLines(blockNotesText(b, info));
            if (activeLines.length > 0) {
              const headerTitle = activeLines.length === 1 ? "NOTE:" : "NOTES:";
              const lispNotesListStr = "(list " + activeLines.map(lineText => `"${lineText.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" ") + ")";
              const nbw = coordinatesConfig.notesBoxWidth as Record<string, number>;
              lisp += `     (InsertNotesMTextAt layoutName "${headerTitle}" ${lispNotesListStr} ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${(nbw[l.name] ?? nbw.default).toFixed(4)})\n`;
            }
          } else {
            let cleanText = rawText.toUpperCase().replace(/"/g, '\\"');
            // This sheet's own first Load Schedule table's heading (its "Sheet Title" block,
            // stock text "LOAD CALCULATIONS") is renumbered to "LOAD CALCULATION-0N" — using the
            // GLOBAL panel index, not this sheet's own local count — whenever that table is a
            // numbering CONTINUATION of panels already counted on earlier sheets (see
            // loadPanelGlobalOffset), instead of a separate small label stacked below the plain
            // heading (that read as two overlapping headings squeezed into one gap). A sheet's
            // true first-ever panel (global offset 0) keeps the plain heading — only when it's
            // still the stock default text, so a title the user customized is left alone.
            if (bName === "Sheet Title (MText)" && loadPanelGlobalOffsetForSheet > 0 && cleanText === "LOAD CALCULATIONS") {
              cleanText = `LOAD CALCULATION-${String(loadPanelGlobalOffsetForSheet + 1).padStart(2, "0")}`;
            }
            // Sheet Title / Voltage Drop Title (e.g. "LOAD CALCULATIONS", "VOLTAGE DROP") are
            // underlined — \L starts underline, \l (lowercase) ends it, MTEXT format codes nested
            // inside the {\f...} font group. Any other MTEXT-ish label reaching this branch
            // (whose name doesn't include "TITLE") is left plain, same as before.
            const isTitleText = bName.toUpperCase().includes("TITLE");
            if (isTitleText) {
              // Font/height/bold/underline/style from font.json sheetTitle.
              const st = fontConfig.sheetTitle;
              const titleText = st.underline ? `\\\\L${cleanText}\\\\l` : cleanText;
              lisp += `     (AddTextToLayout layoutName "{\\\\f${st.fontFace}|b${st.bold ? 1 : 0}|i${st.italic ? 1 : 0}|c0|p34;${titleText}}" ${resolvedX.toFixed(4)} ${resolvedYExpr} ${st.textHeight} 9.5)\n`;
              lisp += `     (EnsureTextStyleNotes)\n`;
              lisp += `     (if *LastAddedText* (vl-catch-all-apply 'vla-put-stylename (list *LastAddedText* "${st.textStyle}")))\n`;
              // boxWidth 0 = box fits the text instead of a fixed 9.5" frame (font.json sheetTitle).
              lisp += `     (if *LastAddedText* (vl-catch-all-apply 'vla-put-width (list *LastAddedText* ${Number(st.boxWidth).toFixed(4)})))\n`;
              // Background mask (MText Properties > Background mask) on the sheets listed in
              // font.json sheetTitle.backgroundMaskSheets, e.g. A-01 over its site plan.
              if (st.backgroundMaskSheets.includes(l.name)) lisp += `     (if *LastAddedText* (vl-catch-all-apply 'vla-put-BackgroundFill (list *LastAddedText* :vlax-true)))\n`;
            } else {
              lisp += `     (AddTextToLayout layoutName "{\\\\fVerdana|b1|i0|c0|p34;${cleanText}}" ${resolvedX.toFixed(4)} ${resolvedYExpr} 0.25 9.5)\n`;
            }
            // Voltage Drop Title cascading off a Load Schedule table (resolvedYExpr === "*CascadeY*"
            // — see its own comment above) leaves *CascadeY* right at ITS OWN Y after this; step it
            // down another 1" so the Voltage Drop table (processed next in this reordered
            // blocksList) lands exactly 1" below this title instead of on top of it.
            if (bName.toUpperCase().includes("VOLTAGE DROP TITLE") && resolvedYExpr === "*CascadeY*") {
              lisp += `     (setq *CascadeY* (- *CascadeY* 1.0))\n`;
            }
          }
        } else {
          lisp += `     (InsertBlockAt layoutName "${bName}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${resolvedScale.toFixed(4)})\n`;
        }
      });

      // Layout E-03 populates Electrical Wire Calculations only from real, user-entered data —
      // no placeholder/sample text when nothing's been calculated yet.
      const hasWireBlock = (l.blocks || []).some(b => b.name.toUpperCase().includes("WIRE"));
      if (l.name === "E-03" && !hasWireBlock && l.wireCalculationText && l.wireCalculationText.trim() !== "") {
        const escapedText = l.wireCalculationText
          .replace(/\\/g, "\\\\")
          .replace(/"/g, '\\"')
          .replace(/\r/g, "")
          .split("\n")
          .map(line => `"${line}"`)
          .join(` "\\n"\n      `);
        const wireCalcPos = (BLOCK_COORDINATE_MAPS["E-03"] || []).find(m => m.name === "WIRE CALCULATION");
        const wcX = (wireCalcPos?.x ?? 0.6250).toFixed(4);
        const wcY = (wireCalcPos?.y ?? 7.5000).toFixed(4);
        lisp += `     (InsertWireCalculation layoutName (list ${wcX} ${wcY} 0.0) (strcat ${escapedText}))\n`;
      }

      // Sheet dividers between Wire Calc / Conduit Table / OCPD Calc zones — measured directly
      // off the drawing (BricsCAD Properties panel Start point/End point) with ID + Endpoint
      // osnap. DrawLineOnLayoutIfMissing skips re-adding an identical line on regenerate.
      if (l.name === "E-03") {
        lisp += `     (DrawLineOnLayoutIfMissing layoutName 0.3750 7.9375 32.0625 7.9375)\n`;
        lisp += `     (DrawLineOnLayoutIfMissing layoutName 10.0000 7.9375 10.0000 0.3125)\n`;
      }

      lisp += `    )\n`;
    }
  });
  
  lisp += `  )\n  (princ)\n)`;
  return lisp;
}

// G-01 top band title table (coordinates.json g01TitleBanner): one centered row per entry in
// rows — "projectName" / "projectSubtitle" / "addressLine" (address, city, state zip) — replacing
// the old single line of text dropped at the sheet's bottom-left corner.
function generateTitleBlockText(projectInfo: ProjectInfo): string {
  const { projectName, address, city, state, zip } = projectInfo;
  const filled = projectName || address || city || state || zip;
  if (!filled) return "";

  const cfg = coordinatesConfig.g01TitleBanner;
  const cityStateZip = [city, [state, zip].filter(v => v && String(v).trim()).join(" ")].filter(v => v && String(v).trim()).join(", ");
  const values: Record<string, string> = {
    projectName: projectName || "",
    projectSubtitle: projectInfo.projectSubtitle ?? DEFAULT_PROJECT_SUBTITLE,
    addressLine: [address, cityStateZip].filter(v => v && String(v).trim()).join(", "),
  };
  const rows = cfg.rows.filter(r => (values[r.field] || "").trim() !== "");
  if (rows.length === 0) return "";
  // One single cell for the whole band: each entry is its own line (\P) inside it, bold ones
  // wrapped in a bold font code. lispStringList escapes the backslashes for LISP.
  const cellText = rows
    .map(r => {
      const t = values[r.field].toUpperCase();
      return `{\\f${FONT_FACE}|b${r.bold ? 1 : 0}|i0|c0|p34;\\H${r.textHeight};${t}}`;
    })
    .join("\\P");
  return `(if (LayoutExists "G-01")\n  (InsertBannerTableAt "G-01" ${cfg.x.toFixed(4)} ${cfg.y.toFixed(4)} ${cfg.width.toFixed(4)} ${lispStringList([cellText])} ${lispRealList([cfg.height])} ${lispStringList([FONT_STYLE])} ${lispRealList([rows[0].textHeight])})\n)`;
}
// Draws the manual Equipment Details graph (layout.sldEquipment on E-03, kind + connectedToId)
// once into ModelSpace — not once per sheet, since model space is shared across the whole
// drawing. Shares layoutSldEquipmentTree with SldMiniPreview.tsx so the browser preview and this
// CAD output always agree on where each piece of equipment sits.
// SLD drawn straight onto the E-03 sheet (coordinates.json e03Sld): the SLD tab's own drawing
// (buildSldDrawing — same blocks, attributes, wires and tags) scaled to fit the box. Every block is
// built in the drawing from sldSymbols.json (DefineWebSldBlock), so nothing is imported.
function generateSheetSldLisp(layoutsList: LayoutConfig[], projectInfo: ProjectInfo): string {
  const box = coordinatesConfig.e03Sld;
  const nodes = layoutsList.find(l => l.name === "E-03")?.sldEquipment?.nodes || [];
  const head = `;; ==========================================================================
;; FUNCTION: InsertSheetSld
;; Description: Draws the Equipment Details SLD directly on sheet ${box.sheet} (paper space), scaled
;;              into the coordinates.json e03Sld box — same blocks/attributes as the SLD tab.
;; ==========================================================================
`;
  const drawing = nodes.length ? buildSldDrawing(nodes, DEFAULT_SLD_SYMBOLS_CONFIG, { evChargerName: projectInfo.evChargerName }) : null;
  if (!drawing || drawing.blocks.length === 0) {
    return `${head}(defun InsertSheetSld () (LogMsg "\\n[SLD] No equipment on E-03 yet — nothing to draw.") (princ))`;
  }
  const { minX, minY, maxX, maxY } = drawing.bounds;
  const s = Math.min(box.w / (maxX - minX), box.h / (maxY - minY), box.maxScale);
  const ox = box.x + (box.w - (maxX - minX) * s) / 2;
  const oy = box.y - (box.h - (maxY - minY) * s) / 2;
  const X = (x: number) => (ox + (x - minX) * s).toFixed(4);
  const Y = (y: number) => (oy - (maxY - y) * s).toFixed(4);
  const str = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const L = DEFAULT_SLD_SYMBOLS_CONFIG.layers;
  const sheet = str(box.sheet);

  const lines: string[] = [];
  lines.push(`  (EnsureLayerExists "${L.symbols.name}" ${L.symbols.color})`);
  lines.push(`  (EnsureLayerExists "${L.wires.name}" ${L.wires.color})`);
  lines.push(`  (EnsureLayerExists "${L.text.name}" ${L.text.color})`);
  // Clears this run's layers everywhere (incl. a model-space SLD from older runs) before drawing.
  [L.symbols.name, L.wires.name, L.text.name].forEach(n => lines.push(`  (PurgeLayerEntities "${n}")`));
  Array.from(new Set(drawing.blocks.map(b => b.symbol))).forEach(sym =>
    lines.push(`  (SldStep "define ${sym.blockName}" '(lambda () (DefineWebSldBlock ${str(sym.blockName)} ${webSldBlockLisp(sym)})))`));
  drawing.blocks.forEach(b => {
    const attrs = b.attributes.filter(a => a.value).map(a => `(cons ${str(a.tag)} ${str(a.value)})`).join(" ");
    lines.push(`  (SldStep "insert ${b.node.kind}" '(lambda () (InsertSheetSldBlock ${sheet} ${str(b.symbol.blockName)} ${X(b.x)} ${Y(b.y)} ${s.toFixed(4)} ${attrs ? `(list ${attrs})` : "nil"})))`);
  });
  drawing.wires.forEach(pts =>
    lines.push(`  (SldStep "wire" '(lambda () (DrawSheetSldWire ${sheet} (list ${pts.map(([x, y]) => `${X(x)} ${Y(y)}`).join(" ")}))))`));
  const T = DEFAULT_SLD_SYMBOLS_CONFIG.wireTag;
  drawing.tags.forEach(t =>
    lines.push(`  (SldStep "tag" '(lambda () (DrawSheetSldTag ${sheet} ${X(t.x)} ${Y(t.y)} ${(T.radius * s).toFixed(4)} ${(T.textHeight * s).toFixed(4)} ${str(t.text)})))`));
  lines.push(`  (LogMsg "\\n[SLD] Drew ${drawing.blocks.length} equipment block(s) on ${box.sheet} at scale ${s.toFixed(3)}.")`);

  return `${head}(defun InsertSheetSld ()
  (if (not (LayoutExists ${sheet}))
    (LogMsg "\\n[SLD] SKIPPED: sheet ${box.sheet} not found.")
    (progn
${lines.map(l => `  ${l}`).join("\n")}
    )
  )
  (princ)
)`;
}

function generateEquipmentSldLisp(layoutsList: LayoutConfig[], projectInfo: ProjectInfo): string {
  const e03 = layoutsList.find(l => l.name === "E-03");
  const nodes = e03?.sldEquipment?.nodes || [];
  if (nodes.length === 0) {
    return `;; No equipment tagged in Equipment Details (E-03) yet — nothing to draw.
(defun InsertEquipmentSldDiagram ()
  (princ "\\nSLD-EQ: No equipment on E-03 yet — nothing to draw.")
  (princ)
)`;
  }

  // Inches (model-space units) — same tree math as the browser preview, just physical sizes
  // instead of screen pixels. Base values live in sldEquipmentLayout.json (edit there if
  // blocks overlap/there's too much gap); sldBlocks.json's spacingScale multiplies all of them
  // at once so a quick fit doesn't require touching the base numbers.
  const spacingScale = sldBlocksConfig.spacingScale && sldBlocksConfig.spacingScale > 0 ? sldBlocksConfig.spacingScale : 1;
  const UNITS = {
    nodeW: sldEquipmentLayoutConfig.nodeW * spacingScale,
    nodeH: sldEquipmentLayoutConfig.nodeH * spacingScale,
    colGap: sldEquipmentLayoutConfig.colGap * spacingScale,
    branchGap: sldEquipmentLayoutConfig.branchGap * spacingScale,
    rowGap: sldEquipmentLayoutConfig.rowGap * spacingScale,
    marginX: sldEquipmentLayoutConfig.marginX * spacingScale,
    marginY: sldEquipmentLayoutConfig.marginY * spacingScale
  };
  // Only used now for horizontal sibling fan-out (branchGap/colGap keep multiple children from
  // overlapping each other) — vertical placement is no longer taken from this at all; each
  // child's real touch point comes from its parent's REAL bbox at LISP runtime instead (see
  // InsertEquipmentSldNode), which is what actually fixed the overlap problem.
  const { positions, width } = layoutSldEquipmentTree(nodes, UNITS);

  // Insertion scale / terminal points per kind (sldBlocks.json); geometry comes from sldSymbols.json.
  const mapping: SldBlockMapping = sldBlocksConfig.blocks as unknown as SldBlockMapping;

  const nodeIds = new Set(nodes.map(n => n.id));
  const childrenOf = new Map<string, SldEquipmentNode[]>();
  nodes.forEach(n => {
    if (n.connectedToId && nodeIds.has(n.connectedToId)) {
      const list = childrenOf.get(n.connectedToId) || [];
      list.push(n);
      childrenOf.set(n.connectedToId, list);
    }
  });
  const roots = nodes.filter(n => !n.connectedToId || !nodeIds.has(n.connectedToId));

  // Parent-before-child emission order — required at LISP runtime since a child looks up its
  // parent's already-placed real bbox to know where to touch.
  const ordered: SldEquipmentNode[] = [];
  const visit = (n: SldEquipmentNode) => { ordered.push(n); (childrenOf.get(n.id) || []).forEach(visit); };
  roots.forEach(visit);

  const nodeById = (id: string) => nodes.find(n => n.id === id);
  const nodeLabel = (n: SldEquipmentNode): string =>
    n.name || (n.tagName && n.tagName !== "E" ? `Tag ${n.tagName}` : n.kind.toUpperCase());

  const bodyLines: string[] = [];
  bodyLines.push(`  (setq *SldNodeBBox* '())`);
  bodyLines.push(`  (EnsureLayerExists "E-SLD-SYMBOLS" 5)`);
  bodyLines.push(`  (EnsureLayerExists "E-SLD-WIRES" 4)`);
  bodyLines.push(`  (PurgeLayerEntities "E-SLD-SYMBOLS")`);
  bodyLines.push(`  (PurgeLayerEntities "E-SLD-WIRES")`);
  bodyLines.push(`  (LogMsg "\\n[SLD-EQ] Placing ${nodes.length} equipment node(s), touching directly — no wires...")`);

  // Strips accidental surrounding/embedded quote characters (e.g. pasted "C:\...\file.dwg"
  // with the quotes included) — a raw " inside a path breaks findfile/vla-open, and this has
  // bitten real data entry more than once, so sanitize instead of just documenting "don't do
  // that."
  const stripQuotes = (s: string) => s.replace(/"/g, "").trim();

  // (Re)build each used kind's block in the drawing from sldSymbols.json first, so
  // InsertEquipmentSldNode finds it already defined. A kind with no symbol gets a placeholder shape.
  const webSymbol = (kind: SldEquipmentKind) => DEFAULT_SLD_SYMBOLS_CONFIG.symbols[kind];
  Array.from(new Set(nodes.map(n => n.kind))).forEach(kind => {
    const sym = webSymbol(kind);
    if (sym) bodyLines.push(`  (SldStep "define ${stripQuotes(sym.blockName)}" '(lambda () (DefineWebSldBlock "${stripQuotes(sym.blockName)}" ${webSldBlockLisp(sym)})))`);
  });

  const rootY = 0;
  ordered.forEach(n => {
    const pos = positions.get(n.id);
    if (!pos) return;
    const entry = mapping[n.kind];
    const web = webSymbol(n.kind);
    const blockName = web ? stripQuotes(web.blockName) : "";
    const scale = entry?.scale && entry.scale > 0 ? entry.scale : 1.0;
    // Per-instance value (set on the equipment node itself, Equipment Details tab) wins over
    // the kind-wide default (set once in the SLD tab's Block Mapping).
    const paramValue = stripQuotes(n.paramValue || entry?.paramValue || "");
    const parent = n.connectedToId ? nodeById(n.connectedToId) : undefined;
    const parentPos = parent ? positions.get(parent.id) : undefined;
    // Horizontal offset off the parent's (real, runtime) center — for a root, this is instead
    // the absolute starting X. Reuses the JS tree layout's X spacing (branch gaps etc.) so
    // siblings still fan out sensibly; only Y is fully runtime/bbox-driven now.
    const offsetX = parentPos ? (pos.x - parentPos.x) : pos.x;
    const parentIdArg = parent ? `"${parent.id}"` : `""`;
    const hasInput = !!entry?.inputPoint;
    const [inputDx, inputDy] = entry?.inputPoint || [0, 0];
    const hasOutput = !!entry?.outputPoint;
    const [outputDx, outputDy] = entry?.outputPoint || [0, 0];

    // Web-drawn blocks fill every attribute from its template (same values as the SLD tab).
    const webValues = web ? sldTemplateValues(n, nodes, { evChargerName: projectInfo.evChargerName }) : null;
    const attrEntries: [string, string | undefined][] = web
      ? symbolAttributeDefs(web).map(a => [a.tag, fillSldTemplate(a.template, webValues!, DEFAULT_SLD_SYMBOLS_CONFIG.placeholder)])
      : [];
    const attrPairs = attrEntries
      .filter((pair): pair is [string, string] => pair[1] !== undefined && pair[1] !== "")
      .map(([tag, value]) => `(cons "${stripQuotes(tag)}" "${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}")`)
      .join(" ");
    const attrPairsArg = attrPairs ? `(list ${attrPairs})` : `nil`;

    bodyLines.push(
      `  (SldStep "place ${n.kind} ${n.id}" '(lambda () (InsertEquipmentSldNode "${n.id}" "${n.kind}" "${blockName}" ` +
      `${offsetX.toFixed(4)} ${parentIdArg} ${rootY} ${scale} "${paramValue}" "${nodeLabel(n).replace(/"/g, '\\"')}" ` +
      `${hasInput ? "T" : "nil"} ${inputDx.toFixed(4)} ${inputDy.toFixed(4)} ${hasOutput ? "T" : "nil"} ${outputDx.toFixed(4)} ${outputDy.toFixed(4)} ${attrPairsArg})))`
    );
  });

  // Frame the whole diagram in one paper-space viewport on E-03 — first-pass coordinates;
  // adjust vpX/vpY/vpWidth/vpHeight below if it lands somewhere already in use on your template.
  // Height is a rough guess here since real placement now happens at LISP runtime (bbox-driven)
  // and isn't known until then — err generous so the view isn't clipped.
  const centerX = (width / 2).toFixed(4);
  const centerY = (-sldEquipmentLayoutConfig.rowGap * spacingScale * 2).toFixed(4);
  const viewHeight = (sldEquipmentLayoutConfig.rowGap * spacingScale * 6).toFixed(4);
  bodyLines.push(`  (SldStep "E-03 viewport" '(lambda () (CreateEquipmentSldViewport "E-03" ${centerX} ${centerY} ${viewHeight} 0.6250 9.0000 31.0000 11.5000)))`);
  bodyLines.push(`  (LogMsg "\\n[SLD-EQ] Done.")`);

  return `;; Runs one SLD step; an error is logged as [SLD-EQ] FAILED with its message instead of
;; aborting the rest of the SLD (and of MAIN).
(defun SldStep (label fn / r)
  (setq r (vl-catch-all-apply fn nil))
  (if (vl-catch-all-error-p r)
    (LogMsg (strcat "\\n[SLD-EQ] FAILED " label ": " (vl-catch-all-error-message r)))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertEquipmentSldDiagram
;; Description: Draws the manual Equipment Details graph (E-03's sldEquipment) once into
;;              ModelSpace, then frames it with a paper-space viewport on E-03.
;; ==========================================================================
(defun InsertEquipmentSldDiagram ()
${bodyLines.join("\n")}
  (princ)
)`;
}

// Every scalar (non-array/object/image) ProjectInfo field, pushed into the drawing's own custom
// properties (DWGPROPS) on every MAIN run — so any field can be referenced from an AutoCAD FIELD
// anywhere in the drawing (Template Block, calc MTEXT, etc.) via %<\AcVar
// CustomDocumentProperty.<PropName>>%, the same pattern already used for MaxAmbientTemp, without
// hand-adding a new SetCustomDwgProp line every time a new field needs to be exposed.
export const DWG_PROP_FIELDS: Array<[keyof ProjectInfo, string]> = [
  ["projectName", "ProjectName"],
  ["address", "Address"],
  ["city", "City"],
  ["state", "State"],
  ["zip", "Zip"],
  ["siteCoordinates", "SiteCoordinates"],
  ["county", "County"],
  ["permittingAuthority", "PermittingAuthority"],
  ["utility", "Utility"],
  ["evChargerName", "EVChargerName"],
  ["evChargerModel", "EVChargerModel"],
  ["manufacturer", "Manufacturer"],
  ["transformerStatus", "TransformerStatus"],
  ["transformerRating", "TransformerRating"],
  ["transformerPhase", "TransformerPhase"],
  ["transformerVoltage", "TransformerVoltage"],
  ["meterStatus", "MeterStatus"],
  ["meterRating", "MeterRating"],
  ["meterPhase", "MeterPhase"],
  ["meterVoltage", "MeterVoltage"],
  ["codeStandard", "CodeStandard"],
  ["necYear", "NECYear"],
  ["maxAmbientTemp", "MaxAmbientTemp"],
  ["minAmbientTemp", "MinAmbientTemp"],
  ["cecYear", "CECYear"],
  ["cbcYear", "CBCYear"],
  ["cfcYear", "CFCYear"],
  ["ibcYear", "IBCYear"],
  ["ifcYear", "IFCYear"],
  ["adaRequired", "ADARequired"],
  ["numEvcs", "NumEVCS"],
  ["evcsMfgModel", "EVCSMfgModel"],
  ["evcsMounting", "EVCSMounting"],
  ["pedestalQty", "PedestalQty"],
  ["bollardQty", "BollardQty"],
  ["signageQty", "SignageQty"],
  ["numAccessibleEvcs", "NumAccessibleEVCS"],
  ["asce", "ASCE"],
  ["windSpeed", "WindSpeed"],
  ["snowLoad", "SnowLoad"],
  ["windExposureCat", "WindExposureCat"],
  ["riskCategory", "RiskCategory"],
  ["projectNum", "ProjectNum"],
  ["apn", "APN"],
  ["designerName", "DesignerName"],
  ["reviewerName", "ReviewerName"],
  ["revType", "RevType"],
];

// Same fallback default the old hand-written SetCustomDwgProp call used, preserved so blank
// projects still show a sensible sample value instead of an empty property.
const DWG_PROP_DEFAULTS: Partial<Record<keyof ProjectInfo, string>> = {
  evChargerName: "DUAL-PORT EVSE-240V",
};

// Transformer/Utility Meter properties come from Electrical Inputs > Equipment Details (E-03's
// nodes), not separate ProjectInfo fields, so the DWG properties can't disagree with the SLD.
// Voltage/phase fall back along the feed path (meter -> the panel it feeds -> its transformer)
// since a meter node carries no ratings of its own. Blank results fall through to ProjectInfo
// (e.g. a project reconstructed by lispParser with no equipment graph).
export function deriveServiceEquipmentProps(nodes: SldEquipmentNode[]): Partial<ProjectInfo> {
  const phaseOf = (v?: string) => (v ? (v === "120/240" ? "1PH" : "3PH") : undefined);
  const voltOf = (v?: string) => (v ? `${v}V` : undefined);
  const isXfmr = (n: SldEquipmentNode) => n.kind === "transformer" || n.kind === "stepUpTransformer" || n.kind === "stepDownTransformer";
  const fedBy = (n: SldEquipmentNode) => nodes.filter(c => c.connectedToId === n.id);
  const xfmr = nodes.find(isXfmr);
  const meter = nodes.find(n => n.kind === "utilityMeter");
  const out: Partial<ProjectInfo> = {};
  if (xfmr) {
    const xfmrVolt = xfmr.systemVoltage || fedBy(xfmr).find(c => c.systemVoltage)?.systemVoltage;
    out.transformerStatus = xfmr.status;
    if (xfmr.ratingKVA !== undefined) out.transformerRating = `${xfmr.ratingKVA} KVA`;
    out.transformerPhase = phaseOf(xfmrVolt) as ProjectInfo["transformerPhase"];
    out.transformerVoltage = voltOf(xfmrVolt) || xfmr.paramValue;
  }
  if (meter) {
    const downstream = fedBy(meter).find(c => c.panelRatingAmps !== undefined || c.systemVoltage);
    const upstream = nodes.find(n => n.id === meter.connectedToId);
    const meterVolt = meter.systemVoltage || downstream?.systemVoltage || upstream?.systemVoltage;
    out.meterStatus = meter.status;
    const amps = meter.panelRatingAmps ?? downstream?.panelRatingAmps;
    if (amps !== undefined) out.meterRating = `${amps}A`;
    out.meterPhase = phaseOf(meterVolt) as ProjectInfo["meterPhase"];
    out.meterVoltage = voltOf(meterVolt);
  }
  (Object.keys(out) as (keyof ProjectInfo)[]).forEach(k => out[k] === undefined && delete out[k]);
  return out;
}

function buildAllDwgPropsLisp(info: ProjectInfo, layouts: LayoutConfig[] = []): string {
  const derived: Partial<ProjectInfo> = {
    ...deriveServiceEquipmentProps(layouts.find(l => l.name === "E-03")?.sldEquipment?.nodes || []),
    // One web field (EVCS Mfg. & Model) — kept on the old EVChargerModel/Manufacturer props too,
    // so any drawing FIELD still referencing them shows the same value.
    ...(info.evcsMfgModel ? { evChargerModel: info.evcsMfgModel, manufacturer: info.evcsMfgModel } : {}),
    ...(info.siteCoordinates ? { siteCoordinates: formatSiteCoordinates(info.siteCoordinates) } : {}),
  };
  return DWG_PROP_FIELDS.map(([key, propName]) => {
    const raw = derived[key] ?? info[key];
    const value = raw === undefined || raw === null || raw === ""
      ? (DWG_PROP_DEFAULTS[key] ?? "")
      : String(raw);
    const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `  (SetCustomDwgProp "${propName}" "${escaped}")`;
  }).join("\n");
}

// Derives a valid AutoLISP command-name fragment from a project name — uppercase letters/digits
// only, spaces and punctuation collapsed to underscores, so each project's generated .lsp
// registers its own C:<SLUG>_SETUP / C:<SLUG>_MAIN / C:<SLUG>_RL commands instead of every
// project colliding on the same bare C:LAYOUTSSETUP / C:MAIN / C:RL — loading two projects'
// .lsp files into the same BricsCAD session no longer leaves you unable to tell (or pick) which
// one a bare "MAIN" actually runs. Falls back to "PROJECT" for an empty/punctuation-only name,
// and prefixes a digit-leading name with "P_" since AutoLISP command names can't start with one.
export function projectCommandSlug(projectName: string | undefined): string {
  let slug = (projectName || "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!slug) slug = "PROJECT";
  if (/^[0-9]/.test(slug)) slug = "P_" + slug;
  return slug.slice(0, 40);
}

// The registered AutoLISP command that actually runs this project's automation — same cmdPrefix
// rule generateAutoLispCode uses (see there), so this must match that instead of re-deriving the
// slugged form, or a caller (e.g. the "Open in BricsCAD" button) would try to run a command the
// loaded .lsp never actually registered. In Developer Mode the project prefix is dropped — the
// command is always bare MAIN — since Developer Mode is a sandbox and the user doesn't want the
// active project's name showing up in it.
export function projectMainCommand(projectName: string | undefined, devMode = false): string {
  return devMode ? "MAIN" : `${projectCommandSlug(projectName)}_MAIN`;
}

// Same bare-in-Developer-Mode rule as projectMainCommand, for the _RL reload command.
export function projectReloadCommand(projectName: string | undefined, devMode = false): string {
  return devMode ? "RL" : `${projectCommandSlug(projectName)}_RL`;
}

// Windows-illegal filename characters only (\/:*?"<>|) — deliberately lighter than
// projectCommandSlug's LISP-symbol sanitizing, since this names a real .dwg file and should stay
// human-readable (spaces/case kept), not an ALL_CAPS_WITH_UNDERSCORES command name.
function sanitizeDwgFileName(projectName: string | undefined): string {
  const cleaned = (projectName || "").replace(/[\\/:*?"<>|]/g, "").trim();
  return cleaned || "Untitled Project";
}

function todayMmDdYyyy(): string {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${mm}-${dd}-${now.getFullYear()}`;
}

export function generateAutoLispCode(layoutsList: LayoutConfig[], projectInfo?: ProjectInfo, devMode = false): string {
  const info: ProjectInfo = projectInfo || { projectName: "", address: "", city: "", state: "", zip: "" };
  const cmdSlug = projectCommandSlug(info.projectName);
  // Developer Mode registers bare SETUP/MAIN/RL — no project prefix — since it's a sandbox and
  // shouldn't surface whichever project happens to be active. Admin Mode keeps the project
  // prefix so multiple projects' .lsp files can be loaded into the same BricsCAD session without
  // their commands colliding.
  const cmdPrefix = devMode ? "" : `${cmdSlug}_`;
  const newDwgFileName = `${sanitizeDwgFileName(info.projectName)}_${todayMmDdYyyy()}`.replace(/"/g, '\\"');
  const layoutsLispList = layoutsList.map(l => `    "${l.name}"`).join("\n");
  const catalogListLisp = layoutsList
    .map(l => `         ("${l.name}" "${l.title.toUpperCase().replace(/"/g, '\\"')}")`)
    .join("\n");
  
  const escapedProjectName = info.projectName.toUpperCase().replace(/"/g, '\\"');
  const escapedAddress = `${info.address}, ${info.city}, ${info.state} ${info.zip}`.toUpperCase().replace(/"/g, '\\"');
  const escapedDwgSubject = (info.dwgSubject ?? DEFAULT_DWG_SUBJECT).replace(/"/g, '\\"');
  const escapedDwgAuthor = (info.dwgAuthor ?? DEFAULT_DWG_AUTHOR).replace(/"/g, '\\"');
  
  const titlesLispLines = layoutsList
    .map(l => {
      const escapedTitle = l.title.toUpperCase().replace(/"/g, '\\"');
      const escapedScale = l.scale.toUpperCase().replace(/"/g, '\\"');
      return `  ;; (if (LayoutExists "${l.name}")
  ;;   (progn
  ;;     (AddTextToLayout "${l.name}" "${escapedTitle}" 18.0 12.0 1.5)
  ;;     (AddTextToLayout "${l.name}" "Scale: ${escapedScale}" 18.0 10.0 0.8)
  ;;   )
  ;; )`;
    })
    .join("\n\n");

  // Title Block project info text for G-01
  const titleBlockText = generateTitleBlockText(info);
  const titleBlockSection = layoutsList.some(l => l.name === "G-01")
    ? `\n\n  ;; 4a. Title Block project information (G-01)\n  ${titleBlockText}`
    : "";

  return `;; ==========================================================================
;; BricsCAD AutoLISP Layout Automation Engine - Phase 1
;; File: layout-manager.lsp
;; Description: Prepares drawing layout structure by removing existing paper 
;;              space layouts and creating a fresh, ordered list of layouts.
;; Compatibility: Fully compatible with BricsCAD V20+ and AutoCAD
;; ==========================================================================

;; Load Visual LISP ActiveX Support
(vl-load-com)

;; ==========================================================================
;; FUNCTION: SetCustomDwgProp
;; Description: Sets or updates a custom property (Drawing Properties > Custom tab).
;;              NOTE: SummaryInfo has no SetCustomProperty/AddCustomProperty methods —
;;              the real ActiveX API is AddCustomInfo (new key) and GetCustomByIndex /
;;              SetCustomByIndex (existing key, found by scanning NumCustomInfo entries).
;; Arguments:   key (STR) - Name of the custom property.
;;              val (STR) - Value of the custom property.
;; Returns:     None
;; ==========================================================================
(defun SetCustomDwgProp (key val / acadObj doc sumInfo count i foundIdx nameVar valVar vName)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq sumInfo (vla-get-SummaryInfo doc))
  (setq foundIdx -1)
  (setq count (vl-catch-all-apply 'vla-get-NumCustomInfo (list sumInfo)))
  (if (not (vl-catch-all-error-p count))
    (progn
      (setq i 0)
      (while (< i count)
        (setq nameVar (vlax-make-variant "" vlax-vbString))
        (setq valVar (vlax-make-variant "" vlax-vbString))
        (vl-catch-all-apply 'vla-GetCustomByIndex (list sumInfo i nameVar valVar))
        (setq vName (vl-catch-all-apply 'vlax-variant-value (list nameVar)))
        (if (and (not (vl-catch-all-error-p vName)) vName (= (strcase vName) (strcase key)))
          (setq foundIdx i)
        )
        (setq i (1+ i))
      )
    )
  )
  (if (>= foundIdx 0)
    (vl-catch-all-apply 'vla-SetCustomByIndex (list sumInfo foundIdx key val))
    (vl-catch-all-apply 'vla-AddCustomInfo (list sumInfo key val))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetStandardDwgProp
;; Description: Sets a standard drawing property (Title, Author, Subject, Keywords, Comments).
;; Arguments:   propName (STR) - Property to set ("Title", "Author", "Subject", "Keywords", "Comments").
;;              val (STR) - Value to set.
;; Returns:     None
;; ==========================================================================
(defun SetStandardDwgProp (propName val / acadObj doc sumInfo result)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq sumInfo (vla-get-SummaryInfo doc))
  (setq result
    (cond
      ((= (strcase propName) "TITLE") (vl-catch-all-apply 'vla-put-Title (list sumInfo val)))
      ((= (strcase propName) "AUTHOR") (vl-catch-all-apply 'vla-put-Author (list sumInfo val)))
      ((= (strcase propName) "SUBJECT") (vl-catch-all-apply 'vla-put-Subject (list sumInfo val)))
      ((= (strcase propName) "KEYWORDS") (vl-catch-all-apply 'vla-put-Keywords (list sumInfo val)))
      ((= (strcase propName) "COMMENTS") (vl-catch-all-apply 'vla-put-Comments (list sumInfo val)))
    )
  )
  (if (vl-catch-all-error-p result)
    (LogMsg (strcat "\\n[DWGPROPS] FAILED to set " propName ": " (vl-catch-all-error-message result)))
  )
  (princ)
)

;; ==========================================================================
;; VERIFICATION REPORT — collects status lines from the higher-risk/newer generation steps
;; (block library imports, table row writes) as MAIN runs, then writes them to
;; verification_report.txt next to the drawing. Lets you scan one file for what happened instead
;; of eyeballing every sheet after each run.
;; ==========================================================================
(setq *RunLog* '())

(defun LogMsg (msg / )
  (setq *RunLog* (cons msg *RunLog*))
  (princ msg)
  (princ)
)

;; Creates a layer (if it doesn't already exist) with the given color index — used to keep SLD
;; symbols/wires on their own layers (E-SLD-SYMBOLS/E-SLD-WIRES).
(defun EnsureLayerExists (layerName colorIndex / acadObj doc layers existing)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layers (vla-get-layers doc))
  (setq existing (vl-catch-all-apply 'vla-item (list layers layerName)))
  (if (vl-catch-all-error-p existing)
    (vl-catch-all-apply
      '(lambda ()
         (setq existing (vla-add layers layerName))
         (vla-put-color existing colorIndex)
       )
    )
  )
  (princ)
)

;; Erases every entity on the given layer, across every layout AND model space (Layouts
;; includes a "Model" entry whose .Block is ModelSpace) — run before redrawing the SLD so a
;; regenerate never leaves stale/duplicate symbols or wires behind.
(defun PurgeLayerEntities (layerName / acadObj doc lay ent entLayer toDelete e)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (vlax-for lay (vla-get-layouts doc)
    (setq toDelete '())
    (vl-catch-all-apply
      '(lambda ()
         (vlax-for ent (vla-get-block lay)
           (setq entLayer (vl-catch-all-apply 'vla-get-layer (list ent)))
           (if (and entLayer (not (vl-catch-all-error-p entLayer)) (= (strcase entLayer) (strcase layerName)))
             (setq toDelete (cons ent toDelete))
           )
         )
       )
    )
    (foreach e toDelete (vl-catch-all-apply 'vla-delete (list e)))
  )
  (princ)
)

;; ==========================================================================
;; MODEL-SPACE EQUIPMENT SLD — draws the manual Equipment Details graph (E-03's sldEquipment,
;; kind + connectedToId) directly into ModelSpace, once per drawing (model space is shared
;; across every sheet, unlike paper space).
;; ==========================================================================

;; Builds a 3D point safearray — tiny helper used throughout the bbox-aware placement code
;; below to cut down on repetition.
(defun Pt3 (x y / pt)
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  pt
)

;; Drops a small visible marker (X-shaped POINT with PDMODE 3) at a computed connection
;; coordinate — a debugging aid so a declared endpoint's math can be visually checked against
;; where the real block geometry actually ends up, independent of whether the block itself
;; imported correctly.
(defun MarkSldPoint (x y / acadObj doc space pt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (vl-catch-all-apply '(lambda () (setvar "PDMODE" 3)))
  (vl-catch-all-apply '(lambda () (setvar "PDSIZE" 6)))
  (setq pt (vlax-3d-point (list x y 0.0)))
  (vl-catch-all-apply '(lambda () (vla-addpoint space pt)))
  (princ)
)

;; Queries an inserted entity's REAL model-space bounding box (min/max corners) — the whole
;; point of the node-touching system below: instead of guessing a block's size ahead of time,
;; ask BricsCAD for its actual size after insertion, so spacing/overlap and where the next
;; child attaches are both driven by real geometry.
(defun GetEntityBBox (ent / vlaObj minPt maxPt minList maxList result)
  (setq result nil)
  (if ent
    (vl-catch-all-apply
      '(lambda ()
         (setq vlaObj (vlax-ename->vla-object ent))
         (vla-GetBoundingBox vlaObj 'minPt 'maxPt)
         (setq minList (vlax-safearray->list (vlax-variant-value minPt)))
         (setq maxList (vlax-safearray->list (vlax-variant-value maxPt)))
         (setq result (list (car minList) (cadr minList) (car maxList) (cadr maxList))) ; (minX minY maxX maxY)
       )
    )
  )
  result
)

;; Per-run cache of each placed node's real bbox, keyed by its Equipment Details node id — reset
;; at the start of InsertEquipmentSldDiagram. A child looks up its parent's entry here to find
;; the exact point to touch.
(setq *SldNodeBBox* '())

(defun GetSldNodeBBox (nodeId / entry)
  (setq entry (assoc nodeId *SldNodeBBox*))
  (if entry (cdr entry) nil)
)

(defun StoreSldNodeBBox (nodeId bbox)
  (setq *SldNodeBBox* (cons (cons nodeId bbox) *SldNodeBBox*))
  (princ)
)

;; Inserts an already-available block by name into ModelSpace at (x,y) and returns the new
;; block reference (or nil on failure) — no logging/property-setting here, that's the caller's
;; job once it knows the entity's real position after the bbox-touch adjustment.
(defun InsertEquipmentSldBlockRefRaw (blockName x y scale / acadObj doc space blockRef)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq blockRef nil)
  (vl-catch-all-apply '(lambda () (setq blockRef (vla-InsertBlock space (Pt3 x y) blockName scale scale scale 0.0))))
  (if blockRef (vl-catch-all-apply 'vla-put-layer (list blockRef "E-SLD-SYMBOLS")))
  blockRef
)

;; ==========================================================================
;; FUNCTION: InsertEquipmentSldNode
;; Description: Places ONE equipment node so it directly touches its parent — no connecting
;;              wire at all. If parentId names an already-placed node, this node's real TOP
;;              edge is moved to land exactly on the parent's real BOTTOM edge (offsetX shifts
;;              it left/right off the parent's center, e.g. to fan out multiple children so
;;              they don't overlap each other). Root nodes (no parent) start at (offsetX, rootY).
;;              Blocks get their exact size via GetEntityBBox after insertion; a placeholder
;;              shape (kind with no sldSymbols.json symbol) uses an analytic size instead since
;;              we drew its geometry ourselves and already know it.
;; Arguments:   nodeId/kind/blockName/scale/propValue/labelText (STR/REAL),
;;              offsetX (REAL) - horizontal shift off the parent's center (or absolute X for a
;;              root), parentId (STR or "") - nodeId of the upstream node this touches,
;;              rootY (REAL) - top-anchor Y for a root node.
;; ==========================================================================
;; hasInput/hasOutput (T or nil) gate whether inputDx/inputDy/outputDx/outputDy are real declared
;; endpoint offsets (from sldBlocks.json, measured in each block's own Block Editor) or just
;; unused placeholders — when a declared value isn't available for a kind, this transparently
;; falls back to the bounding-box-touch behavior instead.
;; ==========================================================================
;; FUNCTION: DefineWebSldBlock
;; Description: (Re)builds block definition blockName from an sldSymbols.json symbol (sldBlocks.json
;;              source "web") — polylines, lines, circles (+ solid fill), arcs, text and attribute
;;              definitions, on layer 0. An existing definition is emptied and redrawn so symbol edits
;;              reach the drawing; inserts are recreated by the SLD run anyway.
;; Arguments:   blockName (STR), def = (list shapes attdefs) — see webSldBlockLisp in lispGenerator.ts.
;; ==========================================================================
;; T when linetype ltName exists — created from sldSymbols.json linetypes when missing (dashes in
;; inches: + dash, - gap, 0 dot), same entmake approach as EnsureMarkupLinetype.
(defun EnsureSldLinetype (ltName / defs d)
  (setq defs (list ${Object.entries(DEFAULT_SLD_SYMBOLS_CONFIG.linetypes || {}).map(([name, lt]) => `(list "${name}" "${lt.description.replace(/"/g, "")}" (list ${lt.dashes.join(" ")}))`).join(" ")}))
  (if (and (not (tblsearch "LTYPE" ltName)) (setq d (assoc (strcase ltName) defs)))
    (entmake (append
      (list '(0 . "LTYPE") '(100 . "AcDbSymbolTableRecord") '(100 . "AcDbLinetypeTableRecord")
            (cons 2 (car d)) '(70 . 0) (cons 3 (cadr d)) '(72 . 65)
            (cons 73 (length (caddr d)))
            (cons 40 (apply '+ (mapcar 'abs (caddr d)))))
      (apply 'append (mapcar '(lambda (x) (list (cons 49 x) '(74 . 0))) (caddr d)))))
  )
  (if (tblsearch "LTYPE" ltName) T nil)
)

(defun DefineWebSldBlock (blockName def / doc blocks blk old sh ent pts flat arr pt a h loop props)
  (EnsureTextStyleNotes)
  (setq doc (vla-get-activedocument (vlax-get-acad-object))
        blocks (vla-get-blocks doc))
  (if (BlockExists blockName)
    (progn
      (setq blk (vla-item blocks blockName) old nil)
      (vlax-for ent blk (setq old (cons ent old)))
      (foreach ent old (vl-catch-all-apply 'vla-delete (list ent)))
    )
    (setq blk (vla-add blocks (vlax-3d-point 0.0 0.0 0.0) blockName))
  )
  (foreach sh (car def)
    (setq ent nil)
    (vl-catch-all-apply
      '(lambda ()
         (cond
           ((= (car sh) "L")
             (setq ent (vla-AddLine blk (vlax-3d-point (nth 1 sh) (nth 2 sh) 0.0) (vlax-3d-point (nth 3 sh) (nth 4 sh) 0.0))))
           ((= (car sh) "P")
             (setq flat nil pts (nth 2 sh))
             (while pts (setq flat (append flat (list (car pts) (cadr pts))) pts (cddr pts)))
             (setq arr (vlax-make-safearray vlax-vbDouble (cons 0 (1- (length flat)))))
             (vlax-safearray-fill arr flat)
             (setq ent (vla-AddLightWeightPolyline blk arr))
             (if (nth 1 sh) (vla-put-Closed ent :vlax-true))
             ;; Arc segments: bulge per vertex (tan(sweep/4), + = counter-clockwise).
             (setq a 0)
             (foreach b (nth 3 sh)
               (if (/= b 0.0) (vl-catch-all-apply 'vla-SetBulge (list ent a b)))
               (setq a (1+ a))))
           ((= (car sh) "C")
             (setq ent (vla-AddCircle blk (vlax-3d-point (nth 1 sh) (nth 2 sh) 0.0) (nth 3 sh))))
           ((= (car sh) "A")
             (setq ent (vla-AddArc blk (vlax-3d-point (nth 1 sh) (nth 2 sh) 0.0) (nth 3 sh)
                         (* pi (/ (nth 4 sh) 180.0)) (* pi (/ (nth 5 sh) 180.0)))))
           ((= (car sh) "T")
             (setq pt (vlax-3d-point (nth 1 sh) (nth 2 sh) 0.0)
                   ent (vla-AddText blk (nth 4 sh) pt (nth 3 sh)))
             (vl-catch-all-apply 'vla-put-StyleName (list ent "${FONT_STYLE}"))
             (if (not (nth 5 sh)) (progn (vla-put-Alignment ent 1) (vla-put-TextAlignmentPoint ent pt))) ; 1 = center
             (if (/= (nth 6 sh) 0.0) (vla-put-Rotation ent (* pi (/ (nth 6 sh) 180.0)))))
         )
         (if ent
           (progn
             (vla-put-Layer ent "0")
             ;; Last item = (color fill linetype)
             (setq props (last sh))
             (if (car props) (vla-put-Color ent (car props)))
             (if (and (caddr props) (EnsureSldLinetype (caddr props)))
               (vl-catch-all-apply 'vla-put-Linetype (list ent (caddr props))))
             ;; Solid fill (circles, closed polylines): SOLID hatch bounded by the shape.
             (if (and (cadr props) (member (car sh) '("C" "P")))
               (progn
                 (setq h (vla-AddHatch blk 1 "SOLID" :vlax-true))
                 (setq loop (vlax-make-safearray vlax-vbObject '(0 . 0)))
                 (vlax-safearray-fill loop (list ent))
                 (vla-AppendOuterLoop h loop)
                 (vla-Evaluate h)
                 (vla-put-Layer h "0")
                 (vla-put-Color h (cadr props))))
           )
         )
       )
    )
  )
  ;; Attribute definitions: (tag x y h default left rotation)
  (foreach a (cadr def)
    (vl-catch-all-apply
      '(lambda ()
         (setq pt (vlax-3d-point (nth 1 a) (nth 2 a) 0.0)
               ent (vla-AddAttribute blk (nth 3 a) 0 (car a) pt (car a) (nth 4 a)))
         (vl-catch-all-apply 'vla-put-StyleName (list ent "${FONT_STYLE}"))
         (if (not (nth 5 a)) (progn (vla-put-Alignment ent 1) (vla-put-TextAlignmentPoint ent pt)))
         (if (/= (nth 6 a) 0.0) (vla-put-Rotation ent (* pi (/ (nth 6 a) 180.0))))
         (vla-put-Layer ent "0")
       )
    )
  )
  (LogMsg (strcat "\\n[SLD-EQ] Defined web block '" blockName "'."))
  (princ)
)

;; Sheet SLD (InsertSheetSld): insert blockName on layoutName's paper space at x,y, uniform scale,
;; then fill its attributes from attrs = (list (cons TAG value) ...).
(defun InsertSheetSldBlock (layoutName blockName x y scale attrs / ref att pair)
  (setq ref (vla-InsertBlock (vla-get-block (GetLayout layoutName)) (vlax-3d-point x y 0.0) blockName scale scale scale 0.0))
  (vla-put-Layer ref "${DEFAULT_SLD_SYMBOLS_CONFIG.layers.symbols.name}")
  (if (= (vla-get-HasAttributes ref) :vlax-true)
    (foreach att (vlax-invoke ref 'GetAttributes)
      (if (setq pair (assoc (strcase (vla-get-TagString att)) attrs))
        (vla-put-TextString att (cdr pair)))
      (vla-put-Layer att "${DEFAULT_SLD_SYMBOLS_CONFIG.layers.text.name}")
    )
  )
  ref
)

;; Sheet SLD feeder wire: open polyline through (x y x y ...) on the wires layer.
(defun DrawSheetSldWire (layoutName coords / arr pl)
  (setq arr (vlax-make-safearray vlax-vbDouble (cons 0 (1- (length coords)))))
  (vlax-safearray-fill arr coords)
  (setq pl (vla-AddLightWeightPolyline (vla-get-block (GetLayout layoutName)) arr))
  (vla-put-Layer pl "${DEFAULT_SLD_SYMBOLS_CONFIG.layers.wires.name}")
  pl
)

;; Sheet SLD circled wire tag: circle radius r at x,y with centered text height h.
(defun DrawSheetSldTag (layoutName x y r h txt / blk c t0 pt)
  (setq blk (vla-get-block (GetLayout layoutName)))
  (setq c (vla-AddCircle blk (vlax-3d-point x y 0.0) r))
  (vla-put-Layer c "${DEFAULT_SLD_SYMBOLS_CONFIG.layers.wires.name}")
  (setq pt (vlax-3d-point x (- y (/ h 2.0)) 0.0)
        t0 (vla-AddText blk txt pt h))
  (vla-put-Alignment t0 1)
  (vla-put-TextAlignmentPoint t0 pt)
  (vla-put-Layer t0 "${DEFAULT_SLD_SYMBOLS_CONFIG.layers.text.name}")
  t0
)

(defun InsertEquipmentSldNode (nodeId kind blockName offsetX parentId rootY scale propValue labelText
                                hasInput inputDx inputDy hasOutput outputDx outputDy attrPairs
                                / parentEntry parentOutX parentOutY px py blockRef effectiveName bbox shiftY r labelY finalX finalY declOutX declOutY exactMath)
  (setq parentEntry (if (and parentId (/= parentId "")) (GetSldNodeBBox parentId) nil))
  (setq exactMath nil)
  (if parentEntry
    (progn
      ;; Parent's real attachment point: its own declared output point if it has one, else the
      ;; center of its measured bounding-box bottom edge.
      (if (and (nth 4 parentEntry) (nth 5 parentEntry))
        (progn (setq parentOutX (nth 4 parentEntry)) (setq parentOutY (nth 5 parentEntry)))
        (progn (setq parentOutX (/ (+ (nth 0 parentEntry) (nth 2 parentEntry)) 2.0)) (setq parentOutY (nth 1 parentEntry)))
      )
      (if hasInput
        (progn
          ;; Exact math: this node's insertion point = parent's real terminal minus this node's
          ;; own declared offset to ITS terminal — no bbox measurement needed to find the spot.
          (setq px (- parentOutX inputDx))
          (setq py (- parentOutY inputDy))
          (setq exactMath T)
          ;; Debug marker at the parent's real terminal — this node's own terminal (px+inputDx,
          ;; py+inputDy) should land exactly on top of it once inserted; if the block ends up
          ;; visually offset from this marker, the block's INSERTION BASE POINT (not this math)
          ;; is the problem — see the [SLD-EQ] ENDPOINT-CHECK log line this call also prints.
          (MarkSldPoint parentOutX parentOutY)
          (LogMsg (strcat "\\n[SLD-EQ] ENDPOINT-CHECK: '" nodeId "' parent terminal=(" (rtos parentOutX 2 4) "," (rtos parentOutY 2 4) ") -> insertion=(" (rtos px 2 4) "," (rtos py 2 4) ")."))
        )
        (progn
          (setq px (+ parentOutX offsetX)) ; fan-out offset from parent's real center
          (setq py parentOutY)              ; this node's top edge lands on parent's real bottom edge
        )
      )
    )
    (progn
      (setq px offsetX)
      (setq py rootY)
    )
  )

  (setq blockRef nil)
  (setq effectiveName blockName)
  (cond
    ((and blockName (/= blockName ""))
     (if (BlockExists blockName)
       (setq blockRef (InsertEquipmentSldBlockRefRaw blockName px py scale))
       (LogMsg (strcat "\\n[SLD-EQ] SKIPPED: Block '" blockName "' not defined — insert skipped."))
     )
    )
  )

  (setq finalX px)
  (setq finalY py)

  (if blockRef
    (progn
      (setq bbox (GetEntityBBox (vlax-vla-object->ename blockRef)))
      ;; Only auto-shift to touch a GUESSED bbox edge when this node's own position wasn't
      ;; already exact — an exact declared-endpoint position is correct as inserted.
      (if (and bbox (not exactMath) parentEntry)
        (progn
          (setq shiftY (- py (nth 3 bbox)))
          (if (> (abs shiftY) 0.0001)
            (progn
              (vl-catch-all-apply 'vla-Move (list blockRef (Pt3 px (nth 3 bbox)) (Pt3 px py)))
              (setq finalY py)
            )
          )
          (setq bbox (GetEntityBBox (vlax-vla-object->ename blockRef)))
        )
      )
      (LogMsg (strcat "\\n[SLD-EQ] OK: '" effectiveName "' placed for " nodeId
                      (cond (exactMath " (exact declared endpoint).") (parentEntry " (touching parent's bbox).") (t "."))))
      (if (and propValue (/= propValue ""))
        (vl-catch-all-apply '(lambda () (SetDynamicBlockPropertyAuto (vlax-vla-object->ename blockRef) propValue)))
      )
      (if attrPairs (SetBlockAttributeTexts blockRef attrPairs))
    )
    (progn
      ;; No block (kind has no symbol, or its definition failed) — draw the placeholder shape, sized
      ;; analytically (we drew it, no bbox query needed) so its top edge also lands at (px, py)
      ;; when following a parent via the bbox-touch fallback.
      (setq r (* 0.6 scale))
      (if (and parentEntry (not exactMath))
        (progn
          (DrawEquipmentSldSymbolByKind kind px (- py r) scale)
          (setq bbox (list (- px (* r 2.5)) (- py (* r 2.0)) (+ px (* r 2.5)) py))
        )
        (progn
          (DrawEquipmentSldSymbolByKind kind px py scale)
          (setq bbox (list (- px (* r 2.5)) (- py (* r 1.0)) (+ px (* r 2.5)) (+ py (* r 1.0))))
        )
      )
    )
  )

  ;; Store this node's real bbox + its own declared world-attachment point (if it has one) —
  ;; whichever a CHILD of this node will read back as "parentEntry" above.
  (setq declOutX (if hasOutput (+ finalX outputDx) nil))
  (setq declOutY (if hasOutput (+ finalY outputDy) nil))
  (if bbox (StoreSldNodeBBox nodeId (list (nth 0 bbox) (nth 1 bbox) (nth 2 bbox) (nth 3 bbox) declOutX declOutY)))

  (setq labelY (if bbox (- (nth 1 bbox) 0.3) (- py 1.0)))
  (if (and labelText (/= labelText "")) (InsertEquipmentSldLabel px labelY labelText))
  (princ)
)

;; Placeholder geometry (no block configured for that kind) — circles/rectangles/mtext letters,
;; the same shape set used elsewhere in this file for other schematic symbols.
(defun DrawEquipmentSldSymbolByKind (kind x y scale / acadObj doc space r pt pt2 c1 c2 pline ptArray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq r (* 0.15 scale))
  (vl-catch-all-apply
    '(lambda ()
       (cond
         ((or (= kind "transformer") (= kind "stepUpTransformer") (= kind "stepDownTransformer"))
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list (- x (* r 0.6)) y 0.0))
          (setq c1 (vla-addcircle space pt (* r 0.75)))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (+ x (* r 0.6)) y 0.0))
          (setq c2 (vla-addcircle space pt2 (* r 0.75)))
          (vla-put-layer c2 "E-SLD-SYMBOLS")
         )
         ((= kind "evCharger")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "${labelsConfig.sld.chargerLetter}"))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "utilityMeter")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "${labelsConfig.sld.meterLetter}"))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "ctCabinet")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.7)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "${labelsConfig.sld.ctCabinetLetter}"))
          (vla-put-height mtextObj (* r 0.55))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "acDisconnect")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle space pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext space pt2 (* r 1.5) "${labelsConfig.sld.acDisconnectLetter}"))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((or (= kind "panel") (= kind "subPanel"))
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x r) (- y r) (+ x r) (- y r) (+ x r) (+ y r) (- x r) (+ y r)))
          (setq pline (vla-addlightweightpolyline space ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
          (DrawEquipmentSldWire x (- y (* r 0.7)) x (+ y (* r 0.7)))
         )
         (t
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x (* r 0.7)) (- y (* r 0.45)) (+ x (* r 0.7)) (- y (* r 0.45)) (+ x (* r 0.7)) (+ y (* r 0.45)) (- x (* r 0.7)) (+ y (* r 0.45))))
          (setq pline (vla-addlightweightpolyline space ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
         )
       )
     )
  )
  (princ)
)

(defun DrawEquipmentSldWire (x1 y1 x2 y2 / acadObj doc space pt1 pt2 lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x1 y1 0.0))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x2 y2 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq lineObj (vla-addline space pt1 pt2))
       (vla-put-layer lineObj "E-SLD-WIRES")
     )
  )
  (princ)
)

(defun InsertEquipmentSldLabel (x y text / acadObj doc space pt mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq mtextObj (vla-addmtext space pt 3.0 text))
       (vla-put-height mtextObj ${FONT_HEIGHT})
       (vla-put-layer mtextObj "E-SLD-SYMBOLS")
     )
  )
  (princ)
)

;; Creates ONE paper-space viewport on layoutName framing the model-space area centered at
;; (centerX, centerY) with the given model-space view height. Activates the viewport (MSpace) to
;; zoom/center it — there's no reliable ActiveX property pair for "model-space look-at point"
;; across BricsCAD versions, so this uses the command line for that one step, wrapped
;; defensively so a prompt-sequence mismatch can't halt the rest of the automation.
(defun CreateEquipmentSldViewport (layoutName centerX centerY viewHeight vpX vpY vpWidth vpHeight / acadObj doc lay pviewport oldCtab pt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (if (not lay)
    (LogMsg (strcat "\\n[SLD-EQ] SKIPPED: Sheet '" layoutName "' not found — viewport not created."))
    (progn
      (setq oldCtab (getvar "CTAB"))
      (vl-catch-all-apply
        '(lambda ()
           (setvar "CMDECHO" 0)
           (setvar "CTAB" layoutName)
           (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
           (vlax-safearray-fill pt (list vpX vpY 0.0))
           (setq pviewport (vla-AddPViewport (vla-get-block lay) pt vpWidth vpHeight))
           (vla-put-layer pviewport "E-SLD-VIEWPORT")
           (vla-Display pviewport :vlax-true)
           (vla-put-MSpace doc :vlax-true)
           (vla-put-ActivePViewport lay pviewport)
           (command "_.zoom" "_center" (strcat (rtos centerX 2 4) "," (rtos centerY 2 4) ",0") (rtos viewHeight 2 4))
           (vla-put-MSpace doc :vlax-false)
         )
      )
      (vl-catch-all-apply '(lambda () (setvar "CTAB" oldCtab)))
      (if pviewport
        (LogMsg (strcat "\\n[SLD-EQ] OK: Created viewport on " layoutName " framing the model-space SLD."))
        (LogMsg (strcat "\\n[SLD-EQ] FAILED: Could not create viewport on " layoutName "."))
      )
    )
  )
  (princ)
)

(defun WriteVerificationReport (/ f reportPath)
  (setq reportPath (strcat (getvar "DWGPREFIX") "verification_report.txt"))
  (setq f (open reportPath "w"))
  (if f
    (progn
      (write-line "=== AUTOLISP GENERATION VERIFICATION REPORT ===" f)
      (write-line (strcat "Drawing: " (getvar "DWGNAME")) f)
      (write-line "" f)
      (if *RunLog*
        (foreach line (reverse *RunLog*)
          (write-line line f)
        )
        (write-line "(No warnings or notable events logged this run.)" f)
      )
      (close f)
      (princ (strcat "\\n\\nVerification report written to: " reportPath))
    )
    (princ (strcat "\\nWarning: Could not write verification report to " reportPath))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: GetLayout
;; Description: Retrieves a layout object by name (case-insensitive).
;; Arguments:   name (STR) - Name of the layout.
;; Returns:     The layout object if found, nil otherwise.
;; ==========================================================================
(defun GetLayout (name / acadObj doc layouts found)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq found nil)
  (vlax-for lay layouts
    (if (= (strcase (vla-get-name lay)) (strcase name))
      (setq found lay)
    )
  )
  found
)

;; ==========================================================================
;; FUNCTION: LayoutExists
;; Description: Checks if a layout exists within the active document.
;; Arguments:   name (STR) - Name of the layout to verify (case-insensitive).
;; Returns:     T if the layout exists, nil otherwise.
;; ==========================================================================
(defun LayoutExists (name)
  (if (GetLayout name) t nil)
)

;; ==========================================================================
;; FUNCTION: DeleteExistingLayouts
;; Description: Deletes all Paper Space layouts in the active drawing, 
;;              excluding the "Model" tab.
;; Arguments:   None
;; Returns:     None
;; ==========================================================================
(defun DeleteExistingLayouts (/ acadObj doc layouts lay name layoutsToDelete tempLay deleteResult layoutBlock entsToErase ent)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  
  (princ "\\nPreparing drawing for clean rebuilding...")
  
  ;; Create a temporary layout to hold the paper space requirement
  (setq tempLay (vla-add layouts "CAD_Automation_Temp"))
  (vla-put-activelayout doc tempLay)
  
  ;; Collect all other paper space layout objects
  (setq layoutsToDelete '())
  (vlax-for lay layouts
    (setq name (vla-get-name lay))
    (if (and (/= (strcase name) "MODEL")
             (/= (strcase name) "CAD_AUTOMATION_TEMP"))
      (setq layoutsToDelete (cons lay layoutsToDelete))
    )
  )
  
  ;; Delete all other layouts — if a layout can't be deleted (e.g. it's the ACTIVE tab in
  ;; BricsCAD when MAIN runs, which some CAD builds refuse to delete despite tempLay being made
  ;; active above), fall back to erasing every entity inside it directly, so stale content from a
  ;; previous run (like an old MTEXT block at its old coordinate) never survives a regenerate —
  ;; only the layout TAB itself would remain, and CreateLayouts repopulates it fresh either way.
  (foreach lay layoutsToDelete
    (princ (strcat "\\nDeleting layout: " (vla-get-name lay) "..."))
    (setq deleteResult (vl-catch-all-apply 'vla-delete (list lay)))
    (if (vl-catch-all-error-p deleteResult)
      (progn
        (LogMsg (strcat "\\n[LAYOUT] WARNING: Could not delete layout '" (vla-get-name lay) "' (" (vl-catch-all-error-message deleteResult) ") — erasing its contents directly instead."))
        (vl-catch-all-apply
          '(lambda ()
             (setq layoutBlock (vla-get-block lay))
             (setq entsToErase '())
             (vlax-for ent layoutBlock (setq entsToErase (cons ent entsToErase)))
             (foreach ent entsToErase (vl-catch-all-apply 'vla-delete (list ent)))
           )
        )
      )
    )
  )
  (princ "\\nCleanup of old layouts complete.")
  (princ)
)

;; ==========================================================================
;; FUNCTION: ConfigureLayout
;; Description: Configures the layout page setup (plotter, paper size, scale, etc.)
;;              by copying from Page Setup "T-1" if it exists, or manually 
;;              applying the properties from the screenshot configuration.
;; Arguments:   name (STR) - Name of the layout to configure.
;; Returns:     None
;; ==========================================================================
(defun ConfigureLayout (name / acadObj doc layouts lay plotConfigs setup origin)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout name))
  
  (princ (strcat "\\nConfiguring page setup for layout: " name))
  
  ;; Try to copy from Page Setup "T-1" first
  (setq plotConfigs (vla-get-plotconfigurations doc))
  (setq setup nil)
  (vl-catch-all-apply
    '(lambda ()
       (setq setup (vla-item plotConfigs "T-1"))
     )
  )
  
  (if setup
    (progn
      (princ "\\nCopying settings from Page Setup 'T-1'...")
      (vla-copyfrom lay setup)
    )
    (progn
      (princ "\\nPage Setup 'T-1' not found. Applying settings manually...")
      
      ;; 1. Set Printer / Plotter configuration (try primary config, fallback to secondary)
      (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-put-configname (list lay "${pageSetupConfig.plotterConfigName}")))
        (vl-catch-all-apply 'vla-put-configname (list lay "${pageSetupConfig.plotterConfigNameFallback}"))
      )

      ;; 2. Set Paper size
      (vl-catch-all-apply 'vla-put-canonicalmedianame (list lay "${pageSetupConfig.paperSize}"))

      ;; 3. Set Paper units (0 = Inches, 1 = Millimeters)
      (vl-catch-all-apply 'vla-put-paperunits (list lay ${PAPER_UNITS_CODE}))

      ;; 4. Set Drawing orientation (0/1/2/3 = 0/90/180/270 degrees)
      (vl-catch-all-apply 'vla-put-plotrotation (list lay ${PLOT_ROTATION_CODE}))

      ;; 5. Set Plot area to Layout (5 = acLayout)
      (vl-catch-all-apply 'vla-put-plottype (list lay 5))

      ;; 6. Set Plot scale to custom scale
      (vl-catch-all-apply 'vla-SetCustomScale (list lay ${pageSetupConfig.plotScale.numerator} ${pageSetupConfig.plotScale.denominator}))

      ;; 7. Set Plot offset
      (setq origin (vlax-make-safearray vlax-vbDouble '(0 . 1)))
      (vlax-safearray-fill origin '(${pageSetupConfig.plotOffset.x} ${pageSetupConfig.plotOffset.y}))
      (vl-catch-all-apply 'vla-put-plotorigin (list lay origin))

      ;; 8. Set Plot Options
      (vl-catch-all-apply 'vla-put-plotwithlineweights (list lay ${pageSetupConfig.plotWithLineweights ? ":vlax-true" : ":vlax-false"}))
      (vl-catch-all-apply 'vla-put-plotwithplotstyles (list lay ${pageSetupConfig.plotWithPlotStyles ? ":vlax-true" : ":vlax-false"}))
      (vl-catch-all-apply 'vla-put-plotpaperspacelast (list lay ${pageSetupConfig.plotPaperspaceLast ? ":vlax-true" : ":vlax-false"}))
      (vl-catch-all-apply 'vla-put-stylesheet (list lay "${pageSetupConfig.styleSheet}"))
    )
  )
  (vl-catch-all-apply 'vla-refreshplotdevice (list lay))
  (princ)
)

;; ==========================================================================
;; FUNCTION: AddTextToLayout
;; Description: Adds an MText object to the Paper Space of a specified layout.
;; Arguments:   layoutName (STR) - Name of layout.
;;              textString (STR) - Text content.
;;              x (REAL) - X-coordinate.
;;              y (REAL) - Y-coordinate.
;;              height (REAL) - Text height.
;; Returns:     None
;; ==========================================================================
(defun AddTextToLayout (layoutName textString x y height width / acadObj doc layouts lay block pt txt targetHeight targetWidth clampedX clampedY)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  ;; Clamp X and Y coordinates to stay inside sheet border (0.625 to 31.500 for X, 0.625 to 23.625 (top border) for Y)
  (setq clampedX (max 0.625 (min 31.500 x)))
  (setq clampedY (max 0.625 (min 23.625 y)))

  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list clampedX clampedY 0.0))
  
  (if (and height (> height 0.0))
    (setq targetHeight height)
    (setq targetHeight ${FONT_HEIGHT_LARGE})
  )
  
  (if (and width (> width 0.0))
    (setq targetWidth width)
    (setq targetWidth 9.5)
  )
  
  (vl-catch-all-apply
    '(lambda ()
       (setq txt (vla-addmtext block pt targetWidth textString))
       (vla-put-height txt targetHeight)
       ;; Top-Left attachment point so text flows cleanly down and right inside the border
       (vla-put-attachmentpoint txt 1) ; 1 = acAttachmentPointTopLeft
       (vla-put-insertionpoint txt pt)
     )
  )
  (setq *LastAddedText* txt) ; lets a caller restyle it (see StyleMText)
  (princ)
)

;; ==========================================================================
;; FUNCTION: AddStackedTextToLayout
;; Description: Top-left MTEXT at (x, *G02StackY*), then moves *G02StackY* to just below the
;;              text's real bottom edge plus gap, so the next call stacks under it.
;; ==========================================================================
(defun AddStackedTextToLayout (layoutName textString x height width lineSpacing gap / block pt txt minPt maxPt)
  (EnsureTextStyleNotes)
  (setq block (vla-get-block (GetLayout layoutName)))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x *G02StackY* 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq txt (vla-addmtext block pt width textString))
       (vl-catch-all-apply 'vla-put-stylename (list txt "${FONT_STYLE}"))
       (vla-put-height txt height)
       (vl-catch-all-apply 'vla-put-linespacingstyle (list txt 2)) ; 2 = exactly
       (vl-catch-all-apply 'vla-put-linespacingfactor (list txt lineSpacing))
       (vla-put-attachmentpoint txt 1)
       (vla-put-insertionpoint txt pt)
       (vla-GetBoundingBox txt 'minPt 'maxPt)
       (setq *G02StackY* (- (cadr (vlax-safearray->list minPt)) gap))
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: AddNumberedNotesToLayout
;; Description: Numbered notes as two top-left MTEXTs per item — the label ("1." / "a.") and the
;;              note text in its own narrower column — so wrapped lines stay aligned under the
;;              text (BricsCAD ignores MTEXT \\pxi hanging indents). Items stack top to bottom from
;;              y, each starting itemGap below the previous text's real bottom edge.
;; Arguments:   items (LIST of (label text level)), level 0 = numbered, 1 = lettered sub-item;
;;              x = box left edge, y = top of the first item, boxWidth, height, lineSpacing;
;;              cols = (numberX textX subNumberX subTextX rightMargin), inches from x.
;; ==========================================================================
(defun AddNumberedNotesToLayout (layoutName items x y boxWidth height lineSpacing cols itemGap / block yCur item nx tx lblTxt bodyTxt minPt maxPt)
  (EnsureTextStyleNotes)
  (setq block (vla-get-block (GetLayout layoutName)))
  (setq yCur y)
  (foreach item items
    (if (= (caddr item) 1)
      (setq nx (+ x (nth 2 cols)) tx (+ x (nth 3 cols)))
      (setq nx (+ x (nth 0 cols)) tx (+ x (nth 1 cols)))
    )
    (vl-catch-all-apply
      '(lambda ()
         (setq lblTxt (AddNoteMText block nx yCur (- tx nx) (car item) height lineSpacing))
         (setq bodyTxt (AddNoteMText block tx yCur (- (+ x boxWidth) (nth 4 cols) tx) (cadr item) height lineSpacing))
         (vla-GetBoundingBox bodyTxt 'minPt 'maxPt)
         (setq yCur (- (cadr (vlax-safearray->list minPt)) itemGap))
       )
    )
  )
  (princ)
)

;; Top-left MTEXT at (x, y), given width, in the notes style/height with exact line spacing.
(defun AddNoteMText (block x y width textString height lineSpacing / pt txt)
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (setq txt (vla-addmtext block pt width textString))
  (vl-catch-all-apply 'vla-put-stylename (list txt "${FONT_STYLE}"))
  (vla-put-height txt height)
  (vl-catch-all-apply 'vla-put-linespacingstyle (list txt 2)) ; 2 = exactly
  (vl-catch-all-apply 'vla-put-linespacingfactor (list txt lineSpacing))
  (vla-put-attachmentpoint txt 1)
  (vla-put-insertionpoint txt pt)
  txt
)

;; ==========================================================================
;; FUNCTION: InsertNotesMTextAt
;; Description: Inserts structured notes MText block into layout with bold header and clean paragraph line breaks.
;; Arguments:   layoutName (STR) - Target layout name.
;;              headerText (STR) - "NOTE:" or "NOTES:".
;;              notesList (LIST) - List of string note points.
;;              x, y (REAL) - Top-left insertion coordinates.
;;              boxWidth (REAL) - Width of text column for wrapping.
;; Returns:     None
;; ==========================================================================
(defun InsertNotesMTextAt (layoutName headerText notesList x y boxWidth / acadObj doc lay block pt txt targetWidth textStr lineIdx clampedX clampedY)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (if lay
    (progn
      (setq block (vla-get-block lay))
      (setq clampedX (max 0.625 (min 31.500 x)))
      (setq clampedY (max 0.625 (min 23.000 y)))
      (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
      (vlax-safearray-fill pt (list clampedX clampedY 0.0))
      
      ;; Bold + underlined Verdana header, same convention InsertOcpdCalculation/
      ;; InsertWireCalculation's own JS-built header line uses (\\L starts underline, \\l ends
      ;; it), so Notes reads as the same family of calc text on the sheet instead of a visibly
      ;; different font/size/style.
      ;; No trailing \\P here — each numbered item below starts with its own \\P, so a break here
      ;; too left a blank line between the header and item 1.
      (setq textStr (strcat "{\\\\f${FONT_FACE}|b1|i0|c0|p34;\\\\L" headerText "\\\\l}"))
      ;; Numbered items: hanging indent (number, tab, wrapped lines aligned under the text) and
      ;; justified — same paragraph settings as every other notes block (coordinates.json
      ;; g02StackedColumn.paragraph).
      (setq lineIdx 1)
      (foreach noteItem notesList
        (setq textStr (strcat textStr "\\\\P\\\\pxi-${NOTES_PARA_INDENT},l${NOTES_PARA_INDENT},${coordinatesConfig.g02StackedColumn.paragraph.justify ? "qj" : "ql"},t${NOTES_PARA_INDENT};" (itoa lineIdx) "." (chr 9) noteItem))
        (setq lineIdx (1+ lineIdx))
      )

      (if (and boxWidth (> boxWidth 0.0))
        (setq targetWidth boxWidth)
        (setq targetWidth 9.5)
      )

      (vl-catch-all-apply
        '(lambda ()
           ;; Same text style/height as InsertOcpdCalculation/InsertWireCalculation (Verdana
           ;; "${FONT_STYLE}" style, 0.125" height) — Notes previously used neither, so it stood
           ;; out at a different size/font next to the OCPD/Wire Calc text on the same sheet.
           (EnsureTextStyleNotes)
           (setq txt (vla-addmtext block pt targetWidth textStr))
           (vla-put-stylename txt "${FONT_STYLE}")
           (vla-put-attachmentpoint txt 1) ; 1 = acAttachmentPointTopLeft
           (vla-put-insertionpoint txt pt)
         )
      )
      ;; Same text height / line spacing as every other notes block.
      (StyleMText txt ${coordinatesConfig.g01NotesBox.textHeight} ${coordinatesConfig.g02StackedColumn.lineSpacingFactor})
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: BlockExists
;; Description: Checks if a block definition exists in the active drawing.
;; Arguments:   name (STR) - Name of the block to verify.
;; Returns:     T if it exists, nil otherwise.
;; ==========================================================================
(defun BlockExists (name / acadObj doc blocks exists)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq blocks (vla-get-blocks doc))
  (setq exists nil)
  (vl-catch-all-apply
    '(lambda ()
       (if (vla-item blocks name)
         (setq exists t)
       )
     )
  )
  exists
)

;; ==========================================================================
;; FUNCTION: EraseElementAtCoordinate
;; Description: Erases any block, text, or table entity located near (x, y) 
;;              in the specified layout when hidden from the web interface.
;; Arguments:   layoutName (STR) - Target layout name.
;;              x, y (REAL) - Coordinates in inches.
;; Returns:     None
;; ==========================================================================
(defun EraseElementAtCoordinate (layoutName x y / acadObj doc lay blockObj item pt px py)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (if lay
    (progn
      (setq blockObj (vla-get-block lay))
      (vlax-for item blockObj
        (if (vlax-property-available-p item 'InsertionPoint)
          (progn
            (setq pt (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint item))))
            (setq px (car pt))
            (setq py (cadr pt))
            (if (and (< (abs (- px x)) 1.2) (< (abs (- py y)) 1.2))
              (vl-catch-all-apply 'vla-delete (list item))
            )
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawVerticalLineAt
;; Description: Draws a vertical divider line in Paper Space at x from y1 to y2.
;; ==========================================================================
(defun DrawVerticalLineAt (layoutName x y1 y2 / acadObj doc layouts lay block pt1 pt2)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x y1 0.0))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x y2 0.0))
  (vl-catch-all-apply '(lambda () (vla-AddLine block pt1 pt2)))
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertSimpleTitledBoxAt
;; Description: Draws a plain bordered box with a bold, centered title in a 0.4375"-tall top
;;              strip (divided from the body by a horizontal line) — used instead of a Table
;;              object for boxes that don't need real rows/columns (Location Map, General
;;              Notes, Engineering Scope of Work, Vicinity Map). A Table's row height silently
;;              auto-fits to content in ways that could grow it taller than requested; a plain
;;              polyline + line + MTEXT has no such behavior — its size is always exactly what's
;;              requested. Drawn fresh on every regenerate, same convention as the sheet border
;;              and logo box (not de-duplicated).
;; Arguments:   layoutName (STR), x, y (REAL) - top-left corner.
;;              width, height (REAL) - box size.
;;              title (STR) - bold, centered title text.
;;              bodyText (STR or nil) - optional left-aligned MTEXT content below the divider.
;;              skipBottomEdge (T or nil) - when T, only the left/top/right edges are drawn (no
;;                bottom segment) because this box sits flush against the sheet's own border
;;                line, which already draws that edge — two coincident lines there would double
;;                up/look like an overlap.
;; Returns:     None
;; ==========================================================================
(defun InsertSimpleTitledBoxAt (layoutName x y width height title bodyText skipBottomEdge / titleH dividerY block pts ptArray pline pt titleTxt bodyTxt)
  (setq titleH 0.4375)
  (setq dividerY (- y titleH))
  (setq block (vla-get-block (GetLayout layoutName)))
  (if skipBottomEdge
    (vl-catch-all-apply
      '(lambda ()
         (setq pts (list x (- y height) x y (+ x width) y (+ x width) (- y height)))
         (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
         (vlax-safearray-fill ptArray pts)
         (setq pline (vla-addlightweightpolyline block ptArray))
         (vla-put-layer pline "0")
       )
    )
    (DrawSheetBorderRect layoutName x (- y height) (+ x width) y)
  )
  (DrawLineOnLayoutIfMissing layoutName x dividerY (+ x width) dividerY)
  (vl-catch-all-apply
    '(lambda ()
       (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
       (vlax-safearray-fill pt (list (+ x (/ width 2.0)) (- y (/ titleH 2.0)) 0.0))
       (setq titleTxt (vla-addmtext block pt width (strcat "{\\\\f${FONT_FACE}|b1;" title "}")))
       (vla-put-height titleTxt ${TABLE_TEXT_HEIGHT})
       (vla-put-attachmentpoint titleTxt 5)
       (vla-put-insertionpoint titleTxt pt)
     )
  )
  (if bodyText
    (vl-catch-all-apply
      '(lambda ()
         (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
         (vlax-safearray-fill pt (list (+ x 0.1250) (- dividerY 0.1250) 0.0))
         (setq bodyTxt (vla-addmtext block pt (- width 0.2500) bodyText))
         (vla-put-height bodyTxt ${TABLE_TEXT_HEIGHT})
         (vla-put-attachmentpoint bodyTxt 1)
         (vla-put-insertionpoint bodyTxt pt)
       )
    )
  )
  (setq *LastTitledBoxBody* bodyTxt) ; lets a caller restyle this box's body (see StyleMText)
  (princ)
)

;; ==========================================================================
;; FUNCTION: StyleMText
;; Description: Sets an MTEXT's text style, height and exact line spacing factor. nil-safe.
;; ==========================================================================
(defun StyleMText (txt height lineSpacing)
  (if txt
    (progn
      (EnsureTextStyleNotes)
      (vl-catch-all-apply 'vla-put-stylename (list txt "${FONT_STYLE}"))
      (vl-catch-all-apply 'vla-put-height (list txt height))
      (vl-catch-all-apply 'vla-put-linespacingstyle (list txt 2)) ; 2 = exactly
      (vl-catch-all-apply 'vla-put-linespacingfactor (list txt lineSpacing))
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DeleteTablesByTitleAtX
;; Description: Deletes every table at insertion x whose title cell contains titlePlain — how
;;              stacked tables (whose y depends on the tables above them) replace old copies.
;; ==========================================================================
(defun DeleteTablesByTitleAtX (layoutName x titlePlain / ent t0 toDelete)
  (vlax-for ent (vla-get-block (GetLayout layoutName))
    (if (and (= (vla-get-objectname ent) "AcDbTable")
             (equal (car (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent)))) x 0.01)
             (setq t0 (vl-catch-all-apply 'vla-GetText (list ent 0 0)))
             (not (vl-catch-all-error-p t0))
             (vl-string-search (strcase titlePlain) (strcase t0)))
      (setq toDelete (cons ent toDelete))
    )
  )
  (foreach ent toDelete (vl-catch-all-apply 'vla-delete (list ent)))
  (princ)
)

;; ==========================================================================
;; FUNCTION: StackAfterLastTable
;; Description: Moves *G02TableY* to gap below the real bottom edge of *LastTable* (the table
;;              the previous Insert...TableAt call drew), so the next table stacks under it.
;; ==========================================================================
(defun StackAfterLastTable (gap / ins)
  (if *LastTable*
    (progn
      (setq ins (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint *LastTable*))))
      (setq *G02TableY* (- (cadr ins) (vla-get-height *LastTable*) gap))
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: MaxTextWidth
;; Description: Widest rendered width of a list of plain strings at height h in text style
;;              styleName (via textbox), used to fit table columns to their content.
;; ==========================================================================
(defun MaxTextWidth (strs h styleName / w tb s)
  (setq w 0.0)
  (foreach s strs
    (if (and s (/= s ""))
      (progn
        (setq tb (vl-catch-all-apply 'textbox (list (list (cons 1 s) (cons 40 h) (cons 7 styleName)))))
        (if (and tb (not (vl-catch-all-error-p tb)))
          (setq w (max w (- (car (cadr tb)) (car (car tb)))))
        )
      )
    )
  )
  w
)

;; ==========================================================================
;; FUNCTION: InsertBorderlessListTableAt
;; Description: 2-column list table with every gridline hidden (e.g. G-02 abbreviations).
;;              Rebuilt on every run (any table already at x,y is deleted first).
;; Arguments:   layoutName (STR), x, y (REAL) - top-left corner.
;;              title (STR) - title row text (MTEXT codes allowed), left aligned.
;;              colWidths (LIST of 2 REAL), titleH, rowH, textH, marginV, marginH (REAL).
;;              rows (LIST of (colA colB)).
;; ==========================================================================
(defun InsertBorderlessListTableAt (layoutName x y title titlePlain colWidths titleH rowH textH marginV marginH rows / existing block pt tableObj r c row)
  (EnsureTextStyleNotes)
  (setq *LastTable* nil)
  (DeleteTablesByTitleAtX layoutName x titlePlain)
  ;; nil colWidths = fit each column to its longest text
  (if (not colWidths)
    (setq colWidths
      (list (+ (MaxTextWidth (mapcar 'car rows) textH "${FONT_STYLE}") (* 2 marginH) 0.02)
            (+ (MaxTextWidth (mapcar 'cadr rows) textH "${FONT_STYLE}") (* 2 marginH) 0.02)))
  )
  (setq existing (GetTableAtCoordinate layoutName x y))
  (if existing (vl-catch-all-apply 'vla-delete (list existing)))
  (setq block (vla-get-block (GetLayout layoutName)))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq tableObj (vla-AddTable block pt (1+ (length rows)) 2 rowH (nth 0 colWidths)))
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (vl-catch-all-apply 'vla-put-VertCellMargin (list tableObj marginV))
       (vl-catch-all-apply 'vla-put-HorzCellMargin (list tableObj marginH))
       (vla-SetColumnWidth tableObj 0 (nth 0 colWidths))
       (vla-SetColumnWidth tableObj 1 (nth 1 colWidths))
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 titleH))
       (vla-SetText tableObj 0 0 title)
       (setq r 1)
       (foreach row rows
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r rowH))
         (vl-catch-all-apply 'vla-SetText (list tableObj r 0 (nth 0 row)))
         (vl-catch-all-apply 'vla-SetText (list tableObj r 1 (nth 1 row)))
         (setq r (1+ r))
       )
       ;; Every cell: regular style, text height, left aligned, all four edges hidden.
       ;; Table-level hide per gridline type (1 2 4 8 16 32) x row type (1 2 4) one at a time,
       ;; in case the combined bitmask isn't accepted.
       (vl-catch-all-apply 'vla-SetGridVisibility (list tableObj 63 7 :vlax-false))
       (foreach gt '(1 2 4 8 16 32)
         (foreach rt '(1 2 4)
           (vl-catch-all-apply 'vla-SetGridVisibility (list tableObj gt rt :vlax-false))
         )
       )
       (setq r 0)
       (while (<= r (length rows))
         (setq c 0)
         (while (<= c 1)
           (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r c "${FONT_STYLE}"))
           (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r c textH))
           (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r c 4))
           (vl-catch-all-apply 'vla-SetCellGridVisibility (list tableObj r c 15 :vlax-false))
           (vl-catch-all-apply 'vla-SetGridVisibility2 (list tableObj r c 63 :vlax-false))
           (foreach gt '(1 2 4 8)
             (vl-catch-all-apply 'vla-SetCellGridVisibility (list tableObj r c gt :vlax-false))
           )
           (setq c (1+ c))
         )
         (setq r (1+ r))
       )
       ;; Rows grown while the text was still at the default size don't shrink back on their
       ;; own — re-apply every row height last so all rows end up the same.
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 titleH))
       (setq r 1)
       (while (<= r (length rows))
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r rowH))
         (setq r (1+ r))
       )
       (vl-catch-all-apply 'vla-RecomputeTable (list tableObj))
     )
  )
  (setq *LastTable* tableObj) ; for StackAfterLastTable
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertLegendTableAt
;; Description: Borderless legend table — title row, then one symbol|label column pair per
;;              entry in cols. Symbol cells hold the block itself if the drawing defines it;
;;              a missing block leaves its cell empty.
;;              Rebuilt every run: any earlier table at x whose title matches is deleted first.
;; Arguments:   layoutName (STR), x, y (REAL) - top-left corner. title (STR, MTEXT codes ok),
;;              titlePlain (STR, for matching old copies),
;;              textH rowH symW gap marginV marginH (REAL),
;;              cols (LIST of LIST of (blockName label imagePath)) — imagePath (STR or nil) is
;;              a web-uploaded symbol image attached and fitted in the symbol cell instead of
;;              the block. Earlier runs' legend images (legend.json imageFilePrefix) are deleted.
;; ==========================================================================
(defun InsertLegendTableAt (layoutName x y title titlePlain textH rowH symW gap marginV marginH tableWidth cols / doc block pt tableObj nRows nCols r c ci col item ent t0 lblW lblWs extra f old colX rowTop)
  (EnsureTextStyleNotes)
  (setq *LastTable* nil)
  (setq doc (vla-get-activedocument (vlax-get-acad-object)))
  (setq block (vla-get-block (GetLayout layoutName)))
  (vlax-for ent block
    (if (and (= (vla-get-objectname ent) "AcDbTable")
             (equal (car (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent)))) x 0.01)
             (setq t0 (vl-catch-all-apply 'vla-GetText (list ent 0 0)))
             (not (vl-catch-all-error-p t0))
             (vl-string-search (strcase titlePlain) (strcase t0)))
      (vl-catch-all-apply 'vla-delete (list ent))
    )
  )
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbRasterImage")
      (progn
        (setq f (vl-catch-all-apply 'vla-get-ImageFile (list ent)))
        (if (and (= (type f) 'STR) (vl-string-search (strcase "${legendConfig.imageFilePrefix}") (strcase f)))
          (setq old (cons ent old)))
      )
    )
  )
  (foreach ent old (vl-catch-all-apply 'vla-delete (list ent)))
  ;; Drawn legend symbols (legendSymbols.json) are XData-tagged — only those are deleted before redrawing.
  (EnsureLayerExists "${legendSymbolsConfig.layer.name}" ${legendSymbolsConfig.layer.color})
  (DeleteLegendSymbols block)
  (setq nRows 1)
  (foreach col cols (setq nRows (max nRows (1+ (length col)))))
  (setq nCols (* 2 (length cols)))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq tableObj (vla-AddTable block pt nRows nCols rowH symW))
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (vl-catch-all-apply 'vla-put-VertCellMargin (list tableObj marginV))
       (vl-catch-all-apply 'vla-put-HorzCellMargin (list tableObj marginH))
       ;; Label columns fit their text; with tableWidth set, the leftover (or shortfall) is
       ;; shared equally between the label columns so the table is exactly tableWidth wide.
       (setq lblWs (mapcar '(lambda (col) (+ (MaxTextWidth (mapcar 'cadr col) textH "${FONT_STYLE}") (* 2 marginH) 0.02)) cols))
       (setq extra
         (if tableWidth
           (/ (- tableWidth (* symW (length cols)) (apply '+ lblWs) (* gap (1- (length cols)))) (length cols))
           0.0))
       (setq ci 0)
       (foreach col cols
         (setq lblW (+ (nth ci lblWs) extra))
         (vla-SetColumnWidth tableObj (* 2 ci) symW)
         (vla-SetColumnWidth tableObj (1+ (* 2 ci)) (if (< ci (1- (length cols))) (+ lblW gap) lblW))
         (setq r 1)
         (foreach item col
           (if (and (not (caddr item)) (not (cadddr item)) (BlockExists (car item)))
             (vl-catch-all-apply 'vla-SetBlockTableRecordId
               (list tableObj r (* 2 ci) (vla-get-objectid (vla-item (vla-get-blocks doc) (car item))) :vlax-true))
           )
           (vl-catch-all-apply 'vla-SetText (list tableObj r (1+ (* 2 ci)) (cadr item)))
           (setq r (1+ r))
         )
         (setq ci (1+ ci))
       )
       (vla-SetText tableObj 0 0 title)
       ;; All cells: regular style/height; symbols centered, labels and title left; no gridlines.
       (vl-catch-all-apply 'vla-SetGridVisibility (list tableObj 63 7 :vlax-false))
       (foreach gt '(1 2 4 8 16 32)
         (foreach rt '(1 2 4)
           (vl-catch-all-apply 'vla-SetGridVisibility (list tableObj gt rt :vlax-false))
         )
       )
       (setq r 0)
       (while (< r nRows)
         (setq c 0)
         (while (< c nCols)
           (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r c "${FONT_STYLE}"))
           (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r c textH))
           (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r c (if (and (> r 0) (= (rem c 2) 0)) 5 4)))
           (vl-catch-all-apply 'vla-SetCellGridVisibility (list tableObj r c 15 :vlax-false))
           (vl-catch-all-apply 'vla-SetGridVisibility2 (list tableObj r c 63 :vlax-false))
           (foreach gt '(1 2 4 8)
             (vl-catch-all-apply 'vla-SetCellGridVisibility (list tableObj r c gt :vlax-false))
           )
           (setq c (1+ c))
         )
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r rowH))
         (setq r (1+ r))
       )
       (vl-catch-all-apply 'vla-RecomputeTable (list tableObj))
     )
  )
  ;; Uploaded symbol images: attach, then fit inside the symbol cell (column 2*ci, row r) minus
  ;; the cell margins — cell edges read back from the finished table.
  (if tableObj
    (progn
      (setq ci 0 colX x)
      (foreach col cols
        (setq r 1 rowTop (- y (vla-GetRowHeight tableObj 0)))
        (foreach item col
          ;; Drawn symbol: scaled to fit the symbol cell minus margins, centered.
          (if (cadddr item)
            (vl-catch-all-apply 'DrawLegendSymbol
              (list layoutName "${legendSymbolsConfig.layer.name}"
                (+ colX marginH) (+ (- rowTop (vla-GetRowHeight tableObj r)) marginV)
                (- (vla-GetColumnWidth tableObj (* 2 ci)) (* 2 marginH))
                (- (vla-GetRowHeight tableObj r) (* 2 marginV))
                (cadddr item)))
          )
          (if (caddr item)
            (progn
              (InsertRasterImage layoutName (caddr item) (+ colX marginH) (- rowTop rowH) (- symW (* 2 marginH)))
              (FitLayoutImagesByFile layoutName (strcat (vl-filename-base (caddr item)) (vl-filename-extension (caddr item)))
                (+ colX marginH) (+ (- rowTop (vla-GetRowHeight tableObj r)) marginV)
                (- (vla-GetColumnWidth tableObj (* 2 ci)) (* 2 marginH))
                (- (vla-GetRowHeight tableObj r) (* 2 marginV)))
            )
          )
          (setq rowTop (- rowTop (vla-GetRowHeight tableObj r)) r (1+ r))
        )
        (setq colX (+ colX (vla-GetColumnWidth tableObj (* 2 ci)) (vla-GetColumnWidth tableObj (1+ (* 2 ci)))) ci (1+ ci))
      )
    )
  )
  (setq *LastTable* tableObj) ; for StackAfterLastTable
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLegendSymbol
;; Description: Draws one legend symbol (legendSymbols.json) as linework on its own layer
;;              (drawing's 4th/5th items: layer name + color; else layerName), scaled
;;              uniformly from its w x h design box (origin at center, y up) to fit the box
;;              bx,by (lower-left) bw x bh, centered. drawing = (list w h shapes) — see
;;              legendSymbolLisp in lispGenerator.ts for the shape list format.
;; ==========================================================================
(defun DrawLegendSymbol (layoutName layerName bx by bw bh drawing / block s cx cy ent sh pts flat arr color fill txt)
  (setq block (vla-get-block (GetLayout layoutName)))
  ;; The symbol's own layer (legendSymbols.json layerPerSymbol), created if missing.
  (if (nth 3 drawing)
    (progn
      (setq layerName (nth 3 drawing))
      (EnsureLayerExists layerName (nth 4 drawing))
    )
  )
  (setq s (min (/ bw (car drawing)) (/ bh (cadr drawing)))
        cx (+ bx (/ bw 2.0))
        cy (+ by (/ bh 2.0)))
  (foreach sh (caddr drawing)
    (setq ent nil color nil fill nil)
    (cond
      ((= (car sh) "L")
        (setq color (nth 5 sh)
              ent (vla-AddLine block
                    (vlax-3d-point (+ cx (* s (nth 1 sh))) (+ cy (* s (nth 2 sh))) 0.0)
                    (vlax-3d-point (+ cx (* s (nth 3 sh))) (+ cy (* s (nth 4 sh))) 0.0))))
      ((= (car sh) "P")
        (setq color (nth 2 sh) fill (nth 3 sh) pts (nth 4 sh) flat nil)
        (while pts
          (setq flat (append flat (list (+ cx (* s (car pts))) (+ cy (* s (cadr pts))))))
          (setq pts (cddr pts)))
        (setq arr (vlax-make-safearray vlax-vbDouble (cons 0 (1- (length flat)))))
        (vlax-safearray-fill arr flat)
        (setq ent (vla-AddLightWeightPolyline block arr))
        (if (nth 1 sh) (vla-put-Closed ent :vlax-true)))
      ((= (car sh) "C")
        (setq color (nth 4 sh) fill (nth 5 sh)
              ent (vla-AddCircle block (vlax-3d-point (+ cx (* s (nth 1 sh))) (+ cy (* s (nth 2 sh))) 0.0) (* s (nth 3 sh)))))
      ((= (car sh) "A")
        (setq color (nth 6 sh)
              ent (vla-AddArc block (vlax-3d-point (+ cx (* s (nth 1 sh))) (+ cy (* s (nth 2 sh))) 0.0) (* s (nth 3 sh))
                    (* pi (/ (nth 4 sh) 180.0)) (* pi (/ (nth 5 sh) 180.0)))))
      ((= (car sh) "T")
        (setq color (nth 5 sh)
              ent (vla-AddMText block (vlax-3d-point (+ cx (* s (nth 1 sh))) (+ cy (* s (nth 2 sh))) 0.0) 0.0 (nth 4 sh)))
        (vl-catch-all-apply 'vla-put-StyleName (list ent "${FONT_STYLE}"))
        (vla-put-Height ent (* s (nth 3 sh)))
        (vla-put-AttachmentPoint ent 5)
        (vla-put-InsertionPoint ent (vlax-3d-point (+ cx (* s (nth 1 sh))) (+ cy (* s (nth 2 sh))) 0.0)))
    )
    (if ent
      (progn
        (vla-put-Layer ent layerName)
        (if color (vla-put-Color ent color))
        (TagLegendSymbol ent)
        (if fill (LegendSolidFill block ent fill layerName))
      )
    )
  )
  (princ)
)

;; SOLID hatch inside a closed boundary entity (polyline/circle), on layerName in color.
(defun LegendSolidFill (block boundary color layerName / h loop)
  (vl-catch-all-apply
    '(lambda ()
       (setq h (vla-AddHatch block 1 "SOLID" :vlax-true)) ; 1 = predefined pattern
       (setq loop (vlax-make-safearray vlax-vbObject '(0 . 0)))
       (vlax-safearray-fill loop (list boundary))
       (vla-AppendOuterLoop h loop)
       (vla-Evaluate h)
       (vla-put-Layer h layerName)
       (vla-put-Color h color)
       (TagLegendSymbol h)
     )
  )
)

;; XData tag (legendSymbols.json xdataApp) marking an entity as a drawn legend symbol.
(defun TagLegendSymbol (obj)
  (regapp "${legendSymbolsConfig.xdataApp}")
  (vl-catch-all-apply 'entmod
    (list (append (entget (vlax-vla-object->ename obj)) (list (list -3 (list "${legendSymbolsConfig.xdataApp}" (cons 1000 "LEGEND")))))))
)

;; Deletes every entity in blk tagged by TagLegendSymbol (any entity type) — previous run's symbols.
(defun DeleteLegendSymbols (blk / old)
  (vlax-for ent blk
    (if (cdr (assoc -3 (entget (vlax-vla-object->ename ent) (list "${legendSymbolsConfig.xdataApp}"))))
      (setq old (cons ent old)))
  )
  (foreach e old (vl-catch-all-apply 'vla-delete (list e)))
)

;; ==========================================================================
;; FUNCTION: InsertKeyTableAt
;; Description: 2-column key table (e.g. G-02 conductor insulation key). Rebuilt on every run
;;              (any table already at x,y is deleted first) so config edits always show up.
;; Arguments:   layoutName (STR), x, y (REAL) - top-left corner.
;;              title (STR) - bold title row text.
;;              colWidths (LIST of 2 REAL), titleH (REAL) - title row height.
;;              rows (LIST) - each (kind colA colB height): kind "S" = merged bold centered
;;                heading, "D" = label/value row (left aligned), "N" = merged left-aligned note.
;; ==========================================================================
(defun InsertKeyTableAt (layoutName x y bottomY title colWidths titleH textH marginV marginH tableWidth rows / existing block pt tableObj width r row kind c0 c1 headW tblH ent t0)
  (EnsureTextStyleNotes)
  (setq *LastTable* nil)
  (DeleteTablesByTitleAtX layoutName x title)
  (EnsureTextStyleNotesBold)
  ;; nil colWidths = fit: label/value columns to their longest text, widened if a merged
  ;; heading (or the title) needs more room than the two columns give.
  (if (not colWidths)
    (progn
      (setq c0 (+ (MaxTextWidth (mapcar 'cadr (vl-remove-if-not '(lambda (rw) (= (car rw) "D")) rows)) textH "${FONT_STYLE}") (* 2 marginH) 0.02))
      (setq c1 (+ (MaxTextWidth (mapcar 'caddr (vl-remove-if-not '(lambda (rw) (= (car rw) "D")) rows)) textH "${FONT_STYLE}") (* 2 marginH) 0.02))
      (setq headW (+ (MaxTextWidth (cons title (mapcar 'cadr (vl-remove-if-not '(lambda (rw) (= (car rw) "S")) rows))) textH "${FONT_STYLE}-Bold") (* 2 marginH) 0.02))
      (if (< (+ c0 c1) headW) (setq c1 (- headW c0)))
      (setq colWidths (list c0 c1))
    )
  )
  ;; tableWidth set: label column keeps its width, the value column takes the rest.
  (if tableWidth (setq colWidths (list (nth 0 colWidths) (- tableWidth (nth 0 colWidths)))))
  (setq existing (GetTableAtCoordinate layoutName x y))
  (if existing (vl-catch-all-apply 'vla-delete (list existing)))
  (setq block (vla-get-block (GetLayout layoutName)))
  ;; Bottom-anchored tables move with their own height, so also delete any earlier copy at this
  ;; x whose title cell carries the same title.
  (if bottomY
    (vlax-for ent block
      (if (and (= (vla-get-objectname ent) "AcDbTable")
               (equal (car (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent)))) x 0.01)
               (setq t0 (vl-catch-all-apply 'vla-GetText (list ent 0 0)))
               (not (vl-catch-all-error-p t0))
               (vl-string-search (strcase title) (strcase t0)))
        (vl-catch-all-apply 'vla-delete (list ent))
      )
    )
  )
  (setq width (apply '+ colWidths))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq tableObj (vla-AddTable block pt (1+ (length rows)) 2 titleH (/ width 2.0)))
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (FormatTableRows tableObj 4)
       (vl-catch-all-apply 'vla-put-VertCellMargin (list tableObj marginV))
       (vl-catch-all-apply 'vla-put-HorzCellMargin (list tableObj marginH))
       (vla-SetColumnWidth tableObj 0 (nth 0 colWidths))
       (vla-SetColumnWidth tableObj 1 (nth 1 colWidths))
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 titleH))
       (vla-SetText tableObj 0 0 title)
       (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj 0 0 textH))
       (setq r 1)
       (foreach row rows
         (setq kind (nth 0 row))
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r (nth 3 row)))
         (cond
           ((= kind "S")
            (vl-catch-all-apply 'vla-MergeCells (list tableObj r r 0 1))
            (vl-catch-all-apply 'vla-SetText (list tableObj r 0 (nth 1 row)))
            (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r 0 "${FONT_STYLE}-Bold"))
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 0 5))
           )
           ((= kind "N")
            (vl-catch-all-apply 'vla-MergeCells (list tableObj r r 0 1))
            (vl-catch-all-apply 'vla-SetText (list tableObj r 0 (nth 1 row)))
            (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r 0 "${FONT_STYLE}"))
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 0 4))
           )
           (t
            (vl-catch-all-apply 'vla-SetText (list tableObj r 0 (nth 1 row)))
            (vl-catch-all-apply 'vla-SetText (list tableObj r 1 (nth 2 row)))
            (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r 0 "${FONT_STYLE}"))
            (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r 1 "${FONT_STYLE}"))
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 0 4))
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 1 4))
           )
         )
         (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r 0 textH))
         (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r 1 textH))
         (setq r (1+ r))
       )
       ;; Re-apply row heights last (rows grown at the default text size don't shrink back).
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 titleH))
       (setq r 1)
       (foreach row rows
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r (nth 3 row)))
         (setq r (1+ r))
       )
       (vl-catch-all-apply 'vla-RecomputeTable (list tableObj))
       ;; bottomY given: slide the table up/down so its real bottom edge sits on bottomY.
       (if bottomY
         (progn
           (setq tblH (vla-get-height tableObj))
           (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
           (vlax-safearray-fill pt (list x (+ bottomY tblH) 0.0))
           (vla-put-insertionpoint tableObj pt)
         )
       )
     )
  )
  (setq *LastTable* tableObj) ; for StackAfterLastTable
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertRightInfoTableAt
;; Description: Inserts one 7-row, 2-column info table at (x, y) — shared by both the top and
;;              bottom info tables in the right-side title block, since they're the same shape
;;              (just different content/merge pattern/position/row heights). Self-heals a stale
;;              table left over from an older generator version/row-count. rowHeights is a list
;;              of 7 reals (one per row — a normal row is 0.3500", the title row defaults to
;;              0.4375" elsewhere, but this function just uses whatever list it's given). rowAligns
;;              is a list of 7 AcCellAlignment codes (1-9) or nil per row, overriding
;;              InsertCustomTableAt's own Middle Center default for that one row — e.g. Bottom
;;              Center (8) so a row that's also carrying an image overlay doesn't have its own
;;              cell text sitting underneath/behind that image.
;; ==========================================================================
(defun InsertRightInfoTableAt (layoutName x y title header rowsData mergeRanges rowHeights rowAligns / existingTable tableObj totalHeight r h a)
  (setq totalHeight 0)
  (foreach h rowHeights (setq totalHeight (+ totalHeight h)))
  ;; Always rebuilt — reusing an existing table left its old text/merges in place, so project
  ;; edits (system information, scale, date, ...) never reached a drawing that already had one.
  (setq existingTable (GetTableAtCoordinate layoutName x y))
  (if existingTable (vl-catch-all-apply 'vla-delete (list existingTable)))
  ;; One row per rowHeights entry (SYSTEM INFORMATION has 6, the bottom info table 7).
  (InsertCustomTableAt layoutName title x y 3.5000 totalHeight (length rowHeights) 2 (list 1.7500 1.7500) header rowsData nil mergeRanges)
  ;; Apply the real per-row heights/alignment past InsertCustomTableAt's own fixed 0.4375"(row 0)/
  ;; 0.3500"(rows 1-6)/Middle Center defaults.
  (setq tableObj (GetTableAtCoordinate layoutName x y))
  (if tableObj
    (progn
      ;; Title block's own text height (font.json rightTitleBlockTableTextHeight), not the shared
      ;; tableTextHeight FormatTableRows applied. 1 = data, 2 = title, 4 = header rows.
      (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 ${fontConfig.rightTitleBlockTableTextHeight}))
      (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 ${fontConfig.rightTitleBlockTableTextHeight}))
      (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 ${fontConfig.rightTitleBlockTableTextHeight}))
      (setq r 0)
      (foreach h rowHeights
        (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r h))
        (setq r (1+ r))
      )
      (setq r 0)
      (foreach a rowAligns
        (if a
          (progn
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 0 a))
            (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 1 a))
          )
        )
        (setq r (1+ r))
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertBannerTableAt
;; Description: One-column table (e.g. the G-01 top band): one centered row per line, each with
;;              its own text style and height. Rebuilt every run (old table at x,y deleted).
;; Arguments:   layoutName (STR), x, y (REAL) - top-left, width (REAL),
;;              lines (LIST of STR), rowHeights (LIST of REAL), styles (LIST of STR),
;;              textHs (LIST of REAL).
;; ==========================================================================
(defun InsertBannerTableAt (layoutName x y width lines rowHeights styles textHs / existing block pt tableObj r)
  (EnsureTextStyleNotes)
  (EnsureTextStyleNotesBold)
  (setq existing (GetTableAtCoordinate layoutName x y))
  (if existing (vl-catch-all-apply 'vla-delete (list existing)))
  (setq block (vla-get-block (GetLayout layoutName)))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq tableObj (vla-AddTable block pt (length lines) 1 (car rowHeights) width))
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (setq r 0)
       (foreach s lines
         (vl-catch-all-apply 'vla-SetText (list tableObj r 0 s))
         (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r 0 (nth r styles)))
         (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r 0 (nth r textHs)))
         (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r 0 5))
         (setq r (1+ r))
       )
       (setq r 0)
       (foreach h rowHeights (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r h)) (setq r (1+ r)))
       (vl-catch-all-apply 'vla-RecomputeTable (list tableObj))
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertTitleBlockProjectAt
;; Description: Right title block project info + revision history as TWO separate tables:
;;              the revision table (REVISION HISTORY title, REV|DATE|DESCRIPTION header, one row
;;              per revision) with its bottom edge on bottomY (the top of the bottom info table),
;;              and the project table (project line, project name, address, site coordinates)
;;              sitting directly on top of it. Both rebuilt every run (old copies found by
;;              titlePlain / the revision title in their first cell).
;; Arguments:   layoutName (STR), x, bottomY (REAL), titlePlain (STR),
;;              lines (LIST of 5 STR: 4 project lines + REVISION HISTORY title),
;;              headers (LIST of 3 STR), revRows (LIST of (rev date desc)),
;;              colWidths (LIST of 3 REAL), rowHeights (LIST of 6 REAL: 4 project rows, revision
;;              title row, header row), revRowH, textH, nameH (REAL),
;;              revStyle (STR) - text style of the revision rows.
;; ==========================================================================
(defun InsertTitleBlockProjectAt (layoutName x bottomY titlePlain lines headers revRows colWidths rowHeights revRowH textH nameH revStyle / block revTable projTable revTop)
  (EnsureTextStyleNotes)
  (EnsureTextStyleNotesBold)
  (DeleteTablesByTitleAtX layoutName x titlePlain)
  (DeleteTablesByTitleAtX layoutName x (nth 4 lines))
  (setq block (vla-get-block (GetLayout layoutName)))
  ;; Revision history table: title row, header row, revision rows.
  (setq revTable (TitleBlockTableAt block x bottomY colWidths
                   (append (list (list (nth 4 lines))) (list headers) revRows)
                   (append (list (nth 4 rowHeights) (nth 5 rowHeights)) (mapcar '(lambda (rr) revRowH) revRows))
                   (lambda (r) (if (< r 2) "${FONT_STYLE}-Bold" revStyle))
                   (lambda (r) textH)))
  (setq revTop (if revTable (+ bottomY (vla-get-height revTable)) bottomY))
  ;; Project table: 4 merged rows (row 1 = project name, larger text), all bold.
  (setq projTable (TitleBlockTableAt block x revTop colWidths
                    (mapcar 'list (list (nth 0 lines) (nth 1 lines) (nth 2 lines) (nth 3 lines)))
                    (list (nth 0 rowHeights) (nth 1 rowHeights) (nth 2 rowHeights) (nth 3 rowHeights))
                    (lambda (r) "${FONT_STYLE}-Bold")
                    (lambda (r) (if (= r 1) nameH textH))))
  (princ)
)

;; 3-column table whose real bottom edge sits on bottomY. rows: LIST of rows, each either one
;; string (merged across all 3 columns) or 3 strings. styleFn / heightFn: row index -> text
;; style / text height. Returns the table (nil on failure).
(defun TitleBlockTableAt (block x bottomY colWidths rows rowHeights styleFn heightFn / pt tableObj r c row)
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x (+ bottomY (apply '+ rowHeights)) 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq tableObj (vla-AddTable block pt (length rows) 3 (car rowHeights) (nth 0 colWidths)))
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (setq c 0)
       (foreach w colWidths (vla-SetColumnWidth tableObj c w) (setq c (1+ c)))
       (setq r 0)
       (foreach row rows
         (if (= (length row) 1) (vl-catch-all-apply 'vla-MergeCells (list tableObj r r 0 2)))
         (setq c 0)
         (foreach s row
           (vl-catch-all-apply 'vla-SetText (list tableObj r c s))
           (vl-catch-all-apply 'vla-SetCellTextStyle (list tableObj r c (styleFn r)))
           (vl-catch-all-apply 'vla-SetCellTextHeight (list tableObj r c (heightFn r)))
           (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r c 5))
           (setq c (1+ c))
         )
         (setq r (1+ r))
       )
       ;; Row heights last (rows grown at the default text size don't shrink back), then slide
       ;; the table so its real bottom edge sits on bottomY.
       (setq r 0)
       (foreach h rowHeights (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r h)) (setq r (1+ r)))
       (vl-catch-all-apply 'vla-RecomputeTable (list tableObj))
       (vlax-safearray-fill pt (list x (+ bottomY (vla-get-height tableObj)) 0.0))
       (vla-put-insertionpoint tableObj pt)
     )
  )
  tableObj
)

;; ==========================================================================
;; FUNCTION: InsertRightSideTitleBlockAt
;; Description: Inserts the right-side title block at (x, y) — a blank square logo box (the
;;              Client Logo, when one is uploaded), a 7-row info table right below it, and a
;;              second 7-row info table anchored to the sheet's bottom margin. Every row of each
;;              table is merged into one full-width cell except its last row(s), which stay split
;;              into two separate columns (the top table's last 1 row; the bottom table's last 2).
;;              The bottom table's row 1 is 6x a normal row to hold both the Company Logo (a
;;              raster overlay — companyLogoImagePath/X/Y/Width/Height is the fit box above the
;;              company text; the attached image is scaled and centered in it by FitEntityInBoxCenter)
;;              and the Company Information text (that row's own cell text, bottom-aligned so it
;;              sits below the logo instead of behind it); row 2 is 4x a normal row, a free-text
;;              Note. logoImagePath/logoX/logoY/logoWidth are nil unless a logo is set — x/y/width
;;              are precomputed in lispGenerator.ts from the image's real aspect ratio so it's
;;              centered and fully contained inside the box (BricsCAD's -IMAGEATTACH only takes a
;;              width to scale by, not a bounding box to fit within). top/bottomTitle, top/
;;              bottomHeader, top/bottomRowsData, top/bottomMergeRanges and top/bottomRowHeights/
;;              RowAligns are all built in lispGenerator.ts.
;; ==========================================================================
(defun InsertRightSideTitleBlockAt (layoutName x y logoImagePath logoX logoY logoWidth topTitle topHeader topRowsData topMergeRanges topRowHeights topRowAligns bottomTitle bottomHeader bottomRowsData bottomMergeRanges bottomRowHeights bottomRowAligns companyLogoImagePath companyLogoX companyLogoY companyLogoWidth companyLogoHeight / infoTable bottomY bottomTotalHeight h r)
  ;; Logo box — a plain bordered square reserved for the Client Logo, drawn fresh on every
  ;; regenerate (same convention as the sheet border itself, which isn't de-duplicated either).
  (DrawSheetBorderRect layoutName x (- y 3.5000) (+ x 3.5000) y)
  (if logoImagePath
    (progn
      (InsertRasterImage layoutName logoImagePath logoX logoY logoWidth)
      ;; -IMAGEATTACH's width isn't reliable (depends on the image's own resolution units), so
      ;; fit the newest client logo inside the box minus its margin (coordinates.json clientLogo),
      ;; centered — same as the company logo below.
      (FitLayoutImagesByFile layoutName "${CLIENT_LOGO_ASSET_FILE_NAME}" (+ x ${coordinatesConfig.clientLogo.margin.toFixed(4)}) (+ (- y 3.5000) ${coordinatesConfig.clientLogo.margin.toFixed(4)}) ${(3.5 - 2 * coordinatesConfig.clientLogo.margin).toFixed(4)} ${(3.5 - 2 * coordinatesConfig.clientLogo.margin).toFixed(4)})
    )
  )
  ;; Top info table, right below the logo box.
  (InsertRightInfoTableAt layoutName x (- y 3.5000) topTitle topHeader topRowsData topMergeRanges topRowHeights topRowAligns)
  ;; Bottom info table — lands exactly flush with the sheet's bottom border (top-left y is
  ;; 0.3750 + the sum of bottomRowHeights, zero gap below it). Its own last row's bottom gridline
  ;; (both columns) is hidden right after, same fix as the G-01 General Notes/Engineering Scope of
  ;; Work/Vicinity Map tables, so that shared line doesn't double up with the sheet border.
  (setq bottomTotalHeight 0)
  (foreach h bottomRowHeights (setq bottomTotalHeight (+ bottomTotalHeight h)))
  (setq bottomY (+ 0.3750 bottomTotalHeight))
  (InsertRightInfoTableAt layoutName x bottomY bottomTitle bottomHeader bottomRowsData bottomMergeRanges bottomRowHeights bottomRowAligns)
  (if companyLogoImagePath
    (progn
      (InsertRasterImage layoutName companyLogoImagePath companyLogoX companyLogoY companyLogoWidth)
      ;; -IMAGEATTACH's scale isn't a reliable width (it depends on the image's own resolution
      ;; units), and (entlast) isn't reliably the new image — so find the logo image(s) on this
      ;; layout by file name, keep the newest, delete older copies, and fit it into the box.
      (if companyLogoHeight
        (FitLayoutImagesByFile layoutName "${COMPANY_LOGO_ASSET_FILE_NAME}" companyLogoX companyLogoY companyLogoWidth companyLogoHeight)
      )
    )
  )
  (setq infoTable (GetTableAtCoordinate layoutName x bottomY))
  (if infoTable
    (progn
      ;; Last row's bottom edge hidden (it sits on the sheet border). Per-cell methods — the
      ;; table-level vla-SetGridVisibility/vla-SetTextHeight take different arguments and were
      ;; silently failing here.
      (vl-catch-all-apply 'vla-SetCellGridVisibility (list infoTable 6 0 4 :vlax-false))
      (vl-catch-all-apply 'vla-SetCellGridVisibility (list infoTable 6 1 4 :vlax-false))
      ;; Rows 5/6 (SCALE/REV, DATE/sheet number) split the 3.5" table into two 1.75"-wide cells —
      ;; too narrow for the default ${FONT_HEIGHT}" text without wrapping/spilling past the cell.
      ;; DATE ("DATE: M/D/YYYY") is longer than the other three, so it gets an even smaller size
      ;; to keep it on one line instead of wrapping and spilling into the row below.
      (vl-catch-all-apply 'vla-SetCellTextHeight (list infoTable 5 0 ${fontConfig.rightTitleBlockNarrowCellTextHeight}))
      (vl-catch-all-apply 'vla-SetCellTextHeight (list infoTable 5 1 ${fontConfig.rightTitleBlockNarrowCellTextHeight}))
      (vl-catch-all-apply 'vla-SetCellTextHeight (list infoTable 6 0 ${fontConfig.rightTitleBlockDateCellTextHeight}))
      (vl-catch-all-apply 'vla-SetCellTextHeight (list infoTable 6 1 ${fontConfig.rightTitleBlockNarrowCellTextHeight}))
      ;; Rows that grew while the text was still full size don't shrink back on their own —
      ;; re-apply every row height so the table ends flush on the sheet border again.
      (setq r 0)
      (foreach h bottomRowHeights
        (vl-catch-all-apply 'vla-SetRowHeight (list infoTable r h))
        (setq r (1+ r))
      )
      (vl-catch-all-apply 'vla-RecomputeTable (list infoTable))
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: TitleBlockInserted
;; Description: Checks if a title block is already inserted in the layout.
;; Arguments:   layoutName (STR) - Name of layout.
;;              blockName (STR) - Name of the block.
;; Returns:     T if it already exists in layout Paper Space, nil otherwise.
;; ==========================================================================
(defun TitleBlockInserted (layoutName blockName / acadObj doc layouts lay block inserted name)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq inserted nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbBlockReference")
      (progn
        (setq name (vl-catch-all-apply 'vla-get-effectivename (list ent)))
        (if (vl-catch-all-error-p name)
          (setq name (vla-get-name ent))
        )
        (if (= (strcase name) (strcase blockName))
          (setq inserted t)
        )
      )
    )
  )
  inserted
)

;; ==========================================================================
;; FUNCTION: EnsureTextStyleNotes
;; Description: Ensures that the Notes text style exists in the active drawing
;;              with the font file "verdana.ttf", height 0.0, width factor 1.0, and oblique angle 0.0.
;; ==========================================================================
(defun EnsureTextStyleNotes (/ acadObj doc textStyles textStyle)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq textStyles (vla-get-textstyles doc))
  (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-item (list textStyles "${FONT_STYLE}")))
    (progn
      (setq textStyle (vla-add textStyles "${FONT_STYLE}"))
      (vla-put-fontfile textStyle "verdana.ttf")
      (vla-put-height textStyle 0.0)
      (vla-put-width textStyle 1.0)
      (vla-put-obliqueangle textStyle 0.0)
    )
  )
)

;; Bold counterpart of EnsureTextStyleNotes — same Verdana face, requested with the actual Bold
;; flag (SetFont's 2nd arg) so title/header table rows read bold without any per-cell MTEXT
;; format-code hacks (e.g. "{\\b1;...}" baked into the string itself).
(defun EnsureTextStyleNotesBold (/ acadObj doc textStyles textStyle)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq textStyles (vla-get-textstyles doc))
  (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-item (list textStyles "${FONT_STYLE}-Bold")))
    (progn
      (setq textStyle (vla-add textStyles "${FONT_STYLE}-Bold"))
      (vl-catch-all-apply 'vla-SetFont (list textStyle "Verdana" :vlax-true :vlax-false 0 34))
      (vla-put-height textStyle 0.0)
      (vla-put-width textStyle 1.0)
      (vla-put-obliqueangle textStyle 0.0)
    )
  )
)

;; ==========================================================================
;; FUNCTION: FormatTableRows
;; Description: The one shared table-formatting call every Insert*Table function uses instead
;;              of hand-rolling its own style/height/alignment — Title and Header rows always
;;              get the bold style + Middle Center; Data rows get the regular style + whatever
;;              alignment the caller asks for (nil = Middle Center, matching the old default).
;;              Row-type codes are AutoCAD's real AcRowType enum (acDataRow=1, acTitleRow=2,
;;              acHeaderRow=4) — NOT 1/2/4 in Title/Header/Data order, a mislabeling that stayed
;;              invisible as long as every row type was set to the exact same style/height/
;;              alignment; it surfaced as DATA rows turning bold (row-type 1 is really Data, not
;;              Title) the moment Title/Header and Data first needed genuinely different styles.
;; Arguments:   tableObj (OBJ), dataAlign (INT or nil) - AutoCAD cell alignment code for Data
;;              rows: 1-3 Top L/C/R, 4-6 Middle L/C/R, 7-9 Bottom L/C/R.
;; Returns:     None
;; ==========================================================================
(defun FormatTableRows (tableObj dataAlign / )
  (EnsureTextStyleNotes)
  (EnsureTextStyleNotesBold)
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "${FONT_STYLE}-Bold")) ; Title (acTitleRow=2)
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "${FONT_STYLE}-Bold")) ; Header (acHeaderRow=4)
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "${FONT_STYLE}")) ; Data (acDataRow=1)
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 ${TABLE_TEXT_HEIGHT}))
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 ${TABLE_TEXT_HEIGHT}))
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 ${TABLE_TEXT_HEIGHT}))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 (if dataAlign dataAlign 5)))
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertTitleBlock
;; Description: Inserts the title block at (0, 0, 0) on the layout.
;; Arguments:   layoutName (STR) - Name of layout to insert title block on.
;; Returns:     None
;; ==========================================================================
(defun InsertTitleBlock (layoutName / acadObj doc layouts lay block pt name blockRef)
  (setq name "TITLE BLOCK_EV")
  (cond
    ((not (BlockExists name))
     (princ (strcat "\\nWarning: Title block definition '" name "' not found in drawing."))
    )
    ((TitleBlockInserted layoutName name)
     (princ (strcat "\\nTitle block '" name "' already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\\nInserting title block '" name "' on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.0 0.0 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          (setq blockRef (vla-InsertBlock block pt name 1.0 1.0 1.0 0.0))
        )
     )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: CatalogTableInserted
;; Description: Checks if a table with StyleName "Catalog Tables" at the Title Block coordinate
;;              already exists on the layout.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     T if it already exists, nil otherwise.
;; ==========================================================================
(defun CatalogTableInserted (layoutName / acadObj doc layouts lay block inserted style insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq inserted nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) 0.375 0.01)
                 (equal (cadr insPt) 23.625 0.01))
          (setq inserted t)
        )
      )
    )
  )
  inserted
)

;; ==========================================================================
;; FUNCTION: InsertCatalogTable
;; Description: Inserts a catalog table at the specified coordinate.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     None
;; ==========================================================================
(defun InsertCatalogTable (layoutName / acadObj doc layouts lay block pt tableObj)
  (cond
    ((CatalogTableInserted layoutName)
     (princ (strcat "\\nCatalog table already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     ;; Ensure Notes text style is created
     (EnsureTextStyleNotes)
     
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\\nInserting catalog table on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.375 23.625 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          ;; Create table with 1 row, 1 column, row height 2.5, column width 31.75
          (setq tableObj (vla-AddTable block pt 1 1 2.5 31.75))
          
          ;; Set table style
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
          
          ;; Set text style to Notes for all row types
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "${FONT_STYLE}")) ; 1 = acTitleRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "${FONT_STYLE}")) ; 2 = acHeaderRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "${FONT_STYLE}")) ; 4 = acDataRow
          
          ;; Set text height: 0.125 for all row types
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 ${TABLE_TEXT_HEIGHT}))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 ${TABLE_TEXT_HEIGHT}))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 ${TABLE_TEXT_HEIGHT}))
          
          ;; Set alignment: Middle Center (5) for all row types
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
          
          ;; Enable and configure table breaks
          (vl-catch-all-apply 'vla-put-EnableBreak (list tableObj :vlax-true))
          (vl-catch-all-apply 'vla-put-TableBreakHeight (list tableObj 2.75))
          (vl-catch-all-apply 'vla-put-TableBreakFlowDirection (list tableObj 1)) ; 1 = Right
          (vl-catch-all-apply 'vla-put-BreakSpacing (list tableObj 1.0))
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SheetCatalogTableInserted
;; Description: Checks if the Sheet Catalog table already exists at the correct coordinates.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     T if it already exists, nil otherwise.
;; ==========================================================================
(defun SheetCatalogTableInserted (layoutName / acadObj doc layouts lay block inserted insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq inserted nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) 0.375 0.01)
                 (equal (cadr insPt) 21.125 0.01))
          (setq inserted t)
        )
      )
    )
  )
  inserted
)

;; ==========================================================================
;; FUNCTION: InsertSheetCatalogTable
;; Description: Inserts a dynamic Sheet Catalog table on the layout.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     None
;; ==========================================================================
(defun InsertSheetCatalogTable (layoutName / acadObj doc layouts lay block pt tableObj numRows i item layoutNameStr layoutTitleStr)
  (cond
    ((SheetCatalogTableInserted layoutName)
     (princ (strcat "\\nSheet Catalog table already present on layout: " layoutName ". Skipping insertion."))
    )
    (t
     (setq numRows ${layoutsList.length + 2})
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (princ (strcat "\\nInserting Sheet Catalog table on layout: " layoutName))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt '(0.375 21.125 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          ;; Ensure Notes text style is created
          (EnsureTextStyleNotes)
          
          ;; Create table: numRows rows, 2 columns, row height/column width from labels.json
          (setq tableObj (vla-AddTable block pt numRows 2 ${labelsConfig.sheetCatalogRowHeight} ${labelsConfig.sheetCatalogColWidths[1]}))
          
          ;; Set table style — Title/Header bold + Middle Center, Data regular + Middle Center
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
          (FormatTableRows tableObj nil)

          ;; Set column widths
          (vla-SetColumnWidth tableObj 0 ${labelsConfig.sheetCatalogColWidths[0]})
          (vla-SetColumnWidth tableObj 1 ${labelsConfig.sheetCatalogColWidths[1]})
          
          ;; Set table headers
          (vla-SetText tableObj 0 0 "${labelsConfig.sheetCatalogTitle}")
          (vla-SetText tableObj 1 0 "${labelsConfig.sheetCatalogHeaders[0]}")
          (vla-SetText tableObj 1 1 "${labelsConfig.sheetCatalogHeaders[1]}")
          
          ;; Populate layout data
          (setq i 0)
          (foreach item '(
${catalogListLisp}
          )
            (setq layoutNameStr (car item))
            (setq layoutTitleStr (cadr item))
            (vla-SetText tableObj (+ 2 i) 0 layoutNameStr)
            (vla-SetText tableObj (+ 2 i) 1 layoutTitleStr)
            (setq i (1+ i))
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertWireCalculation
;; Description: Inserts a formatted MText block for wire calculations.
;; Arguments:   layoutName (STR) - Name of layout.
;;              pt (LIST) - Insertion point '(X Y Z).
;;              text (STR) - Custom MText content.
;; Returns:     None
;; ==========================================================================
(defun InsertWireCalculation (layoutName pt text / acadObj doc layouts lay block ptSafearray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))

  (princ (strcat "\\nInserting wire calculation notes on layout: " layoutName))

  (setq ptSafearray (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill ptSafearray pt)

  (vl-catch-all-apply
    '(lambda ()
       ;; Ensure Notes text style is created
       (EnsureTextStyleNotes)
         ;; Create MText object — width/style/height from src/config/mtextFormats.json
       (setq mtextObj (vla-addmtext block ptSafearray ${mtextFormatsConfig.wireCalculation.width} text))
       (vla-put-stylename mtextObj "${mtextFormatsConfig.wireCalculation.textStyle}")
       (vla-put-height mtextObj ${mtextFormatsConfig.wireCalculation.textHeight})
       (vla-put-width mtextObj ${mtextFormatsConfig.wireCalculation.width})
       (vla-put-attachmentpoint mtextObj 1) ; 1 = acAttachmentPointTopLeft
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertOcpdCalculation
;; Description: Inserts a formatted MText block for OCPD calculations.
;; Arguments:   layoutName (STR) - Name of layout.
;;              pt (LIST) - Insertion point '(X Y Z).
;;              text (STR) - Custom MText content.
;; Returns:     None
;; ==========================================================================
(defun InsertOcpdCalculation (layoutName pt text / acadObj doc layouts lay block ptSafearray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))

  (princ (strcat "\nInserting OCPD calculation notes on layout: " layoutName))

  (setq ptSafearray (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill ptSafearray pt)

  (vl-catch-all-apply
    '(lambda ()
       (EnsureTextStyleNotes)
       (setq mtextObj (vla-addmtext block ptSafearray ${mtextFormatsConfig.ocpdCalculation.width} text))
       (vla-put-stylename mtextObj "${mtextFormatsConfig.ocpdCalculation.textStyle}")
       (vla-put-height mtextObj ${mtextFormatsConfig.ocpdCalculation.textHeight})
       (vla-put-width mtextObj ${mtextFormatsConfig.ocpdCalculation.width})
       (vla-put-attachmentpoint mtextObj 7) ; 7 = acAttachmentPointBottomLeft — the given pt IS the block's bottom-left corner, not its top-left
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLineOnLayoutIfMissing
;; Description: Draws a straight AcDbLine on a layout from (x1,y1) to (x2,y2), skipping it if a
;;              line with matching endpoints already exists there — safe to call every
;;              regenerate/MAIN run without piling up duplicate divider lines.
;; Arguments:   layoutName (STR), x1/y1/x2/y2 (REAL) - endpoints, Z assumed 0.
;; Returns:     None
;; ==========================================================================
(defun DrawLineOnLayoutIfMissing (layoutName x1 y1 x2 y2 / acadObj doc lay block exists sp ep lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq exists nil)
  (vlax-for ent block
    (if (and (not exists) (= (vla-get-objectname ent) "AcDbLine"))
      (progn
        (setq sp (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-startpoint ent))))))
        (setq ep (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-endpoint ent))))))
        (if (and (not (vl-catch-all-error-p sp)) (not (vl-catch-all-error-p ep))
                 (equal (car sp) x1 0.01) (equal (cadr sp) y1 0.01)
                 (equal (car ep) x2 0.01) (equal (cadr ep) y2 0.01))
          (setq exists T)
        )
      )
    )
  )
  (if (not exists)
    (vl-catch-all-apply '(lambda () (setq lineObj (vla-addline block (Pt3 x1 y1) (Pt3 x2 y2)))))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawTrackedHorizontalLine
;; Description: Draws one horizontal divider line starting at x1, self-correcting when ITS OWN Y
;;              position drifts a little (e.g. a table above it grows/shrinks a row) — an existing
;;              horizontal line on this layout that starts at x1 (same left anchor) AND sits within
;;              2" of the new y is treated as the SAME divider (stale from the last height) and
;;              erased before the new one is drawn. The 2" bound matters: every Load Schedule
;;              table's own divider on a sheet shares this exact x1 (the common left margin), so
;;              without it this would erase every OTHER table's divider too, not just this one's
;;              stale copy — multiple tables cascaded on one sheet would only ever keep the last
;;              divider drawn. Real height drift (a wrapped row, etc.) is at most ~1"; two
;;              different tables' dividers are always ≥4" apart (cascade gap + a table's own
;;              height), so 2" safely separates "this divider moved a bit" from "that's a
;;              different table's divider entirely."
;;              drawIt (T/nil) — when nil, any stale line found near y is still erased (so a table
;;              that used to cascade something below it and no longer does doesn't leave an orphan
;;              line behind), but no new line is drawn.
;; Arguments:   layoutName (STR), x1 (REAL) - left anchor, y (REAL) - height, x2 (REAL) - right end,
;;              drawIt (T/nil).
;; Returns:     None
;; ==========================================================================
(defun DrawTrackedHorizontalLine (layoutName x1 y x2 drawIt / acadObj doc lay block sp ep toErase)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq toErase nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbLine")
      (progn
        (setq sp (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-startpoint ent))))))
        (setq ep (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-endpoint ent))))))
        (if (and (not (vl-catch-all-error-p sp)) (not (vl-catch-all-error-p ep))
                 (equal (car sp) x1 0.01) (equal (cadr sp) (cadr ep) 0.01)
                 (<= (abs (- (cadr sp) y)) 2.0))
          (setq toErase (cons ent toErase))
        )
      )
    )
  )
  (foreach ent toErase (vl-catch-all-apply 'vla-delete (list ent)))
  (if drawIt
    (vl-catch-all-apply '(lambda () (vla-addline block (Pt3 x1 y) (Pt3 x2 y))))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawSheetBorderRect
;; Description: Draws a sheet boundary rectangle on a layout.
;; Arguments:   layoutName (STR) - Name of layout.
;;              x1, y1 (REAL) - Lower-left corner coordinates.
;;              x2, y2 (REAL) - Upper-right corner coordinates.
;; Returns:     None
;; ==========================================================================
(defun DrawSheetBorderRect (layoutName x1 y1 x2 y2 / acadObj doc layouts lay block pts ptArray pline)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "\\nDrawing sheet border rectangle on layout: " layoutName))
  
  (setq pts (list x1 y1 x2 y1 x2 y2 x1 y2))
  (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
  (vlax-safearray-fill ptArray pts)
  
  (vl-catch-all-apply
    '(lambda ()
       (setq pline (vla-addlightweightpolyline block ptArray))
       (vla-put-closed pline :vlax-true)
       (vla-put-layer pline "0")
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawRectIfMissing
;; Description: DrawSheetBorderRect, skipped when the layout already has a closed 4-vertex
;;              polyline with exactly these corners — so regenerating doesn't stack copies.
;; ==========================================================================
(defun DrawRectIfMissing (layoutName x1 y1 x2 y2 / block found coords xs ys)
  (setq block (vla-get-block (GetLayout layoutName)))
  (vlax-for ent block
    (if (and (not found)
             (= (vla-get-objectname ent) "AcDbPolyline")
             (= (vla-get-closed ent) :vlax-true))
      (progn
        (setq coords (vlax-safearray->list (vlax-variant-value (vla-get-coordinates ent))))
        (if (= (length coords) 8)
          (progn
            (setq xs (list (nth 0 coords) (nth 2 coords) (nth 4 coords) (nth 6 coords))
                  ys (list (nth 1 coords) (nth 3 coords) (nth 5 coords) (nth 7 coords)))
            (if (and (equal (apply 'min xs) (min x1 x2) 1e-4) (equal (apply 'max xs) (max x1 x2) 1e-4)
                     (equal (apply 'min ys) (min y1 y2) 1e-4) (equal (apply 'max ys) (max y1 y2) 1e-4))
              (setq found T)
            )
          )
        )
      )
    )
  )
  (if (not found) (DrawSheetBorderRect layoutName x1 y1 x2 y2))
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLine
;; Description: Draws a line entity from (x1, y1, z1) to (x2, y2, z2).
;; Arguments:   layoutName (STR) - Name of layout.
;;              x1, y1, z1 (REAL) - Start point coordinates.
;;              x2, y2, z2 (REAL) - End point coordinates.
;; Returns:     None
;; ==========================================================================
(defun DrawLine (layoutName x1 y1 z1 x2 y2 z2 / acadObj doc layouts lay block pt1 pt2 lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x1 y1 z1))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x2 y2 z2))
  
  (vl-catch-all-apply
    '(lambda ()
       (setq lineObj (vla-addline block pt1 pt2))
       (vla-put-layer lineObj "0")
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: GetTableAtCoordinate
;; Description: Finds a table object at the specified coordinate.
;; Arguments:   layoutName (STR) - Name of layout.
;;              x (REAL) - X-coordinate.
;;              y (REAL) - Y-coordinate.
;; Returns:     The table object if found, nil otherwise.
;; ==========================================================================
(defun GetTableAtCoordinate (layoutName x y / acadObj doc layouts lay block foundTable insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq foundTable nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) x 0.01)
                 (equal (cadr insPt) y 0.01))
          (setq foundTable ent)
        )
      )
    )
  )
  foundTable
)

;; ==========================================================================
;; FUNCTION: GetTableHeightOrFallback
;; Description: Gets height of table at coordinate, or returns fallback value.
;; Arguments:   layoutName (STR) - Layout name.
;;              x (REAL) - X coordinate.
;;              y (REAL) - Y coordinate.
;;              fallback (REAL) - Fallback height value.
;; Returns:     Table height if found, fallback otherwise.
;; ==========================================================================
(defun GetTableHeightOrFallback (layoutName x y fallback / tableObj h)
  (setq tableObj (GetTableAtCoordinate layoutName x y))
  (if tableObj
    (progn
      (setq h (vl-catch-all-apply 'vla-get-height (list tableObj)))
      (if (vl-catch-all-error-p h)
        fallback
        h
      )
    )
    fallback
  )
)

;; ==========================================================================
;; FUNCTION: InsertMLeaderAt
;; Description: Inserts an MLeader on layout with specified text.
;; Arguments:   layoutName (STR) - Name of layout.
;;              startX, startY (REAL) - Arrowhead coordinates.
;;              endX, endY (REAL) - Text coordinate.
;;              textString (STR) - MLeader text.
;; Returns:     None
;; ==========================================================================
(defun InsertMLeaderAt (layoutName startX startY endX endY textString / acadObj doc layouts lay block pts ptArray mleaderObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "\\nInserting MLeader on layout: " layoutName))
  
  (setq pts (list startX startY 0.0 endX endY 0.0))
  (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 5)))
  (vlax-safearray-fill ptArray pts)
  
  (vl-catch-all-apply
    '(lambda ()
       (setq mleaderObj (vla-AddMLeader block ptArray 0))
       (vla-put-TextString mleaderObj textString)
       (vla-put-TextStyleName mleaderObj "${FONT_STYLE}")
       (vla-put-TextHeight mleaderObj ${MLEADER_TEXT_HEIGHT}) ; after the style, which can reset it
     )
  )${fontConfig.mleaderBackgroundMask.enabled ? `
  ;; Background mask (font.json mleaderBackgroundMask) so the label stays readable over the map image.
  (if mleaderObj (SetMLeaderBackgroundMask mleaderObj ${fontConfig.mleaderBackgroundMask.borderOffsetFactor} ${fontConfig.mleaderBackgroundMask.useDrawingBackgroundColor ? "T" : "nil"}))` : ""}
  (princ)
)

;; Turns on an MLeader's text Background Mask (Properties > Background mask): TextBackgroundFill via
;; ActiveX, then the DXF codes for what ActiveX doesn't expose — 292 fill on, 291 use drawing
;; background color, 141 border offset factor. Only codes already on the entity are replaced.
(defun SetMLeaderBackgroundMask (mleaderObj offsetFactor useBgColor / ent ed)
  (vl-catch-all-apply 'vla-put-TextBackgroundFill (list mleaderObj :vlax-true))
  (vl-catch-all-apply
    '(lambda ()
       (setq ent (vlax-vla-object->ename mleaderObj))
       (setq ed (entget ent))
       (if (assoc 292 ed) (setq ed (subst (cons 292 1) (assoc 292 ed) ed)))
       (if (assoc 291 ed) (setq ed (subst (cons 291 (if useBgColor 1 0)) (assoc 291 ed) ed)))
       (if (assoc 141 ed) (setq ed (subst (cons 141 offsetFactor) (assoc 141 ed) ed)))
       (entmod ed)
       (entupd ent)
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertRasterImage
;; Description: Attaches a raster image file (a reference map uploaded in the web
;;              app, saved to disk alongside this .lsp) into layoutName's paper
;;              space. There's no ActiveX method to CREATE a new raster image
;;              reference, so this is the one place this file uses the command
;;              line (-IMAGEATTACH) instead of vla-* calls — wrapped in
;;              vl-catch-all-apply and a CTAB restore so a prompt-sequence
;;              mismatch or missing file can't halt the rest of the automation.
;; Arguments:   layoutName (STR), imagePath (STR) - absolute path on disk,
;;              x, y (REAL) - insertion point, width (REAL) - target width;
;;              BricsCAD scales height to preserve the image's aspect ratio.
;; Returns:     None
;; ==========================================================================
(defun FitEntityInBoxCenter (obj bx by bw bh / minPt maxPt p0 p1 w h s)
  ;; Uniformly scales obj (aspect kept) to the largest size fitting the bw x bh box whose
  ;; lower-left is (bx, by), then centers it in that box. Uses the real bounding box.
  (FitEntityInBox obj bx by bw bh nil)
)

(defun FitEntityInBox (obj bx by bw bh cover / minPt maxPt p0 p1 w h s)
  ;; cover nil = contain (whole entity inside the box, gaps on one axis); cover T = fill the box
  ;; on both axes (aspect kept), centered — the caller clips off the overflow.
  (vla-GetBoundingBox obj 'minPt 'maxPt)
  (setq p0 (vlax-safearray->list minPt) p1 (vlax-safearray->list maxPt))
  (setq w (- (car p1) (car p0)) h (- (cadr p1) (cadr p0)))
  (if (and (> w 0.0) (> h 0.0))
    (progn
      (setq s (if cover (max (/ bw w) (/ bh h)) (min (/ bw w) (/ bh h))))
      (vla-ScaleEntity obj (vlax-3d-point p0) s)
      (setq w (* w s) h (* h s))
      (vla-Move obj (vlax-3d-point p0) (vlax-3d-point (list (+ bx (/ (- bw w) 2.0)) (+ by (/ (- bh h) 2.0)) 0.0)))
    )
  )
  (princ)
)

(defun ClipRasterToBox (layoutName obj bx by bw bh / arr r oldCtab oldCmdEcho)
  ;; Rectangular clip boundary on a raster image (WCS box, lower-left bx,by). ActiveX first; the
  ;; IMAGECLIP command as a fallback where ClipBoundary isn't exposed.
  (setq arr (vlax-make-safearray vlax-vbDouble '(0 . 9)))
  (vlax-safearray-fill arr (list bx by (+ bx bw) by (+ bx bw) (+ by bh) bx (+ by bh) bx by))
  (setq r (vl-catch-all-apply 'vla-ClipBoundary (list obj arr)))
  (if (vl-catch-all-error-p r)
    (progn
      (setq oldCtab (getvar "CTAB") oldCmdEcho (getvar "CMDECHO"))
      (vl-catch-all-apply
        '(lambda ()
           (setvar "CMDECHO" 0)
           (setvar "CTAB" layoutName)
           (command "._IMAGECLIP" (vlax-vla-object->ename obj) "_N" "_R"
                    (list bx by) (list (+ bx bw) (+ by bh)))
           (while (> (getvar "CMDACTIVE") 0) (command ""))
         )
      )
      (vl-catch-all-apply '(lambda () (setvar "CTAB" oldCtab)))
      (vl-catch-all-apply '(lambda () (setvar "CMDECHO" oldCmdEcho)))
    )
  )
  (vl-catch-all-apply 'vla-put-ClippingEnabled (list obj :vlax-true))
  (princ)
)

(defun FitLayoutImagesByFile (layoutName fileTag bx by bw bh)
  (FitLayoutImagesByFileMode layoutName fileTag bx by bw bh nil)
)

(defun FillLayoutImagesByFile (layoutName fileTag bx by bw bh)
  ;; Like FitLayoutImagesByFile, but the image covers the whole box and is clipped to it.
  (FitLayoutImagesByFileMode layoutName fileTag bx by bw bh T)
)

(defun FitLayoutImagesByFileMode (layoutName fileTag bx by bw bh cover / imgs f)
  ;; Every raster image on the layout whose file path contains fileTag: the newest is kept and
  ;; fitted (FitEntityInBox; cover T also clips it to the box), older copies from previous runs
  ;; are deleted.
  (vlax-for ent (vla-get-block (GetLayout layoutName))
    (if (= (vla-get-objectname ent) "AcDbRasterImage")
      (progn
        (setq f (vl-catch-all-apply 'vla-get-ImageFile (list ent)))
        (if (and (= (type f) 'STR) (vl-string-search (strcase fileTag) (strcase f)))
          (setq imgs (cons ent imgs)) ; block order is creation order, so newest ends up first
        )
      )
    )
  )
  (if imgs
    (progn
      (foreach e (cdr imgs) (vl-catch-all-apply 'vla-delete (list e)))
      (setq f (vl-catch-all-apply 'FitEntityInBox (list (car imgs) bx by bw bh cover)))
      (if (and cover (not (vl-catch-all-error-p f)))
        (setq f (vl-catch-all-apply 'ClipRasterToBox (list layoutName (car imgs) bx by bw bh)))
      )
      (if (vl-catch-all-error-p f)
        (LogMsg (strcat "\\n[IMAGE] Couldn't fit " fileTag ": " (vl-catch-all-error-message f)))
        (LogMsg (strcat "\\n[IMAGE] Fitted " fileTag " on " layoutName))
      )
    )
    (LogMsg (strcat "\\n[IMAGE] No " fileTag " image found on " layoutName " to fit"))
  )
  (princ)
)

(defun FindLayoutImageByFile (blk fileTag / f img)
  ;; Newest raster image in blk whose file path contains fileTag (block order = creation order).
  (vlax-for ent blk
    (if (= (vla-get-objectname ent) "AcDbRasterImage")
      (progn
        (setq f (vl-catch-all-apply 'vla-get-ImageFile (list ent)))
        (if (and (= (type f) 'STR) (vl-string-search (strcase fileTag) (strcase f))) (setq img ent))
      )
    )
  )
  img
)

(defun ImageFractionToPoint (img fx fy / org)
  ;; 0-1 fraction of the FULL image (x right, y DOWN, as drawn in the web app) -> drawing point,
  ;; via the image's own Origin/ImageWidth/ImageHeight so fit/scale/clip never shift it.
  (setq org (vlax-safearray->list (vlax-variant-value (vla-get-Origin img))))
  (list (+ (car org) (* fx (vla-get-ImageWidth img)))
        (+ (cadr org) (* (- 1.0 fy) (vla-get-ImageHeight img))))
)

(defun DeleteWebMarkupsFor (blk fileTag objName / old xd)
  ;; Deletes every objName entity tagged (xdata ${aerialViewConfig.markup.xdataApp}) with fileTag by a previous run.
  (vlax-for ent blk
    (if (= (vla-get-objectname ent) objName)
      (progn
        (setq xd (cdr (assoc -3 (entget (vlax-vla-object->ename ent) (list "${aerialViewConfig.markup.xdataApp}")))))
        (if (and xd (= (cdr (assoc 1000 (cdar xd))) fileTag)) (setq old (cons ent old)))
      )
    )
  )
  (foreach e old (vl-catch-all-apply 'vla-delete (list e)))
)

(defun TagWebMarkup (obj fileTag / en)
  (regapp "${aerialViewConfig.markup.xdataApp}")
  (setq en (vlax-vla-object->ename obj))
  (entmod (append (entget en) (list (list -3 (list "${aerialViewConfig.markup.xdataApp}" (cons 1000 fileTag))))))
)

(defun EnsureMarkupLinetype (/ ltName)
  ;; T when the markup linetype exists in this drawing. It isn't in BricsCAD's default.lin/iso.lin,
  ;; so when missing it's created straight into the LTYPE table from aerialView.json
  ;; markup.linetypeDef (same definition as the EVCS permit template).
  (setq ltName "${aerialViewConfig.markup.linetype}")
  (if (not (tblsearch "LTYPE" ltName))
    (entmake (list '(0 . "LTYPE") '(100 . "AcDbSymbolTableRecord") '(100 . "AcDbLinetypeTableRecord")
                   (cons 2 ltName) '(70 . 0) (cons 3 "${aerialViewConfig.markup.linetypeDef.description}") '(72 . 65)
                   (cons 73 ${aerialViewConfig.markup.linetypeDef.dashes.length})
                   (cons 40 ${aerialViewConfig.markup.linetypeDef.dashes.reduce((s, d) => s + Math.abs(d), 0)})
                   ${aerialViewConfig.markup.linetypeDef.dashes.map(d => `(cons 49 ${d}) '(74 . 0)`).join(" ")}))
  )
  (if (tblsearch "LTYPE" ltName) T nil)
)

(defun DrawImageMarkups (layoutName fileTag markups / blk img pts flat arr pl)
  ;; Web-drawn markups over the raster image whose file path contains fileTag. Each markup is
  ;; (closed x1 y1 x2 y2 ...) in image fractions — a rectangle (closed T, already squared and
  ;; possibly rotated in the web app) becomes ONE closed LWPOLYLINE, a line an open one. The
  ;; previous run's markups for this image are deleted first.
  (setq blk (vla-get-block (GetLayout layoutName)))
  (DeleteWebMarkupsFor blk fileTag "AcDbPolyline")
  (setq img (FindLayoutImageByFile blk fileTag))
  (if (and img markups)
    (progn
      (foreach m markups
        (setq pts (cdr m) flat nil)
        (while pts
          (setq flat (append flat (ImageFractionToPoint img (car pts) (cadr pts))))
          (setq pts (cddr pts))
        )
        (setq arr (vlax-make-safearray vlax-vbDouble (cons 0 (1- (length flat)))))
        (vlax-safearray-fill arr flat)
        (setq pl (vl-catch-all-apply 'vla-AddLightWeightPolyline (list blk arr)))
        (if (not (vl-catch-all-error-p pl))
          (progn
            (if (car m) (vla-put-Closed pl :vlax-true))
            (vl-catch-all-apply 'vla-put-Layer (list pl "${aerialViewConfig.markup.layer}"))
            (vl-catch-all-apply 'vla-put-Color (list pl ${aerialViewConfig.markup.aciColor}))
            (if (EnsureMarkupLinetype)
              (vl-catch-all-apply 'vla-put-Linetype (list pl "${aerialViewConfig.markup.linetype}"))
              (LogMsg "\\n[IMAGE] Linetype ${aerialViewConfig.markup.linetype} not found — markup left ByLayer")
            )
            (vl-catch-all-apply 'vla-put-LinetypeScale (list pl ${aerialViewConfig.markup.linetypeScale}))
            (vl-catch-all-apply 'vla-put-Lineweight (list pl ${aerialViewConfig.markup.lineWeight}))
            (vl-catch-all-apply 'TagWebMarkup (list pl fileTag))
          )
        )
      )
      (LogMsg (strcat "\\n[IMAGE] Drew " (itoa (length markups)) " markup(s) over " fileTag " on " layoutName))
    )
  )
  (princ)
)

(defun InsertImageMLeader (layoutName fileTag fx fy dx dy textString / blk img pt ml)
  ;; MLeader with its arrow on the image fraction (fx, fy) — the web app's Pin — and text offset
  ;; (dx, dy) inches from it. Replaces this image's MLeader from a previous run.
  (setq blk (vla-get-block (GetLayout layoutName)))
  (DeleteWebMarkupsFor blk fileTag "AcDbMLeader")
  (setq img (FindLayoutImageByFile blk fileTag))
  (if img
    (progn
      (setq pt (ImageFractionToPoint img fx fy))
      (InsertMLeaderAt layoutName (car pt) (cadr pt) (+ (car pt) dx) (+ (cadr pt) dy) textString)
      ;; InsertMLeaderAt just appended it, so it's the last MLeader in the block.
      (vlax-for ent blk (if (= (vla-get-objectname ent) "AcDbMLeader") (setq ml ent)))
      (if ml (vl-catch-all-apply 'TagWebMarkup (list ml fileTag)))
    )
    (LogMsg (strcat "\\n[IMAGE] No " fileTag " image on " layoutName " for the MLeader pin"))
  )
  (princ)
)

(defun SetLayoutImagesFadeByFile (layoutName fileTag fade / f)
  ;; Sets Fade (0-100) on every raster image on the layout whose file path contains fileTag.
  (vlax-for ent (vla-get-block (GetLayout layoutName))
    (if (= (vla-get-objectname ent) "AcDbRasterImage")
      (progn
        (setq f (vl-catch-all-apply 'vla-get-ImageFile (list ent)))
        (if (and (= (type f) 'STR) (vl-string-search (strcase fileTag) (strcase f)))
          (vl-catch-all-apply 'vla-put-Fade (list ent (max 0 (min 100 fade))))
        )
      )
    )
  )
  (princ)
)

(defun InsertRasterImage (layoutName imagePath x y width / oldCtab oldCmdEcho)
  (if (findfile imagePath)
    (progn
      (setq oldCtab (getvar "CTAB"))
      (setq oldCmdEcho (getvar "CMDECHO"))
      (vl-catch-all-apply
        '(lambda ()
           (setvar "CMDECHO" 0)
           (setvar "CTAB" layoutName)
           (vl-catch-all-apply 'setvar (list "IMAGEFRAME" ${aerialViewConfig.imageFrame})) ; aerialView.json imageFrame
           (command "._-IMAGEATTACH" imagePath (strcat (rtos x 2 6) "," (rtos y 2 6)) (rtos width 2 6) "0")
           ;; Accept defaults for any extra prompt so the image exists before callers look for it.
           (while (> (getvar "CMDACTIVE") 0) (command ""))
         )
      )
      (vl-catch-all-apply '(lambda () (setvar "CTAB" oldCtab)))
      (vl-catch-all-apply '(lambda () (setvar "CMDECHO" oldCmdEcho)))
      (LogMsg (strcat "\\n[IMAGE] Attached '" imagePath "' on " layoutName " — verify placement; -IMAGEATTACH's prompt sequence can vary by version."))
    )
    (LogMsg (strcat "\\n[IMAGE] MISSING: File not found — " imagePath))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: CustomTableAtCoordinateExists
;; Description: Checks if a table already exists at the given coordinates.
;; Arguments:   layoutName (STR) - Name of layout.
;;              x (REAL) - X-coordinate.
;;              y (REAL) - Y-coordinate.
;; Returns:     T if it already exists, nil otherwise.
;; ==========================================================================
(defun CustomTableAtCoordinateExists (layoutName x y / acadObj doc layouts lay block exists insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq exists nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbTable")
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (equal (car insPt) x 0.01)
                 (equal (cadr insPt) y 0.01))
          (setq exists t)
        )
      )
    )
  )
  exists
)

;; ==========================================================================
;; FUNCTION: InsertCustomTableAt
;; Description: Inserts a custom CAD table at the specified coordinate.
;; Arguments:   layoutName (STR) - Layout name.
;;              title (STR) - Table title (Row 0).
;;              x (REAL) - X coordinate.
;;              y (REAL) - Y coordinate.
;;              width (REAL) - Total table width.
;;              height (REAL) - Total table height.
;;              numRows (INT) - Number of rows.
;;              numCols (INT) - Number of columns.
;;              colWidths (LIST) - List of column width reals.
;;              headers (LIST) - List of header strings (Row 1).
;;              rowsData (LIST) - List of row-lists of cell strings (Row 2+), or nil for none.
;;              colAligns (LIST of INT, or nil) - one AutoCAD cell-alignment code (1-9) per
;;              column, applied to the header row and every data row; nil keeps the existing
;;              Middle Center default for every column (from src/config/tableFormats.json).
;;              mergeRanges (LIST of LIST of 4 INT, or nil) - (topRow bottomRow leftCol rightCol)
;;              tuples, 0-indexed from this table's own top-left, merged via vla-MergeCells after
;;              every cell is populated (same convention as InsertLoadScheduleTable's own
;;              mergeRanges) — e.g. the Conduit Schedule's CONDUCTOR/NEUTRAL/GROUND span for an
;;              "installed by others" row.
;; Returns:     None
;; ==========================================================================
(defun InsertCustomTableAt (layoutName title x y width height numRows numCols colWidths headers rowsData colAligns mergeRanges / acadObj doc layouts lay block pt tableObj i r c rowData val mr)
  (EnsureTextStyleNotes)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  
  (vl-catch-all-apply
    '(lambda ()
       ;; Create table object
       (setq tableObj (vla-AddTable block pt numRows numCols (/ height (float numRows)) (/ width (float numCols))))
       
       ;; Set row heights: Row 0 is Title (0.4375), other rows adjust dynamically based on count
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 0.4375))
       (cond
         ((= numRows 2)
          (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 1 (- height 0.4375)))
         )
         ((= numRows 3)
          (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 1 0.35))
          (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 2 (- height 0.7875)))
         )
         ((> numRows 3)
          (setq r 1)
          (while (< r numRows)
            (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r 0.35))
            (setq r (1+ r))
          )
         )
       )
       
       ;; Set table style
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))

       ;; Title/Header bold + Middle Center, Data regular + Middle Center — one shared formatter
       ;; instead of each table hand-rolling its own style/height/alignment calls.
       (FormatTableRows tableObj nil)

       ;; Set column widths if provided
       (if colWidths
         (progn
           (setq i 0)
           (foreach w colWidths
             (vla-SetColumnWidth tableObj i w)
             (setq i (1+ i))
           )
         )
       )
       
       ;; Set table title
       (vla-SetText tableObj 0 0 title)
       
       ;; Set table headers if provided
       (if headers
         (progn
           (setq i 0)
           (foreach h headers
             (vla-SetText tableObj 1 i h)
             (setq i (1+ i))
           )
         )
       )

       ;; Populate data rows (Row 2+) if provided — this is what makes the table show real
       ;; project data instead of just a title + empty headers.
       (if rowsData
         (progn
           (setq r 2)
           (foreach rowData rowsData
             (if (< r numRows)
               (progn
                 (setq c 0)
                 (foreach val rowData
                   (if (< c numCols) (vl-catch-all-apply 'vla-SetText (list tableObj r c val)))
                   (setq c (1+ c))
                 )
                 (setq r (1+ r))
               )
             )
           )
         )
       )

       ;; Per-column justification override (tableFormats.json) — applied to the header row and
       ;; every populated data row, after FormatTableRows' whole-table default so it wins.
       (if colAligns
         (progn
           (setq r 1)
           (while (< r numRows)
             (setq c 0)
             (foreach a colAligns
               (if (< c numCols) (vl-catch-all-apply 'vla-SetCellAlignment (list tableObj r c a)))
               (setq c (1+ c))
             )
             (setq r (1+ r))
           )
         )
       )

       ;; Merge every requested span (e.g. Conduit Schedule's CONDUCTOR/NEUTRAL/GROUND for an
       ;; "installed by others" row) — applied last so a failed merge still leaves readable (if
       ;; unmerged) text, same convention as InsertLoadScheduleTable's own mergeRanges.
       (if mergeRanges
         (progn
           (foreach mr mergeRanges
             (vl-catch-all-apply 'vla-MergeCells (list tableObj (nth 0 mr) (nth 1 mr) (nth 2 mr) (nth 3 mr)))
           )
           ;; Re-apply this row's real height — vla-MergeCells silently grows a merged row past
           ;; whatever SetRowHeight assigned it above, seemingly to its own larger internal
           ;; default. Mirrors the exact per-row formula set above for this same numRows case.
           (foreach mr mergeRanges
             (vl-catch-all-apply 'vla-SetRowHeight
               (list tableObj (nth 0 mr) (cond ((> numRows 3) 0.35) ((= numRows 3) (- height 0.7875)) (T (- height 0.4375))))
             )
           )
         )
       )
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: InsertLoadScheduleTable
;; Description: Mirrored double-column panel schedule (odd circuits left, even circuits right,
;;              Name/OCPD Rating/Poles merged across a multi-pole breaker's rows via
;;              vla-MergeCells) — the CAD-drawn equivalent of the web Load Schedule tab. Row 0 is
;;              the panel banner (title), row 1 is column headers, then dataRows, then
;;              summaryRows. mergeRanges are (topRow bottomRow leftCol rightCol) tuples, 0-indexed
;;              from this table's own top-left, applied after every cell is populated so the
;;              table still reads correctly even if a merge call fails on a given BricsCAD build.
;; UNVERIFIED: vla-MergeCells has not been run against a live BricsCAD session — confirm the
;;              merged cells (Name/OCPD Rating/Poles spans, and the two summary-row colspans)
;;              render correctly before relying on this for a real submittal set.
;; Arguments:   layoutName (STR), x/y (REAL) - insertion point.
;;              width/height (REAL) - total table size.
;;              numRows/numCols (INT) - total grid dimensions (title+header+data+summary).
;;              bannerText (STR) - row 0 title.
;;              columnHeaders (LIST of STR) - row 1.
;;              dataRows (LIST of LIST of STR) - rows 2..2+N-1.
;;              summaryRows (LIST of LIST of STR) - final 3 rows.
;;              mergeRanges (LIST of LIST of 4 INT) - cells to merge after population.
;; Returns:     None
;; ==========================================================================
(defun InsertLoadScheduleTable (layoutName x y width height numRows numCols bannerText columnHeaders dataRows summaryRows mergeRanges drawDivider / acadObj doc layouts lay block pt tableObj i r c rowData val allRows mr realHeight lineY)
  (EnsureTextStyleNotes)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))

  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))

  (vl-catch-all-apply
    '(lambda ()
       ;; Create table object
       (setq tableObj (vla-AddTable block pt numRows numCols (/ height (float numRows)) (/ width (float numCols))))

       ;; Row 0 = title (taller), every other row an even share of what's left
       (vl-catch-all-apply 'vla-SetRowHeight (list tableObj 0 0.4375))
       (setq r 1)
       (while (< r numRows)
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj r (/ (- height 0.4375) (float (1- numRows)))))
         (setq r (1+ r))
       )

       ;; Table style — Title/Header bold + Middle Center, Data regular + Middle Center (shared
       ;; formatter, same convention as InsertCustomTableAt)
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Standard"))
       (FormatTableRows tableObj nil)

       ;; Title (row 0)
       (vla-SetText tableObj 0 0 bannerText)

       ;; Header row (row 1)
       (setq c 0)
       (foreach h columnHeaders
         (if (< c numCols) (vl-catch-all-apply 'vla-SetText (list tableObj 1 c h)))
         (setq c (1+ c))
       )

       ;; Data rows + summary rows, back-to-back starting at row 2
       (setq allRows (append dataRows summaryRows))
       (setq r 2)
       (foreach rowData allRows
         (if (< r numRows)
           (progn
             (setq c 0)
             (foreach val rowData
               (if (and (< c numCols) (/= val "")) (vl-catch-all-apply 'vla-SetText (list tableObj r c val)))
               (setq c (1+ c))
             )
             (setq r (1+ r))
           )
         )
       )

       ;; Merge every multi-pole breaker's Name/OCPD Rating/Poles span and the two summary-row
       ;; colspans — applied last so a failed merge still leaves readable (if unmerged) text.
       (foreach mr mergeRanges
         (vl-catch-all-apply 'vla-MergeCells (list tableObj (nth 0 mr) (nth 1 mr) (nth 2 mr) (nth 3 mr)))
       )

       ;; Re-apply row height to every merged row — vla-MergeCells silently grows a row (most
       ;; visibly the full-width NOTE row, merged 0..numCols-1 in one shot) past whatever
       ;; SetRowHeight assigned it above, seemingly to its own larger internal default. Redone
       ;; here, after merging, so the merge can't have the last word on how tall these rows end
       ;; up — same target height as every other row, no bigger.
       (foreach mr mergeRanges
         (vl-catch-all-apply 'vla-SetRowHeight (list tableObj (nth 0 mr) (/ (- height 0.4375) (float (1- numRows)))))
       )

       ;; Divider line 1" below this table's REAL bottom edge — measured off the table object
       ;; itself (Table.Height) rather than trusting the same "numRows * row height" estimate
       ;; that built it, so a row BricsCAD auto-grows taller than its SetRowHeight call (e.g. a
       ;; long wrapped NOTE row) still leaves exactly a 1" gap instead of the line drifting off
       ;; wherever the estimate assumed the table would end. Only actually DRAWN when drawDivider
       ;; is T — the last Load Schedule table on a sheet, with nothing cascading below it, passes
       ;; nil so no stray line is left sitting in the empty space above the sheet border.
       (setq realHeight (vl-catch-all-apply 'vla-get-Height (list tableObj)))
       (if (vl-catch-all-error-p realHeight) (setq realHeight height))
       (setq lineY (- y realHeight 1.0))
       (DrawTrackedHorizontalLine layoutName 0.3750 lineY 32.1250 drawDivider)
       ;; *CascadeY* (global, deliberately not localized above) — "the Y ready for whatever
       ;; cascades next", 1" below the line just drawn. Read by the Voltage Drop Title/Table
       ;; placement further down this same generated script (see their own comments) so they
       ;; chain off this table's REAL rendered position instead of a separate pre-computed
       ;; estimate that could drift from it.
       (setq *CascadeY* (- lineY 1.0))
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: DrawLoadScheduleDividerAt
;; Description: (Re)draws the divider line 1" below an ALREADY-EXISTING Load Schedule table at
;;              (x,y), and advances *CascadeY* the same way InsertLoadScheduleTable's own
;;              trailing divider does. Needed because that divider is drawn INSIDE
;;              InsertLoadScheduleTable, which a plain MAIN re-run skips entirely once
;;              CustomTableAtCoordinateExists says the table is already there — without this,
;;              a sheet whose tables were inserted before the divider-line feature existed would
;;              never get the missing lines added on a later regen. drawDivider (T/nil) mirrors
;;              InsertLoadScheduleTable's own flag — nil erases a stale line near this Y without
;;              redrawing it, for the last table on a sheet with nothing cascading below it.
;; Arguments:   layoutName (STR), x/y (REAL) - the table's own insertion point, drawDivider (T/nil).
;; Returns:     None
;; ==========================================================================
(defun DrawLoadScheduleDividerAt (layoutName x y drawDivider / acadObj doc lay block tableObj ent insPt realHeight lineY)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq tableObj nil)
  (vlax-for ent block
    (if (and (not tableObj) (= (vla-get-objectname ent) "AcDbTable"))
      (progn
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt)) (equal (car insPt) x 0.01) (equal (cadr insPt) y 0.01))
          (setq tableObj ent)
        )
      )
    )
  )
  (if tableObj
    (progn
      (setq realHeight (vl-catch-all-apply 'vla-get-Height (list tableObj)))
      (if (vl-catch-all-error-p realHeight) (setq realHeight 0.0))
      (setq lineY (- y realHeight 1.0))
      (DrawTrackedHorizontalLine layoutName 0.3750 lineY 32.1250 drawDivider)
      (setq *CascadeY* (- lineY 1.0))
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: BlockAtCoordinateExists
;; Description: Checks if a block reference with style name already exists at a coordinate.
;; ==========================================================================
(defun BlockAtCoordinateExists (layoutName blockName x y / acadObj doc layouts lay block exists effName insPt)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq exists nil)
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbBlockReference")
      (progn
        (setq effName (vl-catch-all-apply '(lambda () (vla-get-effectivename ent))))
        (if (vl-catch-all-error-p effName)
          (setq effName (vl-catch-all-apply '(lambda () (vla-get-name ent))))
        )
        (setq insPt (vl-catch-all-apply '(lambda () (vlax-safearray->list (vlax-variant-value (vla-get-insertionpoint ent))))))
        (if (and (not (vl-catch-all-error-p insPt))
                 (not (vl-catch-all-error-p effName))
                 (= (strcase effName) (strcase blockName))
                 (equal (car insPt) x 0.01)
                 (equal (cadr insPt) y 0.01)
            )
          (setq exists t)
        )
      )
    )
  )
  exists
)

;; ==========================================================================
;; FUNCTION: InsertBlockAt
;; Description: Inserts a block definition at coordinates with a scale factor.
;; ==========================================================================
(defun InsertBlockAt (layoutName blockName x y scale / acadObj doc layouts lay block pt blockRef)
  (cond
    ((not (BlockExists blockName))
     (princ (strcat "\\nWarning: Block definition '" blockName "' not found in drawing."))
    )
    ((BlockAtCoordinateExists layoutName blockName x y)
     (princ (strcat "\\nBlock '" blockName "' already exists at (" (rtos x) "," (rtos y) ") on layout: " layoutName ". Skipping."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq layouts (vla-get-layouts doc))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt (list x y 0.0))
     
     (vl-catch-all-apply
       '(lambda ()
          (setq blockRef (vla-InsertBlock block pt blockName scale scale scale 0.0))
        )
     )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetBlockAttributeTexts
;; Description: Sets attribute text on a block reference from a list of (tag . value) pairs
;;              (from the symbol's attribute templates in sldSymbols.json, resolved in lispGenerator.ts).
;;              Matches by TagString case-insensitively; a pair whose tag isn't found in the
;;              block is silently skipped (not every block has every mapped attribute).
;; ==========================================================================
(defun SetBlockAttributeTexts (blockRef attrPairs / attribs tag val found)
  (cond
    ((not (and blockRef (vlax-property-available-p blockRef 'HasAttributes) (= (vla-get-HasAttributes blockRef) :vlax-true)))
     (LogMsg "\\n[SLD-ATTR] SKIPPED: block has no attributes (HasAttributes is false) — attributeMap entries were configured but this block instance has none.")
    )
    (t
     (setq attribs nil)
     (vl-catch-all-apply '(lambda () (setq attribs (vlax-safearray->list (vlax-variant-value (vla-getattributes blockRef))))))
     (foreach pair attrPairs
       (setq tag (strcase (car pair)))
       (setq val (cdr pair))
       (setq found nil)
       (foreach attRef attribs
         (if (and (not found) (= (strcase (vla-get-TagString attRef)) tag))
           (progn
             (vl-catch-all-apply '(lambda () (vla-put-TextString attRef val)))
             (setq found T)
             (LogMsg (strcat "\\n[SLD-ATTR] OK: set '" tag "' = '" val "'."))
           )
         )
       )
       (if (not found)
         (LogMsg (strcat "\\n[SLD-ATTR] MISSING: tag '" tag "' not found on this block — check the exact Tag name in the Block Editor (attributeMap key must match exactly, case-insensitive)."))
       )
     )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetDynamicBlockPropertyAuto
;; Description: Sets a dynamic/parametric property on a VLA-Object entity.
;;              Tries vla-GetAllowedValues first, falling back to typical string properties.
;; ==========================================================================
(defun SetDynamicBlockPropertyAuto (ent propValue / vlaObj props prop allowed varVal allowedList matchFound pName)
  (if (and ent propValue (/= propValue ""))
    (progn
      (setq vlaObj (vlax-ename->vla-object ent))
      (setq props nil)
      (vl-catch-all-apply
        '(lambda ()
          (setq props (vlax-safearray->list (vlax-variant-value (vla-GetDynamicBlockProperties vlaObj))))
        )
      )
      (if props
        (foreach prop props
          (setq pName (vla-get-PropertyName prop))
          (setq allowed (vl-catch-all-apply 'vla-GetAllowedValues (list prop)))
          (setq allowedList nil)
          (if (and allowed (not (vl-catch-all-error-p allowed)))
            (foreach val (vlax-safearray->list (vlax-variant-value allowed))
              (setq allowedList (cons (strcase (vl-prin1-to-string (vlax-variant-value val))) allowedList))
            )
          )
          (if (or (member (strcase (strcat "\"" propValue "\"")) allowedList)
                  (member (strcase propValue) allowedList)
                  (wcardmatch (strcase pName) "*VISIBIL*")
                  (wcardmatch (strcase pName) "*VOLT*")
                  (wcardmatch (strcase pName) "*TYPE*")
              )
            (progn
              (vl-catch-all-apply 'vla-put-Value (list prop (vlax-make-variant propValue vlax-vbString)))
              (setq matchFound T)
            )
          )
        )
      )
      ;; Setting a dynamic property's Value via COM doesn't force the block's displayed
      ;; geometry to redraw — without this it can visually keep showing whatever state it
      ;; last had (e.g. always looks like the default/last option), even though the value
      ;; underneath was actually set correctly.
      (if matchFound
        (progn
          (vl-catch-all-apply 'vla-Update (list vlaObj))
          (vl-catch-all-apply 'vla-Regen (list (vla-get-ActiveDocument (vlax-get-acad-object)) 1))
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; COMMAND: C:DUMPPROPS
;; Description: Dumps all dynamic/parametric block properties of entities in Model Space to block_props.txt.
;; ==========================================================================
(defun C:DUMPPROPS (/ f doc ms ent bName effName props prop pName allowed allowedValList val)
  ;; Writes next to the current drawing file — no machine-specific path, works for any user
  (setq f (open (strcat (getvar "DWGPREFIX") "block_props.txt") "w"))
  (if f
    (progn
      (write-line "=== DYNAMIC BLOCK PROPERTIES DUMP ===" f)
      (setq doc (vla-get-activedocument (vlax-get-acad-object)))
      (setq ms (vla-get-modelspace doc))
      (vlax-for ent ms
        (if (= (vla-get-ObjectName ent) "AcDbBlockReference")
          (progn
            (setq bName (vla-get-Name ent))
            (setq effName (vl-catch-all-apply 'vla-get-effectivename (list ent)))
            (if (vl-catch-all-error-p effName) (setq effName bName))
            (write-line (strcat "Block Insert: " bName " (Effective: " effName ")") f)
            (setq props nil)
            (vl-catch-all-apply
              '(lambda ()
                (setq props (vlax-safearray->list (vlax-variant-value (vla-GetDynamicBlockProperties ent))))
              )
            )
            (if props
              (foreach prop props
                (setq pName (vla-get-PropertyName prop))
                (setq allowedValList nil)
                (vl-catch-all-apply
                  '(lambda ()
                    (setq allowed (vla-GetAllowedValues prop))
                    (if (and allowed (not (vl-catch-all-error-p allowed)))
                      (foreach val (vlax-safearray->list (vlax-variant-value allowed))
                        (setq allowedValList (cons (vlax-variant-value val) allowedValList))
                      )
                    )
                  )
                )
                (write-line (strcat "  Property: '" pName "' | Value: " (vl-prin1-to-string (vlax-variant-value (vla-get-Value prop))) " | Allowed: " (vl-prin1-to-string allowedValList)) f)
              )
              (write-line "  No dynamic properties." f)
            )
          )
        )
      )
      (close f)
      (princ "\nblock_props.txt successfully written using ActiveX!")
    )
  )
  (princ)
)

${generateInsertLayoutBlocks(layoutsList, info)}

${generateEquipmentSldLisp(layoutsList, info)}

${generateSheetSldLisp(layoutsList, info)}

;; ==========================================================================
;; FUNCTION: CreateCustomViewport
;; Description: Creates a viewport of specified size and center in Paper Space
;;              and turns it on.
;; Arguments:   layoutName (STR) - Name of layout.
;;              centerX (REAL) - X-coordinate of viewport center.
;;              centerY (REAL) - Y-coordinate of viewport center.
;;              width (REAL) - Width of viewport.
;;              height (REAL) - Height of viewport.
;; Returns:     None
;; ==========================================================================
(defun CreateCustomViewport (layoutName centerX centerY width height / acadObj doc layouts lay block centerPt vport)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (setq centerPt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill centerPt (list centerX centerY 0.0))
  
  (princ (strcat "\\nCreating custom viewport on layout: " layoutName))
  
  (vl-catch-all-apply
    '(lambda ()
       (setq vport (vla-addpviewport block centerPt width height))
       (vla-put-viewporton vport :vlax-true)
     )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: SetupLayoutViewport
;; Description: Checks if any viewport with ID > 1 exists. If none exist,
;;              deletes default viewports and creates the custom one.
;; Arguments:   layoutName (STR) - Name of layout.
;; Returns:     None
;; ==========================================================================
(defun SetupLayoutViewport (layoutName / acadObj doc layouts lay block ename dxfNum)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (vlax-for ent block
    (if (= (vla-get-objectname ent) "AcDbViewport")
      (progn
        (setq ename (vlax-vla-object->ename ent))
        (setq dxfNum (cdr (assoc 69 (entget ename))))
        (if (and dxfNum (> dxfNum 1))
          (progn
            (princ (strcat "\\nDeleting viewport (No. " (itoa dxfNum) ") on layout: " layoutName))
            (vl-catch-all-apply 'vla-delete (list ent))
          )
        )
      )
    )
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: ZoomExtentsAllLayouts
;; Description: Switches to each layout in the list and zooms to extents to 
;;              beautifully fit the sheet in BricsCAD. Restores active tab to G-01.
;; Arguments:   lst (LIST) - List of layout name strings.
;; Returns:     None
;; ==========================================================================
(defun ZoomExtentsAllLayouts (lst / oldCmdEcho oldCtab pt1 pt2)
  (setq oldCmdEcho (getvar "CMDECHO"))
  (setvar "CMDECHO" 0)
  (setq oldCtab (getvar "CTAB"))
  
  (setq pt1 '(-1.59 24.87 0.0))
  (setq pt2 '(37.74 -1.4 0.0))
  
  (princ "\\nFitting layout sheets to screen (Zoom Window)...")
  (foreach name lst
    (if (LayoutExists name)
      (progn
        (setvar "CTAB" name)
        (vl-catch-all-apply 'vl-cmdf (list "_.zoom" "_window" pt1 pt2))
        (SetupLayoutViewport name)
      )
    )
  )
  
  ;; Restore G-01 cover sheet as active
  (if (LayoutExists "G-01")
    (setvar "CTAB" "G-01")
    (if (LayoutExists oldCtab)
      (setvar "CTAB" oldCtab)
    )
  )
  (setvar "CMDECHO" oldCmdEcho)
  (princ)
)

;; ==========================================================================
;; FUNCTION: CreateLayouts
;; Description: Creates specified layouts and enforces their exact sequence 
;;              by configuring their ActiveX TabOrder property.
;; Arguments:   lst (LIST) - A list of layout name strings in desired order.
;; Returns:     None
;; ==========================================================================
(defun CreateLayouts (lst / acadObj doc layouts lay count)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  
  ;; TabOrder index starts at 1 for Paper Space (Model space is always index 0)
  (setq count 1)
  
  (foreach name lst
    (if (not (LayoutExists name))
      (progn
        (princ (strcat "\\nCreating layout " name "..."))
        (setq lay (vla-add layouts name))
        ;; Assign precise TabOrder to enforce display sequence on layout bar
        (vla-put-taborder lay count)
        (ConfigureLayout name)
        (InsertTitleBlock name)
        (InsertCatalogTable name)
        (InsertLayoutBlocks name)
        (SetupLayoutViewport name)
        (princ (strcat "\\nLayout " name " created."))
      )
      (progn
        ;; If the layout already exists, retrieve it and adjust its TabOrder
        (princ (strcat "\\nLayout " name " already exists. Preserving and ordering..."))
        (setq lay (GetLayout name))
        (vla-put-taborder lay count)
        (ConfigureLayout name)
        (InsertTitleBlock name)
        (InsertCatalogTable name)
        (InsertLayoutBlocks name)
        (SetupLayoutViewport name)
      )
    )
    (setq count (1+ count))
  )
  (princ)
)

;; ==========================================================================
;; FUNCTION: ConfigureDrawingUnits
;; Description: Configures linear/angular formats, units, and imperial settings.
;; ==========================================================================
(defun ConfigureDrawingUnits ()
  (vl-catch-all-apply 'setvar (list "MEASUREMENT" 0)) ; Imperial
  (vl-catch-all-apply 'setvar (list "INSUNITS" 1))     ; Inches
  (vl-catch-all-apply 'setvar (list "LUNITS" 4))       ; Architectural
  (vl-catch-all-apply 'setvar (list "LUPREC" 4))       ; 1/16" precision
  (vl-catch-all-apply 'setvar (list "AUNITS" 0))       ; Decimal Degrees
  (vl-catch-all-apply 'setvar (list "AUPREC" 2))       ; 2 decimal places
  ;; CREATEVIEWPORTS (not LAYOUTCREATEVIEWPORT, which isn't a real BricsCAD sysvar and silently
  ;; no-ops behind vl-catch-all-apply) is the actual switch for "auto-add a viewport to every new
  ;; layout" — an app-level REGISTRY setting (On by default), not saved per-drawing, so this fix
  ;; sticks for the whole BricsCAD install going forward, not just this run. This is what was
  ;; letting BricsCAD keep re-adding a floating viewport to empty title-block sheets (SetupLayoutViewport
  ;; below only ever deletes it after the fact, one run at a time — it never stopped BricsCAD from
  ;; re-creating one the next time a user clicks that layout's tab).
  (vl-catch-all-apply 'setvar (list "CREATEVIEWPORTS" 0))
  (princ "\\nDrawing units configured: Inches (Architectural, 1/16\\\" precision).")
)

;; ==========================================================================
;; FUNCTION: Main
;; Description: Orchestrates the automation workflow by purging existing
;;              layouts and recreating the target list in the precise order.
;; Arguments:   None
;; Returns:     None
;; ==========================================================================
(defun Main (/ targetLayouts oldError tempLay)
  ;; Reset the verification log so each run's report reflects only that run
  (setq *RunLog* '())

  ;; Save previous global error handler
  (setq oldError *error*)
  
  ;; Define custom local error handler to gracefully intercept issues
  (defun *error* (msg)
    (princ (strcat "\\n[ERROR] Automation halted: " msg))
    ;; Restore previous error handler
    (setq *error* oldError)
    (princ)
  )
  
  (princ "\\n==================================================")
  (princ "\\nStarting CAD layout automation...")
  (princ "\\n==================================================")
  
  ;; Configure units and measurement scale first
  (ConfigureDrawingUnits)
  
  ;; Set standard and custom Drawing Properties (DWGPROPS)
  (SetStandardDwgProp "Title" "${escapedProjectName}")
  (SetStandardDwgProp "Subject" "${escapedDwgSubject}")
  (SetStandardDwgProp "Author" "${escapedDwgAuthor}")
  (SetStandardDwgProp "Comments" "${escapedAddress}")
  ;; Every scalar Input Tab / General Inputs field, pushed as its own DWG custom property on
  ;; every run (DWG_PROP_FIELDS in lispGenerator.ts) — any of them can be referenced anywhere in
  ;; the drawing via an AutoCAD FIELD (%<\\AcVar CustomDocumentProperty.<PropName>>%), the same
  ;; pattern already used for MaxAmbientTemp in the Right Side Title Block + Wire Calculations,
  ;; without duplicating a value as independent literal text in more than one place.
${buildAllDwgPropsLisp(info, layoutsList)}
  
  ;; Define target layouts in the exact order requested
  (setq targetLayouts '(
${layoutsLispList}
  ))
  
  ;; 1. Erase non-Model layouts
  (DeleteExistingLayouts)
  
  ;; 2. Construct layout structure in sequential order
  (CreateLayouts targetLayouts)
  
  ;; 3. Add layout-specific text titles/watermarks
${titlesLispLines}${titleBlockSection}

  ;; 3b. Insert the Equipment Details SLD (manual graph, E-03) once into model space + viewport.
  ;; Guarded so an SLD failure is reported but never stops the rest of MAIN.
  (LogMsg "\\n[SLD-EQ] Starting SLD...")
  (setq *SldResult* (vl-catch-all-apply '${coordinatesConfig.e03Sld.enabled ? "InsertSheetSld" : "InsertEquipmentSldDiagram"} nil))
  (if (vl-catch-all-error-p *SldResult*)
    (LogMsg (strcat "\\n[SLD-EQ] FAILED: " (vl-catch-all-error-message *SldResult*)))
  )

  ;; 4. Zoom to fit sheets to screen (Zoom Extents)
  (ZoomExtentsAllLayouts targetLayouts)
  
  ;; 5. Clean up temporary layout — vla-delete on a Layout object has been flaky before in this
  ;; codebase (see the same caveat in DeleteExistingLayouts), so this verifies the delete actually
  ;; took instead of trusting a silently-swallowed vl-catch-all-apply, retries once (CTAB forced
  ;; back to G-01 first in case it drifted), and logs a WARNING to the verification report if it's
  ;; still there — so a leftover "CAD_Automation_Temp" tab shows up as a visible, diagnosable line
  ;; instead of a silent recurring mystery.
  (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
    (progn
      (vl-catch-all-apply 'vla-delete (list tempLay))
      (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
        (progn
          (vl-catch-all-apply '(lambda () (setvar "CTAB" "G-01")))
          (vl-catch-all-apply 'vla-delete (list tempLay))
          (if (GetLayout "CAD_Automation_Temp")
            (LogMsg "\\n[LAYOUT] WARNING: Could not delete temporary layout 'CAD_Automation_Temp' after 2 attempts — it will show as an extra sheet tab. Close any floating viewport on it and delete it manually (right-click the tab > Delete), then re-run MAIN.")
          )
        )
      )
    )
  )

  ;; 6. Write the verification report (block imports, warnings from this run)
  (WriteVerificationReport)

  (princ "\\n==================================================")
  (princ "\\nAutomation complete.")
  (princ "\\nType '${cmdPrefix}SETUP' or '${cmdPrefix}MAIN' at any time to rerun.")
  (princ "\\n==================================================")

  ;; Restore standard error handler
  (setq *error* oldError)
  (princ)
)

;; ==========================================================================
;; COMMAND REGISTER: C:${cmdPrefix}SETUP & C:${cmdPrefix}MAIN
;; Description: Registers this project's own command keywords within the BricsCAD session — named
;; from the project name (see projectCommandSlug in lispGenerator.ts) so this file's commands never
;; collide with another project's .lsp loaded into the same session.
;; ==========================================================================
(defun c:${cmdPrefix}SETUP ()
  (Main)
  (princ)
)

(defun c:${cmdPrefix}MAIN ()
  (Main)
  (princ)
)

(defun c:${cmdPrefix}RL ()
  (load "@@LISP_FILE_PATH@@")
  (princ "\\n[SUCCESS] LISP code reloaded from disk.")
  (princ)
)

;; Print load confirmation to command line
(princ "\\n[SUCCESS] ${cmdSlug} project LISP loaded successfully.")
(princ "\\nType '${cmdPrefix}SETUP' or '${cmdPrefix}MAIN' to execute drawing automation.")
(princ)
`;
}

export function generatePythonController(projectInfo?: ProjectInfo, devMode = false): string {
  const info: ProjectInfo = projectInfo || { projectName: "", address: "", city: "", state: "", zip: "" };
  const cmdSlug = projectCommandSlug(info.projectName);
  const cmdPrefix = devMode ? "" : `${cmdSlug}_`;
  const dwgBaseName = sanitizeDwgFileName(info.projectName).replace(/"/g, '\\"');
  return `"""
==============================================================================
BricsCAD Windows COM Desktop Automation Controller
File: ${cmdSlug}_controller.py
Description: Python automation orchestrator that detects your installed
             desktop BricsCAD, boots it, creates/opens a drawing,
             injects and executes this project's AutoLISP file (${cmdSlug}.lsp
             — download it from the workspace's own "Download" button and
             place it next to this script), and automates the save &
             single/multi-layout PDF publish routine.
Requirements: pip install pywin32
Usage: 1) Download ${cmdSlug}.lsp into the same folder as this script.
       2) Run: python ${cmdSlug}_controller.py
==============================================================================
"""

import os
import re
import sys
import time
import winreg
import win32com.client

# This project's own AutoLISP file + registered BricsCAD command (see
# projectCommandSlug in lispGenerator.ts) — must match the file downloaded
# alongside this script, so re-downloading a renamed project still lines up.
LISP_FILENAME = "${cmdSlug}.lsp"
MAIN_COMMAND = "${cmdPrefix}MAIN"
PROJECT_NAME = "${dwgBaseName}"

SCRIPT_DIR = os.path.dirname(os.path.realpath(__file__))

def sanitize_filename(name):
    """Windows-illegal filename characters only — mirrors sanitizeDwgFileName in lispGenerator.ts."""
    return re.sub(r'[\\\\/:*?"<>|]', "", name).strip() or "Untitled Project"

def output_paths():
    """Saves next to this script, named after the project + the day it's actually run."""
    stamp = time.strftime("%m-%d-%Y")
    base = f"{sanitize_filename(PROJECT_NAME)}_{stamp}"
    return os.path.join(SCRIPT_DIR, f"{base}.dwg"), os.path.join(SCRIPT_DIR, f"{base}.pdf")

def detect_bricscad():
    """
    Checks Windows registry to confirm BricsCAD installation.
    Returns: installation path string or None.
    """
    print("[INFO] Checking Windows Registry for BricsCAD installations...")
    bricscad_keys = [
        r"SOFTWARE\\Bricsys\\Bricscad",
        r"SOFTWARE\\WOW6432Node\\Bricsys\\Bricscad"
    ]
    
    for key_path in bricscad_keys:
        try:
            h_key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, key_path)
            # Find subkeys (versions like V21, V22, V23, V24 etc)
            idx = 0
            while True:
                try:
                    ver_name = winreg.EnumKey(h_key, idx)
                    ver_key_path = f"{key_path}\\\\{ver_name}"
                    ver_key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, ver_key_path)
                    
                    # Find localized path (e.g. en_US)
                    lang_idx = 0
                    while True:
                        try:
                            lang_name = winreg.EnumKey(ver_key, lang_idx)
                            final_key_path = f"{ver_key_path}\\\\{lang_name}"
                            final_key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, final_key_path)
                            
                            install_dir, _ = winreg.QueryValueEx(final_key, "InstallDir")
                            print(f"[SUCCESS] Found BricsCAD {ver_name} installed at: {install_dir}")
                            return install_dir
                        except OSError:
                            break
                        lang_idx += 1
                except OSError:
                    break
                idx += 1
        except OSError:
            continue
            
    print("[WARNING] BricsCAD could not be identified automatically in Registry.")
    # Check default path fallback
    common_path = r"C:\\Program Files\\Bricsys\\BricsCAD V24 x64"
    if os.path.exists(common_path):
        print(f"[INFO] BricsCAD found at fallback directory: {common_path}")
        return common_path
        
    return None

def connect_to_bricscad():
    """
    Acquires the COM instance of BricsCAD Desktop application.
    If not running, it initializes a new hidden or visible instance.
    """
    print("[INFO] Initializing Windows COM interface Connection...")
    try:
        # Attempt to hook into an active BricsCAD session
        app = win32com.client.GetActiveObject("BricscadApp.AcadApplication")
        print("[SUCCESS] Attached to currently running BricsCAD instance.")
    except Exception:
        print("[INFO] BricsCAD is not currently running. Launching new instance...")
        try:
            # Dispatch a fresh BricsCAD instance
            app = win32com.client.Dispatch("BricscadApp.AcadApplication")
            # Make BricsCAD application window visible to monitor operation
            app.Visible = True
            print("[SUCCESS] Launched BricsCAD successfully via ActiveX COM.")
        except Exception as e:
            print(f"[FATAL ERROR] Failed to load BricsCAD ActiveX object. Error: {e}")
            print("[SUGGESTION] Ensure BricsCAD is installed and registered as a COM server (run as administrator once).")
            sys.exit(1)
            
    # Maximize the application window
    try:
        app.WindowState = 3 # 3 is xlMaximized equivalent in CAD application window state
    except Exception:
        pass
        
    return app

def execute_automation(app, lisp_script_path, output_dwg, output_pdf):
    """
    Main sequence controller running BricsCAD commands.
    """
    # 1. Access active document or create a clean one
    doc = app.ActiveDocument
    if doc is None:
        print("[INFO] Creating a new blank drawing...")
        doc = app.Documents.Add()
    else:
        print(f"[INFO] Connected to active drawing: {doc.Name}")

    # 2. Check for layout-manager LISP script
    if not os.path.exists(lisp_script_path):
        print(f"[ERROR] AutoLISP file not found at: {lisp_script_path}")
        return False

    print(f"[INFO] Injecting AutoLISP script to BricsCAD: {lisp_script_path}")
    # Convert path slashes to match AutoLISP expectations (double backslashes)
    lisp_safe_path = lisp_script_path.replace("\\\\", "/")
    
    # 3. Load the LISP script using the document's SendCommand method
    # Note: SendCommand acts as if typed directly into the CAD command line.
    # The trailing space or \\n triggers execution.
    load_cmd = f'(load "{lisp_safe_path}")\\n'
    doc.SendCommand(load_cmd)
    time.sleep(1) # Let the LISP interpreter register the load

    # 4. Invoke this project's registered AutoLISP command
    print(f"[INFO] Calling AutoLISP '{MAIN_COMMAND}' command via command pipe...")
    doc.SendCommand(f"{MAIN_COMMAND}\\n")
    
    # Let the automation layout deletes and additions execute in BricsCAD
    print("[INFO] Waiting for layout modifications to finish in BricsCAD...")
    time.sleep(5) 

    # 5. Create projects directory if it does not exist
    dwg_dir = os.path.dirname(output_dwg)
    if dwg_dir and not os.path.exists(dwg_dir):
        os.makedirs(dwg_dir, exist_ok=True)

    # 6. Save modified Drawing
    print(f"[INFO] Saving drawing to: {output_dwg}")
    try:
        # SaveAs accommodates custom folder paths
        doc.SaveAs(output_dwg)
        print("[SUCCESS] Drawing DWG saved successfully.")
    except Exception as e:
        print(f"[ERROR] Failed to save drawing: {e}")
        print("[INFO] Attempting backup command line save...")
        doc.SendCommand(f'_.saveas  "{output_dwg}"\\n')
        time.sleep(2)

    # 7. Publish to PDF
    # This invokes BricsCAD's standard EXPORT command for the entire sheet layouts set.
    print(f"[INFO] Initiating PDF publication to: {output_pdf}")
    try:
        # Send clean command pipeline to export layouts directly
        # Command syntax: EXPORT -> (PDF file location) -> Layouts choice
        export_cmd = f'-EXPORT\\nPDF\\n{output_pdf}\\n'
        doc.SendCommand(export_cmd)
        print("[INFO] EXPORT command dispatched to BricsCAD. Processing PDF rendering...")
        time.sleep(4)
        print(f"[SUCCESS] PDF generated successfully at: {output_pdf}")
    except Exception as e:
        print(f"[ERROR] Automation could not compile layouts to PDF: {e}")
        
    return True

if __name__ == "__main__":
    print("==================================================================")
    print("      BRICSCAD DESKTOP COM AUTOMATION CLIENT STARTED              ")
    print("==================================================================")
    
    # Run pre-flight check
    install_path = detect_bricscad()
    
    # 1. Connect
    brics_app = connect_to_bricscad()
    
    # 2. Locate this project's AutoLISP file, downloaded next to this script
    lisp_file_path = os.path.join(SCRIPT_DIR, LISP_FILENAME)
    if not os.path.exists(lisp_file_path):
        print(f"[ERROR] '{LISP_FILENAME}' not found in: {SCRIPT_DIR}")
        print(f"[SUGGESTION] Use the workspace's own 'Download' button to save {LISP_FILENAME} into this same folder, then re-run.")
        sys.exit(1)

    # 3. Execute
    output_dwg, output_pdf = output_paths()
    success = execute_automation(brics_app, lisp_file_path, output_dwg, output_pdf)
    
    if success:
        print("\\n==================================================================")
        print(" AUTOMATION WORKFLOW COMPLETE SUCCESSFULLY")
        print(f" DWG Location: {output_dwg}")
        print(f" PDF Location: {output_pdf}")
        print("==================================================================")
    else:
        print("\\n[ERROR] Automation failed during runtime command piping.")
"""`;
}

