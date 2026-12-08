export type ConductorMaterial = 'Copper' | 'Aluminum';
export type CodeYear = 2014 | 2017 | 2020 | 2023;

export type EquipmentType = 'Panel' | 'EVSE Charger' | 'Cabinet' | 'Custom';

export interface CalculationInputs {
  tagId: string;
  maxAcCurrent: number;
  ambientTemp: number;
  numConductors: number;
  // Current-carrying conductor count used ONLY for the ">3 conductors in a raceway" ampacity
  // adjustment factor (NEC 310.15(C)(1)/(E)(3)) — distinct from numConductors, which stays the
  // full physical count (used for the printed "NO. OF CONDUCTORS" field and Conduit Schedule's
  // trade-size fill, where the neutral always occupies real cross-sectional area regardless of
  // whether it's "current-carrying"). A 3-phase, 4-wire circuit's neutral is assumed non-current-
  // carrying and left out of THIS count; a 2-wire+neutral (single/split-phase) circuit's neutral
  // genuinely carries full return current and stays in it — see WireSizer.tsx for how it's
  // derived. Falls back to numConductors when omitted (e.g. older saved tags).
  derateNumConductors?: number;
  material: ConductorMaterial;
  parallelRuns: number; // Default 1
  parallelFeeders?: number; // P: Parallel Feeders
  parallelFeedersManual?: boolean; // true when the user picked P by hand (Wire Sizer's Edit toggle) —
                                    // uses that exact count instead of auto-increasing it to keep each
                                    // run's conductor at/under the 500 KCMIL parallel-split threshold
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
  customCurrent?: number;        // Resolved Max AC Current at save time — either a manual entry, or the auto-derived value when currentIsAuto is true
  currentIsAuto?: boolean;       // true while customCurrent still tracks the linked equipment's own current (Breaker Rating / OCPD) — false once the user types their own value, so it stops being resynced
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
  equipmentNodeId?: string;     // 'EV Distribution Panel' only — SldEquipmentNode.id(s) this calc
                                 // is scoped to. Either one id, or (when multiple panels are
                                 // selected/Applied together) a sorted comma-joined list of ids —
                                 // see encodeNodeIds/decodeNodeIds in OcpdSizer.tsx
  // 'EV Distribution Panel' aggregates every charger's load (x NO. OF CHARGERS) [PER NEC 625.41].
  // 'EV Charger' is one charger's own branch circuit — same formula, no charger-count multiplier [PER NEC 625.41].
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
// equipment), not a wire-sizing tag. resistanceAdjustedOhmsPerFt/voltsDrop/percentVDrop are
// computed by calculateVoltageDrop() (voltageDropCalculator.ts) from Voltage_drop_Calculator.xlsx's
// formulas and cached here alongside the inputs that produced them.
export type CircuitType = 'DC' | 'AC Single-Phase' | 'AC 3-Phase';

export interface VoltageDropRowInputs {
  tagId: string;
  source: string;               // e.g. "UTILITY TRANSFORMER"
  termination: string;          // e.g. "MSEV2 PANEL"
  conduitType?: 'EMT' | 'PVC Sch 40' | 'PVC Sch 80' | 'RMC';
  circuitType?: CircuitType;    // Default 'AC 3-Phase' — selects which V.Drop formula variant applies
  current?: number;             // A
  voltage?: number;             // V
  circuitLengthFt?: number;     // one-way circuit length, ft
  numParallelSets?: number;     // # sets of parallel conductor
  conductorSize?: string;       // e.g. "350 KCMIL"
  material?: ConductorMaterial;
  ambientTempC?: number;        // Default 38°C (source sheet cell P3)
  baseResistanceOhmsPerFt?: number;     // computed — "Resistance at 75°C", cached for display/drawing output
  resistanceAdjustedOhmsPerFt?: number; // computed — "Resistance at 2%DB", cached for display/drawing output
  percentVDrop?: number;        // computed — cached for display/drawing output

  // Set only on a row auto-generated from a NEW-status equipment node's own upstream connection
  // (see syncVoltageDropRowsFromEquipment in necCalculator.ts) — a plain hand-added row never has
  // this. Existing equipment is skipped entirely (its conductors are already in place, no new
  // V.Drop calc needed). Only Circuit Length has no equipment source, so it's the one field that
  // always stays manual regardless of these flags.
  sourceNodeId?: string;         // SldEquipmentNode.id (the termination/downstream node)
  linkAuto?: boolean;            // true while source/termination text still tracks the connection
  currentAuto?: boolean;         // true while current still tracks the linked node's own current
  voltageAuto?: boolean;         // true while voltage still tracks the linked node's systemVoltage
  conductorSizeAuto?: boolean;   // true while conductorSize still tracks the auto ampacity lookup
  tagIdAuto?: boolean;           // true while tagId still tracks the termination node's own tagName
                                  // (the same Tag ID Wire Sizing/OCPD/Conduit show for that equipment)
  conduitTypeAuto?: boolean;     // true while conduitType still tracks the matching Wire Sizing tag's own conduitType

  // Split-view (Split by Charger / Split by Sub Panel — see buildVoltageDropDisplayRows) expands
  // this ONE row into several display rows, one per physical unit ("EV CHARGER 01", "…02"…), all
  // still sharing this same VoltageDropRowInputs — real installed runs to each unit rarely share
  // the same physical distance, though, so each unit's own circuitLengthFt (and the %V.Drop/
  // resistance that follow from it) can be overridden here, keyed by unit number, without forking
  // the rest of the shared circuit spec (current/voltage/conductor) into N separate rows. A unit
  // with no entry here falls back to circuitLengthFt (the pre-split, single-length behavior).
  unitLengthOverridesFt?: Record<number, number>;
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
  circuitNumbers: string;        // free text, e.g. "1, 3" for a 2-pole breaker — also drives the
                                  // derived phase(s) and pole count from physical slot position
                                  // (see getCircuitPhases/getCircuitPoles in necCalculator.ts)
  name: string;                  // e.g. "EV-CHARGER 05", or "SPACE"
  isSpace?: boolean;
  feedType: CircuitFeedType;
  downstreamPanelId?: string;    // SavedPanel.id — used when feedType === 'Downstream Panel'
  ocpdRatingAmps?: number;
  chargerCurrentAmps?: number;   // EV charger rated current (A) — when set, connectedVA is
                                  // auto-derived as panel voltageLL x chargerCurrentAmps
  connectedVA?: number;          // manual entry, or auto-derived when chargerCurrentAmps is set —
                                  // only used when feedType === 'Direct Load'

  // Set only on a circuit auto-generated from SavedPanel.linkedEquipmentNodeId's own directly-
  // connected EV Charger/Sub Panel children (see syncCircuitsFromEquipment in necCalculator.ts) —
  // a plain hand-added circuit never has this. Lets sync add/update/remove exactly the circuits
  // it created without touching anything typed in by hand.
  sourceNodeId?: string;
  // Per-field "still auto-managed" flags for a sourceNodeId circuit — default true when sync
  // creates the circuit; sync sets one to false the moment its field no longer matches what sync
  // itself last wrote there (i.e. the user edited it), and never overwrites that field again
  // until the underlying equipment changes AND the user's value still matches the old auto value.
  nameAuto?: boolean;
  ocpdAuto?: boolean;
  loadAuto?: boolean;
}

export interface PanelHeaderInfo {
  panelName: string;             // e.g. "EVD PANEL"
  isNew?: boolean;                // shows as "(N)" prefix
  ratingAmps?: number;           // e.g. 400 — panel/bus rating
  mainBreakerAmps?: number;      // main/feeder breaker (OCPD) rating feeding this panel — e.g. 100
                                  // when smaller than ratingAmps (bus rated larger than its main
                                  // breaker); synced from the linked node's breakerRatingAmps
  voltageLL?: number;            // line-to-line, e.g. 208
  voltageLN?: number;            // line-to-neutral, e.g. 120
  phaseConfig?: PanelPhaseConfig;
  enclosureType?: string;        // e.g. "NEMA 3R"
  continuousFactor?: number;     // Default 1.25 — demand load = connected load x this
  footerNote?: string;           // Optional free-text note, printed as its own full-width row at
                                  // the bottom of this panel's Load Calculations Schedule table —
                                  // blank by default, never added unless the user types one, or
                                  // auto-filled with a load-management warning (see footerNoteAuto)

  // Per-field "still auto-synced from SavedPanel.linkedEquipmentNodeId" flags — same "auto until
  // the user touches it" rule as PanelCircuit's nameAuto/ocpdAuto/loadAuto. Default true while
  // synced; a field's own patch handler sets it false the moment the user edits that field
  // directly, so it stops being overwritten without affecting the others. voltageAuto covers
  // voltageLL+voltageLN together since both come from the linked node's one systemVoltage field.
  panelNameAuto?: boolean;
  isNewAuto?: boolean;
  ratingAmpsAuto?: boolean;
  mainBreakerAmpsAuto?: boolean;
  voltageAuto?: boolean;
  phaseConfigAuto?: boolean;
  // Same "auto until touched" rule, but sourced from this panel's own Max Line Current vs.
  // Breaker Rating (not the linked node) — see the auto-note effect in PanelLoadSchedule.tsx.
  // Default true (unset behaves as still-auto) so existing panels self-heal the moment they
  // first go over, same as every *Auto field above.
  footerNoteAuto?: boolean;
}

export interface SavedPanel {
  id: string;
  header: PanelHeaderInfo;
  circuits: PanelCircuit[];
  createdAt: string;
  // SldEquipmentNode.id (Equipment Details, E-03) this Load Schedule represents — lets
  // syncPanelCircuitsFromEquipment (necCalculator.ts) auto-populate circuits from whatever's
  // actually wired to that Panel/Sub Panel, and lets another sheet's Downstream Panel circuit
  // find this panel by its real equipment identity instead of by SavedPanel.id alone.
  linkedEquipmentNodeId?: string;
}


