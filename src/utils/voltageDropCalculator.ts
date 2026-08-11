import { VoltageDropRowInputs, ConductorMaterial, CircuitType } from '../types/nec';

/**
 * Conductor resistance data (ohms per foot), keyed on the same size-string format used by
 * necTables.ts's copperAmpacityTable/aluminumAmpacityTable ("14 AWG" ... "750 KCMIL"). Sourced
 * from Voltage_drop_Calculator.xlsx's Wire Data sheet — see voltage-drop-calculator.md for the
 * original spreadsheet formulas/values this was transcribed from. `ac: null` means the source
 * sheet had no AC resistance value for that size/material combination.
 */
interface ResistanceEntry {
  dc: number;
  ac: number | null;
}

const copperResistance: Record<string, ResistanceEntry> = {
  '14 AWG': { dc: 0.00314, ac: 0.0031 },
  '12 AWG': { dc: 0.00198, ac: 0.002 },
  '10 AWG': { dc: 0.00124, ac: 0.0012 },
  '8 AWG': { dc: 0.000778, ac: 0.00078 },
  '6 AWG': { dc: 0.000491, ac: 0.00049 },
  '4 AWG': { dc: 0.000308, ac: 0.00031 },
  '3 AWG': { dc: 0.000245, ac: 0.00025 },
  '2 AWG': { dc: 0.000194, ac: 0.0002 },
  '1 AWG': { dc: 0.000154, ac: 0.00016 },
  '1/0 AWG': { dc: 0.000122, ac: 0.00013 },
  '2/0 AWG': { dc: 0.0000967, ac: 0.0001 },
  '3/0 AWG': { dc: 0.0000766, ac: 0.000082 },
  '4/0 AWG': { dc: 0.0000608, ac: 0.000067 },
  '250 KCMIL': { dc: 0.0000515, ac: 0.000057 },
  '300 KCMIL': { dc: 0.0000429, ac: 0.000049 },
  '350 KCMIL': { dc: 0.0000367, ac: 0.000043 },
  '400 KCMIL': { dc: 0.0000321, ac: 0.000038 },
  '500 KCMIL': { dc: 0.0000258, ac: 0.000032 },
  '600 KCMIL': { dc: 0.0000214, ac: 0.000028 },
  '750 KCMIL': { dc: 0.0000171, ac: 0.000024 }
};

const aluminumResistance: Record<string, ResistanceEntry> = {
  '14 AWG': { dc: 0.00517, ac: null },
  '12 AWG': { dc: 0.00325, ac: 0.0032 },
  '10 AWG': { dc: 0.00204, ac: 0.002 },
  '8 AWG': { dc: 0.00128, ac: 0.0013 },
  '6 AWG': { dc: 0.000808, ac: 0.00081 },
  '4 AWG': { dc: 0.000508, ac: 0.00051 },
  '3 AWG': { dc: 0.000403, ac: 0.00041 },
  '2 AWG': { dc: 0.000319, ac: 0.00032 },
  '1 AWG': { dc: 0.000253, ac: 0.00026 },
  '1/0 AWG': { dc: 0.000201, ac: 0.00021 },
  '2/0 AWG': { dc: 0.000159, ac: 0.00016 },
  '3/0 AWG': { dc: 0.000126, ac: 0.00013 },
  '4/0 AWG': { dc: 0.0001, ac: 0.00011 },
  '250 KCMIL': { dc: 0.0000847, ac: 0.00009 },
  '300 KCMIL': { dc: 0.0000707, ac: 0.000076 },
  '350 KCMIL': { dc: 0.0000605, ac: 0.000066 },
  '400 KCMIL': { dc: 0.0000529, ac: 0.000059 },
  '500 KCMIL': { dc: 0.0000424, ac: 0.000048 },
  '600 KCMIL': { dc: 0.0000353, ac: 0.000041 },
  '750 KCMIL': { dc: 0.0000282, ac: 0.000034 }
};

const TEMP_COEFFICIENT: Record<ConductorMaterial, number> = { Copper: 0.00323, Aluminum: 0.0033 };

export const DEFAULT_AMBIENT_TEMP_C = 38;
export const DEFAULT_VDROP_LIMIT_PERCENT = 2.5;

function getBaseResistanceOhmsPerFt(
  conductorSize: string,
  material: ConductorMaterial,
  mode: 'dc' | 'ac'
): number | undefined {
  const table = material === 'Aluminum' ? aluminumResistance : copperResistance;
  const entry = table[conductorSize];
  if (!entry) return undefined;
  const value = entry[mode];
  return value === null ? undefined : value;
}

/**
 * Temperature-adjusted resistance: BaseResistance x (1 + TempCoefficient x (AmbientTemp - 75)),
 * per Voltage_drop_Calculator.xlsx. Base resistance is tabulated at 75°C, so this scales it to
 * the actual ambient (default 38°C — cell P3 in the source sheet).
 */
function adjustedResistance(baseResistanceOhmsPerFt: number, material: ConductorMaterial, ambientTempC: number): number {
  return baseResistanceOhmsPerFt * (1 + TEMP_COEFFICIENT[material] * (ambientTempC - 75));
}

export interface VoltageDropCalculationOutputs {
  baseResistanceOhmsPerFt?: number;     // "Resistance at 75°C" — tabulated AC resistance, before ambient-temp adjustment
  resistanceAdjustedOhmsPerFt?: number; // "Resistance at 2%DB" — baseResistanceOhmsPerFt adjusted to ambientTempC
  voltsDrop?: number;
  percentVDrop?: number;
  withinLimit?: boolean;
  error?: string;
}

/**
 * Voltage drop, transcribed from Voltage_drop_Calculator.xlsx (see voltage-drop-calculator.md):
 *   DC:              %V.Drop = (2 x L x I x Radj) / V
 *   AC Single-Phase:  %V.Drop = (2 x L x I x Radj) / V
 *   AC 3-Phase:       %V.Drop = ((1.732 x L x I x Radj) / V) / #ParallelConductors
 * Only the 3-phase formula divides by parallel conductor count — that's a real asymmetry in the
 * source sheet (DC and single-phase both omit it), not an oversight, so it's preserved here.
 * Rows with Current < 1 produced a blank cell in the source sheet ("") — mirrored here by
 * returning an empty outputs object rather than a zero/garbage result.
 */
export function calculateVoltageDrop(
  inputs: VoltageDropRowInputs,
  limitPercent: number = DEFAULT_VDROP_LIMIT_PERCENT
): VoltageDropCalculationOutputs {
  const {
    current,
    voltage,
    circuitLengthFt,
    conductorSize,
    material = 'Copper',
    circuitType = 'AC 3-Phase',
    numParallelSets = 1,
    ambientTempC = DEFAULT_AMBIENT_TEMP_C
  } = inputs;

  if (current === undefined || current < 1) return {};
  if (!voltage) return { error: 'Voltage is required' };
  if (!circuitLengthFt) return { error: 'Circuit length is required' };
  if (!conductorSize) return { error: 'Conductor size is required' };

  const mode: 'dc' | 'ac' = circuitType === 'DC' ? 'dc' : 'ac';
  const baseResistance = getBaseResistanceOhmsPerFt(conductorSize, material, mode);
  if (baseResistance === undefined) {
    return { error: `No ${mode.toUpperCase()} resistance data for ${conductorSize} ${material}` };
  }

  const resistanceAdjustedOhmsPerFt = adjustedResistance(baseResistance, material, ambientTempC);
  const parallelSets = numParallelSets > 0 ? numParallelSets : 1;
  const phaseFactor = circuitType === 'AC 3-Phase' ? 1.732 : 2;

  // 2 x L x I x Radj (and 1.732 x ... for 3-phase) is already in volts — I(A) x R(ohm) = V, L(ft) cancels against ohms/ft.
  // Only AC 3-Phase divides by parallel conductor sets — DC and AC Single-Phase both omit it,
  // per the source spreadsheet (a real asymmetry, not something to "fix" into symmetry).
  const rawVoltsDrop = phaseFactor * circuitLengthFt * current * resistanceAdjustedOhmsPerFt;
  const voltsDrop = circuitType === 'AC 3-Phase' ? rawVoltsDrop / parallelSets : rawVoltsDrop;
  const percentVDrop = (voltsDrop / voltage) * 100;

  return {
    baseResistanceOhmsPerFt: baseResistance,
    resistanceAdjustedOhmsPerFt,
    voltsDrop,
    percentVDrop,
    withinLimit: percentVDrop <= limitPercent
  };
}
