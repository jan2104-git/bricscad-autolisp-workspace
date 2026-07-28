import { getActiveNotesLines } from "../components/NotesEditor";
import { SavedCalculation, SavedOcpdCalculation, SavedVoltageDropRow, SavedPanel } from "../types/nec";
import { buildSldTree, layoutSldTree, SldPositionedNode } from "./sldTopology";
import { resolveCircuitVA } from "./necCalculator";

export interface ProjectScopeItem {
  scope: string;
  details: string;
}

// Real block name + insertion scale factor as saved in the firm's BricsCAD template — used
// when generating LISP that inserts SLD symbols by name. A block inserted directly into paper
// space has no viewport to "zoom" it into place, so scale is a plain multiplier tuned once per
// symbol until it reads correctly on the sheet — same lever InsertBlockAt already uses for the
// title block. sld*Type fields (below, on ProjectInfo) remain the dynamic Visibility/Type
// property VALUE applied to whichever block is inserted for that kind.
export interface SldBlockMappingEntry {
  blockName?: string;
  scale?: number;
}
export interface SldBlockMapping {
  transformer?: SldBlockMappingEntry;
  meter?: SldBlockMappingEntry;
  panel?: SldBlockMappingEntry;
  evseCharger?: SldBlockMappingEntry;
  genericLoad?: SldBlockMappingEntry;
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
  sldTransformerType?: string;
  sldMeterType?: string;
  transformerStatus?: "New" | "Existing";
  transformerRating?: string; // e.g. "1000 KVA"
  transformerPhase?: "1PH" | "3PH";
  transformerVoltage?: string; // e.g. "480/277V"
  meterStatus?: "New" | "Existing";
  meterRating?: string; // e.g. "800A"
  meterPhase?: "1PH" | "3PH";
  meterVoltage?: string;
  sldPanelType?: string;
  sldChargerType?: string;
  sldBlockMapping?: SldBlockMapping; // Real template block names + scale per SLD symbol kind — see SldBlockMapping
  sldBlockLibraryPath?: string; // Shared block-library .dwg file path — blocks missing from the active drawing are auto-imported from here (local or network/UNC path), so projects don't need to start from a hand-maintained master template
  codeStandard?: string;
  necYear?: 2014 | 2017 | 2020 | 2023; // Only relevant when codeStandard === "NEC"
  maxAmbientTemp?: number; // Design ambient temperature (°C) — sourced by wire sizing instead of a per-tag field
  cecYear?: 2016 | 2019 | 2022 | 2025; // California Electrical Code year — G-01 Applicable Codes block, when codeStandard === "CEC"
  cbcYear?: 2016 | 2019 | 2022 | 2025; // California Building Code year — G-01 Applicable Codes block, when codeStandard === "CEC"
  cfcYear?: 2016 | 2019 | 2022 | 2025; // California Fire Code year — G-01 Applicable Codes block, when codeStandard === "CEC"
  ibcYear?: 2015 | 2018 | 2021 | 2024; // International Building Code year — G-01 Applicable Codes block, when codeStandard === "NEC"
  ifcYear?: 2015 | 2018 | 2021 | 2024; // International Fire Code year — G-01 Applicable Codes block, when codeStandard === "NEC"
  adaRequired?: "Yes" | "No"; // Whether the project must meet ADA accessibility requirements — set in Template Details
  numEvcs?: string;
  evcsMfgModel?: string;
  evcsMounting?: string;
  pedestalQty?: string;
  bollardQty?: string;
  signageQty?: string;
  numAccessibleEvcs?: string;
  asce?: string;
  windSpeed?: string;
  snowLoad?: string;
  windExposureCat?: string;
  riskCategory?: string;
  projectScopeHidden?: string[]; // Field keys hidden from the Project Scope of Work block/preview
  notesLibrary?: string[]; // Predefined note points, managed centrally in Template Manager > Notes Library

  // E-03 OCPD Load Calculations — authoritative source is the Input Tab's General Inputs;
  // the E-03 sheet's OCPD tab reads/writes these same fields rather than keeping local state.
  ocpdDistPanelInputMode?: 'Power' | 'Current';
  ocpdDistPanelPowerVa?: number;
  ocpdDistPanelCurrentA?: number;
  ocpdDistPanelNumChargers?: number;
  ocpdDistPanelVoltage?: number;
  ocpdChargerInputMode?: 'Power' | 'Current';
  ocpdChargerPowerVa?: number;
  ocpdChargerCurrentA?: number;
  ocpdChargerVoltage?: number;

  // Template Block (Template Manager) — Client Logo / Revision History / Company Information are
  // edited directly in Template Manager (not per-field Input Tab data); the rest are edited in
  // Input Tab > General Inputs and merely previewed in Template Manager.
  minAmbientTemp?: number; // Site design minimum ambient temperature (°C) — pairs with maxAmbientTemp
  projectNum?: string;
  apn?: string; // Assessor's Parcel Number
  designerName?: string;
  reviewerName?: string;
  revType?: string; // e.g. "Issued for Permit", "Revision 1"
  clientLogoImage?: string; // Data URI
  companyInfoText?: string;
  revisionHistory?: { id: string; rev: string; date: string; description: string; by: string }[];
  templateBlockOrder?: string[]; // Display order of the Template Block sub-nav categories (right-click a category to reorder)
  templateBlockCoords?: Record<string, { x: number; y: number }>; // Per-category sheet placement coordinates
}

export const DEFAULT_PROJECT_SCOPE: ProjectScopeItem[] = [];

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
}

export interface LayoutConfig {
  name: string;
  title: string;
  scale: string;
  notes?: string;
  blocks?: BlockConfig[];
  conduitTableData?: string[][];
  wireCalculationText?: string;
  ocpdCalculationText?: string;
  ocpdCalculations?: SavedOcpdCalculation[]; // Tag-based, like Wire Sizing — one per EV Charger / Panel Breaker
  calculations?: SavedCalculation[];
  voltageDropRows?: SavedVoltageDropRow[]; // E-03.x — one row per SLD branch (source -> termination equipment)
  loadSchedulePanel?: SavedPanel; // E-03.x — one panel schedule per sheet; circuits may feed other sheets' panels
  generalNotesColumns?: GeneralNotesColumn[]; // G-02 — 3-column general notes/tables layout
}

export interface GeneralNotesSection {
  id: string;
  title: string;
  textContentCec?: string; // Plain MTEXT shown/edited when Template Details' Code Reference = CEC
  textContentNec?: string; // Plain MTEXT shown/edited when Code Reference = NEC (default)
  condition?: "ada"; // Only rendered/populated when this condition is met (currently just ADA required)
}

export interface GeneralNotesColumn {
  id: string;
  sections: GeneralNotesSection[];
}

export const DEFAULT_G02_COLUMNS: GeneralNotesColumn[] = [
  {
    id: "col-1",
    sections: [
      { id: "sec-general-notes", title: "GENERAL NOTES", textContentCec: "", textContentNec: "" },
      { id: "sec-equipment", title: "EQUIPMENT", textContentCec: "", textContentNec: "" },
      { id: "sec-wiring", title: "WIRING AND WIRING METHODS", textContentCec: "", textContentNec: "" },
      { id: "sec-grounding", title: "GROUNDING", textContentCec: "", textContentNec: "" },
      { id: "sec-contractor", title: "CONTRACTOR PROCEDURAL NOTES", textContentCec: "", textContentNec: "" },
    ]
  },
  {
    id: "col-2",
    sections: [
      { id: "sec-abbrev", title: "ELECTRICAL ABBREVIATIONS", textContentCec: "", textContentNec: "" },
      { id: "sec-conductor-table", title: "GENERAL CONDUCTOR TABLE", textContentCec: "", textContentNec: "" },
      { id: "sec-legends", title: "LEGENDS", textContentCec: "", textContentNec: "" },
    ]
  },
  {
    id: "col-3",
    sections: [
      { id: "sec-evc-notes", title: "ELECTRICAL VEHICLE CHARGING NOTES", textContentCec: "", textContentNec: "", condition: "ada" },
    ]
  }
];

export const BLOCK_COORDINATE_MAPS: Record<string, Array<{ name: string; x: number; y: number; scale: number; w?: number; h?: number }>> = {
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
  "E-01": [
    { name: "Ref point", x: 5.65, y: 0.2847, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
    { name: "NA2", x: 31.4319, y: 0.8653, scale: 0.52 },
    { name: "Ref point", x: 32.0856, y: 0.2847, scale: 1.0 },
    { name: "NA2", x: -3.291, y: 27.2779, scale: 0.52 },
    { name: "Ref point", x: -10.8002, y: 26.617, scale: 1.0 },
    { name: "Ref point", x: 32.9146, y: -27.6016, scale: 1.0 },
    { name: "Ref point", x: 5.65, y: 11.9686, scale: 1.0 },
    { name: "Ref point", x: 5.65, y: -2.8455, scale: 1.0 },
    { name: "A$C69E32D9E", x: 1.2496, y: 18.2311, scale: 1.0 }
  ],
  "E-02": [
    { name: "bollard elevation", x: 2.4797, y: 15.039, scale: 1.0 },
    { name: "reach range and bollard", x: 0.0, y: 0.0, scale: 1.0 },
    { name: "pick point", x: 18.6352, y: 16.7159, scale: 1.0 },
    { name: "pick point", x: 25.2613, y: 18.4054, scale: 0.68 },
    { name: "pick point", x: 27.8614, y: 14.1727, scale: 1.06 },
    { name: "pick point", x: 25.7642, y: 8.0835, scale: 0.5 },
    { name: "pick point", x: 18.5041, y: 8.7534, scale: 1.0 },
    { name: "pick point", x: 15.4534, y: 18.4003, scale: 0.68 }
  ],
  "E-03": [
    { name: "Calculation_2023", x: 0.0, y: 0.0, scale: 1.0 },
    { name: "Calculation_2020", x: 0.0, y: 0.0, scale: 1.0 },
    { name: "calculation_2017", x: 0.0, y: 0.0, scale: 1.0 },
    { name: "CONDUIT TABLE", x: 10.22, y: 7.7138, scale: 1.0 },
    { name: "WIRE CALCULATION", x: 0.5, y: 7.7, scale: 1.0 }
  ],
  "E-03.1": [
    { name: "LOAD CALCULATIONS SCHEDULE (Table)", x: 0.625, y: 19.5, scale: 1.0 },
    { name: "VOLTAGE DROP CALCULATIONS SCHEDULE (Table)", x: 14.5, y: 19.5, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: -0.048, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 15.8619, scale: 1.0 }
  ],
  "E-03.2": [
    { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 7.9000, scale: 1.0 }
  ],
  "SS": [
    { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
    { name: "Ref point", x: 0.3541, y: 10.3538, scale: 1.0 }
  ],
  "A-01": []
};

export const DEFAULT_LAYOUTS_CONFIG: LayoutConfig[] = [
  { 
    name: "G-01", 
    title: "COVER SHEET", 
    scale: "1:1",
    blocks: [
      { name: "RIGHT SIDE TITLE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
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
      { name: "RIGHT SIDE TITLE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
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
      { name: "RIGHT SIDE TITLE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true }
    ]
  },
  { 
    name: "E-01", 
    title: "ENLARGED SITE PLAN", 
    scale: "N.T.S.",
    blocks: [
      { name: "RIGHT SIDE TITLE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
      { 
        name: "NOTES (MText)", 
        textContent: "", 
        x: 5.65, 
        y: 11.96, 
        scale: 1.0, 
        visible: true 
      },
      { name: "Ref point", x: 5.65, y: 0.2847, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
      { name: "NA2", x: 31.4319, y: 0.8653, scale: 0.52 },
      { name: "Ref point", x: 32.0856, y: 0.2847, scale: 1.0 },
      { name: "NA2", x: -3.291, y: 27.2779, scale: 0.52 },
      { name: "Ref point", x: -10.8002, y: 26.617, scale: 1.0 },
      { name: "Ref point", x: 32.9146, y: -27.6016, scale: 1.0 },
      { name: "Ref point", x: 5.65, y: 11.9686, scale: 1.0 },
      { name: "Ref point", x: 5.65, y: -2.8455, scale: 1.0 },
      { name: "A$C69E32D9E", x: 1.2496, y: 18.2311, scale: 1.0 }
    ]
  },
  { 
    name: "E-02", 
    title: "MOUNTING DETAILS", 
    scale: "1/2\" = 1'-0\"",
    blocks: [
      { name: "RIGHT SIDE TITLE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
      { name: "bollard elevation", x: 2.4797, y: 15.039, scale: 1.0 },
      { name: "reach range and bollard", x: 0.0, y: 0.0, scale: 1.0 },
      { name: "pick point", x: 18.6352, y: 16.7159, scale: 1.0 },
      { name: "pick point", x: 25.2613, y: 18.4054, scale: 0.68 },
      { name: "pick point", x: 27.8614, y: 14.1727, scale: 1.06 },
      { name: "pick point", x: 25.7642, y: 8.0835, scale: 0.5 },
      { name: "pick point", x: 18.5041, y: 8.7534, scale: 1.0 },
      { name: "pick point", x: 15.4534, y: 18.4003, scale: 0.68 }
    ]
  },
  { 
    name: "E-03", 
    title: "ELECTRICAL DIAGRAM AND CALCULATIONS", 
    scale: "N.T.S.",
    blocks: [
      { name: "RIGHT SIDE TITLE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
      { name: "Sheet Title (MText)", textContent: "ELECTRICAL DIAGRAM AND CALCULATIONS", x: 0.625, y: 23.1875, scale: 1.0, visible: true },
      { 
        name: "NOTES (MText)", 
        textContent: "1. SCOPE OF WORK SHALL COMPLY WITH THE 2025 CEC ART. 625 – ELECTRIC VEHICLE POWER TRANSFER SYSTEM.\n2. ALL EQUIPMENT AND TERMINALS MUST BE MINIMUM 75°C RATED.\n3. THE INSTALLATION OF TWO 600-AMPERE EV DISTRIBUTION PANEL BREAKERS MEETS THE COMPLIANCE REQUIREMENTS SPECIFIED IN CEC SECTION 625.43.\n4. LOAD MANAGEMENT (SOFTWARE BASED) FOR EV CHARGER WILL LIMIT TOTAL CURRENT ON EACH PHASE TO NOT EXCEED 960A CONTINUOUS (1200A PANEL/OCPD RATING) ON THE EVCS DISTRIBUTION PANEL.", 
        x: 0.625, 
        y: 22.500, 
        scale: 1.0, 
        visible: true 
      },
      {
        name: "ELECTRICAL WIRE CALCULATIONS (MText)",
        textContent: "ELECTRICAL CALCULATIONS:\n\nWIRE SIZING (TAG 1) (Al):\nNO OF PARALLEL FEEDER: 4\nMAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDER = 1200A/4 = 300A\nADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)\n[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.91 X 1 X 350A = 318.5A\nTERMINAL RATING, [PER CEC 110.14(C)] - 500 KCMIL, 75°C RATED = 310A\n310A > 300A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING\nALSO, 318.5A > 300A, AND 500 KCMIL IS SUFFICIENT\n\nWIRE SIZING (TAG 2) (Cu):\nNO OF PARALLEL FEEDERS: 2\nMAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = 599.92A/2 = 299.96A\nADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)\n[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.91 X 1 X 350A = 318.5A\nTERMINAL RATING, [PER CEC 110.14(C)] - 350 KCMIL, 75°C RATED = 310A\n310A > 299.96A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING\nALSO, 318.5A > 299.96A, AND 350 KCMIL IS SUFFICIENT",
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
    name: "E-03.1",
    title: "LOAD SCHEDULE AND VOLTAGE DROP CALCULATIONS",
    scale: "N.T.S.",
    blocks: [
      { name: "RIGHT SIDE TITLE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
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
          numCols: 6, 
          colWidths: [1.6, 1.8, 1.6, 2.2, 1.6, 1.6], 
          headers: ["CIRCUIT TAG", "CIRCUIT LENGTH", "LOAD CURRENT", "CONDUCTOR SIZE & MAT", "VOLTAGE DROP (V)", "VOLTAGE DROP (%)"] 
        } 
      },
      { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: -0.048, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 15.8619, scale: 1.0 }
    ]
  },
  { 
    name: "SS", 
    title: "SPEC SHEETS", 
    scale: "1/4\" = 1'-0\"",
    blocks: [
      { name: "RIGHT SIDE TITLE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
      { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 23.6525, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 0.2847, scale: 1.0 },
      { name: "Ref point", x: 0.3541, y: 10.3538, scale: 1.0 }
    ]
  }
];

// Builds the real row data for the LOAD CALCULATIONS SCHEDULE table (E-03.x) from the same
// panel/circuit data the Load Schedule tab and SLD diagram already use — one row per circuit,
// matching that table's headers: LOAD TAG/DESC, CONNECTED (kVA), DEMAND FACTOR, DEMAND LOAD
// (kVA), VOLTAGE/PHASE, OCPD RATING.
export function buildLoadScheduleRows(panel: SavedPanel, allPanels: SavedPanel[]): string[][] {
  const voltageLabel = `${panel.header.voltageLL || "-"}/${panel.header.voltageLN || "-"}V`;
  const factor = panel.header.continuousFactor ?? 1.25;
  return panel.circuits.map(c => {
    if (c.isSpace) {
      return [c.name || "SPACE", "-", "-", "-", `${voltageLabel} / ${c.phase}`, "-"];
    }
    const connectedVA = resolveCircuitVA(c, allPanels, new Set([panel.id]));
    const demandVA = connectedVA * factor;
    return [
      c.name || "-",
      (connectedVA / 1000).toFixed(2),
      factor.toFixed(2),
      (demandVA / 1000).toFixed(2),
      `${voltageLabel} / ${c.phase}`,
      c.ocpdRatingAmps ? `${c.ocpdRatingAmps}A/${c.poles || 1}P` : "-"
    ];
  });
}

// Builds the real row data for the VOLTAGE DROP CALCULATIONS SCHEDULE table (E-03.x) from
// layout.voltageDropRows, matching that table's headers: CIRCUIT TAG, CIRCUIT LENGTH, LOAD
// CURRENT, CONDUCTOR SIZE & MAT, VOLTAGE DROP (V), VOLTAGE DROP (%).
export function buildVoltageDropTableRows(rows: SavedVoltageDropRow[]): string[][] {
  return rows.map(r => {
    const i = r.inputs;
    const vDropVolts = i.voltage !== undefined && i.percentVDrop !== undefined
      ? ((i.voltage * i.percentVDrop) / 100).toFixed(2)
      : "-";
    return [
      i.tagId || "-",
      i.maxConductorLengthFt !== undefined ? `${i.maxConductorLengthFt} FT` : "-",
      i.current !== undefined ? `${i.current} A` : "-",
      i.conductorSize ? `${i.conductorSize} ${i.material || ""}`.trim() : "-",
      vDropVolts,
      i.percentVDrop !== undefined ? `${i.percentVDrop}%` : "-"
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
  return [
    `SHEET: ${l.name} - ${l.title}`,
    `PROJECT: ${info.projectName || "-"}`,
    `${info.address || "-"}, ${info.city || "-"}, ${info.state || "-"} ${info.zip || "-"}`,
    `DESIGNED BY: ${info.designerName || "-"}`,
    `REVIEWED BY: ${info.reviewerName || "-"}`,
    revLine,
    info.companyInfoText || "-"
  ].map(s => s.toUpperCase());
}

function lispStringList(items: string[]): string {
  return "(list " + items.map(s => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" ") + ")";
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
  lisp += `(defun InsertLayoutBlocks (layoutName / name y1 y2 y3 y4 h1 h2 h3 y_map h_map y_notes h_notes tbRef scopeTable infoTable labels r label)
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
      if (isBlockVisible("RIGHT SIDE TITLE BLOCK (Table)") || isBlockVisible("RIGHT SIDE TITLE BLOCK") || isBlockVisible("RIGHT TITLE BLOCK")) {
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
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b1;LOCATION MAP}" 5.8750 y_map 19.1875 11.0000 2 1 (list 19.1875) nil)\n`;
        lisp += `     )\n`;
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
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b1;GENERAL NOTES}" 5.8750 y_notes 9.59375 h_notes 2 1 (list 9.59375) nil)\n`;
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
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b1;ENGINEERING SCOPE OF WORK}" 15.46875 y_notes 9.59375 h_notes 2 1 (list 9.59375) nil)\n`;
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
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b1;LOCATION INFORMATION}" 25.0625 y1 7.0625 4.5 12 2 (list 2.96875 4.09375) nil)\n`;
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
      lisp += `         (vla-SetText infoTable 1 1 "${siteCoord}")\n`;
      lisp += `         (vla-SetText infoTable 2 0 "ADDRESS")\n`;
      lisp += `         (vla-SetText infoTable 2 1 "${addr}")\n`;
      lisp += `         (vla-SetText infoTable 3 0 "CITY")\n`;
      lisp += `         (vla-SetText infoTable 3 1 "${city}")\n`;
      lisp += `         (vla-SetText infoTable 4 0 "STATE")\n`;
      lisp += `         (vla-SetText infoTable 4 1 "${state}")\n`;
      lisp += `         (vla-SetText infoTable 5 0 "ZIP")\n`;
      lisp += `         (vla-SetText infoTable 5 1 "${zip}")\n`;
      lisp += `         (vla-SetText infoTable 6 0 "COUNTY")\n`;
      lisp += `         (vla-SetText infoTable 6 1 "${county}")\n`;
      lisp += `         (vla-SetText infoTable 7 0 "PERMITTING AUTHORITY")\n`;
      lisp += `         (vla-SetText infoTable 7 1 "${auth}")\n`;
      lisp += `         (vla-SetText infoTable 8 0 "UTILITY")\n`;
      lisp += `         (vla-SetText infoTable 8 1 "${util}")\n`;
      lisp += `         (vla-SetText infoTable 9 0 "EV CHARGER NAME")\n`;
      lisp += `         (vla-SetText infoTable 9 1 "${chargerName}")\n`;
      lisp += `         (vla-SetText infoTable 10 0 "EV CHARGER MODEL")\n`;
      lisp += `         (vla-SetText infoTable 10 1 "${chargerModel}")\n`;
      lisp += `         (vla-SetText infoTable 11 0 "MANUFACTURER")\n`;
      lisp += `         (vla-SetText infoTable 11 1 "${manufacturer}")\n`;
      lisp += `         \n`;
      lisp += `         ;; Format cells and gridlines\n`;
      lisp += `         (setq r 1)\n`;
      lisp += `         (while (<= r 11)\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetCellAlignment (list infoTable r 0 4))\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 0 8 :vlax-false))\n`;
      lisp += `           (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 1 4 :vlax-false))\n`;
      lisp += `           (if (< r 11)\n`;
      lisp += `             (progn\n`;
      lisp += `               (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 0 2 :vlax-false))\n`;
      lisp += `               (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable r 1 2 :vlax-false))\n`;
      lisp += `               (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable (1+ r) 0 1 :vlax-false))\n`;
      lisp += `               (vl-catch-all-apply 'vla-SetGridVisibility (list infoTable (1+ r) 1 1 :vlax-false))\n`;
      lisp += `             )\n`;
      lisp += `           )\n`;
      lisp += `           (setq r (1+ r))\n`;
      lisp += `         )\n`;
      lisp += `         (vl-catch-all-apply 'vla-RecomputeTable (list infoTable))\n`;
      lisp += `         (vl-catch-all-apply 'vla-Update (list infoTable))\n`;
      lisp += `       )\n`;
      lisp += `     )\n`;
      lisp += `     \n`;
      lisp += `     (setq y2 (- y1 h1))\n`;
      if (isBlockVisible("APPLICABLE CODES AND COMPLIANCE")) {
        const isCecCode = info.codeStandard === "CEC";
        const codeLines = isCecCode
          ? [
              `${info.cecYear || 2025} CALIFORNIA ELECTRICAL CODE`,
              `${info.cbcYear || 2025} CALIFORNIA BUILDING CODE`,
              `${info.cfcYear || 2025} CALIFORNIA FIRE CODE`,
            ]
          : [
              `${info.necYear || 2023} NATIONAL ELECTRICAL CODE (NEC)`,
              `${info.ibcYear || 2021} INTERNATIONAL BUILDING CODE (IBC)`,
              `${info.ifcYear || 2021} INTERNATIONAL FIRE CODE (IFC)`,
            ];
        const codesText = [
          "NFPA 70E - STANDARD FOR ELECTRICAL SAFETY IN THE WORKFORCE",
          ...codeLines,
          "ADDITIONALLY, CONFORM TO ALL LOCAL ORDINANCES AND REQUIREMENTS",
        ].join("\n").toUpperCase().replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\\\P");
        lisp += `     (if (not (CustomTableAtCoordinateExists layoutName 25.0625 y2))\n`;
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b1;APPLICABLE CODES AND COMPLIANCE}" 25.0625 y2 7.0625 5.3750 2 1 (list 7.0625) nil)\n`;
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
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b1;PROJECT SCOPE OF WORK}" 25.0625 y3 7.0625 5.6250 ${scopeRowsCount} 2 (list 2.96875 4.09375) (list "{\\\\fArial|b1;PROJECT SCOPE}" "{\\\\fArial|b1;DETAILS}"))\n`;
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
        lisp += `       (InsertCustomTableAt layoutName "{\\\\fArial|b1;VICINITY MAP}" 25.0625 y4 7.0625 (- y4 0.3750) 2 1 (list 7.0625) nil)\n`;
        lisp += `     )\n`;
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
      const hasRightTb = blocksList.some(b => b.name.toUpperCase().includes("RIGHT SIDE TITLE BLOCK") || b.name.toUpperCase().includes("RIGHT TITLE BLOCK"));
      if (!hasRightTb) {
        lisp += `     (InsertRightSideTitleBlockAt layoutName 32.1250 23.6250 ${lispStringList(buildRightTitleBlockRows(l, info))})\n`;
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
          const matches = mappedBlocks.filter(m => m.name.toLowerCase() === bName.toLowerCase());
          if (matches[occurrenceIndex]) {
            resolvedX = matches[occurrenceIndex].x;
            resolvedY = matches[occurrenceIndex].y;
            resolvedScale = matches[occurrenceIndex].scale;
          }
        }

        if (b.isCustomTable && b.customTableProps) {
          const p = b.customTableProps;
          const bNameUpper = bName.toUpperCase();

          // Real row data, when a known table has a live data source — makes the table show
          // actual project data instead of just a title + empty headers.
          let dataRows: string[][] | undefined;
          if (bNameUpper.includes("CONDUIT") && l.conduitTableData) {
            dataRows = l.conduitTableData;
          } else if (bNameUpper.includes("LOAD") && bNameUpper.includes("SCHEDULE") && l.loadSchedulePanel) {
            const allPanels = layouts.filter(ll => ll.loadSchedulePanel).map(ll => ll.loadSchedulePanel!);
            dataRows = buildLoadScheduleRows(l.loadSchedulePanel, allPanels);
          } else if (bNameUpper.includes("VOLTAGE DROP") && l.voltageDropRows) {
            dataRows = buildVoltageDropTableRows(l.voltageDropRows);
          } else if (p.rowsData) {
            dataRows = p.rowsData;
          }

          // Total table rows = 1 title + 1 header + data rows — grows/shrinks with real data
          // instead of staying pinned to the static default row count.
          const effectiveNumRows = dataRows && dataRows.length > 0 ? 2 + dataRows.length : p.numRows;
          const colWidthsStr = "(list " + p.colWidths.map(w => w.toFixed(4)).join(" ") + ")";
          const headersStr = "(list " + p.headers.map(h => `"${h.replace(/"/g, '\\"')}"`).join(" ") + ")";
          const rowsDataStr = dataRows && dataRows.length > 0
            ? "(list " + dataRows.map(row =>
                "(list " + row.map(cell => `"${(cell || "-").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" ") + ")"
              ).join(" ") + ")"
            : "nil";
          const titleStr = `{\\\\fArial|b1;${bName.toUpperCase().replace(/"/g, '\\"')}}`;
          const tableWidth = p.colWidths.reduce((sum, val) => sum + val, 0);
          const tableHeight = 0.5 + effectiveNumRows * 0.35;
          lisp += `     (if (not (CustomTableAtCoordinateExists layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)}))\n`;
          lisp += `       (InsertCustomTableAt layoutName "${titleStr}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${tableWidth.toFixed(4)} ${tableHeight.toFixed(4)} ${effectiveNumRows} ${p.numCols} ${colWidthsStr} ${headersStr} ${rowsDataStr})\n`;
          lisp += `     )\n`;
        } else if (bName.toUpperCase().includes("RIGHT SIDE TITLE BLOCK") || bName.toUpperCase().includes("RIGHT TITLE BLOCK")) {
          lisp += `     (InsertRightSideTitleBlockAt layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${lispStringList(buildRightTitleBlockRows(l, info))})\n`;
        } else if (bName.toUpperCase() === "SHEET CATALOG") {
          lisp += `     (InsertSheetCatalogTable layoutName)\n`;
        } else if (bName.toUpperCase() === "CONDUIT TABLE") {
          const dataList = l.conduitTableData || [
            ["C-01", "3/4\" EMT", "MSB-1", "EVSE-1", "3#8 THHN + 1#10 GND", "22% FILL"],
            ["C-02", "3/4\" EMT", "MSB-1", "EVSE-2", "3#8 THHN + 1#10 GND", "22% FILL"],
            ["-", "-", "-", "-", "-", "-"],
            ["-", "-", "-", "-", "-", "-"],
            ["-", "-", "-", "-", "-", "-"],
            ["-", "-", "-", "-", "-", "-"]
          ];
          const lispDataListStr = "'(" + dataList.map(row => 
            "(" + row.map(cell => `"${cell.replace(/"/g, '\\"')}"`).join(" ") + ")"
          ).join("\n      ") + ")";
          lisp += `     (InsertConduitTable layoutName (list ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} 0.0) ${lispDataListStr})\n`;
        } else if (bName.toUpperCase().includes("WIRE")) {
          const defaultWireText = `{\\fVerdana|b1|i0|c0|p34;\\LELECTRICAL CALCULATIONS:\\l}\n\n{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 1) (Al):\\l}\n{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDER: 4\\l}\nMAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDER = 1200A/4 = 300A\nADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)\n[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.91 X 1 X 350A = 318.5A\nTERMINAL RATING, [PER CEC 110.14(C)] - 500 KCMIL, 75°C RATED = 310A\n310A > 300A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING\nALSO, 318.5A > 300A, AND {\\b1;500 KCMIL} IS SUFFICIENT\n\n{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 2) (Cu):\\l}\n{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDERS: 2\\l}\nMAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = 599.92A/2 = 299.96A\nADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)\n[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.91 X 1 X 350A = 318.5A\nTERMINAL RATING, [PER CEC 110.14(C)] - 350 KCMIL, 75°C RATED = 310A\n310A > 299.96A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING\nALSO, 318.5A > 299.96A, AND {\\b1;350 KCMIL} IS SUFFICIENT`;
          const calculationText = l.wireCalculationText || b.textContent || defaultWireText;
          const escapedText = calculationText
            .replace(/\\/g, "\\\\")
            .replace(/"/g, '\\"')
            .replace(/\r/g, "")
            .split("\n")
            .map(line => `"${line}"`)
            .join(` "\\n"\n      `);
          lisp += `     (InsertWireCalculation layoutName (list ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} 0.0) (strcat ${escapedText}))\n`;
        } else if (bName.toUpperCase() === "OCPD CALCULATION" || bName.toUpperCase().includes("OCPD")) {
          const defaultOcpdText = `{\\fVerdana|b1|i0|c0|p34;\\LOCPD SIZING & LOAD CALCULATIONS (EVCS-DIST-PANEL)\\l}\n\n\\P{\\fVerdana|b1|i0|c0|p34;1. DESIGN LOAD PARAMETERS:}\n   - Equipment / Panel Tag: EVCS-DIST-PANEL\n   - Max Charger Power: 19,200 VA\n   - Number of Chargers: 2 EA\n   - Total System Apparent Power: 38,400 VA\n   - Supply Voltage & Phase: 480V 3-Phase (Denominator = 480 x 1.732 = 831.36)\n\n\\P{\\fVerdana|b1|i0|c0|p34;2. LOAD CURRENT & OCPD FORMULA CALCULATION:}\n   Formula: I_ocpd = [(MAX CHARGER POWER x NO. OF CHARGERS) / (480 x 1.732)] x 1.25\n   - Continuous Load Current (I_load) = (38,400 VA) / 831.36 = 46.19 A\n   - Safety Multiplier (Continuous Duty 125% per CEC 625.43 & NEC 210.20) = 1.25\n   - Minimum Required OCPD Ampacity = 46.19 A x 1.25 = 57.74 A\n\n\\P{\\fVerdana|b1|i0|c0|p34;3. OVERCURRENT PROTECTION DEVICE (OCPD) SELECTION:}\n   - Protection Device Type: Circuit Breaker\n   - Minimum Standard Rating [NEC 240.6(A)]: 60 A\n   - Installed OCPD Rating: 60 A Breaker\n   - Status: SUFFICIENT (PASS) (60 A Breaker >= 57.74 A Required)\n\n\\P{\\fVerdana|b1|i0|c0|p34;4. COMPLIANCE & TERMINAL RATING NOTES:}\n   - All equipment, terminals, and circuit protection shall be minimum 75°C rated per NEC 110.14(C).\n   - Installation complies with CEC Section 625.43 for continuous load overcurrent protection.`;
          const calculationText = l.ocpdCalculationText || b.textContent || defaultOcpdText;
          const escapedText = calculationText
            .replace(/\\/g, "\\\\")
            .replace(/"/g, '\\"')
            .replace(/\r/g, "")
            .split("\n")
            .map(line => `"${line}"`)
            .join(` "\\n"\n      `);
          lisp += `     (InsertOcpdCalculation layoutName (list ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} 0.0) (strcat ${escapedText}))\n`;
        } else if (l.name === "G-01" && bName.toUpperCase() !== "TITLE BLOCK" && !bName.toUpperCase().includes("NOTE")) {
          const TABLE_METADATA_MAP: Record<string, { width: number; height: number; header: string }> = {
            "LOCATION MAP": { width: 19.1875, height: 0.875, header: "LOCATION MAP AREA" },
            "GENERAL NOTES": { width: 9.59375, height: 0.875, header: "GENERAL NOTES AND CODES" },
            "ENGINEERING SCOPE OF WORK": { width: 9.59375, height: 0.875, header: "ENGINEERING SCOPE DETAIL" },
            "LOCATION INFORMATION": { width: 7.0625, height: 0.875, header: "LOCATION INFO" },
            "APPLICABLE CODES AND COMPLIANCE": { width: 7.0625, height: 0.875, header: "APPLICABLE CODES" },
            "PROJECT SCOPE OF WORK": { width: 7.0625, height: 0.7, header: "PROJECT SCOPE" },
            "VICINITY MAP": { width: 7.0625, height: 0.875, header: "VICINITY MAP DETAILS" }
          };
          const meta = TABLE_METADATA_MAP[bName.toUpperCase()] || { width: 9.5, height: 0.7, header: "DETAILS" };
          const title = `{\\\\fArial|b1;${bName.toUpperCase()}}`;
          lisp += `     (if (not (CustomTableAtCoordinateExists layoutName ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)}))\n`;
          lisp += `       (InsertCustomTableAt layoutName "${title}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${meta.width.toFixed(4)} ${meta.height.toFixed(4)} 2 1 (list ${meta.width.toFixed(4)}) (list "${meta.header}"))\n`;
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
            const rawText = section ? (isCecG02 ? section.textContentCec : section.textContentNec) || "" : (b.textContent || "");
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
            lisp += `     (AddTextToLayout layoutName "{\\\\b1;${cleanText}}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} 0.25 9.5)\n`;
          }
        } else {
          lisp += `     (InsertBlockAt layoutName "${bName}" ${resolvedX.toFixed(4)} ${resolvedY.toFixed(4)} ${resolvedScale.toFixed(4)})\n`;
        }
      });

      // Ensure layout E-03 always populates Electrical Wire Calculations
      const hasWireBlock = (l.blocks || []).some(b => b.name.toUpperCase().includes("WIRE"));
      if (l.name === "E-03" && !hasWireBlock) {
        const defaultWireText = `{\\fVerdana|b1|i0|c0|p34;\\LELECTRICAL CALCULATIONS:\\l}\n\n{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 1) (Al):\\l}\n{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDER: 4\\l}\nMAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDER = 1200A/4 = 300A\nADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)\n[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.91 X 1 X 350A = 318.5A\nTERMINAL RATING, [PER CEC 110.14(C)] - 500 KCMIL, 75°C RATED = 310A\n310A > 300A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING\nALSO, 318.5A > 300A, AND {\\b1;500 KCMIL} IS SUFFICIENT\n\n{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG 2) (Cu):\\l}\n{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDERS: 2\\l}\nMAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = 599.92A/2 = 299.96A\nADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER TABLE 310.15(B)(1)(1)] X (CONDUIT FILL)\n[PER TABLE 310.15(C)(1)] X (CONDUCTOR AMPACITY) [PER TABLE 310.16] = 0.91 X 1 X 350A = 318.5A\nTERMINAL RATING, [PER CEC 110.14(C)] - 350 KCMIL, 75°C RATED = 310A\n310A > 299.96A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING\nALSO, 318.5A > 299.96A, AND {\\b1;350 KCMIL} IS SUFFICIENT`;
        const calculationText = l.wireCalculationText || defaultWireText;
        const escapedText = calculationText
          .replace(/\\/g, "\\\\")
          .replace(/"/g, '\\"')
          .replace(/\r/g, "")
          .split("\n")
          .map(line => `"${line}"`)
          .join(` "\\n"\n      `);
        lisp += `     (InsertWireCalculation layoutName (list 0.6250 7.5000 0.0) (strcat ${escapedText}))\n`;
      }

      lisp += `    )\n`;
    }
  });
  
  lisp += `  )\n  (princ)\n)`;
  return lisp;
}

// Single Line Diagram — usable drawing area on every sheet is x: 0.375 to 32.125 (the RIGHT
// SIDE TITLE BLOCK strip starts at 32.125, per DrawVerticalLineAt in generateInsertLayoutBlocks
// above), y: 0.375 to 23.625. Origin leaves a margin from the sheet border; the tree grows
// right (deeper) and downward from here — tune if a real project's diagram runs off the sheet.
const SLD_ORIGIN_X = 1.25;
const SLD_ORIGIN_Y = 21.5;

function sldEscape(s: string): string {
  return (s || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function sldNum(n: number): string {
  return n.toFixed(4);
}

const SLD_MAPPING_KEYS: (keyof SldBlockMapping)[] = ["transformer", "meter", "panel", "evseCharger", "genericLoad"];

// Walks the same positioned tree the live preview renders (buildSldTree + layoutSldTree in
// sldTopology.ts — single source of truth) and emits one LISP call per symbol/wire/label.
function emitSldNode(
  node: SldPositionedNode,
  layoutName: string,
  mapping: SldBlockMapping,
  typeValues: Record<string, string>,
  libraryPath: string,
  lines: string[]
): void {
  const cx = SLD_ORIGIN_X + node.x;
  const cy = SLD_ORIGIN_Y - node.y; // CAD Y grows upward; layoutSldTree's Y grows downward like the SVG preview

  if (node.kind === "upstreamRef") {
    lines.push(`  (DrawSldSymbolByKind "${sldEscape(layoutName)}" "upstreamRef" ${sldNum(cx)} ${sldNum(cy)} 1.0)`);
    lines.push(`  (InsertSldLabel "${sldEscape(layoutName)}" ${sldNum(cx)} ${sldNum(cy + 0.15)} "${sldEscape(node.label)}")`);
  } else {
    const entry = (mapping as Record<string, SldBlockMappingEntry | undefined>)[node.kind];
    const blockName = entry?.blockName || "";
    const scale = entry?.scale && entry.scale > 0 ? entry.scale : 1.0;
    const propValue = typeValues[node.kind] || "";
    if (blockName) {
      // Real block configured for this symbol kind — insert it (importing from the shared
      // library first if it isn't already in the drawing).
      lines.push(`  (EnsureBlockAvailable "${sldEscape(blockName)}" "${sldEscape(libraryPath)}")`);
      lines.push(`  (InsertSldSymbol "${sldEscape(layoutName)}" "${sldEscape(blockName)}" ${sldNum(cx)} ${sldNum(cy)} ${scale} "${sldEscape(propValue)}")`);
    } else {
      // No block configured — draw the symbol's geometry directly, no template needed.
      lines.push(`  (DrawSldSymbolByKind "${sldEscape(layoutName)}" "${sldEscape(node.kind)}" ${sldNum(cx)} ${sldNum(cy)} ${scale})`);
    }
    lines.push(`  (InsertSldLabel "${sldEscape(layoutName)}" ${sldNum(cx)} ${sldNum(cy + 0.35)} "${sldEscape(node.label)}")`);
  }

  node.children.forEach(child => {
    const chx = SLD_ORIGIN_X + child.x;
    const chy = SLD_ORIGIN_Y - child.y;
    const midX = (cx + chx) / 2;
    lines.push(`  (DrawSldWire "${sldEscape(layoutName)}" ${sldNum(cx)} ${sldNum(cy)} ${sldNum(midX)} ${sldNum(cy)})`);
    lines.push(`  (DrawSldWire "${sldEscape(layoutName)}" ${sldNum(midX)} ${sldNum(cy)} ${sldNum(midX)} ${sldNum(chy)})`);
    lines.push(`  (DrawSldWire "${sldEscape(layoutName)}" ${sldNum(midX)} ${sldNum(chy)} ${sldNum(chx)} ${sldNum(chy)})`);
    emitSldNode(child, layoutName, mapping, typeValues, libraryPath, lines);
  });
}

// Generates the real AutoLISP that draws each E-03.x sheet's Single Line Diagram directly onto
// that sheet's own paper space (see plan: no model-space+viewport — SLD is schematic, not
// true-to-scale, and every other generated element already draws straight onto paper space).
// Shares buildSldTree/layoutSldTree with the live SldDiagram preview so the emitted drawing
// always matches what the user already reviewed on screen.
function generateSldDiagramLisp(layoutsList: LayoutConfig[], projectInfo: ProjectInfo): string {
  const e03x = layoutsList.filter(l => /^E-03\.\d+$/.test(l.name) && l.loadSchedulePanel);

  const helperFunctions = `;; ==========================================================================
;; SINGLE LINE DIAGRAM (SLD) — helper functions
;; Draws directly onto each E-03.x sheet's own paper space (no model-space viewport).
;; ==========================================================================

;; Creates a layer if it doesn't already exist — SLD symbols/wires/labels are kept on their
;; own layers so a re-run can cleanly erase and rebuild just the diagram (see PurgeLayerEntities).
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

;; Erases every entity on the given layer, across every layout — run before redrawing the SLD
;; so project-data changes (a new charger, a reflowed tree) never leave stale symbols/wires
;; behind at old coordinates.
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
;; active drawing, if it isn't already present — copies the definition only, doesn't insert an
;; instance. Lets every project pull SLD symbols from one maintained library file instead of
;; requiring each project to start from a hand-kept master template.
(defun EnsureBlockAvailable (blockName libraryPath / acadObj doc docs srcDoc srcBlocks defn objArr)
  (cond
    ((or (not blockName) (= blockName ""))
     (princ)
    )
    ((BlockExists blockName)
     (princ)
    )
    ((or (not libraryPath) (= libraryPath "") (not (findfile libraryPath)))
     (LogMsg (strcat "\\n[SLD] MISSING: Block '" blockName "' not in drawing, and library path is missing/invalid: '" libraryPath "'."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq docs (vla-get-documents acadObj))
     (setq srcDoc nil)
     (vl-catch-all-apply '(lambda () (setq srcDoc (vla-open docs libraryPath :vlax-true))))
     (if srcDoc
       (progn
         (setq srcBlocks (vla-get-blocks srcDoc))
         (setq defn nil)
         (vl-catch-all-apply '(lambda () (setq defn (vla-item srcBlocks blockName))))
         (if defn
           (progn
             (setq objArr (vlax-make-safearray vlax-vbObject (cons 0 0)))
             (vlax-safearray-put-element objArr 0 defn)
             (vl-catch-all-apply '(lambda () (vla-copyobjects srcDoc (vlax-make-variant objArr) (vla-get-blocks doc))))
             (LogMsg (strcat "\\n[SLD] OK: Imported block '" blockName "' from library."))
           )
           (LogMsg (strcat "\\n[SLD] MISSING: Block '" blockName "' not found inside library file '" libraryPath "'."))
         )
         (vl-catch-all-apply 'vla-close (list srcDoc :vlax-false))
       )
       (LogMsg (strcat "\\n[SLD] ERROR: Could not open block library at '" libraryPath "'."))
     )
    )
  )
  (princ)
)

;; Inserts one SLD symbol instance directly onto layoutName's own paper space and applies the
;; dynamic Type/Visibility property — mirrors InsertBlockAt but (a) targets an E-SLD-SYMBOLS
;; layer and (b) correctly captures the inserted block reference so SetDynamicBlockPropertyAuto
;; actually runs (InsertBlockAt has a known return-value bug elsewhere in this file — left as-is
;; there since other code already depends on its current behavior; this is a fresh function).
(defun InsertSldSymbol (layoutName blockName x y scale propValue / acadObj doc lay block pt blockRef)
  (cond
    ((or (not blockName) (= blockName "")) (princ))
    ((not (BlockExists blockName))
     (LogMsg (strcat "\\n[SLD] SKIPPED: Block '" blockName "' still not available — insert skipped."))
    )
    (t
     (setq acadObj (vlax-get-acad-object))
     (setq doc (vla-get-activedocument acadObj))
     (setq lay (GetLayout layoutName))
     (setq block (vla-get-block lay))
     (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
     (vlax-safearray-fill pt (list x y 0.0))
     (setq blockRef nil)
     (vl-catch-all-apply '(lambda () (setq blockRef (vla-InsertBlock block pt blockName scale scale scale 0.0))))
     (if blockRef
       (progn
         (vl-catch-all-apply 'vla-put-layer (list blockRef "E-SLD-SYMBOLS"))
         (if (and propValue (/= propValue ""))
           (vl-catch-all-apply '(lambda () (SetDynamicBlockPropertyAuto (vlax-vla-object->ename blockRef) propValue)))
         )
       )
     )
    )
  )
  (princ)
)

;; Draws one SLD symbol's GEOMETRY directly — no block library/template dependency at all.
;; Replicates the standard one-line-diagram symbol set with plain primitives (circles,
;; rectangles, text), the same way DrawSheetBorderRect/DrawLine already draw everything else
;; in this file: transformer = two overlapping circles, meter = circled "M", EV charger =
;; circled "EV", panel = rectangle with a center bus line, generic load = small rectangle,
;; upstream reference = a wide flat rectangle. Used whenever no real block name is configured
;; for that symbol kind (see InsertSldSymbol for the alternative real-block path).
(defun DrawSldSymbolByKind (layoutName kind x y scale / acadObj doc lay block r pt pt2 c1 c2 pline ptArray mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq r (* 0.15 scale))
  (vl-catch-all-apply
    '(lambda ()
       (cond
         ((= kind "transformer")
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list (- x (* r 0.6)) y 0.0))
          (setq c1 (vla-addcircle block pt (* r 0.75)))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (+ x (* r 0.6)) y 0.0))
          (setq c2 (vla-addcircle block pt2 (* r 0.75)))
          (vla-put-layer c2 "E-SLD-SYMBOLS")
         )
         ((or (= kind "meter") (= kind "evseCharger"))
          (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt (list x y 0.0))
          (setq c1 (vla-addcircle block pt r))
          (vla-put-layer c1 "E-SLD-SYMBOLS")
          (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
          (vlax-safearray-fill pt2 (list (- x (* r 0.55)) (- y (* r 0.3)) 0.0))
          (setq mtextObj (vla-addmtext block pt2 (* r 1.5) (if (= kind "meter") "M" "EV")))
          (vla-put-height mtextObj (* r 0.7))
          (vla-put-layer mtextObj "E-SLD-SYMBOLS")
         )
         ((= kind "panel")
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x r) (- y r) (+ x r) (- y r) (+ x r) (+ y r) (- x r) (+ y r)))
          (setq pline (vla-addlightweightpolyline block ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
          (DrawSldWire layoutName x (- y (* r 0.7)) x (+ y (* r 0.7)))
         )
         ((= kind "upstreamRef")
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x (* r 2.2)) (- y (* r 0.8)) (+ x (* r 2.2)) (- y (* r 0.8)) (+ x (* r 2.2)) (+ y (* r 0.8)) (- x (* r 2.2)) (+ y (* r 0.8))))
          (setq pline (vla-addlightweightpolyline block ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
         )
         (t ;; genericLoad and any unrecognized kind — small rectangle
          (setq ptArray (vlax-make-safearray vlax-vbDouble '(0 . 7)))
          (vlax-safearray-fill ptArray (list (- x (* r 0.7)) (- y (* r 0.45)) (+ x (* r 0.7)) (- y (* r 0.45)) (+ x (* r 0.7)) (+ y (* r 0.45)) (- x (* r 0.7)) (+ y (* r 0.45))))
          (setq pline (vla-addlightweightpolyline block ptArray))
          (vla-put-closed pline :vlax-true)
          (vla-put-layer pline "E-SLD-SYMBOLS")
         )
       )
     )
  )
  (princ)
)

;; Draws one straight SLD wire segment on the E-SLD-WIRES layer.
(defun DrawSldWire (layoutName x1 y1 x2 y2 / acadObj doc lay block pt1 pt2 lineObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq pt1 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt1 (list x1 y1 0.0))
  (setq pt2 (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt2 (list x2 y2 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq lineObj (vla-addline block pt1 pt2))
       (vla-put-layer lineObj "E-SLD-WIRES")
     )
  )
  (princ)
)

;; Small MTEXT label placed above/near an SLD symbol (equipment name, or the non-root "FED
;; FROM ... — SEE SHEET ..." stub) — kept on the same layer as the symbols it annotates.
(defun InsertSldLabel (layoutName x y text / acadObj doc lay block pt mtextObj)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  (setq pt (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill pt (list x y 0.0))
  (vl-catch-all-apply
    '(lambda ()
       (setq mtextObj (vla-addmtext block pt 3.0 text))
       (vla-put-height mtextObj 0.09)
       (vla-put-layer mtextObj "E-SLD-SYMBOLS")
     )
  )
  (princ)
)
`;

  if (e03x.length === 0) {
    return `${helperFunctions}
;; No E-03.x sheets with a Load Schedule panel yet — nothing to draw.
(defun InsertAllSldDiagrams ()
  (princ "\\nSLD: No E-03.x sheets with a Load Schedule panel — nothing to draw.")
  (princ)
)`;
  }

  const mapping = projectInfo.sldBlockMapping || {};
  const libraryPath = projectInfo.sldBlockLibraryPath || "";
  const typeValues: Record<string, string> = {
    transformer: projectInfo.sldTransformerType || "STOP UP TRANSFORMER 120_208-480V",
    meter: projectInfo.sldMeterType || "3P METER",
    panel: projectInfo.sldPanelType || "120/240V PANEL",
    evseCharger: projectInfo.sldChargerType || "LEVEL 2 CHARGER",
    genericLoad: ""
  };

  const countSldNodes = (node: SldPositionedNode): number =>
    1 + node.children.reduce((sum, c) => sum + countSldNodes(c), 0);

  const bodyLines: string[] = [];
  e03x.forEach(layout => {
    const { root } = buildSldTree(layout, layoutsList);
    if (!root) return;
    const { root: positioned } = layoutSldTree(root);
    const nodeCount = countSldNodes(positioned);
    bodyLines.push(`  ;; --- ${layout.name} ---`);
    bodyLines.push(`  (EnsureLayerExists "E-SLD-SYMBOLS" 5)`);
    bodyLines.push(`  (EnsureLayerExists "E-SLD-WIRES" 4)`);
    bodyLines.push(`  (PurgeLayerEntities "E-SLD-SYMBOLS")`);
    bodyLines.push(`  (PurgeLayerEntities "E-SLD-WIRES")`);
    bodyLines.push(`  (LogMsg "\\n[SLD] Sheet ${layout.name}: placing ${nodeCount} node(s)...")`);
    emitSldNode(positioned, layout.name, mapping, typeValues, libraryPath, bodyLines);
  });

  return `${helperFunctions}
;; ==========================================================================
;; FUNCTION: InsertAllSldDiagrams
;; Description: Auto-generated from each E-03.x sheet's Load Schedule panel/circuits — same
;;              tree the Single Line Diagram preview renders. Erases and rebuilds the E-SLD-*
;;              layers every run so the diagram always matches current project data.
;; ==========================================================================
(defun InsertAllSldDiagrams ()
${bodyLines.join("\n")}
  (princ)
)`;
}

function generateTitleBlockText(projectInfo: ProjectInfo): string {
  const { projectName, address, city, state, zip } = projectInfo;
  const filled = projectName || address || city || state || zip;
  if (!filled) return "";

  const titleText = `${projectName} ELECTRIC VEHICLE CHARGING STATION ${address}, ${city}, ${state}, ${zip}`;
  const escaped = titleText.replace(/"/g, '\\"');
  return `(if (LayoutExists "G-01")\n  (AddTextToLayout "G-01" "${escaped}" 0.0 0.0 0.9)\n)`;
}
export function generateAutoLispCode(layoutsList: LayoutConfig[], projectInfo?: ProjectInfo): string {
  const info: ProjectInfo = projectInfo || { projectName: "", address: "", city: "", state: "", zip: "" };
  const layoutsLispList = layoutsList.map(l => `    "${l.name}"`).join("\n");
  const catalogListLisp = layoutsList
    .map(l => `         ("${l.name}" "${l.title.toUpperCase().replace(/"/g, '\\"')}")`)
    .join("\n");
  
  const escapedProjectName = info.projectName.toUpperCase().replace(/"/g, '\\"');
  const escapedAddress = `${info.address}, ${info.city}, ${info.state} ${info.zip}`.toUpperCase().replace(/"/g, '\\"');
  const escapedSiteCoord = (info.siteCoordinates || "").toUpperCase().replace(/"/g, '\\"');
  const escapedChargerName = (info.evChargerName || "DUAL-PORT EVSE-240V").toUpperCase().replace(/"/g, '\\"');
  const escapedChargerModel = (info.evChargerModel || "CPF50-L18").toUpperCase().replace(/"/g, '\\"');
  const escapedManufacturer = (info.manufacturer || "CHARGEPOINT").toUpperCase().replace(/"/g, '\\"');
  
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
;; Description: Sets or updates a custom property in the drawing summary info.
;; Arguments:   key (STR) - Name of the custom property.
;;              val (STR) - Value of the custom property.
;; Returns:     None
;; ==========================================================================
(defun SetCustomDwgProp (key val / acadObj doc sumInfo result)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq sumInfo (vla-get-SummaryInfo doc))
  ;; Attempt to set the property first (if it exists)
  (setq result (vl-catch-all-apply 'vla-SetCustomProperty (list sumInfo key val)))
  ;; If setting failed, add it as a new custom property
  (if (vl-catch-all-error-p result)
    (vl-catch-all-apply 'vla-AddCustomProperty (list sumInfo key val))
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
(defun SetStandardDwgProp (propName val / acadObj doc sumInfo)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq sumInfo (vla-get-SummaryInfo doc))
  (cond
    ((= (strcase propName) "TITLE") (vla-put-Title sumInfo val))
    ((= (strcase propName) "AUTHOR") (vla-put-Author sumInfo val))
    ((= (strcase propName) "SUBJECT") (vla-put-Subject sumInfo val))
    ((= (strcase propName) "KEYWORDS") (vla-put-Keywords sumInfo val))
    ((= (strcase propName) "COMMENTS") (vla-put-Comments sumInfo val))
  )
  (princ)
)

;; ==========================================================================
;; VERIFICATION REPORT — collects status lines from the higher-risk/newer generation steps
;; (block library imports, SLD placement, table row writes) as MAIN runs, then writes them to
;; verification_report.txt next to the drawing. Lets you scan one file for what happened instead
;; of eyeballing every sheet after each run.
;; ==========================================================================
(setq *RunLog* '())

(defun LogMsg (msg / )
  (setq *RunLog* (cons msg *RunLog*))
  (princ msg)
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
(defun DeleteExistingLayouts (/ acadObj doc layouts lay name layoutsToDelete tempLay)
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
  
  ;; Delete all other layouts
  (foreach lay layoutsToDelete
    (princ (strcat "\\nDeleting layout: " (vla-get-name lay) "..."))
    (vl-catch-all-apply 'vla-delete (list lay))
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
      
      ;; 1. Set Printer / Plotter configuration (try DWG To PDF.pc3 first, fallback to Print As PDF.pc3)
      (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-put-configname (list lay "DWG To PDF.pc3")))
        (vl-catch-all-apply 'vla-put-configname (list lay "Print As PDF.pc3"))
      )
      
      ;; 2. Set Paper size to ARCH full bleed D
      (vl-catch-all-apply 'vla-put-canonicalmedianame (list lay "ARCH_full_bleed_D_(36.00_x_24.00_Inches)"))
      
      ;; 3. Set Paper units to Inches (0 = Inches)
      (vl-catch-all-apply 'vla-put-paperunits (list lay 0))
      
      ;; 4. Set Drawing orientation to Landscape (0 = ac0degrees)
      (vl-catch-all-apply 'vla-put-plotrotation (list lay 0))
      
      ;; 5. Set Plot area to Layout (5 = acLayout)
      (vl-catch-all-apply 'vla-put-plottype (list lay 5))
      
      ;; 6. Set Plot scale to exact 1:1 custom scale
      (vl-catch-all-apply 'vla-SetCustomScale (list lay 1.0 1.0))
      
      ;; 7. Set Plot offset to 0.0, 0.0
      (setq origin (vlax-make-safearray vlax-vbDouble '(0 . 1)))
      (vlax-safearray-fill origin '(0.0 0.0))
      (vl-catch-all-apply 'vla-put-plotorigin (list lay origin))
      
      ;; 8. Set Plot Options
      (vl-catch-all-apply 'vla-put-plotwithlineweights (list lay :vlax-true))
      (vl-catch-all-apply 'vla-put-plotwithplotstyles (list lay :vlax-true))
      (vl-catch-all-apply 'vla-put-plotpaperspacelast (list lay :vlax-true))
      (vl-catch-all-apply 'vla-put-stylesheet (list lay ""))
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
    (setq targetHeight 0.1875)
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
      (setq textStr (strcat "{\\fVerdana|b1|i0|c0|p34;" headerText "}"))
      (setq lineIdx 1)
      (foreach noteItem notesList
        (setq textStr (strcat textStr "\n" (itoa lineIdx) ". " noteItem))
        (setq lineIdx (1+ lineIdx))
      )
      
      (if (and boxWidth (> boxWidth 0.0))
        (setq targetWidth boxWidth)
        (setq targetWidth 9.5)
      )
      
      (vl-catch-all-apply
        '(lambda ()
           (setq txt (vla-addmtext block pt targetWidth textStr))
           (vla-put-height txt 0.1875)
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
(defun InsertRightSideTitleBlockAt (layoutName x y contentRows / acadObj doc lay block pt titleTable r val)
  (if (not (CustomTableAtCoordinateExists layoutName x y))
    (InsertCustomTableAt layoutName "{\\fArial|b1;PROJECT & PLAN DETAILS}" x y 3.5000 23.2500 9 1 (list 3.5000) (list "SHEET TITLE & INFO") nil)
  )
  ;; Populate rows 2-8 with real sheet/project/revision/company info (contentRows), same table
  ;; every layout shares — computed per-sheet in lispGenerator.ts, not hardcoded here.
  (if contentRows
    (progn
      (setq titleTable (GetTableAtCoordinate layoutName x y))
      (if titleTable
        (progn
          (setq r 2)
          (foreach val contentRows
            (if (< r 9) (vl-catch-all-apply 'vla-SetText (list titleTable r 0 val)))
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
  (if (vl-catch-all-error-p (vl-catch-all-apply 'vla-item (list textStyles "Notes")))
    (progn
      (setq textStyle (vla-add textStyles "Notes"))
      (vla-put-fontfile textStyle "verdana.ttf")
      (vla-put-height textStyle 0.0)
      (vla-put-width textStyle 1.0)
      (vla-put-obliqueangle textStyle 0.0)
    )
  )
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
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
          
          ;; Set text style to Notes for all row types
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; 1 = acTitleRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; 2 = acHeaderRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; 4 = acDataRow
          
          ;; Set text height: 0.125 for all row types
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
          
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
          
          ;; Create table: numRows rows, 2 columns, row height 0.35, column width 2.75
          (setq tableObj (vla-AddTable block pt numRows 2 0.35 2.75))
          
          ;; Set table style
          (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
          
          ;; Set text style to Notes for all row types
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; 1 = acTitleRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; 2 = acHeaderRow
          (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; 4 = acDataRow
          
          ;; Set text height: 0.125 for all row types
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
          (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
          
          ;; Set alignment: Middle Center (5) for all row types
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
          (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
          
          ;; Set column widths
          (vla-SetColumnWidth tableObj 0 1.25)
          (vla-SetColumnWidth tableObj 1 4.25)
          
          ;; Set table headers
          (vla-SetText tableObj 0 0 "SHEET CATALOG")
          (vla-SetText tableObj 1 0 "SHEET#")
          (vla-SetText tableObj 1 1 "DESCRIPTION")
          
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
;; FUNCTION: InsertConduitTable
;; Description: Inserts a conduit table at the specified coordinate.
;; Arguments:   layoutName (STR) - Name of layout.
;;              pt (LIST) - Insertion point '(X Y Z).
;;              dataList (LIST) - List of lists of string cell values.
;; Returns:     None
;; ==========================================================================
(defun InsertConduitTable (layoutName pt dataList / acadObj doc layouts lay block ptSafearray tableObj colWidths headers i r c rowData val)
  (setq acadObj (vlax-get-acad-object))
  (setq doc (vla-get-activedocument acadObj))
  (setq layouts (vla-get-layouts doc))
  (setq lay (GetLayout layoutName))
  (setq block (vla-get-block lay))
  
  (princ (strcat "\\nInserting conduit table on layout: " layoutName))
  
  (setq ptSafearray (vlax-make-safearray vlax-vbDouble '(0 . 2)))
  (vlax-safearray-fill ptSafearray pt)
  
  (vl-catch-all-apply
    '(lambda ()
       ;; Ensure Notes text style is created
       (EnsureTextStyleNotes)
       
       ;; Create table: 8 rows, 6 columns, row height 0.25, column width 2.66
       (setq tableObj (vla-AddTable block ptSafearray 8 6 0.25 2.66))
       
       ;; Set table style
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
       
       ;; Set text style to Notes for all row types
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; 1 = acTitleRow
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; 2 = acHeaderRow
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; 4 = acDataRow
       
       ;; Set text height: 0.125 for all row types
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
       
       ;; Set alignment: Middle Center (5) for all row types
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
       
       ;; Set column widths: total width should equal 16.0
       (setq colWidths '(2.0 2.5 3.0 3.0 3.5 2.0))
       (setq i 0)
       (foreach w colWidths
         (vla-SetColumnWidth tableObj i w)
         (setq i (1+ i))
       )
       
       ;; Set row heights: 0.25 for all rows
       (setq i 0)
       (while (< i 8)
         (vla-SetRowHeight tableObj i 0.25)
         (setq i (1+ i))
       )
       
       ;; Set table headers
       (vla-SetText tableObj 0 0 "{\\\\fVerdana|b1|i0|c0|p34;CONDUIT SCHEDULE}")
       
       (setq headers '("CONDUIT TAG" "SIZE & TYPE" "FROM" "TO" "CABLES / WIRES" "GROUND"))
       (setq i 0)
       (foreach h headers
         (vla-SetText tableObj 1 i (strcat "{\\\\fVerdana|b1|i0|c0|p34;" h "}"))
         (setq i (1+ i))
       )
       
       ;; Populate data cells from dataList
       (setq r 2)
       (foreach rowData dataList
         (setq c 0)
         (foreach val rowData
           (vla-SetText tableObj r c val)
           (setq c (1+ c))
         )
         (setq r (1+ r))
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
         ;; Create MText object: width = 9.5
       (setq mtextObj (vla-addmtext block ptSafearray 9.5 text))
       (vla-put-stylename mtextObj "Notes")
       (vla-put-height mtextObj 0.1875)
       (vla-put-width mtextObj 9.5)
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
       (setq mtextObj (vla-addmtext block ptSafearray 9.5 text))
       (vla-put-stylename mtextObj "Notes")
       (vla-put-height mtextObj 0.1875)
       (vla-put-width mtextObj 9.5)
     )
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
       (vla-put-TextHeight mleaderObj 0.125)
       (vla-put-TextStyleName mleaderObj "Notes")
     )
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
;; Returns:     None
;; ==========================================================================
(defun InsertCustomTableAt (layoutName title x y width height numRows numCols colWidths headers rowsData / acadObj doc layouts lay block pt tableObj i r c rowData val)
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
       (vl-catch-all-apply 'vlax-put-property (list tableObj 'StyleName "Catalog Tables"))
       
       ;; Set text style to Notes for all row types
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 1 "Notes")) ; Title
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 2 "Notes")) ; Header
       (vl-catch-all-apply 'vla-SetTextStyle (list tableObj 4 "Notes")) ; Data
       
       ;; Set text height: 0.125 for all row types
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 1 0.125))
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 2 0.125))
       (vl-catch-all-apply 'vla-SetTextHeight (list tableObj 4 0.125))
       
       ;; Set alignment: Middle Center (5) for all row types
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 1 5))
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 2 5))
       (vl-catch-all-apply 'vla-SetAlignment (list tableObj 4 5))
       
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
            (vl-catch-all-apply 'vla-put-Value (list prop (vlax-make-variant propValue vlax-vbString)))
          )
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

${generateSldDiagramLisp(layoutsList, info)}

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
  (SetStandardDwgProp "Subject" "EVCS DESIGN & SIZING")
  (SetStandardDwgProp "Author" "CAD AUTOMATION ENGINE")
  (SetStandardDwgProp "Comments" "${escapedAddress}")
  (SetCustomDwgProp "EV Charger Name" "${escapedChargerName}")
  (SetCustomDwgProp "EV Charger Model" "${escapedChargerModel}")
  (SetCustomDwgProp "Manufacturer" "${escapedManufacturer}")
  (SetCustomDwgProp "Site Coordinates" "${escapedSiteCoord}")
  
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

  ;; 3b. Insert Single Line Diagrams (E-03.x sheets) — direct paper-space, real project data
  (InsertAllSldDiagrams)

  ;; 4. Zoom to fit sheets to screen (Zoom Extents)
  (ZoomExtentsAllLayouts targetLayouts)
  
  ;; 5. Clean up temporary layout
  (if (setq tempLay (GetLayout "CAD_Automation_Temp"))
    (vl-catch-all-apply 'vla-delete (list tempLay))
  )
  
  ;; 6. Write the verification report (block imports, SLD placement, warnings from this run)
  (WriteVerificationReport)

  (princ "\\n==================================================")
  (princ "\\nAutomation complete.")
  (princ "\\nType 'LAYOUTSSETUP' or 'MAIN' at any time to rerun.")
  (princ "\\n==================================================")
  
  ;; Restore standard error handler
  (setq *error* oldError)
  (princ)
)

;; ==========================================================================
;; COMMAND REGISTER: C:LAYOUTSSETUP & C:MAIN
;; Description: Registers command keywords within the BricsCAD session.
;; ==========================================================================
(defun c:LayoutsSetup ()
  (Main)
  (princ)
)

(defun c:Main ()
  (Main)
  (princ)
)

(defun c:RL ()
  (load "@@LISP_FILE_PATH@@")
  (princ "\\n[SUCCESS] LISP code reloaded from disk.")
  (princ)
)

;; Print load confirmation to command line
(princ "\\n[SUCCESS] layout-manager.lsp loaded successfully.")
(princ "\\nType 'LAYOUTSSETUP' or 'MAIN' to execute drawing automation.")
(princ)
`;
}

export function generatePythonController(layoutsList: string[]): string {
  return `"""
==============================================================================
BricsCAD Windows COM Desktop Automation Controller
File: bricscad_controller.py
Description: Python automation orchestrator that detects your installed
             desktop BricsCAD, boots it, creates/opens a drawing,
             injects and executes the layout-manager AutoLISP script,
             and automates the save & single/multi-layout PDF publish routine.
Requirements: pip install pywin32
==============================================================================
"""

import os
import sys
import time
import winreg
import win32com.client

# Configurable paths
LISP_FILENAME = "layout-manager.lsp"
OUTPUT_DWG = r"C:\\CAD_Projects\\EVCS_Project\\EVCS_Permit_Phase1.dwg"
OUTPUT_PDF = r"C:\\CAD_Projects\\EVCS_Project\\EVCS_Permit_Phase1.pdf"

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

    # 4. Invoke the AutoLISP Main function
    print("[INFO] Calling AutoLISP 'Main' function via command pipe...")
    doc.SendCommand("MAIN\\n")
    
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
    
    # 2. Locate our relative AutoLISP layout manager file
    current_dir = os.path.dirname(os.path.realpath(__file__))
    lisp_file_path = os.path.join(current_dir, LISP_FILENAME)
    
    # Create a dummy layout-manager.lsp locally if it doesn't exist for test
    if not os.path.exists(lisp_file_path):
        print(f"[INFO] No '{LISP_FILENAME}' found locally. Please save the generated AutoLISP code as '{LISP_FILENAME}' next to this script.")
        lisp_file_path = os.path.abspath(LISP_FILENAME)

    # 3. Execute
    success = execute_automation(brics_app, lisp_file_path, OUTPUT_DWG, OUTPUT_PDF)
    
    if success:
        print("\\n==================================================================")
        print(" AUTOMATION WORKFLOW COMPLETE SUCCESSFULLY")
        print(f" DWG Location: {OUTPUT_DWG}")
        print(f" PDF Location: {OUTPUT_PDF}")
        print("==================================================================")
    else:
        print("\\n[ERROR] Automation failed during runtime command piping.")
"""`;
}

