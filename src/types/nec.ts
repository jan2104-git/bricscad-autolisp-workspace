export type ConductorMaterial = 'Copper' | 'Aluminum';
export type CodeYear = 2014 | 2017 | 2020 | 2023;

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
  groundSize?: string;
  conduitSize?: string;
  autoUpsize?: boolean; // Automatically select larger conductor if insufficient
  codeYear?: CodeYear; // Selected NEC Code edition
  isIncomplete?: boolean;
  from?: string; // Route origin
  to?: string;   // Route destination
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
  rawOutputText: string;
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
