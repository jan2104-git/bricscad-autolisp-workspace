import { CalculationInputs, CalculationOutputs } from '../types/nec';
import {
  tempCorrectionTable,
  conduitFillTable,
  copperAmpacityTable,
  aluminumAmpacityTable,
  equipmentGroundTable
} from './necTables';

/**
 * Custom lookup for temperature correction factor (x)
 * Continuous range lookup supporting decimal values.
 */
export function lookupTemperatureFactor(temp: number): number {
  const row = tempCorrectionTable.find(r => {
    // If minTemp is -Infinity, we check temp <= maxTemp
    if (r.minTemp === -Infinity) {
      return temp <= r.maxTemp;
    }
    // If maxTemp is Infinity, we check temp > r.minTemp - 1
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
 * Generates an array of tag IDs based on the base tagId and parallel feeders (P)
 */
export function generateTags(tagId: string, parallelFeeders: number): string[] {
  const P = parallelFeeders;
  if (P <= 0 || P === 1) {
    return [tagId];
  }
  const tags: string[] = [];
  for (let i = 0; i < P; i++) {
    const letter = String.fromCharCode(65 + i);
    tags.push(`${tagId}${letter}`);
  }
  return tags;
}

/**
 * Perform calculation for a single tag ID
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
  
  // Find the smallest conductor that has a 75°C ampacity >= design current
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

  // Determine if initial is sufficient
  let wCheck = w >= currentToSize;
  let uCheck = u >= currentToSize;

  // If autoUpsize is enabled and the current conductor is insufficient,
  // we automatically go to the next larger size in the table until it is sufficient.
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

  // STEP 5: GOVERNING CONDITION
  let governing = '';
  if (u < w) {
    governing = 'ADJUSTED CONDUCTOR AMPACITY GOVERNS';
  } else {
    governing = 'TERMINAL RATING GOVERNS';
  }

  // STEP 6: VALIDATION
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

  // 1. HIGH TEMP
  let tempCode = '';
  if (codeYear === 2014 || codeYear === 2017) {
    tempCode = 'TABLE 310.15(B)(2)(a)';
  } else if (codeYear === 2020) {
    tempCode = 'TABLE 310.15(B)(1)';
  } else if (codeYear === 2023) {
    tempCode = 'TABLE 310.15(B)(1)(1)';
  }

  // 2. CONDUIT FILL
  let fillCode = '';
  if (codeYear === 2014 || codeYear === 2017) {
    fillCode = 'TABLE 310.15(B)(3)(a)';
  } else if (codeYear === 2020 || codeYear === 2023) {
    fillCode = 'TABLE 310.15(C)(1)';
  }

  // 3. CONDUCTOR AMPACITY
  let ampacityCode = '';
  if (codeYear === 2014 || codeYear === 2017) {
    ampacityCode = 'TABLE 310.15(B)(16)';
  } else if (codeYear === 2020 || codeYear === 2023) {
    ampacityCode = 'TABLE 310.16';
  }

  const parallelFeederHeader = P > 0 ? `NO. OF PARALLEL FEEDERS: ${P}\n` : '';
  const maxCurrentLine = P > 0 
    ? `MAX AC OUTPUT CURRENT = ${formattedA} / ${P} = ${formattedA_effective} A`
    : `MAX AC OUTPUT CURRENT = ${formattedA} A`;

  const wOp = w >= A_effective ? '≥' : '<';
  const uOp = u >= A_effective ? '≥' : '<';

  let check1 = '';
  let check2 = '';

  if (u < w) {
    check1 = `${formattedU} A ${uOp} ${formattedA_effective} A,\nSO THE ADJUSTED CONDUCTOR AMPACITY GOVERNS`;
    check2 = `ALSO, ${formattedW} A ${wOp} ${formattedA_effective} A,`;
  } else {
    check1 = `${formattedW} A ${wOp} ${formattedA_effective} A,\nSO THE TERMINAL RATING GOVERNS`;
    check2 = `ALSO, ${formattedU} A ${uOp} ${formattedA_effective} A,`;
  }

  const parallelMinNote = parallelMinEnforced 
    ? `\n* NEC 310.10(H)(1) MINIMUM PARALLEL SIZE (1/0 AWG) ENFORCED` 
    : '';

  const rawOutputText = `WIRE SIZING (TAG ${activeTagId}):

${parallelFeederHeader}${maxCurrentLine}

ADJUSTED CONDUCTOR AMPACITY =
(HIGH TEMP) [PER ${tempCode}]
× (CONDUIT FILL) [PER ${fillCode}]
× (CONDUCTOR AMPACITY) [PER ${ampacityCode}]
= ${x.toFixed(2)} × ${y.toFixed(2)} × ${v} A = ${formattedU} A

TERMINAL RATING,
[PER 110.14(C)] – ${z} , 75°C RATED = ${formattedW} A${parallelMinNote}

${check1}

${check2}
AND ${z} IS ${result}`;

  return {
    x,
    y,
    z,
    w,
    v,
    u,
    governing,
    result,
    rawOutputText
  };
}

/**
 * Main calculation algorithm implementing step-by-step logic strictly
 */
export function calculateConductorSizing(inputs: CalculationInputs): CalculationOutputs {
  const P = inputs.parallelFeeders !== undefined 
    ? inputs.parallelFeeders 
    : (inputs.parallelRuns !== undefined ? inputs.parallelRuns : 1);

  const tags = generateTags(inputs.tagId, P);

  if (tags.length <= 1) {
    return calculateConductorSizingSingle(inputs, tags[0]);
  }

  const outputsList = tags.map(tag => calculateConductorSizingSingle(inputs, tag));
  const combinedRawText = outputsList.map(o => o.rawOutputText).join('\n\n' + '='.repeat(40) + '\n\n');

  return {
    ...outputsList[0],
    rawOutputText: combinedRawText
  };
}
