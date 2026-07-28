import { CalculationInputs, CalculationOutputs, SavedCalculation, SavedPanel, PanelCircuit, PanelPhase } from '../types/nec';
import {
  tempCorrectionTable,
  conduitFillTable,
  copperAmpacityTable,
  aluminumAmpacityTable,
  equipmentGroundTable,
  copperGecBreakpoints,
  aluminumGecBreakpoints,
  conductorAreaTable,
  conduitTotalAreaTable,
  ConduitType,
  InsulationType,
  CONDUIT_TYPE_LABELS
} from './necTables';

/**
 * Splits a tag ID like "1", "1A", "12B" into its numeric prefix and trailing letter suffix,
 * so tags sort and auto-increment naturally (1, 1A, 1B, 2, 2A, 10 — not lexically 1, 10, 1A, 2).
 */
function parseTagId(tag: string): { num: number; suffix: string } {
  const match = tag.match(/^(\d+)(.*)$/);
  if (match) return { num: parseInt(match[1], 10), suffix: match[2] };
  return { num: Number.POSITIVE_INFINITY, suffix: tag };
}

export function compareTagIds(a: string, b: string): number {
  const pa = parseTagId(a);
  const pb = parseTagId(b);
  if (pa.num !== pb.num) return pa.num - pb.num;
  return pa.suffix.localeCompare(pb.suffix);
}

export function sortByTagId<T extends { inputs: { tagId: string } }>(items: T[]): T[] {
  return [...items].sort((a, b) => compareTagIds(a.inputs.tagId, b.inputs.tagId));
}

/**
 * Next plain numeric tag ID given existing tags (which may include lettered variants like "1A") —
 * always one past the highest numeric prefix seen, regardless of any letter suffix.
 */
export function getNextTagId(existingTagIds: string[]): string {
  const maxNum = existingTagIds.reduce((max, tag) => {
    const { num } = parseTagId(tag);
    return Number.isFinite(num) && num > max ? num : max;
  }, 0);
  return String(maxNum + 1);
}

/**
 * Custom lookup for temperature correction factor (x)
 * Continuous range lookup supporting decimal values.
 */
export function lookupTemperatureFactor(temp: number): number {
  const row = tempCorrectionTable.find(r => {
    if (r.minTemp === -Infinity) {
      return temp <= r.maxTemp;
    }
    if (r.maxTemp === Infinity) {
      return temp > 80;
    }
    const adjustedMin = r.minTemp - 1;
    return temp > adjustedMin && temp <= r.maxTemp;
  });
  return row ? row.factor : 1.00;
}

/**
 * Custom lookup for conduit fill factor (y)
 */
export function lookupConduitFillFactor(n: number): number {
  if (n <= 3) return 1.00;
  const row = conduitFillTable.find(
    r => n >= r.minConductors && n <= r.maxConductors
  );
  return row ? row.factor : 0.35;
}

/**
 * Looks up default equipment grounding conductor size based on current (NEC 250.122)
 */
export function getDefaultGroundSize(current: number, material: 'Copper' | 'Aluminum'): string {
  const row = equipmentGroundTable.find(r => r.ampacity >= current);
  if (row) {
    return material === 'Copper' ? row.copperSize : row.aluminumSize;
  }
  return material === 'Copper' ? '2/0 AWG' : '4/0 AWG';
}

/**
 * Grounding Electrode Conductor size (NEC 250.66), keyed by the sized phase conductor.
 */
export function getGecSize(conductorSize: string, material: 'Copper' | 'Aluminum'): string {
  const order = (material === 'Copper' ? copperAmpacityTable : aluminumAmpacityTable).map(r => r.size);
  const breakpoints = material === 'Copper' ? copperGecBreakpoints : aluminumGecBreakpoints;
  const idx = order.indexOf(conductorSize);
  for (const bp of breakpoints) {
    if (idx !== -1 && idx <= order.indexOf(bp.maxSize)) return bp.gec;
  }
  return breakpoints[breakpoints.length - 1].gec;
}

/**
 * Auto-calculates ground conductor size per the selected NEC table:
 * GEC (250.66) sizes off the phase conductor; EGC (250.122) sizes off the circuit current.
 * NONE means the tag has no ground conductor at all (e.g. a feeder that's grounded elsewhere).
 */
export function computeAutoGroundSize(
  groundType: 'GEC' | 'EGC' | 'NONE',
  conductorSize: string,
  effectiveCurrent: number,
  material: 'Copper' | 'Aluminum'
): string {
  if (groundType === 'NONE') return 'NONE';
  return groundType === 'GEC'
    ? getGecSize(conductorSize, material)
    : getDefaultGroundSize(effectiveCurrent, material);
}

/**
 * Perform calculation for a single tag ID with exact user formula & MText formatting
 */
export function calculateConductorSizingSingle(inputs: CalculationInputs, tagIdOverride?: string): CalculationOutputs {
  const {
    tagId,
    maxAcCurrent,
    ambientTemp,
    numConductors,
    material,
  } = inputs;

  const activeTagId = tagIdOverride || tagId;

  // Retrieve P (Parallel Feeders)
  const P = inputs.parallelFeeders !== undefined 
    ? inputs.parallelFeeders 
    : (inputs.parallelRuns !== undefined ? inputs.parallelRuns : 1);

  const A = maxAcCurrent;
  const A_effective = P > 0 ? A / P : A;
  const currentToSize = A_effective;

  // STEP 1: TEMPERATURE FACTOR (x)
  const x = lookupTemperatureFactor(ambientTemp);

  // STEP 2: CONDUIT FILL FACTOR (y)
  const y = lookupConduitFillFactor(numConductors);

  // STEP 3: SELECT CONDUCTOR SIZE (z, w, v)
  const table = material === 'Copper' ? copperAmpacityTable : aluminumAmpacityTable;
  
  let matchedIndex = table.findIndex(row => row.amp75 >= currentToSize);
  if (matchedIndex === -1) {
    matchedIndex = table.length - 1;
  }

  // NEC 310.10(H)(1) Parallel Conductors Rule
  let parallelMinEnforced = false;
  if (P > 1) {
    const minParallelIndex = table.findIndex(row => row.size === '1/0 AWG');
    if (minParallelIndex !== -1 && matchedIndex < minParallelIndex) {
      matchedIndex = minParallelIndex;
      parallelMinEnforced = true;
    }
  }

  let matchedRow = table[matchedIndex];
  let z = matchedRow.size;
  let w = matchedRow.amp75;
  let v = matchedRow.amp90;

  // STEP 4: ADJUSTED AMPACITY (u)
  let u = Math.round((x * y * v) * 100) / 100;

  let wCheck = w >= currentToSize;
  let uCheck = u >= currentToSize;

  if (inputs.autoUpsize && !(wCheck && uCheck)) {
    for (let i = matchedIndex + 1; i < table.length; i++) {
      const candidateRow = table[i];
      const candidateU = Math.round((x * y * candidateRow.amp90) * 100) / 100;
      if (candidateRow.amp75 >= currentToSize && candidateU >= currentToSize) {
        matchedRow = candidateRow;
        z = matchedRow.size;
        w = matchedRow.amp75;
        v = matchedRow.amp90;
        u = candidateU;
        wCheck = true;
        uCheck = true;
        break;
      }
    }
  }

  let governing = '';
  if (u < w) {
    governing = 'ADJUSTED CONDUCTOR AMPACITY GOVERNS THE CONDUCTOR SIZING';
  } else {
    governing = 'TERMINAL RATING GOVERNS THE CONDUCTOR SIZING';
  }

  const result = (wCheck && uCheck) ? 'SUFFICIENT' : 'NOT SUFFICIENT – SELECT LARGER CONDUCTOR';

  const formatValue = (val: number) => {
    const rounded = Math.round(val * 100) / 100;
    return rounded.toString();
  };

  const formattedA = formatValue(A);
  const formattedA_effective = formatValue(A_effective);
  const formattedW = formatValue(w);
  const formattedU = formatValue(u);

  const codeYear = inputs.codeYear || 2023;

  let tempCode = 'TABLE 310.15(B)(1)(1)';
  if (codeYear === 2014 || codeYear === 2017) {
    tempCode = 'TABLE 310.15(B)(2)(a)';
  } else if (codeYear === 2020) {
    tempCode = 'TABLE 310.15(B)(1)';
  }

  let fillCode = 'TABLE 310.15(C)(1)';
  if (codeYear === 2014 || codeYear === 2017) {
    fillCode = 'TABLE 310.15(B)(3)(a)';
  }

  let ampacityCode = 'TABLE 310.16';
  if (codeYear === 2014 || codeYear === 2017) {
    ampacityCode = 'TABLE 310.15(B)(16)';
  }

  const materialAbbr = material === 'Copper' ? 'Cu' : 'Al';
  // Only meaningful (and only shown) when there's more than one run — always plural since
  // the line never appears for a single feeder.
  const feederLine = P > 1 ? `NO OF PARALLEL FEEDERS: ${P}\n` : '';
  const feederLineMText = P > 1 ? `{\\fVerdana|b1|i0|c0|p34;\\LNO OF PARALLEL FEEDERS: ${P}\\l}\n` : '';

  const maxCurrentLine = P > 1
    ? `MAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = ${formattedA}A/${P} = ${formattedA_effective}A`
    : `MAX AC OUTPUT CURRENT = ${formattedA}A`;

  const wOp = w >= A_effective ? '>' : '<';
  const uOp = u >= A_effective ? '>' : '<';

  let check1 = '';
  let check2Plain = '';
  let check2MText = '';

  if (u < w) {
    check1 = `${formattedU}A ${uOp} ${formattedA_effective}A, SO THE ADJUSTED CONDUCTOR AMPACITY GOVERNS THE CONDUCTOR SIZING`;
    check2Plain = `ALSO, ${formattedW}A ${wOp} ${formattedA_effective}A, AND ${z} IS ${result}`;
    check2MText = `ALSO, ${formattedW}A ${wOp} ${formattedA_effective}A, AND {\\b1;${z}} IS ${result}`;
  } else {
    check1 = `${formattedW}A ${wOp} ${formattedA_effective}A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING`;
    check2Plain = `ALSO, ${formattedU}A ${uOp} ${formattedA_effective}A, AND ${z} IS ${result}`;
    check2MText = `ALSO, ${formattedU}A ${uOp} ${formattedA_effective}A, AND {\\b1;${z}} IS ${result}`;
  }

  const parallelMinNote = parallelMinEnforced
    ? `\n* NEC 310.10(H)(1) MINIMUM PARALLEL SIZE (1/0 AWG) ENFORCED`
    : '';

  // Ground conductor: still auto-calculated per selected table (GEC 250.66 / EGC 250.122),
  // unless the user has manually entered a groundSize override — used by the conduit table
  // and saved-tag summary, but not printed in the WIRE SIZING text block itself.
  const groundType = inputs.groundType || 'EGC';
  const groundSize = groundType === 'NONE'
    ? 'NONE'
    : (inputs.groundSize || computeAutoGroundSize(groundType, z, A, material));

  const rawOutputText = `WIRE SIZING (TAG ${activeTagId}) (${materialAbbr}):
${feederLine}${maxCurrentLine}
ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER ${tempCode}] X (CONDUIT FILL)
[PER ${fillCode}] X (CONDUCTOR AMPACITY) [PER ${ampacityCode}] = ${x.toFixed(2)} X ${y.toFixed(2)} X ${v}A = ${formattedU}A
TERMINAL RATING, [PER CEC 110.14(C)] - ${z}, 75°C RATED = ${formattedW}A${parallelMinNote}
${check1}
${check2Plain}`;

  const formattedMText = `{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG ${activeTagId}) (${materialAbbr}):\\l}
${feederLineMText}${maxCurrentLine}
ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER ${tempCode}] X (CONDUIT FILL)
[PER ${fillCode}] X (CONDUCTOR AMPACITY) [PER ${ampacityCode}] = ${x.toFixed(2)} X ${y.toFixed(2)} X ${v}A = ${formattedU}A
TERMINAL RATING, [PER CEC 110.14(C)] - ${z}, 75°C RATED = ${formattedW}A${parallelMinNote}
${check1}
${check2MText}`;

  return {
    x,
    y,
    z,
    w,
    v,
    u,
    governing,
    result,
    groundType,
    groundSize,
    effectiveParallelFeeders: P,
    rawOutputText,
    formattedMText
  };
}

const PARALLEL_SIZE_CAP = '500 KCMIL';
const MAX_AUTO_PARALLEL_FEEDERS = 10;

/**
 * Auto-increases parallel feeders (P) when a single run would size above 500 kcmil —
 * splitting the load across more runs brings each run's current, and so its
 * conductor size, back down. Returns the final P actually used and whether it was raised.
 */
function resolveAutoParallelFeeders(inputs: CalculationInputs, startingP: number): { P: number; wasIncreased: boolean } {
  const table = inputs.material === 'Copper' ? copperAmpacityTable : aluminumAmpacityTable;
  const order = table.map(r => r.size);
  const capIndex = order.indexOf(PARALLEL_SIZE_CAP);
  if (capIndex === -1) return { P: startingP, wasIncreased: false };

  let P = startingP;
  let wasIncreased = false;

  while (P < MAX_AUTO_PARALLEL_FEEDERS) {
    const testInputs: CalculationInputs = { ...inputs, parallelFeeders: P, parallelRuns: P };
    const testSingle = calculateConductorSizingSingle(testInputs, inputs.tagId);
    const zIndex = order.indexOf(testSingle.z);
    if (zIndex === -1 || zIndex <= capIndex) break;
    P += 1;
    wasIncreased = true;
  }

  return { P, wasIncreased };
}

/**
 * Main calculation algorithm implementing step-by-step logic strictly.
 * Parallel feeders share one conductor size, so a tag always prints as a single
 * block (TAG 1, not TAG 1A/1B/1C/1D) with the run count noted in the feeder line.
 */
export function calculateConductorSizing(inputs: CalculationInputs): CalculationOutputs {
  const requestedP = inputs.parallelFeeders !== undefined
    ? inputs.parallelFeeders
    : (inputs.parallelRuns !== undefined ? inputs.parallelRuns : 1);

  const { P } = resolveAutoParallelFeeders(inputs, requestedP);
  const effectiveInputs: CalculationInputs = { ...inputs, parallelFeeders: P, parallelRuns: P };

  const single = calculateConductorSizingSingle(effectiveInputs, inputs.tagId);
  const headerPlain = `ELECTRICAL CALCULATIONS:\n\n`;
  const headerMText = `{\\fVerdana|b1|i0|c0|p34;\\LELECTRICAL CALCULATIONS:\\l}\n\n`;

  return {
    ...single,
    rawOutputText: headerPlain + single.rawOutputText,
    formattedMText: headerMText + (single.formattedMText || single.rawOutputText)
  };
}

/**
 * Auto-sizes conduit trade size per NEC Chapter 9 Table 4/5: sums each conductor's Table 5
 * area (phase conductors x count, plus neutral and ground if present), then picks the
 * smallest trade size of the chosen conduit type whose Table 4 area at the applicable fill
 * percentage (53% for 1 conductor, 31% for 2, 40% for 3+) is >= the total.
 * BEST-EFFORT NEC data — see necTables.ts note; verify against your code book.
 */
export function computeConduitSize(
  conduitType: ConduitType,
  conductorSize: string,
  numConductors: number,
  insulationType: InsulationType = 'THHN/THWN-2',
  neutralSize?: string,
  groundSize?: string
): string | null {
  const areas = conductorAreaTable[insulationType];
  const phaseArea = areas[conductorSize];
  if (phaseArea === undefined || numConductors <= 0) return null;

  let totalArea = phaseArea * numConductors;
  let totalCount = numConductors;

  if (neutralSize && neutralSize !== 'NONE') {
    totalArea += areas[neutralSize] ?? phaseArea;
    totalCount += 1;
  }
  if (groundSize && groundSize !== 'NONE') {
    totalArea += areas[groundSize] ?? 0;
    totalCount += 1;
  }

  const fillFraction = totalCount <= 1 ? 0.53 : totalCount === 2 ? 0.31 : 0.40;
  const sizes = conduitTotalAreaTable[conduitType];
  const fit = sizes.find(s => s.area * fillFraction >= totalArea);
  return fit ? fit.size : null;
}

export const DEFAULT_UTILITY_INSTALL_NOTE =
  'CONDUCTORS AND CONDUIT TO BE INSTALLED BY UTILITY AND SHALL BE INSTALLED PER UTILITY STANDARDS AND REQUIREMENTS';

export interface ConduitScheduleRow {
  tagId: string;
  parallelRuns: number;
  conduitType: ConduitType;
  conduitSize: string;
  conduitSizeIsAuto: boolean;
  insulationType: InsulationType;
  conductorSize: string;
  installedByOthers: boolean;
  note: string;
  conductor: string;
  neutral: string;
  ground: string;
}

/**
 * Formats one saved Wire Sizing tag into a Conduit Schedule row. Conduit size auto-calculates
 * per NEC Ch. 9 Table 4/5 fill (best-effort data, see necTables.ts) unless manually overridden.
 * Conductor size defaults to the Wire Sizing calculation but can be overridden here, and
 * insulation type (THHN/THWN-2 or XHHW-2) drives which Table 5 area is used.
 */
export function buildConduitScheduleRow(calc: SavedCalculation): ConduitScheduleRow {
  const { inputs, outputs } = calc;
  const insulationType = inputs.insulationType || 'THHN/THWN-2';
  const conductorSize = inputs.conductorSizeOverride || outputs.z;
  const conductor = `(${inputs.numConductors}) ${conductorSize} ${insulationType}`;

  const neutralSize = inputs.neutralOption === 'Same as conductor'
    ? conductorSize
    : (inputs.neutralSizeCustom || conductorSize);
  const hasNeutral = inputs.neutralOption !== 'NONE';
  const neutral = hasNeutral ? `(1) ${neutralSize} ${insulationType}` : 'NONE';

  const hasGround = !!outputs.groundSize && outputs.groundSize !== 'NONE';
  const ground = hasGround ? `(1) ${outputs.groundSize} ${insulationType}` : 'NONE';

  const conduitType = inputs.conduitType || 'PVC Sch 40';
  const autoConduitTradeSize = computeConduitSize(
    conduitType,
    conductorSize,
    inputs.numConductors,
    insulationType,
    hasNeutral ? neutralSize : undefined,
    hasGround ? outputs.groundSize : undefined
  );
  // Conduit size always carries its type alongside it, e.g. `1" PVC` — never a bare trade size.
  const autoConduitSize = autoConduitTradeSize ? `${autoConduitTradeSize} ${CONDUIT_TYPE_LABELS[conduitType]}` : '';

  return {
    tagId: inputs.tagId,
    parallelRuns: outputs.effectiveParallelFeeders,
    conduitType,
    insulationType,
    conductorSize,
    conduitSize: inputs.conduitSize || autoConduitSize || '',
    conduitSizeIsAuto: !inputs.conduitSize,
    installedByOthers: !!inputs.installedByOthers,
    note: inputs.installedByOthersNote || DEFAULT_UTILITY_INSTALL_NOTE,
    conductor,
    neutral,
    ground
  };
}

/**
 * Builds the flat 6-column grid consumed by the AutoLISP CONDUIT TABLE macro, kept in
 * sync with what the Conduit Schedule tab displays.
 */
export function buildConduitTableGrid(calculations: SavedCalculation[], rowCount = 6): string[][] {
  const grid: string[][] = Array(rowCount).fill(null).map(() => Array(6).fill('-'));
  sortByTagId(calculations).slice(0, rowCount).forEach((calc, idx) => {
    const row = buildConduitScheduleRow(calc);
    grid[idx] = row.installedByOthers
      ? [row.tagId, String(row.parallelRuns), row.conduitSize || '-', row.note, '-', '-']
      : [row.tagId, String(row.parallelRuns), row.conduitSize || '-', row.conductor, row.neutral, row.ground];
  });
  return grid;
}

// ─────────────────────────────────────────────────────────────────────────────
// Load Schedule (panel schedule) calculations
// ─────────────────────────────────────────────────────────────────────────────

export interface PanelPhaseTotals {
  connectedVA: number;
  demandVA: number;
  lineCurrentA: number;
}

export interface PanelCalculationResult {
  phaseA: PanelPhaseTotals;
  phaseB: PanelPhaseTotals;
  phaseC: PanelPhaseTotals;
  totalDemandVA: number;
  totalDemandA: number;
  maxLineCurrentA: number;
}

const ZERO_PHASE: PanelPhaseTotals = { connectedVA: 0, demandVA: 0, lineCurrentA: 0 };
const ZERO_RESULT: PanelCalculationResult = {
  phaseA: ZERO_PHASE, phaseB: ZERO_PHASE, phaseC: ZERO_PHASE,
  totalDemandVA: 0, totalDemandA: 0, maxLineCurrentA: 0
};

/**
 * Resolves one circuit's connected VA — either the manually entered value (Direct Load), or
 * live from a downstream panel's own calculated Total Demand VA (Downstream Panel). `visited`
 * guards against a panel accidentally referencing itself through a chain of downstream feeds.
 */
export function resolveCircuitVA(circuit: PanelCircuit, allPanels: SavedPanel[], visited: Set<string>): number {
  if (circuit.isSpace) return 0;
  if (circuit.feedType === 'Downstream Panel') {
    const target = allPanels.find(p => p.id === circuit.downstreamPanelId);
    if (!target) return 0;
    return computePanelTotals(target, allPanels, visited).totalDemandVA;
  }
  return circuit.connectedVA || 0;
}

/**
 * Computes a panel's full schedule totals: connected/demand load and line current per phase,
 * plus total demand VA/A and max line current — recursing into any downstream panels a
 * circuit feeds, so a main switchgear panel's totals automatically reflect its EVCS panels.
 */
export function computePanelTotals(panel: SavedPanel, allPanels: SavedPanel[], visited: Set<string> = new Set()): PanelCalculationResult {
  if (visited.has(panel.id)) return ZERO_RESULT; // circular reference guard
  const nextVisited = new Set(visited);
  nextVisited.add(panel.id);

  const continuousFactor = panel.header.continuousFactor ?? 1.25;
  const voltageLN = panel.header.voltageLN ?? 120;
  const voltageLL = panel.header.voltageLL ?? 208;
  const isThreePhase = (panel.header.phaseConfig || '3PH 4W').startsWith('3PH');

  const sums: Record<PanelPhase, number> = { A: 0, B: 0, C: 0 };
  panel.circuits.forEach(c => {
    sums[c.phase] += resolveCircuitVA(c, allPanels, nextVisited);
  });

  const makePhase = (connectedVA: number): PanelPhaseTotals => {
    const demandVA = connectedVA * continuousFactor;
    const lineCurrentA = voltageLN > 0 ? demandVA / voltageLN : 0;
    return { connectedVA, demandVA, lineCurrentA };
  };

  const phaseA = makePhase(sums.A);
  const phaseB = makePhase(sums.B);
  const phaseC = makePhase(isThreePhase ? sums.C : 0);

  const totalDemandVA = phaseA.demandVA + phaseB.demandVA + phaseC.demandVA;
  const totalDemandA = voltageLL > 0
    ? (isThreePhase ? totalDemandVA / (voltageLL * 1.732) : totalDemandVA / voltageLL)
    : 0;
  const maxLineCurrentA = Math.max(phaseA.lineCurrentA, phaseB.lineCurrentA, phaseC.lineCurrentA);

  return { phaseA, phaseB, phaseC, totalDemandVA, totalDemandA, maxLineCurrentA };
}
