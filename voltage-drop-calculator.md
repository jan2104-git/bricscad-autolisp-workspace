# Voltage Drop Calculator — Logic Reference

Extracted from `Voltage_drop_Calculator.xlsx`. Use this as the spec/reference while implementing the calculator in the web tool.

## Formulas

**DC section:**
```
%V.Drop = IF(Current < 1, "", (2 × Length × Current × ResistanceAdjusted) / Voltage)
```

**AC single-phase (split phase):**
```
%V.Drop = IF(Current < 1, "", ((2 × Length × Current × ResistanceAdjusted) / Voltage) / #ParallelConductors)
```

**AC 3-phase:**
```
%V.Drop = IF(Current < 1, "", ((1.732 × Length × Current × ResistanceAdjusted) / Voltage) / #ParallelConductors)
```

**Temperature-adjusted resistance (used in all three sections):**
```
ResistanceAdjusted = BaseResistance × (1 + TempCoefficient × (AmbientTemp − 75))
```
- `TempCoefficient`: `0.00323` for Cu, `0.0033` for Al
- `BaseResistance`: looked up from wire size + material (DC resistance for the DC section, AC resistance for AC sections)
- `AmbientTemp`: 38°C in the source sheet (cell P3) — currently a fixed value, consider making it a user input
- Power factor in the sheet: `0.85` — not used in the core %V.Drop formulas above, only in some of the impedance helper columns on the Wire Data sheet

## Notes from the source file

- Rows missing a `Length` value produced `#DIV/0!` in Excel. In JS this won't throw — divide-by-zero on `Voltage` yields `Infinity`, not an error — so add an explicit guard if `Voltage` can be 0 or `Length` is required.
- Max/Average V.Drop rows aggregate across each section (`MAX`, `AVERAGE` over the relevant row range), then a `TOTAL SYSTEM VDROP` sums the DC max + the 3-phase AC max.
- Limits referenced in the sheet: 2.5% general max, 2% max for Enphase/microinverters.

## JavaScript implementation

```javascript
// Wire resistance lookup tables (ohms per 1000 ft), from the Wire Data sheet
const wireDataCu = {
  "A AWG 14": { dc: 0.00314, ac: 0.0031 },
  "B AWG 12": { dc: 0.00198, ac: 0.002 },
  "C AWG 10": { dc: 0.00124, ac: 0.0012 },
  "D AWG 08": { dc: 0.000778, ac: 0.00078 },
  "E AWG 06": { dc: 0.000491, ac: 0.00049 },
  "F AWG 04": { dc: 0.000308, ac: 0.00031 },
  "G AWG 03": { dc: 0.000245, ac: 0.00025 },
  "H AWG 02": { dc: 0.000194, ac: 0.0002 },
  "I AWG 01": { dc: 0.000154, ac: 0.00016 },
  "J AWG 1/0": { dc: 0.000122, ac: 0.00013 },
  "K AWG 2/0": { dc: 0.0000967, ac: 0.0001 },
  "L AWG 3/0": { dc: 0.0000766, ac: 0.000082 },
  "M AWG 4/0": { dc: 0.0000608, ac: 0.000067 },
  "N 250 KCMIL": { dc: 0.0000515, ac: 0.000057 },
  "O 300 KCMIL": { dc: 0.0000429, ac: 0.000049 },
  "P 350 KCMIL": { dc: 0.0000367, ac: 0.000043 },
  "Q 400 KCMIL": { dc: 0.0000321, ac: 0.000038 },
  "R 500 KCMIL": { dc: 0.0000258, ac: 0.000032 },
  "S 600 KCMIL": { dc: 0.0000214, ac: 0.000028 },
  "U 750 KCMIL": { dc: 0.0000171, ac: 0.000024 }
};

const wireDataAl = {
  "A AWG 14": { dc: 0.00517, ac: null },
  "B AWG 12": { dc: 0.00325, ac: 0.0032 },
  "C AWG 10": { dc: 0.00204, ac: 0.002 },
  "D AWG 08": { dc: 0.00128, ac: 0.0013 },
  "E AWG 06": { dc: 0.000808, ac: 0.00081 },
  "F AWG 04": { dc: 0.000508, ac: 0.00051 },
  "G AWG 03": { dc: 0.000403, ac: 0.00041 },
  "H AWG 02": { dc: 0.000319, ac: 0.00032 },
  "I AWG 01": { dc: 0.000253, ac: 0.00026 },
  "J AWG 1/0": { dc: 0.000201, ac: 0.00021 },
  "K AWG 2/0": { dc: 0.000159, ac: 0.00016 },
  "L AWG 3/0": { dc: 0.000126, ac: 0.00013 },
  "M AWG 4/0": { dc: 0.0001, ac: 0.00011 },
  "N 250 KCMIL": { dc: 0.0000847, ac: 0.00009 },
  "O 300 KCMIL": { dc: 0.0000707, ac: 0.000076 },
  "P 350 KCMIL": { dc: 0.0000605, ac: 0.000066 },
  "Q 400 KCMIL": { dc: 0.0000529, ac: 0.000059 },
  "R 500 KCMIL": { dc: 0.0000424, ac: 0.000048 },
  "S 600 KCMIL": { dc: 0.0000353, ac: 0.000041 },
  "U 750 KCMIL": { dc: 0.0000282, ac: 0.000034 }
};

// Temperature coefficients
const tempCoeff = { Cu: 0.00323, Al: 0.0033 };

function getBaseResistance(wireSize, material, mode) {
  // mode: "dc" or "ac"
  const table = material === "Cu" ? wireDataCu : wireDataAl;
  const entry = table[wireSize];
  if (!entry) throw new Error(`Unknown wire size: ${wireSize}`);
  return entry[mode];
}

function adjustedResistance(baseResistance, material, ambientTemp) {
  return baseResistance * (1 + tempCoeff[material] * (ambientTemp - 75));
}

// DC voltage drop
function voltageDropDC(current, length, voltage, wireSize, material, ambientTemp) {
  if (current < 1) return "";
  const rBase = getBaseResistance(wireSize, material, "dc");
  const rAdj = adjustedResistance(rBase, material, ambientTemp);
  return (2 * length * current * rAdj) / voltage;
}

// AC split-phase (single phase) voltage drop
function voltageDropACSplitPhase(current, length, voltage, wireSize, material, ambientTemp, parallelConductors) {
  if (current < 1) return "";
  const rBase = getBaseResistance(wireSize, material, "ac");
  const rAdj = adjustedResistance(rBase, material, ambientTemp);
  return ((2 * length * current * rAdj) / voltage) / parallelConductors;
}

// AC 3-phase voltage drop
function voltageDropAC3Phase(current, length, voltage, wireSize, material, ambientTemp, parallelConductors) {
  if (current < 1) return "";
  const rBase = getBaseResistance(wireSize, material, "ac");
  const rAdj = adjustedResistance(rBase, material, ambientTemp);
  return ((1.732 * length * current * rAdj) / voltage) / parallelConductors;
}

// Example usage:
console.log(voltageDropDC(640, 10, 1000, "B AWG 12", "Cu", 38));
```

## Next steps / open questions

- Decide whether ambient temperature (38°C) and power factor (0.85) should be fixed constants or exposed as inputs in the tool's UI.
- Add a guard for `voltage === 0` or missing `length` to avoid `Infinity` results, mirroring the `#DIV/0!` behavior in the original sheet.
- Wire these functions into the tool's form inputs and results display.
