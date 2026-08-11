import { getActiveNotesLines } from "../components/NotesEditor";
import { SavedCalculation, SavedOcpdCalculation, SavedVoltageDropRow, SavedPanel } from "../types/nec";
import { SldEquipmentDiagram, SldEquipmentKind, SldEquipmentNode } from "../types/sld";
import { layoutSldEquipmentTree } from "./sldTopology";
import sldEquipmentLayoutConfig from "../config/sldEquipmentLayout.json";
import sldBlocksConfig from "../config/sldBlocks.json";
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

// Real block location + insertion scale per Equipment Details kind — used when the AutoLISP SLD
// places real CAD blocks instead of drawn placeholder shapes. filePath = one standalone .dwg per
// equipment kind (recommended — matches "one file per equipment" block libraries); blockName +
// a shared sldBlockLibraryPath is the alternative (block looked up by name inside one shared
// library .dwg). filePath takes priority when both are set.
export interface SldBlockMappingEntry {
  filePath?: string; // Insert the ENTIRE file as one new (non-dynamic) block — use only when the file's own root content IS the symbol, not a dynamic block nested inside it.
  blockName?: string; // Real name of a dynamic (or any named) block DEFINITION to look up — required to preserve dynamic properties/parameters.
  libraryPath?: string; // .dwg to search for blockName in, specific to THIS kind — each kind's dynamic block commonly lives in its own separate file, so this isn't shared across kinds like the old single library path was.
  scale?: number;
  paramValue?: string; // Dynamic block property value to apply on insert (e.g. Transformer's "TRANSFORMERS" lookup — "277/480V SECONDARY" etc.), matched against the block's own allowed-values list by SetDynamicBlockPropertyAuto.
  inputPoint?: [number, number]; // This block's real incoming-terminal location, [dx,dy] inches relative to ITS OWN insertion point (measured in the Block Editor). When set AND the parent kind has outputPoint set, positioning is exact math instead of a bounding-box guess.
  outputPoint?: [number, number]; // This block's real outgoing-terminal location, [dx,dy] inches relative to its own insertion point — where a CHILD with a declared inputPoint attaches.
  attributeMap?: Record<string, string>; // Maps a block's real ATTRIBUTE TAG name (as defined inside the block) to which equipment-node field supplies its text at insert time. Allowed source field keys: tagName, name, notes, ratingKVA, paramValue, systemVoltage, chargerCurrentAmps, chargerCount.
}
export type SldBlockMapping = Partial<Record<SldEquipmentKind, SldBlockMappingEntry>>;
import { resolveCircuitVA, getCircuitPhases, getCircuitPoles, buildPanelScheduleGrid, buildPanelBannerText, computePanelTotals } from "./necCalculator";
import { CONDUIT_TYPE_LABELS } from "./necTables";
import coordinatesConfig from "../config/coordinates.json";
import fontConfig from "../config/font.json";
import pageSetupConfig from "../config/pageSetup.json";
import labelsConfig from "../config/labels.json";
import sampleDefaultsConfig from "../config/sampleDefaults.json";
import generalNotesConfig from "../config/generalNotes.json";
import applicableCodesConfig from "../config/applicableCodes.json";

// Global text height/style — edit src/config/font.json to change everywhere at once.
const FONT_HEIGHT = fontConfig.defaultTextHeight;
const FONT_STYLE = fontConfig.defaultTextStyle;
const FONT_HEIGHT_LARGE = fontConfig.exceptions.find(e => e.location.includes("AddTextToLayout"))?.textHeight ?? 0.1875;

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
  notesLibrary?: string[]; // Predefined note points, managed centrally in Template Manager > Notes Library
  mleaderLibrary?: string[]; // Predefined MLeader label texts, managed centrally in the Library tab > M-Leaders Library
  defaultsLibrary?: Record<string, string[]>; // Reusable preset values per field (Designer Name, Reviewer/QC Name, ...), keyed by category — see src/config/defaultsLibraryCategories.json. Managed in the Library tab > Defaults Library, consumed as <datalist> suggestions on the matching input.
  defaultsLibraryHidden?: Record<string, string[]>; // Per-category list of defaultsLibrary values temporarily hidden from consumers (datalist/dropdown) without deleting them from the library — same keys as defaultsLibrary.


  // Template Block (Template Manager) — Client Logo / Revision History / Company Information are
  // edited directly in Template Manager (not per-field Input Tab data); the rest are edited in
  // Input Tab > General Inputs and merely previewed in Template Manager.
  minAmbientTemp?: number; // Site design minimum ambient temperature (°C) — pairs with maxAmbientTemp
  projectNum?: string;
  apn?: string; // Assessor's Parcel Number
  designerName?: string;
  reviewerName?: string;
  revType?: string; // e.g. "Issued for Permit", "Revision 1"
  clientLogoImage?: string; // Data URI — top of the Template Block
  companyInfoText?: string;
  companyLogoImage?: string; // Data URI — this design firm's own logo, shown above companyInfoText in the Company Information section (distinct from the client's logo at the top of the block)
  revisionHistory?: { id: string; rev: string; date: string; description: string }[];
  defaultRevisionDescription?: string; // Auto-filled Description for the first Revision History row when adding it
  templateBlockOrder?: string[]; // Display order of the Template Block sub-nav categories (right-click a category to reorder)
  templateBlockCoords?: Record<string, { x: number; y: number }>; // Per-category sheet placement coordinates
  specSheets?: any[]; // Equipment Cut Sheets & Specification Documents
  feedback?: string; // Legacy free-text notes a UAT tester leaves for the admin — superseded by tabFeedback below for new entries, kept readable for projects saved before it existed
  tabFeedback?: TabFeedback; // Structured per-workspace-tab UAT sign-off — see FeedbackTab.tsx (Feedback workspace tab) and Settings > Project Info (admin review)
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
  bricscadAlignment?: TabFeedbackStatus; // Does this tab's output line up correctly once opened in BricsCAD?
  feedback?: string; // General notes for the admin about this tab, independent of pass/fail
}

export type TabFeedback = Record<string, TabFeedbackEntry>; // keyed by workspace tab id (sequence/blocks/general/electrical/lisp)

// One entry in ProjectInfo.quickFeedback — general feedback a user leaves that isn't about any
// one tab or sheet element, unlike TabFeedbackEntry (scoped to a tab) or BlockConfig.uatStatus
// (scoped to a sheet element). Appended to, not overwritten, so the admin sees a running log.
export interface QuickFeedbackEntry {
  id: string;
  message: string;
  createdAt: string; // ISO timestamp
}

export const DEFAULT_PROJECT_SCOPE: ProjectScopeItem[] = [];

export interface ProjectImageAsset {
  layoutName: string;
  blockName: string;
  fileName: string; // e.g. "g-01-location-map.png" — written under the images/ folder next to generate_sheets.lsp
  dataUri: string;
}

function imageAssetSlug(s: string): string {
  return s.toLowerCase().replace(/\s*\((table|mtext)\)/i, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function imageAssetFileName(layoutName: string, blockName: string): string {
  return `${imageAssetSlug(layoutName)}-${imageAssetSlug(blockName)}.png`;
}

// One entry per BlockConfig.imageData set anywhere in the project (currently G-01's Location Map /
// Vicinity Map reference images) — shared by the LISP generator (to compute the same file name it
// references via @@IMAGE_DIR@@) and the app's save flow (to actually write the files to disk).
export function collectProjectImages(layoutsList: LayoutConfig[]): ProjectImageAsset[] {
  const assets: ProjectImageAsset[] = [];
  layoutsList.forEach(l => {
    (l.blocks || []).forEach(b => {
      if (b.imageData) {
        assets.push({ layoutName: l.name, blockName: b.name, fileName: imageAssetFileName(l.name, b.name), dataUri: b.imageData });
      }
    });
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

export interface CustomTableProps {
  numRows: number;
  numCols: number;
  colWidths: number[];
  headers: string[];
  rowsData?: string[][];
}

export interface BlockConfig {
  name: string;
  x: number;
  y: number;
  scale: number;
  textContent?: string;
  visible?: boolean;
  locked?: boolean;
  isCustomTable?: boolean;
  customTableProps?: CustomTableProps;
  imageData?: string; // Data URI — G-01 Location Map / Vicinity Map reference image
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

// A sheet's Load Schedule panels — reads the current loadSchedulePanels array, migrating an
// older loadSchedulePanel single-panel value into it (as its only entry) when that's all a
// sheet still has. Every consumer (web UI, LISP generation, PDF export) should go through this
// instead of reading either field directly, so a sheet's data can't silently look empty just
// because it predates the multi-panel-per-sheet change.
export function getLoadSchedulePanels(layout: LayoutConfig): SavedPanel[] {
  if (layout.loadSchedulePanels && layout.loadSchedulePanels.length > 0) return layout.loadSchedulePanels;
  return layout.loadSchedulePanel ? [layout.loadSchedulePanel] : [];
}

// Every Load Schedule panel across every sheet in the project — the Downstream Panel picker and
// resolveCircuitVA's cross-sheet lookups need the full set, not just one sheet's.
export function getAllLoadSchedulePanels(layouts: LayoutConfig[]): SavedPanel[] {
  return layouts.flatMap(getLoadSchedulePanels);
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

export interface GeneralNotesSection {
  id: string;
  title: string;
  textContentCec?: string; // Plain MTEXT shown/edited when Template Details' Code Reference = CEC
  textContentNec?: string; // Plain MTEXT shown/edited when Code Reference = NEC (default)
  textContentCecAda?: string; // Overrides textContentCec, only when ADA Required = Yes. Blank = reuse textContentCec.
  textContentNecAda?: string; // Overrides textContentNec, only when ADA Required = Yes. Blank = reuse textContentNec.
  condition?: "ada"; // Only rendered/populated when this condition is met (currently just ADA required)
}

export interface GeneralNotesColumn {
  id: string;
  sections: GeneralNotesSection[];
}

// Sourced from src/config/generalNotes.json — edit that file to change the NEC/CEC x ADA/non-ADA
// General Notes template text.
export const DEFAULT_G02_COLUMNS: GeneralNotesColumn[] = generalNotesConfig.columns as GeneralNotesColumn[];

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
    { name: "VICINITY MAP", x: 25.0625, y: 6.6875, scale: 1.0, w: 7.0625, h: 6.3125 },
    { name: "TEMPLATE BLOCK", x: 32.1250, y: 23.6250, scale: 1.0, w: 3.5, h: 23.375 }
  ],
  "E-01": [],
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
    { name: "LOAD CALCULATIONS SCHEDULE (Table)", x: 0.625, y: 19.5, scale: 1.0 },
    { name: "VOLTAGE DROP CALCULATIONS SCHEDULE (Table)", x: 14.5, y: 19.5, scale: 1.0 }
  ],
  "E-03.2": [],
  "SS": [],
  "A-01": []
};

export const BLOCK_COORDINATE_MAPS: Record<string, Array<{ name: string; x: number; y: number; scale: number; w?: number; h?: number }>> =
  Object.fromEntries(
    Object.entries(BLOCK_COORDINATE_MAPS_BASE).map(([sheet, entries]) => [sheet, applyCoordinateOverrides(sheet, entries)])
  );

const DEFAULT_LAYOUTS_CONFIG_BASE: LayoutConfig[] = [
  { 
    name: "G-01", 
    title: "COVER SHEET", 
    scale: "1:1",
    blocks: [
      { name: "TEMPLATE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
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
      { name: "TEMPLATE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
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
      { name: "TEMPLATE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true }
    ]
  },
  { 
    name: "E-01", 
    title: "ENLARGED SITE PLAN", 
    scale: "N.T.S.",
    blocks: [
      { name: "TEMPLATE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true }
    ]
  },
  {
    name: "E-02",
    title: "MOUNTING DETAILS",
    scale: "1/2\" = 1'-0\"",
    blocks: [
      { name: "TEMPLATE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true }
    ]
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
      { name: "TEMPLATE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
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
          colWidths: [1.5, 1.8, 1.8, 2.2, 2.2, 1.7],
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
      { name: "TEMPLATE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
      { name: "Sheet Title (MText)", textContent: sampleDefaultsConfig.e03_1.loadTitleText, x: 1.375, y: 22.875, scale: 1.0, visible: true },
      {
        name: "LOAD CALCULATIONS SCHEDULE (Table)",
        x: 0.625,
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
        x: 0.625,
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
      { name: "TEMPLATE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
      { name: "Sheet Title (MText)", textContent: sampleDefaultsConfig.e03_1.loadTitleText, x: 1.375, y: 22.875, scale: 1.0, visible: true },
      { name: "Voltage Drop Title (MText)", textContent: sampleDefaultsConfig.e03_1.voltageDropTitleText, x: 1.375, y: 13.0625, scale: 1.0, visible: true },
      {
        name: "LOAD CALCULATIONS SCHEDULE (Table)",
        x: 0.625,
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
        name: "VOLTAGE DROP CALCULATIONS SCHEDULE (Table)",
        x: 14.5,
        y: 19.5,
        scale: 1.0,
        visible: true,
        isCustomTable: true,
        customTableProps: {
          numRows: 5,
          numCols: 13,
          colWidths: [3.7, 3.7, 1.3, 2.4, 1.6, 1.6, 1.9, 1.8, 2.5, 1.3, 2.6, 2.6, 2.6875],
          headers: ["SOURCE", "TERMINATION", "TAG", "CONDUIT TYPE", "CURRENT", "VOLTAGE", "LENGTH (FT)", "# SETS PARALLEL", "CONDUCTOR", "MATERIAL", "R @75°C (Ω/FT)", "R @2%DB (Ω/FT)", "%V.DROP"]
        }
      },
    ]
  },
  {
    name: "SS",
    title: "SPEC SHEETS",
    scale: "1/4\" = 1'-0\"",
    blocks: [
      { name: "TEMPLATE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true }
    ]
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

  const totals = computePanelTotals(panel, allPanels);
  const phaseTotals = { A: totals.phaseA, B: totals.phaseB, C: totals.phaseC } as const;
  const summaryStartRow = 2 + dataRows.length;
  mergeRanges.push(
    [summaryStartRow, summaryStartRow, 0, 4], [summaryStartRow, summaryStartRow, 5 + P, 9 + P],
    [summaryStartRow + 1, summaryStartRow + 1, 0, 4], [summaryStartRow + 1, summaryStartRow + 1, 5 + P, 9 + P],
    [summaryStartRow + 2, summaryStartRow + 2, 0, 4], [summaryStartRow + 2, summaryStartRow + 2, 5 + P, 9 + P]
  );
  const blankPad = (n: number) => Array(n - 1).fill('');
  const summaryRows = [
    ['CONNECTED LOAD (VA)', ...blankPad(5), ...phaseCols.map(p => fmt(phaseTotals[p as 'A'].connectedVA)), `TOTAL DEMAND (VA): ${fmt(totals.totalDemandVA)}`, ...blankPad(5)],
    ['DEMAND LOAD (VA)', ...blankPad(5), ...phaseCols.map(p => fmt(phaseTotals[p as 'A'].demandVA)), `TOTAL DEMAND (A): ${totals.totalDemandA.toFixed(2)}`, ...blankPad(5)],
    ['LINE CURRENT (A)', ...blankPad(5), ...phaseCols.map(p => phaseTotals[p as 'A'].lineCurrentA.toFixed(2)), `MAX LINE CURRENT (A): ${totals.maxLineCurrentA.toFixed(2)}`, ...blankPad(5)]
  ];

  // Optional footer note — one extra full-width row merged across every column, appended only
  // when the user actually typed one (see PanelLoadSchedule.tsx's Footer Note field), so a blank
  // note never wastes space in the printed table.
  const footerNote = header.footerNote?.trim();
  if (footerNote) {
    const noteRow = summaryStartRow + 3;
    mergeRanges.push([noteRow, noteRow, 0, numCols - 1]);
    summaryRows.push([`NOTE: ${footerNote.toUpperCase()}`, ...Array(numCols - 1).fill('')]);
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

// Builds the real row data for the VOLTAGE DROP CALCULATIONS SCHEDULE table (E-03.x) from
// layout.voltageDropRows — every column the web Voltage Drop tab itself shows: SOURCE,
// TERMINATION, TAG, CONDUIT TYPE, CURRENT, VOLTAGE, LENGTH (FT), # SETS PARALLEL, CONDUCTOR,
// MATERIAL, R @75°C (Ω/FT), R @2%DB (Ω/FT), %V.DROP — kept in exact sync with
// VoltageDropSchedule.tsx's own table so the CAD output never shows fewer columns than the web
// preview.
export function buildVoltageDropTableRows(rows: SavedVoltageDropRow[]): string[][] {
  return rows.map(r => {
    const i = r.inputs;
    return [
      i.source || "-",
      i.termination || "-",
      i.tagId || "-",
      i.conduitType ? CONDUIT_TYPE_LABELS[i.conduitType] : "-",
      i.current !== undefined ? `${i.current} A` : "-",
      i.voltage !== undefined ? `${i.voltage}V` : "-",
      i.circuitLengthFt !== undefined ? `${i.circuitLengthFt} FT` : "-",
      i.numParallelSets !== undefined ? `${i.numParallelSets}` : "-",
      i.conductorSize || "-",
      i.material === 'Aluminum' ? "AL" : i.material === 'Copper' ? "CU" : "-",
      i.baseResistanceOhmsPerFt !== undefined ? i.baseResistanceOhmsPerFt.toFixed(6) : "-",
      i.resistanceAdjustedOhmsPerFt !== undefined ? i.resistanceAdjustedOhmsPerFt.toFixed(6) : "-",
      i.percentVDrop !== undefined ? `${i.percentVDrop.toFixed(2)}%` : "-"
    ];
  });
}

// Right Side Title Block sidebar content — shared table shape on every sheet, but each row
// mixes sheet-specific (name/title) and project-wide (name/address/designer/reviewer/revision)
// data, so it's composed once per sheet here rather than hardcoded in the AutoLISP function.
export function buildRightTitleBlockRows(l: LayoutConfig, info: ProjectInfo): string[] {
  const latestRev = info.revisionHistory && info.revisionHistory.length > 0
    ? info.revisionHistory[info.revisionHistory.length - 1]
    : undefined;
  const revLine = info.revType || latestRev?.rev
    ? `REV: ${info.revType || latestRev?.rev}${latestRev?.date ? ` (${latestRev.date})` : ""}`
    : "REV: -";
  // MAX. AMBIENT TEMP is a plain literal from the same projectInfo.maxAmbientTemp source used by
  // the Wire Calculations header (buildWireCalcHeaderMText in necCalculator.ts) — BricsCAD
  // doesn't support the AcVar CustomDocumentProperty field type AutoCAD uses for this kind of
  // live cross-reference, so both places are generated from the one JS value instead.
  // %%d (AutoCAD/BricsCAD degree control code) instead of a literal ° — kept lowercase and out of
  // the .toUpperCase() pass below, since a Unicode ° in real MTEXT/table content triggered
  // "MText parsing issue" errors in BricsCAD's DDEDIT.
  const upperRows = [
    `SHEET: ${l.name} - ${l.title}`,
    `PROJECT: ${info.projectName || "-"}`,
    `${info.address || "-"}, ${info.city || "-"}, ${info.state || "-"} ${info.zip || "-"}`,
    `DESIGNED BY: ${info.designerName || "-"}`,
    `REVIEWED BY: ${info.reviewerName || "-"}`,
    revLine,
    info.companyInfoText || "-"
  ].map(s => s.toUpperCase());
  const tempRow = `MAX. AMBIENT TEMP: ${info.maxAmbientTemp ?? "-"}%%dC`;
  return [...upperRows.slice(0, 6), tempRow, upperRows[6]];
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

function generateInsertLayoutBlocks(layouts: LayoutConfig[], projectInfo?: ProjectInfo): string {
  const info: ProjectInfo = projectInfo || { projectName: "", address: "", city: "", state: "", zip: "" };
  
  const siteCoord = (info.siteCoordinates || "").toUpperCase().replace(/"/g, '\\"');
  const addr = (info.address || "").toUpperCase().replace(/"/g, '\\"');
  const city = (info.city || "").toUpperCase().replace(/"/g, '\\"');
  const state = (info.state || "").toUpperCase().replace(/"/g, '\\"');
  const zip = (info.zip || "").toUpperCase().replace(/"/g, '\\"');
  const county = (info.county || "").toUpperCase().replace(/"/g, '\\"');
  const auth = (info.permittingAuthority || "").toUpperCase().replace(/"/g, '\\"');
  const util = (info.utility || "").toUpperCase().replace(/"/g, '\\"');
  const chargerName = (info.evChargerName || "DUAL-PORT EVSE-240V").toUpperCase().replace(/"/g, '\\"');
  const chargerModel = (info.evChargerModel || "CPF50-L18").toUpperCase().replace(/"/g, '\\"');
  const manufacturer = (info.manufacturer || "CHARGEPOINT").toUpperCase().replace(/"/g, '\\"');
  
  const scopeItems = info.projectScope && info.projectScope.length > 0
    ? info.projectScope
    : DEFAULT_PROJECT_SCOPE;

  const scopeRowsCount = 2 + scopeItems.length;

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

  (cond\n`;
  
  layouts.forEach(l => {
    if (l.name === "G-01") {
      const isBlockVisible = (bName: string) => {
        const blk = l.blocks?.find(b => b.name.toUpperCase() === bName.toUpperCase());
        return !blk || blk.visible !== false;
      };

      lisp += `    ((= name "G-01")\n`;
      if (isBlockVisible("TEMPLATE BLOCK (Table)") || isBlockVisible("TEMPLATE BLOCK") || isBlockVisible("RIGHT TITLE BLOCK")) {
        lisp += `     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 ${lispStringList(buildRightTitleBlockRows(l, info))})\n`;
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 32.1250 23.6250)\n`;
      }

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
        lisp += `     (if (not (CustomTableAtCoordinateExists layoutName 5.8750 y_map))\n`;
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b0;${labelsConfig.locationMapTitle}}" 5.8750 y_map 19.1875 11.0000 2 1 (list 19.1875) nil nil nil)\n`;
        lisp += `     )\n`;
        const locationMapImg = l.blocks?.find(b => b.name.toUpperCase() === "LOCATION MAP" && b.imageData);
        if (locationMapImg) {
          lisp += `     (InsertRasterImage layoutName "@@IMAGE_DIR@@/${imageAssetFileName(l.name, locationMapImg.name)}" 5.8750 (- y_map 10.5625) 19.1875)\n`;
        }
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 5.8750 y_map)\n`;
      }
      lisp += `     (setq h_map (GetTableHeightOrFallback layoutName 5.8750 y_map 11.0000))\n`;
      lisp += `     \n`;
      lisp += `     (setq y_notes (- y_map h_map))\n`;
      lisp += `     (setq h_notes (- y_notes 0.3750))\n`;
      if (isBlockVisible("GENERAL NOTES")) {
        const generalNotesBlk = l.blocks?.find(b => b.name.toUpperCase() === "GENERAL NOTES");
        const generalNotesText = (generalNotesBlk?.textContent || "").toUpperCase().replace(/\r/g, "").replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\\\P");
        lisp += `     (if (not (CustomTableAtCoordinateExists layoutName 5.8750 y_notes))\n`;
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b0;GENERAL NOTES}" 5.8750 y_notes 9.59375 h_notes 2 1 (list 9.59375) nil nil nil)\n`;
        lisp += `     )\n`;
        if (generalNotesText) {
          lisp += `     (setq infoTable (GetTableAtCoordinate layoutName 5.8750 y_notes))\n`;
          lisp += `     (if infoTable (vl-catch-all-apply 'vla-SetText (list infoTable 1 0 "${generalNotesText}")))\n`;
        }
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 5.8750 y_notes)\n`;
      }
      if (isBlockVisible("ENGINEERING SCOPE OF WORK")) {
        const engScopeBlk = l.blocks?.find(b => b.name.toUpperCase() === "ENGINEERING SCOPE OF WORK");
        const engScopeText = (engScopeBlk?.textContent || "").toUpperCase().replace(/\r/g, "").replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\\\P");
        lisp += `     (if (not (CustomTableAtCoordinateExists layoutName 15.46875 y_notes))\n`;
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b0;ENGINEERING SCOPE OF WORK}" 15.46875 y_notes 9.59375 h_notes 2 1 (list 9.59375) nil nil nil)\n`;
        lisp += `     )\n`;
        if (engScopeText) {
          lisp += `     (setq infoTable (GetTableAtCoordinate layoutName 15.46875 y_notes))\n`;
          lisp += `     (if infoTable (vl-catch-all-apply 'vla-SetText (list infoTable 1 0 "${engScopeText}")))\n`;
        }
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 15.46875 y_notes)\n`;
      }
      lisp += `     (setq y1 21.1250)\n`;
      if (isBlockVisible("LOCATION INFORMATION")) {
        lisp += `     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y1))\n`;
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b0;LOCATION INFORMATION}" 25.0625 y1 7.0625 4.5 12 3 (list 2.96875 0.3000 3.79375) nil nil nil)\n`;
        lisp += `     )\n`;
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 25.0625 y1)\n`;
      }
      lisp += `     (setq h1 (GetTableHeightOrFallback layoutName 25.0625 y1 4.5))\n`;
      lisp += `     \n`;
      lisp += `     ;; Format LOCATION INFORMATION table (2 columns: Label, Details) with hidden inside gridlines\n`;
      lisp += `     (setq infoTable (GetTableAtCoordinate layoutName 25.0625 y1))\n`;
      lisp += `     (if infoTable\n`;
      lisp += `       (progn\n`;
      lisp += `         ;; Set row 1 type to Data row\n`;
      lisp += `         (vl-catch-all-apply 'vla-SetRowType (list infoTable 1 4))\n`;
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
      lisp += `         (vla-SetText infoTable 9 0 "EV CHARGER NAME")\n`;
      lisp += `         (vla-SetText infoTable 9 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 9 2 "${chargerName}")\n`;
      lisp += `         (vla-SetText infoTable 10 0 "EV CHARGER MODEL")\n`;
      lisp += `         (vla-SetText infoTable 10 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 10 2 "${chargerModel}")\n`;
      lisp += `         (vla-SetText infoTable 11 0 "MANUFACTURER")\n`;
      lisp += `         (vla-SetText infoTable 11 1 ":")\n`;
      lisp += `         (vla-SetText infoTable 11 2 "${manufacturer}")\n`;
      lisp += `         \n`;
      lisp += `         ;; Format cells and hide ALL gridlines on every cell first (every AcGridLineType:\n`;
      lisp += `         ;; 0=top,1=horizontal-inserted,2=bottom,3=left,4=vertical-inserted,5=right) — brute-force\n`;
      lisp += `         ;; over selectively hiding just the "inserted" types, since only hiding specific types\n`;
      lisp += `         ;; left the inside gridlines still visible. Then restore visibility on ONLY the table's\n`;
      lisp += `         ;; true outer perimeter (row 1 top, row 11 bottom, col 0 left, col 2 right), so every\n`;
      lisp += `         ;; internal divider between rows/columns stays hidden while the outer border remains.\n`;
      lisp += `         (setq r 1)\n`;
      lisp += `         (while (<= r 11)\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetCellAlignment (list infoTable r 0 4))\n`;
      lisp += `           (setq c 0)\n`;
      lisp += `           (while (<= c 2)\n`;
      lisp += `             (setq gt 0)\n`;
      lisp += `             (while (<= gt 5)\n`;
      lisp += `               (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r c gt :vlax-false))\n`;
      lisp += `               (setq gt (1+ gt))\n`;
      lisp += `             )\n`;
      lisp += `             (setq c (1+ c))\n`;
      lisp += `           )\n`;
      lisp += `           (setq r (1+ r))\n`;
      lisp += `         )\n`;
      lisp += `         (setq c 0)\n`;
      lisp += `         (while (<= c 2)\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable 1 c 0 :vlax-true))\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable 11 c 2 :vlax-true))\n`;
      lisp += `           (setq c (1+ c))\n`;
      lisp += `         )\n`;
      lisp += `         (setq r 1)\n`;
      lisp += `         (while (<= r 11)\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 0 3 :vlax-true))\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 2 5 :vlax-true))\n`;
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
        lisp += `     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y2))\n`;
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b0;APPLICABLE CODES AND COMPLIANCE}" 25.0625 y2 7.0625 5.3750 2 1 (list 7.0625) nil nil nil)\n`;
        lisp += `     )\n`;
        lisp += `     (setq infoTable (GetTableAtCoordinate layoutName 25.0625 y2))\n`;
        lisp += `     (if infoTable (vl-catch-all-apply 'vla-SetText (list infoTable 1 0 "${codesText}")))\n`;
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 25.0625 y2)\n`;
      }
      lisp += `     (setq h2 (GetTableHeightOrFallback layoutName 25.0625 y2 5.3750))\n`;
      lisp += `     \n`;
      lisp += `     (setq y3 (- y2 h2))\n`;
      if (isBlockVisible("PROJECT SCOPE OF WORK")) {
        lisp += `     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y3))\n`;
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b0;PROJECT SCOPE OF WORK}" 25.0625 y3 7.0625 5.6250 ${scopeRowsCount} 2 (list 2.96875 4.09375) (list "{\\\\fArial|b0;PROJECT SCOPE}" "{\\\\fArial|b0;DETAILS}") nil nil)\n`;
        lisp += `     )\n`;
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 25.0625 y3)\n`;
      }
      lisp += `     (setq h3 (GetTableHeightOrFallback layoutName 25.0625 y3 5.6250))\n`;
      lisp += `     \n`;
      lisp += `     ;; Populate PROJECT SCOPE OF WORK table dynamic rows\n`;
      lisp += `     (setq scopeTable (GetTableAtCoordinate layoutName 25.0625 y3))\n`;
      lisp += `     (if scopeTable\n`;
      lisp += `       (progn\n`;
      
      scopeItems.forEach((item, index) => {
        const rowIdx = 2 + index;
        const escScope = item.scope.toUpperCase().replace(/"/g, '\\"');
        const escDetail = item.details.toUpperCase().replace(/"/g, '\\"');
        lisp += `         (vla-SetText scopeTable ${rowIdx} 0 "${escScope}")\n`;
        lisp += `         (vla-SetText scopeTable ${rowIdx} 1 "${escDetail}")\n`;
        lisp += `         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable ${rowIdx} 0 4))\n`;
        lisp += `         (vl-catch-all-apply 'vla-SetCellAlignment (list scopeTable ${rowIdx} 1 4))\n`;
      });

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
        lisp += `     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y4))\n`;
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b0;${labelsConfig.vicinityMapTitle}}" 25.0625 y4 7.0625 (- y4 0.3750) 2 1 (list 7.0625) nil nil nil)\n`;
        lisp += `     )\n`;
        const vicinityMapImg = l.blocks?.find(b => b.name.toUpperCase() === "VICINITY MAP" && b.imageData);
        if (vicinityMapImg) {
          lisp += `     (InsertRasterImage layoutName "@@IMAGE_DIR@@/${imageAssetFileName(l.name, vicinityMapImg.name)}" 25.0625 (- y4 0.8125) 7.0625)\n`;
        }
      } else {
        lisp += `     (EraseElementAtCoordinate layoutName 25.0625 y4)\n`;
      }
      lisp += `     ;; -----------------------------------------------------------------------------------\n`;
      lisp += `     ;; MLeader: EVCS Location label in Vicinity Map detail area\n`;
      {
        const vicinityMapBlock = l.blocks?.find(b => b.name.toUpperCase().includes("VICINITY MAP"));
        const leaderText = (vicinityMapBlock?.leaderText || "PROPOSED EVCS LOCATION").toUpperCase().replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        lisp += `     (InsertMLeaderAt layoutName 28.5625 3.3125 29.2000 3.9000 "${leaderText}")\n`;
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
      const blocksList = l.blocks || [];
      const hasRightTb = blocksList.some(b => b.name.toUpperCase().includes("TEMPLATE BLOCK") || b.name.toUpperCase().includes("RIGHT TITLE BLOCK"));
      if (!hasRightTb) {
        lisp += `     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 ${lispStringList(buildRightTitleBlockRows(l, info))})\n`;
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
      // array.
      // 1" gap used at every step of the cascade below: table bottom -> divider line, divider
      // line -> next label (or Voltage Drop title), label -> next table (or Voltage Drop table)
      // — one uniform constant instead of a different gap at each step.
      const CASCADE_GAP = 1.0;
      const sheetLoadPanels = getLoadSchedulePanels(l);
      const loadTableYs: number[] = [];
      const dividerLineYs: number[] = [];
      // loadLabelYs[i] is only ever set for i >= 1 — table 0 (the first/only table) never gets a
      // "LOAD CALCULATION-0N" label above it, only the 2nd, 3rd, ... tables do.
      const loadLabelYs: number[] = [];
      let dynamicVoltageDropTitleY: number | null = null;
      let dynamicVoltageDropTableY: number | null = null;
      if (sheetLoadPanels.length > 0) {
        const allPanelsForGrid = getAllLoadSchedulePanels(layouts);
        const mappedPre = BLOCK_COORDINATE_MAPS[l.name];
        const firstBlockName = loadScheduleBlockName(0);
        const firstBlockDef = blocksList.find(b => normalizeEntityName(b.name) === normalizeEntityName(firstBlockName));
        let cursorY: number | null = firstBlockDef ? firstBlockDef.y : null;
        if (mappedPre && firstBlockDef) {
          const m = mappedPre.find(m => normalizeEntityName(m.name) === normalizeEntityName(firstBlockDef.name));
          if (m) cursorY = m.y;
        }
        sheetLoadPanels.forEach((p, i) => {
          if (cursorY === null) return;
          loadTableYs[i] = cursorY;
          const grid = buildLoadScheduleTableGrid(p, allPanelsForGrid);
          const gridTableHeight = 0.4375 + (grid.numRows - 1) * 0.3;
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
        if (cursorY !== null) {
          dynamicVoltageDropTitleY = cursorY;
          dynamicVoltageDropTableY = dynamicVoltageDropTitleY - CASCADE_GAP;
        }
      }

      blocksList.forEach(b => {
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
          } else if (bName.toUpperCase().includes("OCPD")) {
            // Diagnostic for the recurring "coordinate override doesn't take effect" report —
            // logs exactly why the fallback (this block's own stored x/y) was used instead.
            lisp += `     (LogMsg "\\n[COORD] NOTE: '${bName.replace(/"/g, '\\"')}' on ${l.name} has no coordinates.json match (occurrence ${occurrenceIndex} of ${matches.length} found) — using its own stored position (${b.x.toFixed(4)}, ${b.y.toFixed(4)}) instead.")\n`;
          }
        }
        if (bName.toUpperCase().includes("VOLTAGE DROP TITLE") && dynamicVoltageDropTitleY !== null) {
          resolvedY = dynamicVoltageDropTitleY;
        }
        if (bName.toUpperCase().includes("VOLTAGE DROP") && bName.toUpperCase().includes("SCHEDULE") && dynamicVoltageDropTableY !== null) {
          resolvedY = dynamicVoltageDropTableY;
        }
        // Which panel (if any) in this sheet's stack a Load Schedule block belongs to — index 0
        // keeps whatever resolvedY the coordinate map/stored position already gave it above;
        // every later one is fully cascade-derived (see loadTableYs above).
        const loadPanelIndex = sheetLoadPanels.findIndex((_, i) => normalizeEntityName(loadScheduleBlockName(i)) === normalizeEntityName(bName));
        if (loadPanelIndex > 0 && loadTableYs[loadPanelIndex] !== undefined) {
          resolvedY = loadTableYs[loadPanelIndex];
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
          // A 2nd/3rd/... Load Schedule table gets its own "LOAD CALCULATION-0N" label directly
          // above it (1" below the previous table's divider line — see loadLabelYs above); the
          // first table on a sheet needs no numbering, so this never fires for loadPanelIndex 0.
          if (loadPanelIndex >= 1 && loadLabelYs[loadPanelIndex] !== undefined) {
            const labelText = `LOAD CALCULATION-${String(loadPanelIndex + 1).padStart(2, "0")}`;
            lisp += `     (AddTextToLayout layoutName "{\\\\fVerdana|b1|i0|c0|p34;${labelText}}" ${resolvedX.toFixed(4)} ${loadLabelYs[loadPanelIndex].toFixed(4)} 0.25 9.5)\n`;
          }
          lisp += `     (if (not (CustomTableAtCoordinateExists layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)}))\n`;
          lisp += `       (InsertLoadScheduleTable layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${gridTableWidth.toFixed(4)} ${gridTableHeight.toFixed(4)} ${grid.numRows} ${grid.numCols} "${grid.bannerText.replace(/"/g, '\\"')}" ${lispStringList(grid.columnHeaders)} ${lispRowsList(grid.dataRows)} ${lispRowsList(grid.summaryRows)} ${lispIntTupleList(grid.mergeRanges)})\n`;
          lisp += `     )\n`;
          // Divider line below the Load Schedule table, gapped the same 1" the cascade uses at
          // every other step (table -> line -> label -> next table) — spans from the sheet
          // border to the Template Block's real left edge (32.125, no gap), Y auto-detected from
          // the table's own real position/height each time, so it always tracks the table's
          // actual bottom edge as circuit count changes.
          {
            const lineY = (resolvedY - gridTableHeight - CASCADE_GAP).toFixed(4);
            lisp += `     (DrawTrackedHorizontalLine layoutName 0.3750 ${lineY} 32.1250)\n`;
          }
        } else if (b.isCustomTable && b.customTableProps) {
          const p = b.customTableProps;
          const bNameUpper = bName.toUpperCase();

          // Real row data, when a known table has a live data source — makes the table show
          // actual project data instead of just a title + empty headers.
          let dataRows: string[][] | undefined;
          if (bNameUpper.includes("CONDUIT") && l.conduitTableData) {
            dataRows = l.conduitTableData;
          } else if (bNameUpper.includes("VOLTAGE DROP") && l.voltageDropRows) {
            dataRows = buildVoltageDropTableRows(l.voltageDropRows);
            // Optional footer note — one extra row at the bottom, appended only when the user
            // actually typed one (see VoltageDropSchedule.tsx's Footer Note field). This generic
            // table path has no merged-cell support, so the note text just sits in the first
            // column with the rest of the row left blank.
            const vdNote = l.voltageDropFooterNote?.trim();
            if (vdNote && dataRows) {
              dataRows = [...dataRows, [`NOTE: ${vdNote.toUpperCase()}`, ...Array(p.numCols - 1).fill('')]];
            }
          } else if (p.rowsData) {
            dataRows = p.rowsData;
          }

          // Total table rows = 1 title + 1 header + data rows — grows/shrinks with real data
          // instead of staying pinned to the static default row count.
          const effectiveNumRows = dataRows && dataRows.length > 0 ? 2 + dataRows.length : p.numRows;
          const colWidthsStr = "(list " + p.colWidths.map(w => w.toFixed(4)).join(" ") + ")";
          const headersStr = "(list " + p.headers.map(h => `"${h.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" ") + ")";
          const rowsDataStr = dataRows && dataRows.length > 0
            ? "(list " + dataRows.map(row =>
                "(list " + row.map(cell => `"${(cell || "-").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" ") + ")"
              ).join(" ") + ")"
            : "nil";
          const titleStr = `{\\\\fArial|b0;${bName.toUpperCase().replace(/"/g, '\\"')}}`;
          const tableWidth = p.colWidths.reduce((sum, val) => sum + val, 0);
          const tableHeight = 0.5 + effectiveNumRows * 0.35;
          lisp += `     (if (not (CustomTableAtCoordinateExists layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)}))\n`;
          lisp += `       (InsertCustomTableAt layoutName "${titleStr}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${tableWidth.toFixed(4)} ${tableHeight.toFixed(4)} ${effectiveNumRows} ${p.numCols} ${colWidthsStr} ${headersStr} ${rowsDataStr} nil)\n`;
          lisp += `     )\n`;
        } else if (bName.toUpperCase().includes("TEMPLATE BLOCK") || bName.toUpperCase().includes("RIGHT TITLE BLOCK")) {
          lisp += `     (InsertRightSideTitleBlockAt layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${lispStringList(buildRightTitleBlockRows(l, info))})\n`;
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
          const title = `{\\\\fArial|b0;${bName.toUpperCase()}}`;
          lisp += `     (if (not (CustomTableAtCoordinateExists layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)}))\n`;
          lisp += `       (InsertCustomTableAt layoutName "${title}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${meta.width.toFixed(4)} ${meta.height.toFixed(4)} 2 1 (list ${meta.width.toFixed(4)}) (list "${meta.header}") nil nil)\n`;
          lisp += `     )\n`;
        } else if (l.name === "G-02") {
          // Plain MTEXT sections, sourced from generalNotesColumns (NEC/CEC dual-version, same
          // as the Tables > General Notes editor) — not the generic MTEXT/NOTE checkbox-list
          // path below, since G-02 sections are continuous paragraphs, not note-point lists.
          const isCecG02 = info.codeStandard === "CEC";
          const columns = l.generalNotesColumns || DEFAULT_G02_COLUMNS;
          const allSections = columns.flatMap(col => col.sections);
          const bTitle = bName.replace(/\s*\((MText|Table)\)/i, "").trim().toUpperCase();
          const section = allSections.find(s => s.title.toUpperCase() === bTitle);
          if (section && section.condition === "ada" && info.adaRequired !== "Yes") {
            lisp += `     (EraseElementAtCoordinate layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)})\n`;
          } else {
            const isAdaG02 = info.adaRequired === "Yes";
            const baseText = isCecG02 ? section?.textContentCec : section?.textContentNec;
            const adaOverride = isCecG02 ? section?.textContentCecAda : section?.textContentNecAda;
            const rawText = section ? ((isAdaG02 && adaOverride) || baseText || "") : (b.textContent || "");
            const escapedText = rawText
              .toUpperCase()
              .replace(/\r/g, "")
              .replace(/\\/g, "\\\\")
              .replace(/"/g, '\\"')
              .replace(/\n/g, "\\\\P");
            if (escapedText) {
              lisp += `     (AddTextToLayout layoutName "${escapedText}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} 0.09 9.5)\n`;
            }
          }
        } else if (bName.toUpperCase().includes("MTEXT") || bName.toUpperCase().includes("TITLE") || bName.toUpperCase().includes("NOTE")) {
          const rawText = b.textContent || bName.replace(/\s*\(MText\)/i, "");
          if (bName.toUpperCase().includes("NOTE")) {
            const activeLines = getActiveNotesLines(rawText);
            if (activeLines.length > 0) {
              const headerTitle = activeLines.length === 1 ? "NOTE:" : "NOTES:";
              const lispNotesListStr = "(list " + activeLines.map(lineText => `"${lineText.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" ") + ")";
              lisp += `     (InsertNotesMTextAt layoutName "${headerTitle}" ${lispNotesListStr} ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} 9.5)\n`;
            }
          } else {
            const cleanText = rawText.toUpperCase().replace(/"/g, '\\"');
            lisp += `     (AddTextToLayout layoutName "{\\\\fVerdana|b1|i0|c0|p34;${cleanText}}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} 0.25 9.5)\n`;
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

function generateTitleBlockText(projectInfo: ProjectInfo): string {
  const { projectName, address, city, state, zip } = projectInfo;
  const filled = projectName || address || city || state || zip;
  if (!filled) return "";

  const subtitle = projectInfo.projectSubtitle ?? DEFAULT_PROJECT_SUBTITLE;
  const titleText = `${projectName} ${subtitle} ${address}, ${city}, ${state}, ${zip}`;
  const escaped = titleText.replace(/"/g, '\\"');
  return `(if (LayoutExists "G-01")\n  (AddTextToLayout "G-01" "${escaped}" 0.0 0.0 0.9)\n)`;
}
// Draws the manual Equipment Details graph (layout.sldEquipment on E-03, kind + connectedToId)
// once into ModelSpace — not once per sheet, since model space is shared across the whole
// drawing. Shares layoutSldEquipmentTree with SldMiniPreview.tsx so the browser preview and this
// CAD output always agree on where each piece of equipment sits.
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

  // Block name/scale per kind + the one shared library .dwg — all in sldBlocks.json now
  // (previously a web-editable SLD tab; moved to JSON since it's fixed project/office setup,
  // not per-project data). The per-instance dynamic-property dropdown on a Transformer node
  // (Equipment Details tab) is still web-editable — that's genuinely per-project data.
  const mapping: SldBlockMapping = sldBlocksConfig.blocks as unknown as SldBlockMapping;
  const libraryPath = sldBlocksConfig.libraryPath || "";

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

  const rootY = 0;
  ordered.forEach(n => {
    const pos = positions.get(n.id);
    if (!pos) return;
    const entry = mapping[n.kind];
    const blockName = stripQuotes(entry?.blockName || "");
    const filePath = stripQuotes(entry?.filePath || "");
    const kindLibraryPath = stripQuotes(entry?.libraryPath || libraryPath);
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

    // Resolve this node's real block attribute text from attributeMap (TAG -> field key),
    // reading from a fixed, known set of node fields — anything else is left untouched.
    const attrSourceValues: Record<string, string | undefined> = {
      tagName: n.tagName,
      name: n.name,
      notes: n.notes,
      ratingKVA: n.ratingKVA !== undefined ? String(n.ratingKVA) : undefined,
      paramValue: n.paramValue,
      systemVoltage: n.systemVoltage,
      chargerCurrentAmps: n.chargerCurrentAmps !== undefined ? String(n.chargerCurrentAmps) : undefined,
      chargerCount: n.chargerCount !== undefined ? String(n.chargerCount) : undefined,
    };
    const attrPairs = Object.entries(entry?.attributeMap || {})
      .map(([tag, fieldKey]) => [tag, attrSourceValues[fieldKey]] as const)
      .filter((pair): pair is [string, string] => pair[1] !== undefined && pair[1] !== "")
      .map(([tag, value]) => `(cons "${stripQuotes(tag)}" "${value.replace(/"/g, '\\"')}")`)
      .join(" ");
    const attrPairsArg = attrPairs ? `(list ${attrPairs})` : `nil`;

    bodyLines.push(
      `  (InsertEquipmentSldNode "${n.id}" "${n.kind}" "${blockName}" "${filePath.replace(/\\/g, "\\\\")}" "${kindLibraryPath.replace(/\\/g, "\\\\")}" ` +
      `${offsetX.toFixed(4)} ${parentIdArg} ${rootY} ${scale} "${paramValue}" "${nodeLabel(n).replace(/"/g, '\\"')}" ` +
      `${hasInput ? "T" : "nil"} ${inputDx.toFixed(4)} ${inputDy.toFixed(4)} ${hasOutput ? "T" : "nil"} ${outputDx.toFixed(4)} ${outputDy.toFixed(4)} ${attrPairsArg})`
    );
  });

  // Frame the whole diagram in one paper-space viewport on E-03 — first-pass coordinates;
  // adjust vpX/vpY/vpWidth/vpHeight below if it lands somewhere already in use on your template.
  // Height is a rough guess here since real placement now happens at LISP runtime (bbox-driven)
  // and isn't known until then — err generous so the view isn't clipped.
  const centerX = (width / 2).toFixed(4);
  const centerY = (-sldEquipmentLayoutConfig.rowGap * spacingScale * 2).toFixed(4);
  const viewHeight = (sldEquipmentLayoutConfig.rowGap * spacingScale * 6).toFixed(4);
  bodyLines.push(`  (CreateEquipmentSldViewport "E-03" ${centerX} ${centerY} ${viewHeight} 0.6250 9.0000 31.0000 11.5000)`);

  return `;; ==========================================================================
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
const DWG_PROP_FIELDS: Array<[keyof ProjectInfo, string]> = [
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

// Same fallback defaults the old hand-written SetCustomDwgProp calls used for these three fields,
// preserved so blank projects still show a sensible sample value instead of an empty property.
const DWG_PROP_DEFAULTS: Partial<Record<keyof ProjectInfo, string>> = {
  evChargerName: "DUAL-PORT EVSE-240V",
  evChargerModel: "CPF50-L18",
  manufacturer: "CHARGEPOINT",
};

function buildAllDwgPropsLisp(info: ProjectInfo): string {
  return DWG_PROP_FIELDS.map(([key, propName]) => {
    const raw = info[key];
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

export function generateAutoLispCode(layoutsList: LayoutConfig[], projectInfo?: ProjectInfo): string {
  const info: ProjectInfo = projectInfo || { projectName: "", address: "", city: "", state: "", zip: "" };
  const cmdSlug = projectCommandSlug(info.projectName);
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

;; Imports a block DEFINITION from a shared library .dwg (local or network/UNC path) into the
;; current drawing if it isn't already defined here — lets every project pull SLD symbols from
;; one maintained library file instead of requiring each project to start from scratch.
(defun EnsureBlockAvailable (blockName libraryPath / acadObj doc docs srcDoc srcBlocks defn objArr openErr copyErr)
  (cond
    ((or (not blockName) (= blockName ""))
     (princ)
    )
    ((BlockExists blockName)
     (LogMsg (strcat "\\n[SLD] NOTE: Block '" blockName "' already exists in this drawing — reusing it as-is, NOT re-imported from '" libraryPath "'. If it looks wrong/empty, that pre-existing definition (not your library file) is the problem — purge it and regenerate."))
    )
    ((or (not libraryPath) (= libraryPath "") (not (findfile libraryPath)))
     (LogMsg (strcat "\\n[SLD] MISSING: Block '" blockName "' not in drawing, and library path is missing/invalid: '" libraryPath "'."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq docs (vla-get-documents acadObj))
     (setq srcDoc nil)
     (setq openErr (vl-catch-all-apply '(lambda () (setq srcDoc (vla-open docs libraryPath :vlax-true)))))
     (if (vl-catch-all-error-p openErr)
       (LogMsg (strcat "\\n[SLD] ERROR: vla-open failed for library '" libraryPath "' — " (vl-catch-all-error-message openErr)))
     )
     (if srcDoc
       (progn
         (setq srcBlocks (vla-get-blocks srcDoc))
         (setq defn nil)
         (vl-catch-all-apply '(lambda () (setq defn (vla-item srcBlocks blockName))))
         (if defn
           (progn
             (setq objArr (vlax-make-safearray vlax-vbObject (cons 0 0)))
             (vlax-safearray-put-element objArr 0 defn)
             (setq copyErr (vl-catch-all-apply '(lambda () (vla-copyobjects srcDoc (vlax-make-variant objArr) (vla-get-blocks doc)))))
             (cond
               ((vl-catch-all-error-p copyErr)
                (LogMsg (strcat "\\n[SLD] ERROR: CopyObjects failed for block '" blockName "' — " (vl-catch-all-error-message copyErr)))
               )
               ((BlockExists blockName)
                (LogMsg (strcat "\\n[SLD] OK: Imported block '" blockName "' from library."))
               )
               (t
                (LogMsg (strcat "\\n[SLD] ERROR: CopyObjects ran without error but block '" blockName "' still not present in this drawing after import."))
               )
             )
           )
           (LogMsg (strcat "\\n[SLD] MISSING: Block '" blockName "' not found inside library file '" libraryPath "' — check the exact name in that file's Blocks panel (case/spacing must match exactly)."))
         )
         (vl-catch-all-apply 'vla-close (list srcDoc :vlax-false))
       )
       (if (not (vl-catch-all-error-p openErr))
         (LogMsg (strcat "\\n[SLD] ERROR: Could not open block library at '" libraryPath "' (no error thrown, but no document returned)."))
       )
     )
    )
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

;; Same, but inserting a whole standalone .dwg FILE as the block source (defines a new block
;; named after the file the first time it's used, in addition to placing this instance).
(defun InsertEquipmentSldBlockRefFromFileRaw (filePath x y scale / acadObj doc space blockRef)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq space (vla-get-ModelSpace doc))
  (setq blockRef nil)
  (vl-catch-all-apply '(lambda () (setq blockRef (vla-InsertBlock space (Pt3 x y) filePath scale scale scale 0.0))))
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
;;              Real blocks get their exact size via GetEntityBBox after insertion; a
;;              placeholder shape (no block configured) uses an analytic size instead since we
;;              drew its geometry ourselves and already know it.
;; Arguments:   nodeId/kind/blockName/filePath/libraryPath/scale/propValue/labelText (STR/REAL),
;;              offsetX (REAL) - horizontal shift off the parent's center (or absolute X for a
;;              root), parentId (STR or "") - nodeId of the upstream node this touches,
;;              rootY (REAL) - top-anchor Y for a root node.
;; ==========================================================================
;; hasInput/hasOutput (T or nil) gate whether inputDx/inputDy/outputDx/outputDy are real declared
;; endpoint offsets (from sldBlocks.json, measured in each block's own Block Editor) or just
;; unused placeholders — when a declared value isn't available for a kind, this transparently
;; falls back to the bounding-box-touch behavior instead.
(defun InsertEquipmentSldNode (nodeId kind blockName filePath libraryPath offsetX parentId rootY scale propValue labelText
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
     (EnsureBlockAvailable blockName libraryPath)
     (if (BlockExists blockName)
       (setq blockRef (InsertEquipmentSldBlockRefRaw blockName px py scale))
       (LogMsg (strcat "\\n[SLD-EQ] SKIPPED: Block '" blockName "' still not available — insert skipped."))
     )
    )
    ((and filePath (/= filePath ""))
     (setq effectiveName (vl-filename-base filePath))
     (if (BlockExists effectiveName)
       (setq blockRef (InsertEquipmentSldBlockRefRaw effectiveName px py scale))
       (if (findfile filePath)
         (setq blockRef (InsertEquipmentSldBlockRefFromFileRaw filePath px py scale))
         (LogMsg (strcat "\\n[SLD-EQ] MISSING: Block file not found — '" filePath "'."))
       )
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
      ;; No real block (none configured, or import failed) — draw the placeholder shape, sized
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
         ((= kind "transformer")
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
  
  ;; Clamp X and Y coordinates to stay inside sheet border (0.625 to 31.500 for X, 0.625 to 23.000 for Y)
  (setq clampedX (max 0.625 (min 31.500 x)))
  (setq clampedY (max 0.625 (min 23.000 y)))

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
  (princ)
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
      
      ;; Build structured text string with bold header in Verdana (matching drawing text style table) and newline separated points
      (setq textStr (strcat "{\\\\fVerdana|b1|i0|c0|p34;" headerText "}"))
      (setq lineIdx 1)
      (foreach noteItem notesList
        (setq textStr (strcat textStr "\\\\P" (itoa lineIdx) ". " noteItem))
        (setq lineIdx (1+ lineIdx))
      )
      
      (if (and boxWidth (> boxWidth 0.0))
        (setq targetWidth boxWidth)
        (setq targetWidth 9.5)
      )
      
      (vl-catch-all-apply
        '(lambda ()
           (setq txt (vla-addmtext block pt targetWidth textStr))
           (vla-put-height txt ${FONT_HEIGHT_LARGE})
           (vla-put-attachmentpoint txt 1) ; 1 = acAttachmentPointTopLeft
           (vla-put-insertionpoint txt pt)
         )
      )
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
;; FUNCTION: InsertRightSideTitleBlockAt
;; Description: Inserts standard Right-Hand Title Block Table for plan details at (x, y).
;; ==========================================================================
(defun InsertRightSideTitleBlockAt (layoutName x y contentRows / acadObj doc lay block pt titleTable r val existingTable)
  ;; Self-heals a stale table left over from an older generator version (previously 9 rows total —
  ;; too short to hold all 8 content rows, so Company Info silently fell off the bottom). If a
  ;; table already sits at this coordinate with fewer than 10 rows, delete it so the insert below
  ;; recreates it at the current (correct) size instead of silently reusing the undersized one.
  (setq existingTable (GetTableAtCoordinate layoutName x y))
  (if (and existingTable (< (vla-get-rows existingTable) 10))
    (vl-catch-all-apply 'vla-delete (list existingTable))
  )
  (if (not (CustomTableAtCoordinateExists layoutName x y))
    (InsertCustomTableAt layoutName "{\\fArial|b0;${labelsConfig.rightTitleBlockTitle}}" x y 3.5000 23.2500 10 1 (list 3.5000) (list "${labelsConfig.rightTitleBlockHeader}") nil nil)
  )
  ;; Populate rows 2-9 with real sheet/project/revision/company info (contentRows — 8 items: Sheet,
  ;; Project, Address, Designed By, Reviewed By, Rev, Max Ambient Temp, Company Info), same table
  ;; every layout shares — computed per-sheet in lispGenerator.ts, not hardcoded here. Table has 10
  ;; rows total (1 title + 1 header + 8 data) so the last item (Company Info) actually lands in a
  ;; row instead of being dropped by the old 9-row table's bounds check.
  (if contentRows
    (progn
      (setq titleTable (GetTableAtCoordinate layoutName x y))
      (if titleTable
        (progn
          (setq r 2)
          (foreach val contentRows
            (if (< r 10) (vl-catch-all-apply 'vla-SetText (list titleTable r 0 val)))
            (setq r (1+ r))
          )
        )
      )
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
;; Arguments:   tableObj (OBJ), dataAlign (INT or nil) - AutoCAD cell alignment code for Data
;;              rows: 1-3 Top L/C/R, 4-6 Middle L/C/R, 7-9 Bottom L/C/R.
;; Returns:     None
;; ==========================================================================
(defun FormatTableRows (tableObj dataAlign / )
  (EnsureTextStyleNotes)
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "${FONT_STYLE}")) ; Title
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "${FONT_STYLE}")) ; Header
  (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "${FONT_STYLE}")) ; Data
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 ${FONT_HEIGHT}))
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 ${FONT_HEIGHT}))
  (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 ${FONT_HEIGHT}))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
  (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 (if dataAlign dataAlign 5)))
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
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 ${FONT_HEIGHT}))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 ${FONT_HEIGHT}))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 ${FONT_HEIGHT}))
          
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
;; Description: Draws exactly ONE horizontal divider line starting at x1, self-correcting when
;;              its Y position moves (e.g. a table above it grows/shrinks row count) — any
;;              existing horizontal line on this layout that starts at x1 (same left anchor) is
;;              erased first, so a stale line from a previous height never lingers alongside the
;;              new one. Use this instead of DrawLineOnLayoutIfMissing for dividers whose position
;;              is computed off something that can change size; use DrawLineOnLayoutIfMissing for
;;              genuinely fixed dividers.
;; Arguments:   layoutName (STR), x1 (REAL) - left anchor, y (REAL) - height, x2 (REAL) - right end.
;; Returns:     None
;; ==========================================================================
(defun DrawTrackedHorizontalLine (layoutName x1 y x2 / acadObj doc lay block sp ep toErase)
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
                 (equal (car sp) x1 0.01) (equal (cadr sp) (cadr ep) 0.01))
          (setq toErase (cons ent toErase))
        )
      )
    )
  )
  (foreach ent toErase (vl-catch-all-apply 'vla-delete (list ent)))
  (vl-catch-all-apply '(lambda () (vla-addline block (Pt3 x1 y) (Pt3 x2 y))))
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
       (vla-put-TextHeight mleaderObj ${FONT_HEIGHT})
       (vla-put-TextStyleName mleaderObj "${FONT_STYLE}")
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
(defun InsertRasterImage (layoutName imagePath x y width / oldCtab oldCmdEcho)
  (if (findfile imagePath)
    (progn
      (setq oldCtab (getvar "CTAB"))
      (setq oldCmdEcho (getvar "CMDECHO"))
      (vl-catch-all-apply
        '(lambda ()
           (setvar "CMDECHO" 0)
           (setvar "CTAB" layoutName)
           (command "._-IMAGEATTACH" imagePath (strcat (rtos x 2 6) "," (rtos y 2 6)) (rtos width 2 6) "0")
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
;; Returns:     None
;; ==========================================================================
(defun InsertCustomTableAt (layoutName title x y width height numRows numCols colWidths headers rowsData colAligns / acadObj doc layouts lay block pt tableObj i r c rowData val)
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
(defun InsertLoadScheduleTable (layoutName x y width height numRows numCols bannerText columnHeaders dataRows summaryRows mergeRanges / acadObj doc layouts lay block pt tableObj i r c rowData val allRows mr)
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
;;              (from a kind's attributeMap in sldBlocks.json, resolved in lispGenerator.ts).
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
  (vl-catch-all-apply 'setvar (list "LAYOUTCREATEVIEWPORT" 0)) ; Prevent BricsCAD from auto-creating viewports in layouts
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
${buildAllDwgPropsLisp(info)}
  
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

  ;; 3b. Insert the Equipment Details SLD (manual graph, E-03) once into model space + viewport
  (InsertEquipmentSldDiagram)

  ;; 4. Zoom to fit sheets to screen (Zoom Extents)
  (ZoomExtentsAllLayouts targetLayouts)
  
  ;; 5. Clean up temporary layout
  (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
    (vl-catch-all-apply 'vla-delete (list tempLay))
  )
  
  ;; 6. Write the verification report (block imports, warnings from this run)
  (WriteVerificationReport)

  (princ "\\n==================================================")
  (princ "\\nAutomation complete.")
  (princ "\\nType '${cmdSlug}_SETUP' or '${cmdSlug}_MAIN' at any time to rerun.")
  (princ "\\n==================================================")

  ;; Restore standard error handler
  (setq *error* oldError)
  (princ)
)

;; ==========================================================================
;; COMMAND REGISTER: C:${cmdSlug}_SETUP & C:${cmdSlug}_MAIN
;; Description: Registers this project's own command keywords within the BricsCAD session — named
;; from the project name (see projectCommandSlug in lispGenerator.ts) so this file's commands never
;; collide with another project's .lsp loaded into the same session.
;; ==========================================================================
(defun c:${cmdSlug}_SETUP ()
  (Main)
  (princ)
)

(defun c:${cmdSlug}_MAIN ()
  (Main)
  (princ)
)

(defun c:${cmdSlug}_RL ()
  (load "@@LISP_FILE_PATH@@")
  (princ "\\n[SUCCESS] LISP code reloaded from disk.")
  (princ)
)

;; Print load confirmation to command line
(princ "\\n[SUCCESS] ${cmdSlug} project LISP loaded successfully.")
(princ "\\nType '${cmdSlug}_SETUP' or '${cmdSlug}_MAIN' to execute drawing automation.")
(princ)
`;
}

export function generatePythonController(projectInfo?: ProjectInfo): string {
  const info: ProjectInfo = projectInfo || { projectName: "", address: "", city: "", state: "", zip: "" };
  const cmdSlug = projectCommandSlug(info.projectName);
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
MAIN_COMMAND = "${cmdSlug}_MAIN"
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

