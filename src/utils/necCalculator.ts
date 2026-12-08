import { CalculationInputs, CalculationOutputs, SavedCalculation, SavedPanel, PanelCircuit, PanelHeaderInfo, PanelPhase, PanelPhaseConfig, CircuitFeedType, SavedVoltageDropRow, VoltageDropRowInputs, ConductorMaterial } from '../types/nec';
import { SldEquipmentNode } from '../types/sld';
import { computeEvChargerUnitRanges, padChargerNum, formatChargerRange, sldNodeLabel } from './sldTopology';
import { getNextStandardOcpdRating } from './ocpdCalculator';
import { calculateVoltageDrop, DEFAULT_AMBIENT_TEMP_C, DEFAULT_VDROP_LIMIT_PERCENT } from './voltageDropCalculator';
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
  // See CalculationInputs.derateNumConductors — the ">3 conductors" ampacity adjustment factor
  // reads off this count instead of the raw physical numConductors, when the caller supplied it.
  const conductorCountForDerating = inputs.derateNumConductors ?? numConductors;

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
  const y = lookupConduitFillFactor(conductorCountForDerating);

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

  // Manual conductor size override — e.g. upsizing beyond what ampacity alone requires to meet
  // a voltage drop limit. Recomputes w/v/u/wCheck/uCheck from the OVERRIDDEN size's own table
  // row (not just swapping the printed string) so "TERMINAL RATING" and the SUFFICIENT/NOT
  // SUFFICIENT check in the output text stay consistent with the size actually chosen.
  if (inputs.conductorSizeOverride) {
    const overrideRow = table.find(r => r.size === inputs.conductorSizeOverride);
    if (overrideRow) {
      matchedRow = overrideRow;
      z = overrideRow.size;
      w = overrideRow.amp75;
      v = overrideRow.amp90;
      u = Math.round((x * y * v) * 100) / 100;
      wCheck = w >= currentToSize;
      uCheck = u >= currentToSize;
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

  // "{\b1;...}" is NOT a real MTEXT control code — bold has no standalone toggle in MTEXT rich
  // text, only the full font descriptor (\fName|b#|i0|c0|p#;) does. BricsCAD can't parse a bare
  // \b1; and falls back to showing the raw "1;" as literal text right before the value (a real,
  // reported bug: "ALSO, 72A > 60A, AND 1;6 AWG IS SUFFICIENT" instead of bolding "6 AWG").
  if (u < w) {
    check1 = `${formattedU}A ${uOp} ${formattedA_effective}A, SO THE ADJUSTED CONDUCTOR AMPACITY GOVERNS THE CONDUCTOR SIZING`;
    check2Plain = `ALSO, ${formattedW}A ${wOp} ${formattedA_effective}A, AND ${z} IS ${result}`;
    check2MText = `ALSO, ${formattedW}A ${wOp} ${formattedA_effective}A, AND {\\fVerdana|b1|i0|c0|p34;${z}} IS ${result}`;
  } else {
    check1 = `${formattedW}A ${wOp} ${formattedA_effective}A, SO THE TERMINAL RATING GOVERNS THE CONDUCTOR SIZING`;
    check2Plain = `ALSO, ${formattedU}A ${uOp} ${formattedA_effective}A, AND ${z} IS ${result}`;
    check2MText = `ALSO, ${formattedU}A ${uOp} ${formattedA_effective}A, AND {\\fVerdana|b1|i0|c0|p34;${z}} IS ${result}`;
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

  // Installed by utility/others — same substitution Conduit Schedule's table already does for
  // this same flag (buildConduitTableGrid above): the printed block becomes the note instead of
  // a calculated breakdown, since this tool never actually sized this conductor. Every numeric
  // output above (z, w, u, groundSize, etc.) is still computed and returned as normal — Conduit
  // Schedule and Voltage Drop's own auto-fill still read them — only the printed TEXT changes.
  const installedByOthersNote = inputs.installedByOthersNote || DEFAULT_UTILITY_INSTALL_NOTE;
  const rawOutputText = inputs.installedByOthers
    ? `WIRE SIZING (TAG ${activeTagId}):\n${installedByOthersNote}`
    : `WIRE SIZING (TAG ${activeTagId}) (${materialAbbr}):
${feederLine}${maxCurrentLine}
ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER ${tempCode}] X (CONDUIT FILL)
[PER ${fillCode}] X (CONDUCTOR AMPACITY) [PER ${ampacityCode}] = ${x.toFixed(2)} X ${y.toFixed(2)} X ${v}A = ${formattedU}A
TERMINAL RATING, [PER CEC 110.14(C)] - ${z}, 75°C RATED = ${formattedW}A${parallelMinNote}
${check1}
${check2Plain}`;

  // %%d is AutoCAD/BricsCAD's standard degree-symbol control code — a literal ° character here
  // triggered "MText parsing issue" errors in BricsCAD's DDEDIT (a file-encoding mismatch between
  // how generate_sheets.lsp is written and how BricsCAD's AutoLISP reader decodes it), so every
  // degree symbol embedded in actual MTEXT/table content uses %%d instead of the Unicode glyph.
  const formattedMText = inputs.installedByOthers
    ? `{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG ${activeTagId}):\\l}\n${installedByOthersNote}`
    : `{\\fVerdana|b1|i0|c0|p34;\\LWIRE SIZING (TAG ${activeTagId}) (${materialAbbr}):\\l}
${feederLineMText}${maxCurrentLine}
ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER ${tempCode}] X (CONDUIT FILL)
[PER ${fillCode}] X (CONDUCTOR AMPACITY) [PER ${ampacityCode}] = ${x.toFixed(2)} X ${y.toFixed(2)} X ${v}A = ${formattedU}A
TERMINAL RATING, [PER CEC 110.14(C)] - {\\fVerdana|b1|i0|c0|p34;${z}}, 75%%dC RATED = ${formattedW}A${parallelMinNote}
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
    if (zIndex === -1) break;
    // Keep splitting across more parallel runs until BOTH the conductor size sits at or under
    // the 500 KCMIL practical cap AND the adjusted ampacity actually clears the per-conductor
    // current. Checking size alone (the old behavior) could stop at 500 KCMIL while heavy
    // combined temp/fill derating still left every size up to the table max (1000 KCMIL) short
    // of the per-conductor current — printing NOT SUFFICIENT instead of resolving it.
    if (zIndex <= capIndex && testSingle.result === 'SUFFICIENT') break;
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

  // A manually-picked feeder count (Wire Sizer's Edit toggle) is used exactly as entered — e.g.
  // to intentionally run a single 600 KCMIL conductor rather than split it — instead of being
  // auto-raised further to stay under the parallel-split threshold. (The auto path itself now
  // caps at 500 KCMIL — see PARALLEL_SIZE_CAP — but a manual override can still deliberately
  // exceed that, same as it always could.)
  const P = inputs.parallelFeedersManual ? requestedP : resolveAutoParallelFeeders(inputs, requestedP).P;
  const effectiveInputs: CalculationInputs = { ...inputs, parallelFeeders: P, parallelRuns: P };

  return calculateConductorSizingSingle(effectiveInputs, inputs.tagId);
}

// Shared "ELECTRICAL CALCULATIONS:" header — printed once above a block of tags, not per tag.
export function buildWireCalcHeaderPlain(): string {
  return `ELECTRICAL CALCULATIONS:\n\n`;
}
export function buildWireCalcHeaderMText(): string {
  return `{\\fVerdana|b1|i0|c0|p34;\\LELECTRICAL CALCULATIONS:\\l}\n\n`;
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
  // Same material Wire Sizing chose for this tag (inputs.material) — Conduit Schedule reads the
  // exact same saved calculation, so this can never drift from what Wire Sizing shows; it just
  // wasn't being printed here before.
  const materialAbbr = (inputs.material || 'Copper') === 'Copper' ? 'Cu' : 'Al';
  const neutralSize = inputs.neutralOption === 'Same as conductor'
    ? conductorSize
    : (inputs.neutralSizeCustom || conductorSize);
  const hasNeutral = inputs.neutralOption !== 'NONE';
  const neutral = hasNeutral ? `(1) ${neutralSize} ${insulationType} (${materialAbbr})` : 'NONE';

  // inputs.numConductors is the total current-carrying count (hots + neutral, when this tag has
  // one — see WireSizer.tsx's derivedNumConductors) used for ampacity derating and conduit fill.
  // The CONDUCTOR column here is phase/hot conductors only — the neutral already gets its own
  // column above — so it needs to be backed out here or a tag with a neutral double-counts it
  // (e.g. "(4) 3 AWG" conductor + "(1) 3 AWG" neutral for what's actually only 3 hots + 1 neutral).
  const hotConductorCount = hasNeutral ? inputs.numConductors - 1 : inputs.numConductors;
  const conductor = `(${hotConductorCount}) ${conductorSize} ${insulationType} (${materialAbbr})`;

  // inputs.groundSize is a live Conduit Schedule override (see the edit popup) on top of
  // outputs.groundSize, which was only ever computed once at save time and never recomputed —
  // same override-on-top-of-a-frozen-output pattern as conductorSizeOverride/z above.
  const groundSizeRaw = inputs.groundSize || outputs.groundSize;
  const hasGround = !!groundSizeRaw && groundSizeRaw !== 'NONE';
  const ground = hasGround ? `(1) ${groundSizeRaw} ${insulationType} (${materialAbbr})` : 'NONE';

  const conduitType = inputs.conduitType || 'PVC Sch 40';
  // hotConductorCount here too — computeConduitSize already adds the neutral's own area via the
  // neutralSize argument below, so passing the neutral-inclusive inputs.numConductors here (as
  // this did before) counted the neutral's cross-sectional area twice, silently recommending a
  // conduit trade size larger than the actual fill requires whenever a tag has a neutral.
  const autoConduitTradeSize = computeConduitSize(
    conduitType,
    conductorSize,
    hotConductorCount,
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

// Parses the trailing unit number(s) off a label built by combinedGroupLabel/equipmentNodeLabel
// (WireSizer.tsx) or the same range text syncVoltageDropRowsFromEquipment writes into a Voltage
// Drop row's own termination field (e.g. "EV CHARGER 01-04" -> [1,2,3,4], "SUB PANEL 01-04,
// 05-08" -> [1..8]) — lets Voltage Drop split one combined row (EV Charger or Sub Panel) into one
// row per physical unit without needing its own separate per-unit data model, reusing the same
// range text the label already carries. Returns [] for anything that isn't a recognizable range
// (a Panel/Transformer row, or a row with a fully custom name that never got a range appended) —
// callers treat that as "nothing to split". Name kept from its original EV-Charger-only use;
// buildVoltageDropDisplayRows below now reuses it for the Sub Panel prefix too.
function parseChargerUnitNumbers(label: string | undefined): number[] {
  if (!label) return [];
  const units: number[] = [];
  const rangeRe = /(\d{2,})(?:-(\d{2,}))?/g;
  let match: RegExpExecArray | null;
  while ((match = rangeRe.exec(label)) !== null) {
    const start = parseInt(match[1], 10);
    const end = match[2] ? parseInt(match[2], 10) : start;
    for (let i = start; i <= end; i++) units.push(i);
  }
  return units;
}

export interface VoltageDropDisplayRow {
  row: SavedVoltageDropRow; // underlying saved row — every split row still edits through this
  key: string; // stable across renders — row.id, or row.id plus the unit number when split
  displayTermination: string; // the combined range normally, or this row's own single unit label when split
  unit?: number; // this display row's own physical unit number — only set when split (see resolveVoltageDropDisplayInputs)
}

/**
 * Voltage Drop Schedule's actual row list — one row per saved circuit normally, or (when the
 * matching split flag is on) one row per physical unit a combined row represents, all sharing
 * that circuit's identical current/voltage/conductor sizing since it's the same branch circuit
 * design repeated. splitByCharger only ever splits a termination starting with "EV CHARGER";
 * splitBySubPanel only ever splits one starting with "SUB PANEL" — independent toggles, so either,
 * both, or neither can be on. A Panel/Transformer row, or one whose matching toggle is off, is
 * never split regardless of its own label happening to end in a number (e.g. "EV DISTRIBUTION
 * PANEL 01" is never mistaken for a charger range).
 */
export function buildVoltageDropDisplayRows(
  rows: SavedVoltageDropRow[],
  splitByCharger: boolean,
  splitBySubPanel: boolean = false
): VoltageDropDisplayRow[] {
  return rows.flatMap(row => {
    const termination = row.inputs.termination || '';
    const upper = termination.toUpperCase();
    const prefix = splitByCharger && upper.startsWith('EV CHARGER')
      ? 'EV CHARGER'
      : splitBySubPanel && upper.startsWith('SUB PANEL')
      ? 'SUB PANEL'
      : null;
    if (!prefix) {
      return [{ row, key: row.id, displayTermination: termination }];
    }
    const units = parseChargerUnitNumbers(termination);
    if (units.length <= 1) return [{ row, key: row.id, displayTermination: termination }];
    return units.map(u => ({ row, key: `${row.id}-${u}`, displayTermination: `${prefix} ${padChargerNum(u)}`, unit: u }));
  });
}

// A split display row (see buildVoltageDropDisplayRows) still shares its underlying row's whole
// circuit spec — current, voltage, conductor — except real installed length, which commonly
// differs per physical unit (see VoltageDropRowInputs.unitLengthOverridesFt): Charger 01 might sit
// right next to the panel while Charger 04 runs the full length of the site. Resolves THIS
// display row's effective inputs (its own overridden length substituted in, with %V.Drop and
// resistance recalculated to match) — the one place both the web table (VoltageDropSchedule.tsx)
// and the printed CAD table (buildVoltageDropTableRows in lispGenerator.ts) derive a split row's
// real numbers from, so the two can never drift apart. A non-split row (unit undefined) or a unit
// with no override yet just returns the shared inputs unchanged.
export function resolveVoltageDropDisplayInputs(display: VoltageDropDisplayRow): VoltageDropRowInputs {
  const inp = display.row.inputs;
  if (display.unit === undefined) return inp;
  const override = inp.unitLengthOverridesFt?.[display.unit];
  if (override === undefined) return inp;
  const merged: VoltageDropRowInputs = { ...inp, circuitLengthFt: override };
  const result = calculateVoltageDrop(merged);
  return {
    ...merged,
    baseResistanceOhmsPerFt: result.baseResistanceOhmsPerFt,
    resistanceAdjustedOhmsPerFt: result.resistanceAdjustedOhmsPerFt,
    percentVDrop: result.percentVDrop
  };
}

export interface VoltageDropPathSegment {
  key: string; // the display row this segment came from
  source: string;
  termination: string;
  lengthFt?: number;
  percentVDrop?: number;
}

export interface VoltageDropPathResult {
  leafKey: string;
  leafTermination: string;
  segments: VoltageDropPathSegment[]; // root -> leaf order
  totalLengthFt?: number;     // undefined if any segment in the chain is missing a length
  totalPercentVDrop?: number; // undefined if any segment in the chain is missing %V.Drop
  withinLimit?: boolean;      // undefined when totalPercentVDrop is undefined
}

/**
 * One entry per leaf (a termination nothing else is wired downstream of — normally an EV
 * Charger, but not hardcoded as such), each the FULL root-to-leaf path (e.g. Transformer ->
 * Panel -> Sub Panel -> EV Charger) with length/%V.Drop summed across every segment in that
 * chain — the real end-to-end drop a single row's own %V.Drop can't show, since a design can
 * pass every individual segment yet still exceed the limit once the whole run is added up.
 * Sorted worst (highest totalPercentVDrop) first.
 *
 * Built by matching each display row's `source` text to another row's own displayTermination
 * text (both trimmed/uppercased) — the exact Source/Termination text already shown in the
 * table, so this works for auto-synced AND hand-added rows alike without needing to touch the
 * SLD node graph (sldTopology.ts). Operating on buildVoltageDropDisplayRows' output (not the
 * raw saved rows) means this automatically respects whatever Split by Charger/Sub Panel state
 * produced those display rows — each split physical unit's own resolveVoltageDropDisplayInputs
 * length carries through as that unit's own distinct path.
 */
export function computeVoltageDropPaths(
  rows: SavedVoltageDropRow[],
  splitByCharger: boolean,
  splitBySubPanel: boolean,
  limitPercent: number = DEFAULT_VDROP_LIMIT_PERCENT
): VoltageDropPathResult[] {
  const displayRows = buildVoltageDropDisplayRows(rows, splitByCharger, splitBySubPanel)
    .filter(d => d.displayTermination.trim() !== '');

  const byTermination = new Map<string, VoltageDropDisplayRow>();
  displayRows.forEach(d => {
    const key = d.displayTermination.trim().toUpperCase();
    if (!byTermination.has(key)) byTermination.set(key, d);
  });

  const usedAsSource = new Set(
    displayRows
      .map(d => (resolveVoltageDropDisplayInputs(d).source || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const leaves = displayRows.filter(d => !usedAsSource.has(d.displayTermination.trim().toUpperCase()));

  const results: VoltageDropPathResult[] = leaves.map(leaf => {
    const segments: VoltageDropPathSegment[] = [];
    const visited = new Set<string>();
    let current: VoltageDropDisplayRow | undefined = leaf;
    while (current && !visited.has(current.key)) {
      visited.add(current.key);
      const di = resolveVoltageDropDisplayInputs(current);
      segments.unshift({
        key: current.key,
        source: di.source,
        termination: current.displayTermination,
        lengthFt: di.circuitLengthFt,
        percentVDrop: di.percentVDrop
      });
      const parentKey = (di.source || '').trim().toUpperCase();
      current = parentKey ? byTermination.get(parentKey) : undefined;
    }
    const totalLengthFt = segments.every(s => s.lengthFt !== undefined)
      ? segments.reduce((a, s) => a + s.lengthFt!, 0)
      : undefined;
    const totalPercentVDrop = segments.every(s => s.percentVDrop !== undefined)
      ? segments.reduce((a, s) => a + s.percentVDrop!, 0)
      : undefined;
    return {
      leafKey: leaf.key,
      leafTermination: leaf.displayTermination,
      segments,
      totalLengthFt,
      totalPercentVDrop,
      withinLimit: totalPercentVDrop !== undefined ? totalPercentVDrop <= limitPercent : undefined
    };
  });

  return results.sort((a, b) => (b.totalPercentVDrop ?? -Infinity) - (a.totalPercentVDrop ?? -Infinity));
}

/**
 * Builds the flat 6-column grid consumed by the AutoLISP CONDUIT TABLE macro, kept in
 * sync with what the Conduit Schedule tab displays.
 */
export function buildConduitTableGrid(calculations: SavedCalculation[]): string[][] {
  // Sized to the actual tag count, not padded to a fixed row count — the CAD table's drawn row
  // count follows this array's length directly (see lispGenerator.ts's effectiveNumRows), so a
  // fixed-size grid used to leave dash-filled "empty" rows on the sheet for every unused slot
  // whenever there were fewer than 6 tags.
  return sortByTagId(calculations).map(calc => {
    const row = buildConduitScheduleRow(calc);
    // '' (not '-') marks Neutral/Ground as merged into the Conductor cell's note — matching the
    // web Conduit Schedule tab's colSpan={3} for this same row — since '-' elsewhere in this grid
    // means "genuinely blank", a distinct value is needed so table renderers can tell the two
    // apart and only span the merged case.
    // Note text prints wrapped in parens ("(CONDUCTORS AND CONDUIT...)") to read as a standalone
    // remark spanning the merged cell — the editable textarea (ConduitSchedule.tsx) keeps the raw
    // unwrapped text so the user isn't stuck typing/deleting parens while editing it.
    return row.installedByOthers
      ? [row.tagId, String(row.parallelRuns), row.conduitSize || '-', `(${row.note})`, '', '']
      : [row.tagId, String(row.parallelRuns), row.conduitSize || '-', row.conductor, row.neutral, row.ground];
  });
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
  totalConnectedVA: number; // sum of Connected Load (VA) across every phase — NOT demand-factored
  totalDemandVA: number;
  totalDemandA: number;
  maxLineCurrentA: number;
}

const ZERO_PHASE: PanelPhaseTotals = { connectedVA: 0, demandVA: 0, lineCurrentA: 0 };
const ZERO_RESULT: PanelCalculationResult = {
  phaseA: ZERO_PHASE, phaseB: ZERO_PHASE, phaseC: ZERO_PHASE, totalConnectedVA: 0,
  totalDemandVA: 0, totalDemandA: 0, maxLineCurrentA: 0
};

/**
 * Resolves one circuit's connected VA — either the manually entered value (Direct Load), or
 * live from a downstream panel's own calculated Total CONNECTED VA (Downstream Panel), never its
 * Total Demand VA. Feeding the sub panel's already-demand-factored total up as this circuit's
 * "connected" load would let the upstream panel's own continuousFactor (see computePanelTotals'
 * makePhase) multiply it a second time — compounding the NEC 125% continuous-load factor at
 * every panel in a feed chain instead of applying it once, at whichever panel actually sizes the
 * feeder/OCPD. `visited` guards against a panel accidentally referencing itself through a chain
 * of downstream feeds.
 */
export function resolveCircuitVA(circuit: PanelCircuit, allPanels: SavedPanel[], visited: Set<string>): number {
  if (circuit.isSpace) return 0;
  if (circuit.feedType === 'Downstream Panel') {
    const target = allPanels.find(p => p.id === circuit.downstreamPanelId);
    if (!target) return 0;
    return computePanelTotals(target, allPanels, visited).totalConnectedVA;
  }
  return circuit.connectedVA || 0;
}

/**
 * VA one specific phase leg of a circuit's breaker carries. A Direct Load circuit has no real
 * per-phase data of its own, so it still splits its total evenly across however many poles it
 * spans (unchanged). A Downstream Panel circuit instead reports the sub panel's own real
 * phase-A/B/C CONNECTED VA for that exact letter — a feeder preserves phase identity all the way
 * down, so whatever sits on the sub panel's phase A shows up as phase A load on the panel feeding
 * it, not an even share of the sub panel's total (which would smear out a genuinely unbalanced
 * sub panel into three identical numbers here). Used by both buildPanelScheduleGrid (the per-row
 * display) and computePanelTotals (the phase sums), so the two can never disagree.
 */
export function resolveCircuitPhaseVA(circuit: PanelCircuit, phase: PanelPhase, allPanels: SavedPanel[], visited: Set<string>): number {
  if (circuit.isSpace) return 0;
  if (circuit.feedType === 'Downstream Panel') {
    const target = allPanels.find(p => p.id === circuit.downstreamPanelId);
    if (!target) return 0;
    const totals = computePanelTotals(target, allPanels, visited);
    return (phase === 'A' ? totals.phaseA : phase === 'B' ? totals.phaseB : totals.phaseC).connectedVA;
  }
  const poles = Math.max(1, parseCircuitNumbers(circuit.circuitNumbers).length);
  return (circuit.connectedVA || 0) / poles;
}

// Standard alternating panelboard bus pattern — physical slot pairs (odd left / even right on
// the same row) share one bus phase, and the pattern repeats down the rows. This is what makes
// a 2-pole breaker naturally land on two different phases (it spans two rows) and is the basis
// for reading a panel's phase balance straight off the schedule.
const PHASE_PATTERNS: Record<PanelPhaseConfig, PanelPhase[]> = {
  '1PH 2W': ['A'],
  '1PH 3W': ['A', 'B'],
  '3PH 3W': ['A', 'B', 'C'],
  '3PH 4W': ['A', 'B', 'C'],
};

/** Parses free-text circuit numbers like "1, 3" into [1, 3], ignoring anything non-numeric. */
export function parseCircuitNumbers(circuitNumbers: string): number[] {
  return (circuitNumbers || '')
    .split(',')
    .map(s => parseInt(s.trim(), 10))
    .filter(n => !isNaN(n));
}

/** Physical row (1-indexed) a circuit slot number occupies — slots 1&2 are row 1, 3&4 row 2, etc. */
export function slotRow(circuitNumber: number): number {
  return Math.ceil(circuitNumber / 2);
}

/** Which bus phase a single slot number lands on, per the panel's phase configuration. */
export function getSlotPhase(circuitNumber: number, phaseConfig: PanelPhaseConfig): PanelPhase {
  const pattern = PHASE_PATTERNS[phaseConfig] || PHASE_PATTERNS['3PH 4W'];
  return pattern[(slotRow(circuitNumber) - 1) % pattern.length];
}

/**
 * Every phase a circuit's breaker touches, derived from its circuitNumbers — a 2-pole breaker
 * spanning "1, 3" touches phase A (slot 1) and phase B (slot 3). Falls back to phase A alone
 * when circuitNumbers doesn't parse (e.g. a brand-new circuit with no number entered yet).
 */
export function getCircuitPhases(circuit: PanelCircuit, phaseConfig: PanelPhaseConfig): PanelPhase[] {
  const nums = parseCircuitNumbers(circuit.circuitNumbers);
  if (nums.length === 0) return ['A'];
  return nums.map(n => getSlotPhase(n, phaseConfig));
}

/** Pole count derived from how many slot numbers the circuit occupies (1 for a single number). */
export function getCircuitPoles(circuit: PanelCircuit): number {
  return Math.max(1, parseCircuitNumbers(circuit.circuitNumbers).length);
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
  const phaseConfig = panel.header.phaseConfig || '3PH 4W';
  const isThreePhase = phaseConfig.startsWith('3PH');

  const sums: Record<PanelPhase, number> = { A: 0, B: 0, C: 0 };
  panel.circuits.forEach(c => {
    const phases = getCircuitPhases(c, phaseConfig);
    phases.forEach(p => { sums[p] += resolveCircuitPhaseVA(c, p, allPanels, nextVisited); });
  });

  const makePhase = (connectedVA: number): PanelPhaseTotals => {
    const demandVA = connectedVA * continuousFactor;
    const lineCurrentA = voltageLN > 0 ? demandVA / voltageLN : 0;
    return { connectedVA, demandVA, lineCurrentA };
  };

  const phaseA = makePhase(sums.A);
  const phaseB = makePhase(sums.B);
  const phaseC = makePhase(isThreePhase ? sums.C : 0);

  // Connected Load (VA) total is the plain sum across phases — no continuousFactor applied
  // (that's what turns it into Demand Load below).
  const totalConnectedVA = phaseA.connectedVA + phaseB.connectedVA + phaseC.connectedVA;
  const totalDemandVA = phaseA.demandVA + phaseB.demandVA + phaseC.demandVA;
  const totalDemandA = voltageLL > 0
    ? (isThreePhase ? totalDemandVA / (voltageLL * 1.732) : totalDemandVA / voltageLL)
    : 0;
  const maxLineCurrentA = Math.max(phaseA.lineCurrentA, phaseB.lineCurrentA, phaseC.lineCurrentA);

  return { phaseA, phaseB, phaseC, totalConnectedVA, totalDemandVA, totalDemandA, maxLineCurrentA };
}

/** One physical panel bus slot (e.g. circuit 3), as rendered in the mirrored schedule. */
export interface PanelScheduleSlot {
  slotNum: number;
  circuit: PanelCircuit;
  phase: PanelPhase;
  legVA: number;              // this slot's phase leg VA — see resolveCircuitPhaseVA
  isFirstRowOfSide: boolean;  // top row of this circuit's span on this side — where a merged cell starts
  sideSpan: number;           // how many rows this circuit's cell should merge/span on this side
}

export interface PanelScheduleRow {
  row: number;
  left: PanelScheduleSlot | null;
  right: PanelScheduleSlot | null;
}

/**
 * Panel schedule title banner, e.g. "(N) 225A EVD PANEL - 208Y/120V - 3PH - 4W", or
 * "(N) 225A EVD PANEL WITH 100A MAIN BREAKER - 208Y/120V - 3PH - 4W" when the panel's own main/
 * feeder breaker (mainBreakerAmps) is smaller than its bus rating (ratingAmps) — the two are the
 * same value on a straightforward Main Breaker panel, but diverge on a sub panel fed by an
 * upstream OCPD sized below the bus it feeds. Shared by the web preview and the CAD/PDF export so
 * the drawn title can never drift from what's shown on screen.
 */
export function buildPanelBannerText(header: PanelHeaderInfo): string {
  const phaseConfig = header.phaseConfig || '3PH 4W';
  const breakerNote = header.mainBreakerAmps !== undefined && header.mainBreakerAmps !== header.ratingAmps
    ? ` WITH ${header.mainBreakerAmps}A MAIN BREAKER`
    : '';
  return `${header.isNew ? '(N)' : '(E)'} ${header.ratingAmps ?? '-'}A ${header.panelName}${breakerNote} - ${header.voltageLL ?? '-'}Y/${header.voltageLN ?? '-'}V - ${phaseConfig.replace(' ', ' - ')}`;
}

/**
 * Builds the mirrored double-column panel schedule grid (odd slots left, even slots right, one
 * row per physical bus position) — the single source of truth for both the web Load Schedule
 * table and the CAD/PDF export, so the two can never drift apart on phase/VA math.
 */
export function buildPanelScheduleGrid(panel: SavedPanel, allPanels: SavedPanel[]): PanelScheduleRow[] {
  const phaseConfig = panel.header.phaseConfig || '3PH 4W';
  const resolvedVisited = new Set([panel.id]);

  const maxRow = panel.circuits.reduce((max, c) => {
    const rows = parseCircuitNumbers(c.circuitNumbers).map(slotRow);
    return rows.length > 0 ? Math.max(max, ...rows) : max;
  }, 0);

  const findSlot = (row: number, side: 'left' | 'right'): PanelScheduleSlot | null => {
    const slotNum = side === 'left' ? row * 2 - 1 : row * 2;
    const circuit = panel.circuits.find(c => parseCircuitNumbers(c.circuitNumbers).includes(slotNum));
    if (!circuit) return null;
    const sideNums = parseCircuitNumbers(circuit.circuitNumbers)
      .filter(n => (side === 'left' ? n % 2 === 1 : n % 2 === 0))
      .sort((a, b) => a - b);
    const slotPhase = getSlotPhase(slotNum, phaseConfig);
    const legVA = circuit.isSpace ? 0 : resolveCircuitPhaseVA(circuit, slotPhase, allPanels, resolvedVisited);
    return {
      slotNum,
      circuit,
      phase: slotPhase,
      legVA,
      isFirstRowOfSide: sideNums[0] === slotNum,
      sideSpan: sideNums.length
    };
  };

  return Array.from({ length: maxRow }, (_, i) => {
    const row = i + 1;
    return { row, left: findSlot(row, 'left'), right: findSlot(row, 'right') };
  });
}

/**
 * Next free circuitNumbers string for a breaker of the given pole count — tries the LEFT side
 * (odd slots) of the first run of `poles` consecutive free rows; if that run's left side is
 * taken, tries the RIGHT side (even slots) of that same run before moving to the next row. This
 * is what makes circuits alternate left/right as they're added instead of stacking down the left
 * column while the right stays empty — the left-only version of this used to leave a whole side
 * of the schedule unused. Shared by the manual "Add Circuit" button and
 * syncPanelCircuitsFromEquipment below, so an auto-added circuit lands in a slot exactly the same
 * way a hand-added one would.
 */
export function findFreeCircuitSlot(circuits: PanelCircuit[], poles: number): string {
  const usedSlots = new Set(circuits.flatMap(c => parseCircuitNumbers(c.circuitNumbers)));
  let startRow = 1;
  while (true) {
    const leftSlots = Array.from({ length: poles }, (_, i) => (startRow + i) * 2 - 1);
    if (leftSlots.every(s => !usedSlots.has(s))) return leftSlots.join(',');
    const rightSlots = Array.from({ length: poles }, (_, i) => (startRow + i) * 2);
    if (rightSlots.every(s => !usedSlots.has(s))) return rightSlots.join(',');
    startRow++;
  }
}

/**
 * Same free-slot search as findFreeCircuitSlot — kept as a separate named export (phaseConfig/
 * phaseVA params still accepted so every existing call site keeps working unchanged) but no
 * longer does its own multi-row lookahead-and-score search. That search used to look several rows
 * ahead and pick whichever run scored best for phase balance, which for a 2-pole breaker always
 * meant skipping the other (still free) half of the CURRENT row — a slot's phase is determined
 * purely by its row (see getSlotPhase; left and right of the same row are always the SAME phase
 * pair), so there was never a real phase trade-off being made by jumping rows, only a slot getting
 * permanently orphaned: once its same-row partner slot gets taken by whatever the search jumped to
 * instead, nothing can ever pair with it again, so it sits empty forever and the schedule needs an
 * extra trailing row it doesn't actually need. Real panel schedules are wired by filling bus
 * positions in physical order and rely on the pattern's own natural A→B→C row rotation for
 * balance — which this already delivers for free (row1 touches phases [A,B], row2 [B,C], row3
 * [C,A], row4 [A,B]…) — so there's no balance benefit worth trading a stranded, unusable slot for.
 */
export function findBalancedCircuitSlot(
  circuits: PanelCircuit[],
  poles: number,
  _phaseConfig: PanelPhaseConfig,
  _phaseVA: Record<PanelPhase, number>
): string {
  return findFreeCircuitSlot(circuits, poles);
}

// ─────────────────────────────────────────────────────────────────────────────
// Load Schedule <-> Equipment Details sync
// ─────────────────────────────────────────────────────────────────────────────

const CHARGER_CONTINUOUS_FACTOR = 1.25;
const CHARGER_PHASE_FACTOR = 1.732;

interface DesiredCircuit {
  sourceKey: string;
  poles: number;
  name: string;
  ocpdRatingAmps?: number;
  connectedVA?: number;
  chargerCurrentAmps?: number;
  feedType: CircuitFeedType;
  downstreamPanelId?: string;
}

/**
 * Reconciles a Load Schedule's circuits against whatever's actually wired directly to its linked
 * Panel/Sub Panel node in Equipment Details — one circuit per physical EV Charger unit (the same
 * global "01, 02…" numbering used everywhere else — see computeEvChargerUnitRanges), one
 * Downstream Panel circuit per directly-connected Sub Panel (linked to whichever OTHER sheet's
 * Load Schedule has that Sub Panel as ITS linkedEquipmentNodeId, if one exists yet).
 *
 * Only ever touches circuits it created itself (sourceNodeId set) — a plain hand-added circuit
 * (general lighting, etc.) is never added, edited, or removed by this. Each auto circuit's
 * name/ocpdRatingAmps/load has its own xAuto flag (PanelCircuit) — sync only overwrites a field
 * while its flag is still true, so editing that field by hand (see PanelLoadSchedule.tsx's patch
 * helpers) permanently stops that one field from being overwritten, without affecting the others.
 */
export function syncPanelCircuitsFromEquipment(
  circuits: PanelCircuit[],
  linkedNode: SldEquipmentNode,
  allE03Nodes: SldEquipmentNode[],
  allPanels: SavedPanel[],
  voltageLL: number,
  voltageLN: number,
  phaseConfig: PanelPhaseConfig = '3PH 4W'
): PanelCircuit[] {
  const directChildren = allE03Nodes.filter(n => n.connectedToId === linkedNode.id);
  const unitRanges = computeEvChargerUnitRanges(allE03Nodes);
  const desired: DesiredCircuit[] = [];

  directChildren.filter(n => n.kind === 'evCharger').forEach(cn => {
    const count = cn.chargerCount ?? 1;
    const range = unitRanges.get(cn.id);
    const poles = (cn.chargerPoles ?? 2) >= 3 ? 3 : 2;
    // Connected Load = current x line-to-line voltage — stored here as the circuit's TOTAL VA;
    // buildPanelScheduleGrid divides it by pole count for the per-row display, so this is
    // deliberately NOT pre-divided. (A 1-pole breaker would use line-to-neutral instead, but an
    // EV Charger node's chargerPoles is always 2 or 3, never 1, so that branch never applies
    // here — voltageLN is accepted for that general rule but unused on this particular path.)
    // The sqrt(3) phase factor only applies to a genuine 3-pole (3-phase) breaker — a 2-pole
    // circuit's VA is a plain I x V, no sqrt(3).
    const circuitVoltage = voltageLL;
    const circuitPhaseFactor = poles === 3 ? CHARGER_PHASE_FACTOR : 1.0;
    for (let i = 0; i < count; i++) {
      const unitNum = range ? range.start + i : i + 1;
      const mode = cn.chargerInputMode || 'Current';
      let current: number | undefined;
      let va: number | undefined;
      if (mode === 'Power') {
        va = cn.connectedVA;
        current = va !== undefined && circuitVoltage > 0 ? va / (circuitVoltage * circuitPhaseFactor) : undefined;
      } else {
        current = cn.chargerCurrentAmps;
        va = current !== undefined ? current * circuitVoltage * circuitPhaseFactor : undefined;
      }
      const ocpdRatingAmps = current !== undefined && current > 0
        ? getNextStandardOcpdRating(current * CHARGER_CONTINUOUS_FACTOR)
        : undefined;
      desired.push({
        sourceKey: `${cn.id}__${i}`,
        poles,
        name: `EV-CHARGER ${padChargerNum(unitNum)}`,
        ocpdRatingAmps,
        // connectedVA is the circuit's actual load VA regardless of which mode drove the
        // calculation — resolveCircuitVA (the schedule grid's only source of a circuit's VA)
        // reads connectedVA alone, it never derives from chargerCurrentAmps. Leaving this
        // undefined for Current-mode circuits (the common case) is what made every Connected
        // Load cell/total show 0 despite Poles/OCPD Rating computing correctly from the same
        // current.
        connectedVA: va,
        chargerCurrentAmps: mode === 'Current' ? current : undefined,
        feedType: 'Direct Load'
      });
    }
  });

  directChildren.filter(n => n.kind === 'subPanel').forEach(sp => {
    const target = allPanels.find(p => p.linkedEquipmentNodeId === sp.id);
    // A 3-phase sub panel (208Y/120, 480Y/277) needs a 3-pole feeder breaker to switch all three
    // phases; only a genuinely single-phase 120/240 sub panel is 2-pole. Was hardcoded to 2 for
    // every sub panel regardless of voltage — see LOAD_SCHEDULE_VOLTAGE_MAP below for the same
    // voltage->phase convention used elsewhere in this file.
    const subPanelPoles = LOAD_SCHEDULE_VOLTAGE_MAP[sp.systemVoltage || '208Y/120'].phase.startsWith('3PH') ? 3 : 2;
    desired.push({
      sourceKey: sp.id,
      poles: subPanelPoles,
      name: sp.name || 'SUB PANEL',
      ocpdRatingAmps: sp.breakerRatingAmps,
      feedType: 'Downstream Panel',
      downstreamPanelId: target?.id
    });
  });

  const desiredKeys = new Set(desired.map(d => d.sourceKey));
  // Drop auto circuits whose source no longer feeds this equipment (charger/sub panel removed
  // or reconnected elsewhere) — a manual circuit (no sourceNodeId) is never dropped.
  const kept = circuits.filter(c => !c.sourceNodeId || desiredKeys.has(c.sourceNodeId));
  const existingSourceKeys = new Set(circuits.filter(c => c.sourceNodeId).map(c => c.sourceNodeId!));

  // A plain sequential loop (not .map()) so a pole-count fix below can see every sibling
  // circuit's ALREADY-reconciled slot for this same pass, not just the pre-sync `kept` snapshot.
  const updated: PanelCircuit[] = [...kept];
  kept.forEach((c, i) => {
    if (!c.sourceNodeId) return;
    const d = desired.find(x => x.sourceKey === c.sourceNodeId);
    if (!d) return;
    const patch: Partial<PanelCircuit> = {};
    if (c.nameAuto !== false && c.name !== d.name) { patch.name = d.name; patch.nameAuto = true; }
    if (c.ocpdAuto !== false && c.ocpdRatingAmps !== d.ocpdRatingAmps) { patch.ocpdRatingAmps = d.ocpdRatingAmps; patch.ocpdAuto = true; }
    if (c.loadAuto !== false) {
      if (d.feedType === 'Downstream Panel') {
        if (c.downstreamPanelId !== d.downstreamPanelId) { patch.downstreamPanelId = d.downstreamPanelId; patch.loadAuto = true; }
      } else if (c.connectedVA !== d.connectedVA || c.chargerCurrentAmps !== d.chargerCurrentAmps) {
        patch.connectedVA = d.connectedVA;
        patch.chargerCurrentAmps = d.chargerCurrentAmps;
        patch.loadAuto = true;
      }
      // Pole count (derived from circuitNumbers — see getCircuitPoles) was never reconciled here
      // at all, only set once at circuit creation — so a charger's chargerPoles changing later
      // (e.g. 2-pole -> 3-pole, or two chargers merging into one multi-unit node) left an
      // already-existing circuit stuck on its original, now-wrong pole count forever, with no
      // slot re-derivation to catch up. Re-slots onto a fresh set of bus positions of the correct
      // size — same free-slot search a brand-new circuit uses — with THIS circuit's own current
      // slots excluded from the "already occupied" set first so it isn't blocked by itself.
      if (getCircuitPoles(c) !== d.poles) {
        const others = updated.filter((_, j) => j !== i);
        patch.circuitNumbers = findFreeCircuitSlot(others, d.poles);
        patch.loadAuto = true;
      }
    }
    if (Object.keys(patch).length > 0) updated[i] = { ...c, ...patch };
  });

  // Running per-phase connected VA, used to keep A/B/C nearly balanced as new circuits are placed
  // below — seeded from what's already on the bus (existing + just-kept circuits), then updated
  // after each new circuit so a batch of many new circuits (e.g. 15 identical EV Charger units)
  // spreads across phases instead of all landing on whichever phase happened to be least loaded
  // when the batch started. Downstream Panel circuits estimate their VA off the target panel's own
  // totals, the same load resolveCircuitVA would report once placed.
  const phaseVA: Record<PanelPhase, number> = { A: 0, B: 0, C: 0 };
  updated.forEach(c => {
    const phases = getCircuitPhases(c, phaseConfig);
    phases.forEach(p => { phaseVA[p] += resolveCircuitPhaseVA(c, p, allPanels, new Set()); });
  });
  const resolveDesiredVA = (d: DesiredCircuit): number => {
    if (d.feedType === 'Downstream Panel') {
      const target = allPanels.find(p => p.id === d.downstreamPanelId);
      return target ? computePanelTotals(target, allPanels, new Set()).totalConnectedVA : 0;
    }
    return d.connectedVA || 0;
  };

  desired.filter(d => !existingSourceKeys.has(d.sourceKey)).forEach(d => {
    const circuitNumbers = findBalancedCircuitSlot(updated, d.poles, phaseConfig, phaseVA);
    updated.push({
      id: `ckt-${d.sourceKey}`,
      circuitNumbers,
      name: d.name,
      feedType: d.feedType,
      downstreamPanelId: d.downstreamPanelId,
      ocpdRatingAmps: d.ocpdRatingAmps,
      chargerCurrentAmps: d.chargerCurrentAmps,
      connectedVA: d.connectedVA,
      sourceNodeId: d.sourceKey,
      nameAuto: true,
      ocpdAuto: true,
      loadAuto: true
    });
    const placedPhases = parseCircuitNumbers(circuitNumbers).map(n => getSlotPhase(n, phaseConfig));
    const perLeg = resolveDesiredVA(d) / placedPhases.length;
    placedPhases.forEach(p => { phaseVA[p] += perLeg; });
  });

  return updated;
}

/**
 * Re-assigns every circuit's slot position to balance phase A/B/C connected VA as evenly as
 * possible — the "Balance Phases" button's logic. Unlike findBalancedCircuitSlot (which only
 * decides where the NEXT new circuit lands), this re-arranges the WHOLE existing set, so a panel
 * that's grown lopsided over many manual adds/edits can be re-leveled in one click. Heaviest
 * circuits are placed first (descending VA) — greedy bin-packing balances better when big loads go
 * first, otherwise a late heavy circuit can land on an already-loaded phase with nowhere lighter
 * left to go. Space circuits (blank filler slots, 0 VA) naturally sink to the end of that same
 * sort. Only circuitNumbers changes on each circuit — pole count, name, OCPD, load, and every
 * other field are preserved exactly, and the RETURNED array keeps the original circuit order
 * (display is driven by slot position via buildPanelScheduleGrid, not array order) so this can't
 * reorder anything a user sees outside the physical schedule grid.
 */
export function rebalancePanelCircuits(panel: SavedPanel, allPanels: SavedPanel[]): PanelCircuit[] {
  const phaseConfig = panel.header.phaseConfig || '3PH 4W';
  const visited = new Set([panel.id]);
  const byVA = panel.circuits
    .map(c => ({ circuit: c, poles: getCircuitPoles(c), va: c.isSpace ? 0 : resolveCircuitVA(c, allPanels, visited) }))
    .sort((a, b) => b.va - a.va);

  const phaseVA: Record<PanelPhase, number> = { A: 0, B: 0, C: 0 };
  const placed: PanelCircuit[] = [];
  const newNumbers = new Map<string, string>();
  byVA.forEach(({ circuit, poles, va }) => {
    const circuitNumbers = poles >= 3
      ? findFreeCircuitSlot(placed, poles)
      : findBalancedCircuitSlot(placed, poles, phaseConfig, phaseVA);
    placed.push({ ...circuit, circuitNumbers });
    newNumbers.set(circuit.id, circuitNumbers);
    const phases = parseCircuitNumbers(circuitNumbers).map(n => getSlotPhase(n, phaseConfig));
    const perLeg = va / phases.length;
    phases.forEach(p => { phaseVA[p] += perLeg; });
  });

  return panel.circuits.map(c => ({ ...c, circuitNumbers: newNumbers.get(c.id) || c.circuitNumbers }));
}

// Voltage LL/LN + Phase/Wire derived from a linked node's systemVoltage — 208Y/120 and 480Y/277
// are both 3-phase WYE systems (the "Y" denotes wye/3-phase, 4-wire with neutral), so both map to
// 3PH 4W; only 120/240 (split-phase) is genuinely single-phase, mapping to 1PH 3W.
// Shared between PanelLoadSchedule.tsx (per-sheet sync while that sheet is open) and
// syncLoadSchedulePanels below (the global pass, so every sheet's data stays correct even for a
// sheet the user hasn't opened yet).
export const LOAD_SCHEDULE_VOLTAGE_MAP: Record<string, { LL: number; LN: number; phase: PanelPhaseConfig }> = {
  '120/240': { LL: 240, LN: 120, phase: '1PH 3W' },
  '208Y/120': { LL: 208, LN: 120, phase: '3PH 4W' },
  '480Y/277': { LL: 480, LN: 277, phase: '3PH 4W' },
};

/**
 * FLA = kVA*1000/V (single-phase) or kVA*1000/(V*sqrt(3)) (three-phase), at whichever side of a
 * transformer voltageKey (a LOAD_SCHEDULE_VOLTAGE_MAP key, e.g. "208Y/120") describes — kVA
 * itself doesn't change across an ideal transformer's windings, only voltage/current do, so this
 * same formula gives either the secondary FLA (voltageKey = the transformer's own secondary) or
 * the primary-side current a Panel feeding that transformer needs to carry (voltageKey = the
 * Panel's own systemVoltage instead). This is the exact formula behind the standard NEC "Full
 * Load Current" reference tables (single- and three-phase transformer), so it reproduces every
 * tabulated value exactly while also working for any non-tabulated kVA.
 */
export function kvaToAmpsAtVoltage(kva: number | undefined, voltageKey: string | undefined): number | undefined {
  if (!kva || kva <= 0 || !voltageKey || !(voltageKey in LOAD_SCHEDULE_VOLTAGE_MAP)) return undefined;
  const { LL, phase } = LOAD_SCHEDULE_VOLTAGE_MAP[voltageKey];
  const va = kva * 1000;
  const amps = phase === '3PH 4W' ? va / (LL * Math.sqrt(3)) : va / LL;
  return Math.round(amps * 10) / 10;
}

/**
 * Transformer secondary full-load current — see kvaToAmpsAtVoltage for the formula. paramValue
 * is the Transformer node's block-property string, e.g. "1Ø 208Y/120V SECONDARY" — only the
 * embedded voltage key ("208Y/120") is actually parsed.
 */
export function transformerFullLoadAmps(kva: number | undefined, paramValue: string | undefined): number | undefined {
  if (!paramValue) return undefined;
  const key = Object.keys(LOAD_SCHEDULE_VOLTAGE_MAP).find(k => paramValue.includes(k));
  return kvaToAmpsAtVoltage(kva, key);
}

/** Standard commercial dry-type transformer kVA ratings, ascending. */
export const STANDARD_TRANSFORMER_KVA_RATINGS = [
  15, 30, 45, 75, 112.5, 150, 225, 300, 500, 750, 1000, 1500, 2000, 2500, 3000, 3750, 5000
];

/** Finds the next standard transformer kVA rating >= minKva. */
export function getNextStandardTransformerKva(minKva: number): number {
  const rating = STANDARD_TRANSFORMER_KVA_RATINGS.find(r => r >= minKva);
  return rating ?? STANDARD_TRANSFORMER_KVA_RATINGS[STANDARD_TRANSFORMER_KVA_RATINGS.length - 1];
}

/**
 * Reconciles every panel in ONE sheet's loadSchedulePanels against Equipment Details in one
 * pass — same per-field "still auto" rules as syncPanelCircuitsFromEquipment/PanelHeaderInfo.
 * Returns the (possibly unchanged) panels array and whether anything actually changed, so a
 * caller only needs to persist when `changed` is true.
 */
export function syncLoadSchedulePanels(
  panels: SavedPanel[],
  linkablePanelNodes: SldEquipmentNode[],
  e03Nodes: SldEquipmentNode[],
  allPanels: SavedPanel[]
): { panels: SavedPanel[]; changed: boolean } {
  let anyChanged = false;
  const updatedPanels = panels.map(p => {
    const ln = linkablePanelNodes.find(n => n.id === p.linkedEquipmentNodeId);
    if (!ln) return p;

    const voltageInfo = LOAD_SCHEDULE_VOLTAGE_MAP[ln.systemVoltage || '208Y/120'];
    // A 3-pole (Level 3/DC Fast) charger wired directly to this panel needs a real phase C to
    // spread its 3rd leg across — on a 1-phase config (only 120/240 split-phase now maps to
    // '1PH 3W'; 208Y/120 and 480Y/277 are already 3-phase WYE, only phases A/B) that leg has
    // nowhere to go and silently wraps back onto phase A instead, double-counting it and leaving
    // the breaker's Poles column showing 3 while its load never actually splits across 3 phases.
    // Any directly-connected 3-pole child bumps the auto phase config up to 3-phase so the
    // schedule can actually represent it — still skipped once the user manually picks Phase/Wire
    // by hand (phaseConfigAuto === false).
    const hasThreePoleChild = e03Nodes.some(n =>
      n.kind === 'evCharger' && n.connectedToId === ln.id && (n.chargerPoles ?? 2) >= 3
    );
    const effectivePhase = hasThreePoleChild && !voltageInfo.phase.startsWith('3PH') ? '3PH 4W' : voltageInfo.phase;
    const h = p.header;
    // The panel's REAL phase config to balance new circuits against — effectivePhase once this
    // header field itself is still auto-derived, but the user's own hand-picked h.phaseConfig once
    // they've overridden it (phaseConfigAuto === false), same as every other *Auto header field.
    const balancePhaseConfig: PanelPhaseConfig = h.phaseConfigAuto === false && h.phaseConfig ? h.phaseConfig : effectivePhase;
    const syncedCircuits = syncPanelCircuitsFromEquipment(p.circuits, ln, e03Nodes, allPanels, p.header.voltageLL || 208, p.header.voltageLN || 120, balancePhaseConfig);

    const headerPatch: Partial<PanelHeaderInfo> = {};
    if (h.panelNameAuto !== false && ln.name && h.panelName !== ln.name) {
      headerPatch.panelName = ln.name;
      headerPatch.panelNameAuto = true;
    }
    if (h.isNewAuto !== false) {
      const desiredIsNew = ln.status === 'New';
      if (!!h.isNew !== desiredIsNew) { headerPatch.isNew = desiredIsNew; headerPatch.isNewAuto = true; }
    }
    if (h.ratingAmpsAuto !== false && ln.panelRatingAmps !== undefined && h.ratingAmps !== ln.panelRatingAmps) {
      headerPatch.ratingAmps = ln.panelRatingAmps;
      headerPatch.ratingAmpsAuto = true;
    }
    if (h.mainBreakerAmpsAuto !== false && ln.breakerRatingAmps !== undefined && h.mainBreakerAmps !== ln.breakerRatingAmps) {
      headerPatch.mainBreakerAmps = ln.breakerRatingAmps;
      headerPatch.mainBreakerAmpsAuto = true;
    }
    if (h.voltageAuto !== false && (h.voltageLL !== voltageInfo.LL || h.voltageLN !== voltageInfo.LN)) {
      headerPatch.voltageLL = voltageInfo.LL;
      headerPatch.voltageLN = voltageInfo.LN;
      headerPatch.voltageAuto = true;
    }
    if (h.phaseConfigAuto !== false && h.phaseConfig !== effectivePhase) {
      headerPatch.phaseConfig = effectivePhase;
      headerPatch.phaseConfigAuto = true;
    }

    const circuitsChanged = JSON.stringify(syncedCircuits) !== JSON.stringify(p.circuits);
    const headerChanged = Object.keys(headerPatch).length > 0;
    if (!circuitsChanged && !headerChanged) return p;
    anyChanged = true;
    return {
      ...p,
      circuits: circuitsChanged ? syncedCircuits : p.circuits,
      header: headerChanged ? { ...p.header, ...headerPatch } : p.header
    };
  });
  return { panels: updatedPanels, changed: anyChanged };
}

// Smallest standard conductor size (per Table 310.16, 75°C column — same tables the Wire Sizer
// itself reads from) whose ampacity covers the given current, with no temperature/conduit-fill
// derating — Voltage Drop rows don't collect the extra inputs (ambient temp, conductor count in
// same conduit) that real derating needs, so this is a reasonable auto-pick, not the authoritative
// Wire Sizing calc for the tag.
function autoVoltageDropWireSize(current: number | undefined, material: ConductorMaterial): string | undefined {
  if (current === undefined) return undefined;
  const table = material === 'Aluminum' ? aluminumAmpacityTable : copperAmpacityTable;
  return (table.find(row => row.amp75 >= current) || table[table.length - 1])?.size;
}

// NEC 625.41 continuous-load factor already baked into a node's breakerRatingAmps (see
// suggestedBreakerAmps in EquipmentTagList.tsx) — divided back out below so Voltage Drop sizes
// off the actual load current, not the inflated/rounded breaker rating.
const VOLTAGE_DROP_CONTINUOUS_FACTOR = 1.25;

interface VoltageDropDesiredEntry {
  key: string;                  // stable identity stored as the row's sourceNodeId
  parentId: string;
  members: SldEquipmentNode[];  // 1 member for a regular node; several for a merged EV Charger group
}

/**
 * Whether a Voltage Drop row's Termination text corresponds to a given Wire Sizing tag's
 * equipmentName. Wire Sizing groups tags by shared rating (combinedGroupLabel in WireSizer.tsx can
 * merge several EV Charger runs fed from DIFFERENT parent panels into one comma-joined name, e.g.
 * "EV Charger 01-15, EV Charger 16-30"), while Voltage Drop groups rows by parent/physical run (see
 * syncVoltageDropRowsFromEquipment below) — so a single charger run's Termination can legitimately
 * be just one member of a combined Wire Sizing tag's name rather than matching it whole. Checked
 * both ways (exact match, or Termination as one comma-separated member of equipmentName) so the
 * link — and the conductor-size sync that depends on it — survives that grouping mismatch instead
 * of silently breaking whenever a Wire Sizing tag spans more than one Voltage Drop row.
 */
export function wireCalcMatchesTermination(equipmentName: string | undefined, termination: string): boolean {
  const upperTermination = termination.trim().toUpperCase();
  const upperName = (equipmentName || '').trim().toUpperCase();
  if (!upperTermination || !upperName) return false;
  if (upperName === upperTermination) return true;
  return upperName.split(',').map(s => s.trim()).includes(upperTermination);
}

/**
 * Auto-generates one Voltage Drop Schedule row per NEW-status equipment connection (Source = the
 * parent, Termination = the equipment itself) — existing equipment already has its conductors in
 * place, so it's excluded entirely. EV Chargers are the one exception to "one row per node": every
 * New-status charger sharing the SAME immediate parent collapses into a single grouped row (e.g. a
 * sub panel feeding 4 chargers reads as one "EV CHARGER 01-04" run, not four separate rows) — that
 * grouping is by parent alone, not by rating like the Wire Sizer's own equipment picker, since two
 * chargers only share one real conductor run if they're actually fed from the same equipment.
 * Source/Termination/Current/Voltage/Wire Size/Tag ID/Conduit Type all stay synced to Equipment
 * Details (and, for Conduit Type, to whatever the matching Wire Sizing tag already used) the same
 * "auto until the user edits" way the Load Schedule does; Circuit Length has no equipment source
 * and is always left for the user to fill in by hand. allRows spans every sheet (like
 * getAllLoadSchedulePanels) so a row auto-created on one sheet is never duplicated if the user
 * later opens the Voltage Drop tab on a different sheet.
 */
export function syncVoltageDropRowsFromEquipment(
  rows: SavedVoltageDropRow[],
  e03Nodes: SldEquipmentNode[],
  allRows: SavedVoltageDropRow[],
  allCalculations: SavedCalculation[] = []
): { rows: SavedVoltageDropRow[]; changed: boolean } {
  const nodeIds = new Set(e03Nodes.map(n => n.id));
  // A Utility Meter is a pass-through, not a real circuit boundary (see computeAutoWireTags in
  // sldTopology.ts, which folds a meter into its downstream equipment's own tag group rather than
  // starting a fresh one) — it has no breakerRatingAmps to derive a current from, so it's excluded
  // here the same way it's already excluded from Load Schedule circuit generation.
  const qualifying = e03Nodes.filter(n => n.status === 'New' && n.kind !== 'utilityMeter' && n.connectedToId && nodeIds.has(n.connectedToId));

  const chargerGroupsByParent = new Map<string, SldEquipmentNode[]>();
  const desired: VoltageDropDesiredEntry[] = [];
  qualifying.forEach(n => {
    if (n.kind === 'evCharger') {
      const list = chargerGroupsByParent.get(n.connectedToId!) || [];
      list.push(n);
      chargerGroupsByParent.set(n.connectedToId!, list);
    } else {
      desired.push({ key: n.id, parentId: n.connectedToId!, members: [n] });
    }
  });
  chargerGroupsByParent.forEach((members, parentId) => {
    desired.push({ key: `evgroup:${parentId}`, parentId, members });
  });
  const desiredByKey = new Map(desired.map(d => [d.key, d]));

  let anyChanged = false;
  // Drop auto rows whose connection no longer qualifies (node/group removed, reconnected, or
  // flipped back to Existing) — a manual row (no sourceNodeId) is never touched. A stale row from
  // before EV Chargers were grouped (sourceNodeId = a lone charger's own id) falls out here too,
  // since only the merged "evgroup:" key is ever desired now — its replacement is created fresh
  // below.
  const kept = rows.filter(r => !r.inputs.sourceNodeId || desiredByKey.has(r.inputs.sourceNodeId));
  if (kept.length !== rows.length) anyChanged = true;
  // Every sheet's existing auto rows (this sheet's kept ones + every other sheet's) — a
  // node/group already covered anywhere never gets a second row created for it here.
  const existingKeys = new Set([
    ...kept.filter(r => r.inputs.sourceNodeId).map(r => r.inputs.sourceNodeId!),
    ...allRows.filter(r => r.inputs.sourceNodeId).map(r => r.inputs.sourceNodeId!)
  ]);

  // Global running charger-unit numbering across every EV Charger node project-wide, in array
  // order — same source as the Load Schedule's own "EV-CHARGER 01" circuit names (necCalculator's
  // syncPanelCircuitsFromEquipment), so the numbering always matches what the Load Schedule shows
  // for the same physical chargers.
  const chargerRanges = computeEvChargerUnitRanges(e03Nodes);

  const resolveDesired = (entry: VoltageDropDesiredEntry) => {
    const parent = e03Nodes.find(p => p.id === entry.parentId)!;
    const isChargerGroup = entry.members[0].kind === 'evCharger';

    let current: number | undefined;
    let termination: string;
    let tagId: string | undefined;
    // An EV Charger node has no systemVoltage field of its own (Equipment Details hides that
    // control for chargers) — its real circuit voltage is whatever system voltage the panel
    // feeding it runs at.
    const voltageSource = isChargerGroup ? parent.systemVoltage : entry.members[0].systemVoltage;
    const voltageInfo = LOAD_SCHEDULE_VOLTAGE_MAP[voltageSource || '208Y/120'];

    if (isChargerGroup) {
      // A SINGLE charger's own rated current, not the group's combined total — this row documents
      // the (identical, repeated) branch circuit spec shared by every charger in the range, the
      // same way the Load Schedule lists one circuit per physical charger at its own rating rather
      // than one combined feeder. A charger entered in Power (kVA) mode — common for a DC fast/
      // Level 3 charger — has no chargerCurrentAmps of its own; derive it from connectedVA (the
      // per-charger VA in that mode, see SldEquipmentNode) the same way calculateOcpd's single-
      // charger branch does — VA / (V x phase factor) — but WITHOUT OCPD's 1.25 continuous-load
      // multiplier, since Voltage Drop needs the actual load current the conductor carries, not
      // OCPD's inflated sizing current.
      const currentModeMember = entry.members.find(m => m.chargerCurrentAmps !== undefined);
      if (currentModeMember) {
        current = currentModeMember.chargerCurrentAmps;
      } else {
        const powerModeMember = entry.members.find(m => m.connectedVA !== undefined);
        if (powerModeMember?.connectedVA) {
          const phaseFactor = voltageInfo.phase === '3PH 4W' ? Math.sqrt(3) : 1;
          current = powerModeMember.connectedVA / (voltageInfo.LL * phaseFactor);
        }
      }

      const merged: { start: number; end: number }[] = [];
      entry.members
        .map(m => chargerRanges.get(m.id))
        .filter((r): r is { start: number; end: number } => !!r)
        .sort((a, b) => a.start - b.start)
        .forEach(r => {
          const last = merged[merged.length - 1];
          if (last && r.start === last.end + 1) last.end = r.end;
          else merged.push({ ...r });
        });
      termination = merged.length > 0
        ? `EV CHARGER ${merged.map(formatChargerRange).join(', ')}`
        : sldNodeLabel(entry.members[0]).toUpperCase();
      tagId = entry.members.map(m => m.tagName?.trim()).find(t => !!t) || undefined;
    } else {
      const n = entry.members[0];
      // breakerRatingAmps is the OCPD/breaker size — already inflated by the 1.25 continuous-load
      // factor (and rounded up to a standard size) per NEC 625.41. Voltage drop uses the actual
      // load current the conductor carries, not the breaker's trip rating, so back that factor out.
      current = n.breakerRatingAmps !== undefined ? n.breakerRatingAmps / VOLTAGE_DROP_CONTINUOUS_FACTOR : undefined;
      termination = sldNodeLabel(n).toUpperCase();
      // Reuse the termination equipment's OWN Tag ID (the same one Wire Sizing/OCPD/Conduit
      // already show for it) instead of an independently-numbered Voltage Drop-only tag.
      tagId = n.tagName?.trim() || undefined;
    }

    // Best-effort match to this same equipment's own Wire Sizing tag, by label text (Wire Sizing
    // has no stored node id to match on directly) — takes whichever Conduit Type that tag's own
    // Conduit Size column was computed from, so Voltage Drop's conduit assumption can't silently
    // drift from what Wire Sizing already decided for the exact same run. Falls back to PVC Sch 40
    // when no matching tag exists yet (nothing sized there to borrow from). Conductor size and
    // parallel-feeder count are borrowed the same way, in preference to autoVoltageDropWireSize's
    // single-conductor guess — the real Wire Sizing calc already resolves both together (splitting
    // into parallel runs once a single conductor would need to exceed the practical 500 kcmil cap;
    // see resolveAutoParallelFeeders), which a size-only lookup can't reproduce. Without this, a
    // heavy feeder (e.g. 960A) that no single conductor in the table can carry — even at the
    // largest size — silently fell back to that largest size at 1 set instead of the correct
    // multi-set run, and printed no voltage-drop result at all since nothing that undersized has a
    // resistance entry either.
    const matchingWireCalcs = allCalculations.filter(c => wireCalcMatchesTermination(c.inputs.equipmentName, termination));
    const latestWireCalc = matchingWireCalcs[matchingWireCalcs.length - 1];
    const conduitType = latestWireCalc?.inputs.conduitType;
    const wireCalcConductorSize = latestWireCalc?.outputs.z;
    const wireCalcParallelFeeders = latestWireCalc?.outputs.effectiveParallelFeeders;
    return { source: sldNodeLabel(parent).toUpperCase(), termination, voltage: voltageInfo.LL, current, tagId, conduitType, wireCalcConductorSize, wireCalcParallelFeeders };
  };

  const withCalc = (inputs: VoltageDropRowInputs): VoltageDropRowInputs => {
    const result = calculateVoltageDrop(inputs);
    return {
      ...inputs,
      baseResistanceOhmsPerFt: result.baseResistanceOhmsPerFt,
      resistanceAdjustedOhmsPerFt: result.resistanceAdjustedOhmsPerFt,
      percentVDrop: result.percentVDrop
    };
  };

  const updated: SavedVoltageDropRow[] = kept.map(r => {
    if (!r.inputs.sourceNodeId) return r;
    const entry = desiredByKey.get(r.inputs.sourceNodeId);
    if (!entry) return r;
    const d = resolveDesired(entry);
    const material = r.inputs.material || 'Copper';
    const desiredConductorSize = d.wireCalcConductorSize ?? autoVoltageDropWireSize(d.current, material);
    const desiredParallelSets = d.wireCalcParallelFeeders ?? 1;

    const patch: Partial<VoltageDropRowInputs> = {};
    if (r.inputs.linkAuto !== false) {
      if (r.inputs.source !== d.source) patch.source = d.source;
      if (r.inputs.termination !== d.termination) patch.termination = d.termination;
    }
    if (r.inputs.voltageAuto !== false && r.inputs.voltage !== d.voltage) patch.voltage = d.voltage;
    if (r.inputs.currentAuto !== false && r.inputs.current !== d.current) patch.current = d.current;
    if (r.inputs.conductorSizeAuto !== false && r.inputs.conductorSize !== desiredConductorSize) patch.conductorSize = desiredConductorSize;
    if (r.inputs.conductorSizeAuto !== false && r.inputs.numParallelSets !== desiredParallelSets) patch.numParallelSets = desiredParallelSets;
    if (r.inputs.tagIdAuto !== false && d.tagId !== undefined && r.inputs.tagId !== d.tagId) patch.tagId = d.tagId;
    if (r.inputs.conduitTypeAuto !== false && d.conduitType !== undefined && r.inputs.conduitType !== d.conduitType) patch.conduitType = d.conduitType;
    if (Object.keys(patch).length === 0) return r;
    anyChanged = true;
    return { ...r, inputs: withCalc({ ...r.inputs, ...patch }) };
  });

  const newTagIds = updated.map(r => r.inputs.tagId);
  desired.filter(entry => !existingKeys.has(entry.key)).forEach(entry => {
    const d = resolveDesired(entry);
    const material: ConductorMaterial = 'Copper';
    const tagId = d.tagId || getNextTagId(newTagIds);
    newTagIds.push(tagId);
    const inputs = withCalc({
      tagId,
      source: d.source,
      termination: d.termination,
      conduitType: d.conduitType || 'PVC Sch 40',
      circuitType: 'AC 3-Phase',
      numParallelSets: d.wireCalcParallelFeeders ?? 1,
      material,
      ambientTempC: DEFAULT_AMBIENT_TEMP_C,
      voltage: d.voltage,
      current: d.current,
      conductorSize: d.wireCalcConductorSize ?? autoVoltageDropWireSize(d.current, material),
      sourceNodeId: entry.key,
      linkAuto: true,
      voltageAuto: true,
      currentAuto: true,
      conductorSizeAuto: true,
      tagIdAuto: true,
      conduitTypeAuto: true
    });
    updated.push({ id: `vd-${entry.key}`, inputs, createdAt: new Date().toISOString() });
    anyChanged = true;
  });

  return { rows: updated, changed: anyChanged };
}
