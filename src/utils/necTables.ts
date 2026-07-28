import { TempCorrectionRow, ConduitFillRow, AmpacityRow } from '../types/nec';

// Ambient Temperature Correction Factors (Based on 30°C Ambient, 90°C Rating)
// Standard NEC Table 310.15(B)(1) / 310.15(B)(2)(a)
export const tempCorrectionTable: TempCorrectionRow[] = [
  { minTemp: -Infinity, maxTemp: 10, factor: 1.15 },
  { minTemp: 11, maxTemp: 15, factor: 1.12 },
  { minTemp: 16, maxTemp: 20, factor: 1.08 },
  { minTemp: 21, maxTemp: 25, factor: 1.04 },
  { minTemp: 26, maxTemp: 30, factor: 1.00 },
  { minTemp: 31, maxTemp: 35, factor: 0.96 },
  { minTemp: 36, maxTemp: 40, factor: 0.91 },
  { minTemp: 41, maxTemp: 45, factor: 0.87 },
  { minTemp: 46, maxTemp: 50, factor: 0.82 },
  { minTemp: 51, maxTemp: 55, factor: 0.76 },
  { minTemp: 56, maxTemp: 60, factor: 0.71 },
  { minTemp: 61, maxTemp: 70, factor: 0.58 },
  { minTemp: 71, maxTemp: 80, factor: 0.41 },
  { minTemp: 81, maxTemp: Infinity, factor: 0.00 }
];

// Conduit Fill Adjustment Factors (More than 3 current-carrying conductors)
// Standard NEC Table 310.15(C)(1)
export const conduitFillTable: ConduitFillRow[] = [
  { minConductors: 1, maxConductors: 3, factor: 1.00 },
  { minConductors: 4, maxConductors: 6, factor: 0.80 },
  { minConductors: 7, maxConductors: 9, factor: 0.70 },
  { minConductors: 10, maxConductors: 20, factor: 0.50 },
  { minConductors: 21, maxConductors: 30, factor: 0.45 },
  { minConductors: 31, maxConductors: 40, factor: 0.40 },
  { minConductors: 41, maxConductors: Infinity, factor: 0.35 }
];

// Allowable Ampacities of Insulated Conductors (NEC Table 310.16)
export const copperAmpacityTable: AmpacityRow[] = [
  { size: '14 AWG', amp60: 15, amp75: 20, amp90: 25 },
  { size: '12 AWG', amp60: 20, amp75: 25, amp90: 30 },
  { size: '10 AWG', amp60: 30, amp75: 35, amp90: 40 },
  { size: '8 AWG', amp60: 40, amp75: 50, amp90: 55 },
  { size: '6 AWG', amp60: 55, amp75: 65, amp90: 75 },
  { size: '4 AWG', amp60: 70, amp75: 85, amp90: 95 },
  { size: '3 AWG', amp60: 85, amp75: 100, amp90: 115 },
  { size: '2 AWG', amp60: 95, amp75: 115, amp90: 130 },
  { size: '1 AWG', amp60: 110, amp75: 130, amp90: 145 },
  { size: '1/0 AWG', amp60: 125, amp75: 150, amp90: 170 },
  { size: '2/0 AWG', amp60: 145, amp75: 175, amp90: 195 },
  { size: '3/0 AWG', amp60: 165, amp75: 200, amp90: 225 },
  { size: '4/0 AWG', amp60: 195, amp75: 230, amp90: 260 },
  { size: '250 KCMIL', amp60: 215, amp75: 255, amp90: 290 },
  { size: '300 KCMIL', amp60: 240, amp75: 285, amp90: 320 },
  { size: '350 KCMIL', amp60: 260, amp75: 310, amp90: 350 },
  { size: '400 KCMIL', amp60: 280, amp75: 335, amp90: 380 },
  { size: '500 KCMIL', amp60: 320, amp75: 380, amp90: 430 },
  { size: '600 KCMIL', amp60: 355, amp75: 420, amp90: 475 },
  { size: '700 KCMIL', amp60: 385, amp75: 460, amp90: 520 },
  { size: '750 KCMIL', amp60: 400, amp75: 475, amp90: 535 },
  { size: '1000 KCMIL', amp60: 455, amp75: 545, amp90: 615 }
];

export const aluminumAmpacityTable: AmpacityRow[] = [
  { size: '12 AWG', amp60: 15, amp75: 20, amp90: 25 },
  { size: '10 AWG', amp60: 25, amp75: 25, amp90: 35 },
  { size: '8 AWG', amp60: 30, amp75: 40, amp90: 45 },
  { size: '6 AWG', amp60: 40, amp75: 50, amp90: 60 },
  { size: '4 AWG', amp60: 55, amp75: 65, amp90: 75 },
  { size: '3 AWG', amp60: 65, amp75: 75, amp90: 85 },
  { size: '2 AWG', amp60: 75, amp75: 90, amp90: 100 },
  { size: '1 AWG', amp60: 85, amp75: 100, amp90: 115 },
  { size: '1/0 AWG', amp60: 100, amp75: 120, amp90: 135 },
  { size: '2/0 AWG', amp60: 115, amp75: 135, amp90: 150 },
  { size: '3/0 AWG', amp60: 130, amp75: 155, amp90: 175 },
  { size: '4/0 AWG', amp60: 150, amp75: 180, amp90: 205 },
  { size: '250 KCMIL', amp60: 170, amp75: 205, amp90: 230 },
  { size: '300 KCMIL', amp60: 190, amp75: 230, amp90: 260 },
  { size: '350 KCMIL', amp60: 210, amp75: 250, amp90: 280 },
  { size: '400 KCMIL', amp60: 225, amp75: 270, amp90: 305 },
  { size: '500 KCMIL', amp60: 260, amp75: 310, amp90: 350 },
  { size: '600 KCMIL', amp60: 285, amp75: 340, amp90: 385 },
  { size: '700 KCMIL', amp60: 310, amp75: 375, amp90: 425 },
  { size: '750 KCMIL', amp60: 320, amp75: 385, amp90: 435 },
  { size: '1000 KCMIL', amp60: 375, amp75: 445, amp90: 500 }
];

// Equipment Grounding Conductor sizing lookup based on Overcurrent Device / Current
// Standard NEC Table 250.122
export const equipmentGroundTable = [
  { ampacity: 15, copperSize: '14 AWG', aluminumSize: '12 AWG' },
  { ampacity: 20, copperSize: '12 AWG', aluminumSize: '10 AWG' },
  { ampacity: 60, copperSize: '10 AWG', aluminumSize: '8 AWG' },
  { ampacity: 100, copperSize: '8 AWG', aluminumSize: '6 AWG' },
  { ampacity: 200, copperSize: '6 AWG', aluminumSize: '4 AWG' },
  { ampacity: 300, copperSize: '4 AWG', aluminumSize: '2 AWG' },
  { ampacity: 400, copperSize: '3 AWG', aluminumSize: '1 AWG' },
  { ampacity: 500, copperSize: '2 AWG', aluminumSize: '1/0 AWG' },
  { ampacity: 600, copperSize: '1 AWG', aluminumSize: '2/0 AWG' },
  { ampacity: 800, copperSize: '1/0 AWG', aluminumSize: '3/0 AWG' },
  { ampacity: 1000, copperSize: '2/0 AWG', aluminumSize: '4/0 AWG' },
  { ampacity: 1200, copperSize: '3/0 AWG', aluminumSize: '250 KCMIL' },
  { ampacity: 1600, copperSize: '4/0 AWG', aluminumSize: '350 KCMIL' },
  { ampacity: 2000, copperSize: '250 KCMIL', aluminumSize: '400 KCMIL' },
  { ampacity: 2500, copperSize: '350 KCMIL', aluminumSize: '600 KCMIL' },
  { ampacity: 3000, copperSize: '400 KCMIL', aluminumSize: '600 KCMIL' },
  { ampacity: 4000, copperSize: '500 KCMIL', aluminumSize: '750 KCMIL' },
  { ampacity: 5000, copperSize: '700 KCMIL', aluminumSize: '1200* / 1250** KCMIL' },
  { ampacity: 6000, copperSize: '800 KCMIL', aluminumSize: '1200* / 1250** KCMIL' }
];

// Grounding Electrode Conductor (GEC) size breakpoints, derived from NEC Table 250.66,
// keyed by the largest ungrounded (phase) conductor size for the service/feeder.
export const copperGecBreakpoints = [
  { maxSize: '2 AWG', gec: '8 AWG' },
  { maxSize: '1/0 AWG', gec: '6 AWG' },
  { maxSize: '3/0 AWG', gec: '4 AWG' },
  { maxSize: '350 KCMIL', gec: '2 AWG' },
  { maxSize: '600 KCMIL', gec: '1/0 AWG' },
  { maxSize: '1000 KCMIL', gec: '2/0 AWG' }
];

export const aluminumGecBreakpoints = [
  { maxSize: '1/0 AWG', gec: '6 AWG' },
  { maxSize: '3/0 AWG', gec: '4 AWG' },
  { maxSize: '250 KCMIL', gec: '2 AWG' },
  { maxSize: '500 KCMIL', gec: '1/0 AWG' },
  { maxSize: '750 KCMIL', gec: '3/0 AWG' },
  { maxSize: '1000 KCMIL', gec: '4/0 AWG' }
];

// Grounding Electrode Conductor sizing (NEC Table 250.66)
export const groundingElectrodeTable = [
  { copperUnloaded: '2 AWG or smaller', aluminumUnloaded: '1/0 AWG or smaller', copperGec: '8 AWG', aluminumGec: '6 AWG' },
  { copperUnloaded: '1 or 1/0 AWG', aluminumUnloaded: '2/0 or 3/0 AWG', copperGec: '6 AWG', aluminumGec: '4 AWG' },
  { copperUnloaded: '2/0 or 3/0 AWG', aluminumUnloaded: '4/0 AWG or 250 KCMIL', copperGec: '4 AWG', aluminumGec: '2 AWG' },
  { copperUnloaded: 'Over 3/0 AWG through 350 KCMIL', aluminumUnloaded: 'Over 250 through 500 KCMIL', copperGec: '2 AWG', aluminumGec: '1/0 AWG' },
  { copperUnloaded: 'Over 350 through 600 KCMIL', aluminumUnloaded: 'Over 500 through 900 KCMIL', copperGec: '1/0 AWG', aluminumGec: '3/0 AWG' },
  { copperUnloaded: 'Over 600 through 1100 KCMIL', aluminumUnloaded: 'Over 900 through 1750 KCMIL', copperGec: '2/0 AWG', aluminumGec: '4/0 AWG' },
  { copperUnloaded: 'Over 1100 KCMIL', aluminumUnloaded: 'Over 1750 KCMIL', copperGec: '3/0 AWG', aluminumGec: '250 KCMIL' }
];

export type InsulationType = 'THHN/THWN-2' | 'XHHW-2';

export const INSULATION_TYPES: InsulationType[] = ['THHN/THWN-2', 'XHHW-2'];

// NEC Chapter 9, Table 5 — approximate cross-sectional area of insulated conductors (in²),
// used for conduit fill sizing. BEST-EFFORT VALUES — commonly published NEC data reproduced
// from memory, not sourced from a specific code edition. Verify against your own code book
// before relying on this for a permit submission.
//
// XHHW-2 areas are approximated here as equal to THHN/THWN-2 (their dimensions are close for
// most sizes in current NEC editions) — replace with your code book's actual Table 5 XHHW-2
// column if it differs for the sizes you use.
const thhnThwn2Areas: Record<string, number> = {
  '14 AWG': 0.0097,
  '12 AWG': 0.0133,
  '10 AWG': 0.0211,
  '8 AWG': 0.0366,
  '6 AWG': 0.0507,
  '4 AWG': 0.0824,
  '3 AWG': 0.0973,
  '2 AWG': 0.1158,
  '1 AWG': 0.1562,
  '1/0 AWG': 0.1855,
  '2/0 AWG': 0.2223,
  '3/0 AWG': 0.2679,
  '4/0 AWG': 0.3237,
  '250 KCMIL': 0.3970,
  '300 KCMIL': 0.4536,
  '350 KCMIL': 0.5049,
  '400 KCMIL': 0.5563,
  '500 KCMIL': 0.6619,
  '600 KCMIL': 0.7901,
  '700 KCMIL': 0.8977,
  '750 KCMIL': 0.9394,
  '1000 KCMIL': 1.1882
};

export const conductorAreaTable: Record<InsulationType, Record<string, number>> = {
  'THHN/THWN-2': thhnThwn2Areas,
  'XHHW-2': thhnThwn2Areas
};

export type ConduitType = 'EMT' | 'PVC Sch 40' | 'PVC Sch 80' | 'RMC';

export const CONDUIT_TYPES: ConduitType[] = ['EMT', 'PVC Sch 40', 'PVC Sch 80', 'RMC'];

// Short label appended to a trade size so conduit size always carries its type,
// e.g. computeConduitSize('1"') + this -> `1" PVC`.
export const CONDUIT_TYPE_LABELS: Record<ConduitType, string> = {
  'EMT': 'EMT',
  'PVC Sch 40': 'PVC',
  'PVC Sch 80': 'PVC-80',
  'RMC': 'RMC'
};

// NEC Chapter 9, Table 4 — total (100%) internal cross-sectional area (in²) per trade size,
// by conduit type. Usable fill area = total area x fill fraction (53% for 1 conductor,
// 31% for 2 conductors, 40% for 3 or more). BEST-EFFORT VALUES — see note above.
export const conduitTotalAreaTable: Record<ConduitType, { size: string; area: number }[]> = {
  'EMT': [
    { size: '1/2"', area: 0.304 },
    { size: '3/4"', area: 0.533 },
    { size: '1"', area: 0.864 },
    { size: '1-1/4"', area: 1.496 },
    { size: '1-1/2"', area: 2.036 },
    { size: '2"', area: 3.356 },
    { size: '2-1/2"', area: 5.858 },
    { size: '3"', area: 8.846 },
    { size: '3-1/2"', area: 11.545 },
    { size: '4"', area: 14.753 }
  ],
  'PVC Sch 40': [
    { size: '1/2"', area: 0.285 },
    { size: '3/4"', area: 0.508 },
    { size: '1"', area: 0.832 },
    { size: '1-1/4"', area: 1.453 },
    { size: '1-1/2"', area: 1.986 },
    { size: '2"', area: 3.291 },
    { size: '2-1/2"', area: 4.695 },
    { size: '3"', area: 7.268 },
    { size: '3-1/2"', area: 9.737 },
    { size: '4"', area: 12.554 }
  ],
  'PVC Sch 80': [
    { size: '1/2"', area: 0.217 },
    { size: '3/4"', area: 0.409 },
    { size: '1"', area: 0.688 },
    { size: '1-1/4"', area: 1.237 },
    { size: '1-1/2"', area: 1.711 },
    { size: '2"', area: 2.874 },
    { size: '2-1/2"', area: 4.119 },
    { size: '3"', area: 6.442 },
    { size: '3-1/2"', area: 8.688 },
    { size: '4"', area: 11.258 }
  ],
  'RMC': [
    { size: '1/2"', area: 0.314 },
    { size: '3/4"', area: 0.549 },
    { size: '1"', area: 0.887 },
    { size: '1-1/4"', area: 1.526 },
    { size: '1-1/2"', area: 2.071 },
    { size: '2"', area: 3.408 },
    { size: '2-1/2"', area: 4.866 },
    { size: '3"', area: 7.499 },
    { size: '3-1/2"', area: 10.010 },
    { size: '4"', area: 12.882 }
  ]
};
