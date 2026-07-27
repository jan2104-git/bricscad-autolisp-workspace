export type FieldType = "text" | "number" | "dropdown" | "textarea";
export type AlignmentType = "left" | "center" | "right";

export interface CustomFieldConfig {
  id: string;
  label: string;
  type: FieldType;
  options?: string[]; // For dropdown type
  unit?: string;     // E.g. "mm", "kW", "A", "V", "ft"
  fontFamily?: string; // E.g. "Inter", "Monospace", "Arial"
  fontSize?: string;   // E.g. "12px", "14px"
  alignment: AlignmentType;
  defaultValue?: string;
}

export interface TableConfig {
  id: string;
  name: string;      // E.g. "Table D.01 - TITLE BLOCK" or "Table G-01.1 - SHEET CATALOG"
  sheetName: string; // Sheet it belongs to, e.g. "G-01", "E-01", "D.01", "D.02", "ALL"
  x: number;         // CAD coordinate X
  y: number;         // CAD coordinate Y
  scale: number;     // Block scale
  fields: CustomFieldConfig[];
}

export interface CustomTemplateConfig {
  tables: TableConfig[];
  userValues: Record<string, string>; // Maps fieldId -> user entered value
}

export type ElectricalCategory = "service" | "panels" | "loads" | "conduit";

export interface ElectricalInputsConfig {
  // Service & Utility
  serviceVoltage: string;       // e.g. "120/240V 1-Phase", "120/208V 3-Phase", "277/480V 3-Phase"
  serviceAmps: string;          // e.g. "200A", "400A", "800A", "1200A"
  utilityProvider: string;      // e.g. "LADWP", "SCE", "PG&E", "SDG&E"
  transformerRatingKva: string; // e.g. "25 kVA", "50 kVA", "75 kVA"
  meterType: string;            // e.g. "240V Meter Socket", "208V Meter", "CT Cabinet"
  
  // Panels & Feeders
  mainPanelRating: string;      // e.g. "200A", "225A", "400A"
  busRating: string;            // e.g. "225A", "400A"
  mainBreakerType: string;      // e.g. "Main Breaker (MCB)", "Main Lug Only (MLO)"
  feederConductorSize: string;  // e.g. "3/0 AWG Cu", "250 kcmil Al", "4/0 AWG Cu"
  feederLengthFt: string;       // e.g. "125"
  feederVoltageDropPct: string; // e.g. "1.42"
  
  // Loads & OCPD
  evChargerType: string;        // e.g. "Level 2 (32A)", "Level 2 (40A)", "DC Fast Charger"
  evChargerQty: string;         // e.g. "2"
  pvCapacityKw: string;         // e.g. "15.4"
  batteryStorageKwh: string;    // e.g. "13.5"
  ocpdRatingAmps: string;       // e.g. "40A", "50A", "60A", "100A"
  continuousLoadRule: string;   // e.g. "125% Continuous Load (NEC 210.20)"
  
  // Conduit & Grounding Schedule
  conduitType: string;          // e.g. "PVC SCH 40", "PVC SCH 80", "EMT", "RMC"
  conduitTradeSize: string;     // e.g. "1\"", "1-1/4\"", "1-1/2\"", "2\""
  egcSize: string;              // e.g. "8 AWG Cu", "6 AWG Cu", "4 AWG Cu"
  groundingElectrodeSize: string; // e.g. "4 AWG Cu", "2 AWG Cu"
}

