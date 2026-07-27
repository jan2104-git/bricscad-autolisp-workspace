import { TableConfig } from "../types/template";

export const DEFAULT_TEMPLATE_TABLES: TableConfig[] = [
  {
    id: "table_d02",
    name: "Table D.02 - TEMPLATE BLOCK",
    sheetName: "G-01",
    x: 32.125,
    y: 23.625,
    scale: 1.0,
    fields: [
      { id: "sheet_size", label: "Sheet Size", type: "dropdown", options: ["ARCH D (24x36)", "ARCH E (36x48)", "ANSI B"], alignment: "center", defaultValue: "" },
      { id: "border_margin", label: "Border Margin", type: "number", unit: "in", alignment: "right", defaultValue: "" }
    ]
  },
  {
    id: "table_g01_1",
    name: "Table G-01.1 - SHEET CATALOG",
    sheetName: "G-01",
    x: 0.375,
    y: 21.125,
    scale: 1.0,
    fields: [
      { id: "catalog_header", label: "Catalog Title", type: "text", alignment: "left", defaultValue: "" },
      { id: "total_sheets", label: "Total Sheet Count", type: "number", unit: "sheets", alignment: "right", defaultValue: "" }
    ]
  },
  {
    id: "table_g01_5",
    name: "Table G-01.5 - LOCATION INFORMATION",
    sheetName: "G-01",
    x: 25.0625,
    y: 21.125,
    scale: 1.0,
    fields: [
      { id: "jurisdiction", label: "Permitting Authority", type: "text", alignment: "left", defaultValue: "" },
      { id: "utility_co", label: "Utility Provider", type: "dropdown", options: ["LADWP", "SCE", "PG&E", "SDG&E"], alignment: "left", defaultValue: "" },
      { id: "parcel_apn", label: "Parcel APN#", type: "text", alignment: "center", defaultValue: "" }
    ]
  },

  /* Sheet E-03 Single MText Field Configuration */
  {
    id: "table_e03_title",
    name: "Sheet Title (MText)",
    sheetName: "E-03",
    x: 0.625,
    y: 23.1875,
    scale: 1.0,
    fields: [
      { id: "e03_sheet_title", label: "Sheet Title", type: "text", alignment: "left", fontFamily: "Inter", fontSize: "16px", defaultValue: "" }
    ]
  },

  /* Pre-defined Sheet E-03.1 Load & Voltage Drop Calculation Tables */
  {
    id: "table_e03_1_load_calc",
    name: "Table E-03.1.1 - LOAD CALCULATIONS SCHEDULE",
    sheetName: "E-03.1",
    x: 0.625,
    y: 19.5,
    scale: 1.0,
    fields: [
      { id: "load_tag", label: "Load Tag / Description", type: "text", alignment: "left", defaultValue: "" },
      { id: "connected_kva", label: "Connected Load", type: "number", unit: "kVA", alignment: "right", defaultValue: "" },
      { id: "demand_factor", label: "Demand Factor", type: "number", unit: "%", alignment: "right", defaultValue: "" },
      { id: "demand_kva", label: "Calculated Demand Load", type: "number", unit: "kVA", alignment: "right", defaultValue: "" },
      { id: "system_voltage", label: "System Voltage / Phase", type: "dropdown", options: ["480V 3Ø", "208V 3Ø", "240V 1Ø", "120V 1Ø"], alignment: "center", defaultValue: "" },
      { id: "ocpd_rating", label: "OCPD / Breaker Rating", type: "number", unit: "A", alignment: "right", defaultValue: "" }
    ]
  },
  {
    id: "table_e03_1_vdrop_calc",
    name: "Table E-03.1.2 - VOLTAGE DROP CALCULATIONS SCHEDULE",
    sheetName: "E-03.1",
    x: 14.5,
    y: 19.5,
    scale: 1.0,
    fields: [
      { id: "vdrop_circuit_tag", label: "Circuit Tag / Description", type: "text", alignment: "left", defaultValue: "" },
      { id: "vdrop_feeder_len", label: "Circuit Length", type: "number", unit: "ft", alignment: "right", defaultValue: "" },
      { id: "vdrop_load_current", label: "Load Current", type: "number", unit: "A", alignment: "right", defaultValue: "" },
      { id: "vdrop_conductor", label: "Conductor Size & Material", type: "dropdown", options: ["3 AWG Cu", "1/0 AWG Cu", "4/0 AWG Cu", "350 KCMIL Al", "500 KCMIL Al"], alignment: "center", defaultValue: "" },
      { id: "vdrop_volts", label: "Voltage Drop", type: "number", unit: "V", alignment: "right", defaultValue: "" },
      { id: "vdrop_total_pct", label: "Voltage Drop Percentage", type: "number", unit: "%", alignment: "right", defaultValue: "" }
    ]
  }
];

