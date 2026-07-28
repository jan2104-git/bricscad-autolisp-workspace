export type ConductorMaterial = 'Copper' | 'Aluminum';
export type CodeYear = 2014 | 2017 | 2020 | 2023;

export type EquipmentType = 'Panel' | 'EVSE Charger' | 'Custom';

export interface CalculationInputs {
  tagId: string;
  maxAcCurrent: number;
  ambientTemp: number;
  numConductors: number;
  material: ConductorMaterial;
  parallelRuns: number; // Default 1
  parallelFeeders?: number; // P: Parallel Feeders
  neutralOption: 'NONE' | 'Same as conductor' | 'Custom';
  neutralSizeCustom?: string;
  groundType?: 'GEC' | 'EGC' | 'NONE';   // Which NEC table governs ground sizing (250.66 vs 250.122); NONE = no ground conductor for this tag
  groundSize?: string;          // Manual override — when unset, ground size is auto-calculated from groundType
  conduitType?: 'EMT' | 'PVC Sch 40' | 'PVC Sch 80' | 'RMC'; // Default 'PVC Sch 40'
  conduitSize?: string;          // Manual override — when unset, conduit size is auto-calculated from conduitType (NEC Ch. 9 Table 4/5)
  insulationType?: 'THHN/THWN-2' | 'XHHW-2'; // Default 'THHN/THWN-2' — drives which Table 5 area is used for conduit fill
  conductorSizeOverride?: string; // Conduit Schedule override of the sized conductor — defaults to the Wire Sizing calculated size
  installedByOthers?: boolean;  // e.g. utility-owned service conductors — conduit schedule shows a note instead of sized conductors
  installedByOthersNote?: string;
  autoUpsize?: boolean; // Automatically select larger conductor if insufficient
  codeYear?: CodeYear; // Selected NEC Code edition
  isIncomplete?: boolean;
  from?: string; // Route origin
  to?: string;   // Route destination

  // Equipment selection — drives which extra fields appear and how maxAcCurrent is derived
  equipmentType?: EquipmentType;
  equipmentName?: string;        // e.g. Panel Name — surfaced on the final MText
  customCurrent?: number;        // Custom: manually entered Max AC Current (A) — no OCPD lookup
  circuitConfig?: 'Single Circuit' | 'Dual Circuit'; // EVSE Charger: whether 1 or 2 circuits share this conduit run — drives current-carrying conductor count for fill derating
}

export interface CalculationOutputs {
  x: number; // Temperature correction factor
  y: number; // Conduit fill factor
  z: string; // Conductor size
  w: number; // Ampacity at 75°C
  v: number; // Ampacity at 90°C
  u: number; // Adjusted ampacity
  governing: string;
  result: 'SUFFICIENT' | 'NOT SUFFICIENT – SELECT LARGER CONDUCTOR';
  groundType: 'GEC' | 'EGC' | 'NONE';
  groundSize: string;
  effectiveParallelFeeders: number; // Actual P used — may exceed the requested P if auto-increased to keep runs ≤ 500 kcmil
  rawOutputText: string;
  formattedMText?: string;
}

export interface SavedCalculation {
  id: string; // Unique uuid or timestamp
  inputs: CalculationInputs;
  outputs: CalculationOutputs;
  createdAt: string;
}

export interface TempCorrectionRow {
  minTemp: number;
  maxTemp: number;
  factor: number;
}

export interface ConduitFillRow {
  minConductors: number;
  maxConductors: number;
  factor: number;
}

export interface AmpacityRow {
  size: string;
  amp60?: number;
  amp75: number;
  amp90: number;
}

export type OcpdDeviceType = 'Circuit Breaker' | 'Fuse' | 'Adjustable Trip Breaker';

export type OcpdInputMode = 'Power' | 'Current';

export type OcpdEquipmentType = 'EV Distribution Panel' | 'EV Charger';

export interface OcpdCalculationInputs {
  tagId: string;
  // 'EV Distribution Panel' aggregates every charger's load (x NO. OF CHARGERS) [PER 625.40].
  // 'EV Charger' is one charger's own branch circuit — same formula, no charger-count multiplier [PER 690.52].
  equipmentType?: OcpdEquipmentType; // Default 'EV Distribution Panel'
  inputMode?: OcpdInputMode;      // 'Power' | 'Current' (Default 'Current')
  maxChargerPowerVa?: number;   // MAX CHARGER POWER (VA) e.g. 19200
  chargerCurrentAmps?: number;  // CHARGER RATED CURRENT (A) e.g. 40
  numChargers: number;          // NO. OF CHARGERS e.g. 2 — 'EV Distribution Panel' only
  voltage?: number;             // System Voltage (Default 480V)
  isThreePhase?: boolean;       // Default true (1.732 phase factor)
  continuousFactor?: number;    // Safety Factor (Default 1.25)
  deviceType?: OcpdDeviceType;  // Default 'Circuit Breaker'
  specifiedRatingAmps?: number; // Optional manual override rating
  codeReference?: string;       // e.g. "CEC 625.43 & NEC 210.20"
  notes?: string;
}

export interface OcpdCalculationOutputs {
  totalApparentPowerVa: number;
  totalLoadCurrentAmps: number;
  continuousComponentAmps: number;
  nonContinuousComponentAmps: number;
  totalMinRequiredAmps: number;
  recommendedStandardAmpacity: number;
  selectedAmpacity: number;
  isSufficient: boolean;
  statusText: string;
  formattedMText: string;
  plainSummaryText: string;
}

export interface SavedOcpdCalculation {
  id: string;
  inputs: OcpdCalculationInputs;
  outputs: OcpdCalculationOutputs;
  createdAt: string;
}

// Voltage Drop Schedule (E-03.x) — each row is one SLD branch (source equipment -> termination
// equipment), not a wire-sizing tag. Resistance/length/%VDrop are manually entered for now —
// the exact formula and NEC Table 8 resistance lookups are being refined per tag later.
export interface VoltageDropRowInputs {
  tagId: string;
  source: string;               // e.g. "UTILITY TRANSFORMER"
  termination: string;          // e.g. "MSEV2 PANEL"
  conduitType?: 'EMT' | 'PVC Sch 40' | 'PVC Sch 80' | 'RMC';
  current?: number;             // A
  voltage?: number;             // V
  numParallelSets?: number;     // # sets of parallel conductor
  conductorSize?: string;       // e.g. "350 KCMIL"
  material?: ConductorMaterial;
  resistanceAt75C?: number;     // manual for now — ohms/ft or ohms/1000ft, TBD per your formula
  resistanceAt2PctDb?: number;  // manual for now
  maxConductorLengthFt?: number; // manual for now
  percentVDrop?: number;        // manual for now
}

export interface SavedVoltageDropRow {
  id: string;
  inputs: VoltageDropRowInputs;
  createdAt: string;
}

// Load Schedule (panel schedule) — models a real distribution panel as a first-class entity so
// the same structure covers both an EVCS panel (circuits = individual chargers) and a main
// switchgear panel (circuits = downstream EVCS panels feeding off it). A circuit's load is
// either typed directly or pulled live from another panel's calculated Total Demand.
export type CircuitFeedType = 'Direct Load' | 'Downstream Panel';
export type PanelPhaseConfig = '1PH 2W' | '1PH 3W' | '3PH 3W' | '3PH 4W';
export type PanelPhase = 'A' | 'B' | 'C';

export interface PanelCircuit {
  id: string;
  circuitNumbers: string;        // free text, e.g. "1, 3" for a 2-pole breaker
  name: string;                  // e.g. "EV-CHARGER 05", or "SPACE"
  isSpace?: boolean;
  feedType: CircuitFeedType;
  downstreamPanelId?: string;    // SavedPanel.id — used when feedType === 'Downstream Panel'
  ocpdRatingAmps?: number;
  poles?: 1 | 2 | 3;
  phase: PanelPhase;
  connectedVA?: number;          // manual entry — only used when feedType === 'Direct Load'
}

export interface PanelHeaderInfo {
  panelName: string;             // e.g. "EVD PANEL"
  isNew?: boolean;                // shows as "(N)" prefix
  ratingAmps?: number;           // e.g. 400
  voltageLL?: number;            // line-to-line, e.g. 208
  voltageLN?: number;            // line-to-neutral, e.g. 120
  phaseConfig?: PanelPhaseConfig;
  enclosureType?: string;        // e.g. "NEMA 3R"
  continuousFactor?: number;     // Default 1.25 — demand load = connected load x this
}

export interface SavedPanel {
  id: string;
  header: PanelHeaderInfo;
  circuits: PanelCircuit[];
  createdAt: string;
}


