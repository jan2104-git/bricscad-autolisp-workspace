# Calculation Logic Reference — BricsCAD AutoLISP Workspace

This covers every engineering calculation the web app performs before it writes the results into `generate_sheets.lsp` (and the PDF). The AutoLISP output does no math of its own: it only prints values that were already computed in TypeScript.

---

## 1. Global constants

| Constant | Value | Used in |
|---|---|---|
| Continuous-load factor (NEC 625.41) | **1.25** | OCPD, panel demand, charger breaker, voltage-drop back-out |
| 3-phase factor | **1.732** (most places); `Math.sqrt(3)` in `kvaToAmpsAtVoltage` and VD charger current | OCPD, VA, panel amps, VD |
| Voltage-drop limit | **2.5 %** | Voltage drop pass/fail |
| Parallel-run size cap | **500 KCMIL** | Auto parallel feeders |
| Max auto parallel feeders | **10** | Auto parallel feeders |
| Min parallel conductor size (NEC 310.10(H)(1)) | **1/0 AWG** | Wire sizing when P > 1 |

### System voltage map (`LOAD_SCHEDULE_VOLTAGE_MAP`)

| System | V(L-L) | V(L-N) | Phase config |
|---|---|---|---|
| 120/240 | 240 | 120 | 1PH 3W |
| 208Y/120 | 208 | 120 | 3PH 4W |
| 480Y/277 | 480 | 277 | 3PH 4W |

`OCPD_VOLTAGE_MAP` (EquipmentTagList) uses the L-L values: 240 / 208 / 480.

---

## 2. Lookup tables (`necTables.ts`)

### 2.1 Ambient temperature correction factor `x` (NEC 310.15(B)(1), 30 °C base, 90 °C column)

| Ambient °C | Factor |
|---|---|
| ≤ 10 | 1.15 |
| 11–15 | 1.12 |
| 16–20 | 1.08 |
| 21–25 | 1.04 |
| 26–30 | 1.00 |
| 31–35 | 0.96 |
| 36–40 | 0.91 |
| 41–45 | 0.87 |
| 46–50 | 0.82 |
| 51–55 | 0.76 |
| 56–60 | 0.71 |
| 61–70 | 0.58 |
| 71–80 | 0.41 |
| > 80 | 0.00 |

**Lookup rule (`lookupTemperatureFactor`):** a row matches when `temp > (minTemp − 1)` and `temp ≤ maxTemp`, so decimals work (30.5 °C → 0.96). No match → 1.00.

### 2.2 Conduit fill (more than 3 current-carrying conductors) factor `y` (NEC 310.15(C)(1))

| Conductors | Factor |
|---|---|
| 1–3 | 1.00 |
| 4–6 | 0.80 |
| 7–9 | 0.70 |
| 10–20 | 0.50 |
| 21–30 | 0.45 |
| 31–40 | 0.40 |
| 41+ | 0.35 |

**Rule (`lookupConduitFillFactor`):** n ≤ 3 → 1.00; otherwise the matching row; fallback 0.35.

### 2.3 Conductor ampacity (NEC 310.16) — columns 60 / 75 / 90 °C

**Copper**

| Size | 60 °C | 75 °C | 90 °C |
|---|---|---|---|
| 14 AWG | 15 | 20 | 25 |
| 12 AWG | 20 | 25 | 30 |
| 10 AWG | 30 | 35 | 40 |
| 8 AWG | 40 | 50 | 55 |
| 6 AWG | 55 | 65 | 75 |
| 4 AWG | 70 | 85 | 95 |
| 3 AWG | 85 | 100 | 115 |
| 2 AWG | 95 | 115 | 130 |
| 1 AWG | 110 | 130 | 145 |
| 1/0 AWG | 125 | 150 | 170 |
| 2/0 AWG | 145 | 175 | 195 |
| 3/0 AWG | 165 | 200 | 225 |
| 4/0 AWG | 195 | 230 | 260 |
| 250 KCMIL | 215 | 255 | 290 |
| 300 KCMIL | 240 | 285 | 320 |
| 350 KCMIL | 260 | 310 | 350 |
| 400 KCMIL | 280 | 335 | 380 |
| 500 KCMIL | 320 | 380 | 430 |
| 600 KCMIL | 355 | 420 | 475 |
| 700 KCMIL | 385 | 460 | 520 |
| 750 KCMIL | 400 | 475 | 535 |
| 1000 KCMIL | 455 | 545 | 615 |

**Aluminum**

| Size | 60 °C | 75 °C | 90 °C |
|---|---|---|---|
| 12 AWG | 15 | 20 | 25 |
| 10 AWG | 25 | 25 | 35 |
| 8 AWG | 30 | 40 | 45 |
| 6 AWG | 40 | 50 | 60 |
| 4 AWG | 55 | 65 | 75 |
| 3 AWG | 65 | 75 | 85 |
| 2 AWG | 75 | 90 | 100 |
| 1 AWG | 85 | 100 | 115 |
| 1/0 AWG | 100 | 120 | 135 |
| 2/0 AWG | 115 | 135 | 150 |
| 3/0 AWG | 130 | 155 | 175 |
| 4/0 AWG | 150 | 180 | 205 |
| 250 KCMIL | 170 | 205 | 230 |
| 300 KCMIL | 190 | 230 | 260 |
| 350 KCMIL | 210 | 250 | 280 |
| 400 KCMIL | 225 | 270 | 305 |
| 500 KCMIL | 260 | 310 | 350 |
| 600 KCMIL | 285 | 340 | 385 |
| 700 KCMIL | 310 | 375 | 425 |
| 750 KCMIL | 320 | 385 | 435 |
| 1000 KCMIL | 375 | 445 | 500 |

Only the 75 °C (terminal rating) and 90 °C (derating base) columns are used in calculations.

### 2.4 Equipment grounding conductor, EGC (NEC 250.122)

The first row whose threshold is **≥ the current** is used.

| ≤ Amps | Cu | Al |
|---|---|---|
| 15 | 14 AWG | 12 AWG |
| 20 | 12 AWG | 10 AWG |
| 60 | 10 AWG | 8 AWG |
| 100 | 8 AWG | 6 AWG |
| 200 | 6 AWG | 4 AWG |
| 300 | 4 AWG | 2 AWG |
| 400 | 3 AWG | 1 AWG |
| 500 | 2 AWG | 1/0 AWG |
| 600 | 1 AWG | 2/0 AWG |
| 800 | 1/0 AWG | 3/0 AWG |
| 1000 | 2/0 AWG | 4/0 AWG |
| 1200 | 3/0 AWG | 250 KCMIL |
| 1600 | 4/0 AWG | 350 KCMIL |
| 2000 | 250 KCMIL | 400 KCMIL |
| 2500 | 350 KCMIL | 600 KCMIL |
| 3000 | 400 KCMIL | 600 KCMIL |
| 4000 | 500 KCMIL | 750 KCMIL |
| 5000 | 700 KCMIL | 1200*/1250** KCMIL |
| 6000 | 800 KCMIL | 1200*/1250** KCMIL |

Above 6000 A the fallback is 2/0 AWG (Cu) or 4/0 AWG (Al), as hard-coded in `getDefaultGroundSize`.

### 2.5 Grounding electrode conductor, GEC (NEC 250.66), keyed by phase conductor size

| Phase conductor (Cu) up to | GEC (Cu) |
|---|---|
| 2 AWG | 8 AWG |
| 1/0 AWG | 6 AWG |
| 3/0 AWG | 4 AWG |
| 350 KCMIL | 2 AWG |
| 600 KCMIL | 1/0 AWG |
| 1000 KCMIL | 2/0 AWG |

| Phase conductor (Al) up to | GEC (Al) |
|---|---|
| 1/0 AWG | 6 AWG |
| 3/0 AWG | 4 AWG |
| 250 KCMIL | 2 AWG |
| 500 KCMIL | 1/0 AWG |
| 750 KCMIL | 3/0 AWG |
| 1000 KCMIL | 4/0 AWG |

**Rule (`getGecSize`):** find the phase conductor's index in the ampacity table, then return the first breakpoint whose `maxSize` index is at or above it. Fallback: the last breakpoint.

### 2.6 Conductor area (NEC Ch. 9 Table 5, in²) — THHN/THWN-2

14 AWG 0.0097 · 12 AWG 0.0133 · 10 AWG 0.0211 · 8 AWG 0.0366 · 6 AWG 0.0507 · 4 AWG 0.0824 · 3 AWG 0.0973 · 2 AWG 0.1158 · 1 AWG 0.1562 · 1/0 0.1855 · 2/0 0.2223 · 3/0 0.2679 · 4/0 0.3237 · 250 0.3970 · 300 0.4536 · 350 0.5049 · 400 0.5563 · 500 0.6619 · 600 0.7901 · 700 0.8977 · 750 0.9394 · 1000 1.1882

XHHW-2 currently **reuses the THHN/THWN-2 values**. The code marks this table as "best-effort, verify against code book."

### 2.7 Conduit internal area, 100 % (NEC Ch. 9 Table 4, in²)

| Trade size | EMT | PVC Sch 40 | PVC Sch 80 | RMC |
|---|---|---|---|---|
| 1/2" | 0.304 | 0.285 | 0.217 | 0.314 |
| 3/4" | 0.533 | 0.508 | 0.409 | 0.549 |
| 1" | 0.864 | 0.832 | 0.688 | 0.887 |
| 1-1/4" | 1.496 | 1.453 | 1.237 | 1.526 |
| 1-1/2" | 2.036 | 1.986 | 1.711 | 2.071 |
| 2" | 3.356 | 3.291 | 2.874 | 3.408 |
| 2-1/2" | 5.858 | 4.695 | 4.119 | 4.866 |
| 3" | 8.846 | 7.268 | 6.442 | 7.499 |
| 3-1/2" | 11.545 | 9.737 | 8.688 | 10.010 |
| 4" | 14.753 | 12.554 | 11.258 | 12.882 |

Printed labels: EMT → `EMT`, PVC Sch 40 → `PVC`, PVC Sch 80 → `PVC-80`, RMC → `RMC`.

### 2.8 Standard OCPD ratings (NEC 240.6(A))

15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600, 700, 800, 1000, 1200, 1600, 2000, 2500, 3000, 4000, 5000, 6000

`getNextStandardOcpdRating(x)` returns the first rating ≥ x, or 6000 if x is larger.

### 2.9 Standard transformer kVA ratings

15, 30, 45, 75, 112.5, 150, 225, 300, 500, 750, 1000, 1500, 2000, 2500, 3000, 3750, 5000

`getNextStandardTransformerKva(x)` returns the first rating ≥ x, or 5000 if x is larger.

---

## 3. OCPD (breaker) sizing — `calculateOcpd`

**Inputs:** equipment type (EV Distribution Panel or EV Charger), input mode (Current or Power), charger current A, max charger power VA, number of chargers, voltage, 3-phase flag (always `true` in OcpdSizer), continuous factor (always 1.25), optional manual rating.

```
N            = numChargers         (EV Distribution Panel)
             = 1                   (EV Charger — single branch circuit)
phaseFactor  = 1.732 if 3-phase, else 1.0

Current mode:
  I_load     = chargerCurrent × N
  I_min      = I_load × 1.25
  VA_total   = I_load × V × phaseFactor

Power mode:
  VA_total   = maxChargerPowerVA × N
  I_load     = VA_total / (V × phaseFactor)
  I_min      = I_load × 1.25

Recommended = getNextStandardOcpdRating(I_min)
Selected    = manual rating if > 0, else Recommended
Sufficient  = Selected ≥ I_min
```

The 1.25 factor is applied once, to the whole result. Power is stored in VA and printed in kVA (VA / 1000).

**Printed text (example, panel, Current mode):**
```
OCPD FOR EV DISTRIBUTION PANEL 01:
=(CHARGER RATED CURRENT (A) X NO. OF CHARGERS) X 1.25 [PER 625.41]
=(40 X 4) X 1.25 = 200.00A = 200A OCPD LOAD CALCULATIONS
```
"DISTRIBUTION PANEL" is appended to the header only when the tag name doesn't already contain "PANEL".

---

## 4. Wire (conductor) sizing — `calculateConductorSizing`

### 4.1 Inputs and how they are derived (WireSizer.tsx / calcSync.ts)

**Max AC current, A.** Priority order:
1. A manual value typed in the Current field.
2. For a Panel or Sub Panel node: its own **Breaker Rating**. If that isn't set, the sum of `chargerCurrent × chargerCount` over directly connected Current-mode chargers.
3. Otherwise the latest matching OCPD calc's **selected rating** (Panel → EV Distribution Panel OCPD; EVSE Charger → EV Charger OCPD), looked up on this sheet first, then any E-03 sheet.

**Ambient temp.** The project-wide Maximum Temperature.

**Current-carrying conductor count (`numConductors`)**
```
hots = 3  if no equipment selected
     = 3  if EV charger with ≥ 3 poles, else 2
     = 2  if system is 120/240, else 3      (other equipment)
base = hots + (1 if neutral ≠ NONE)
numConductors = base × 2   if EVSE Charger, "Dual Circuit", and not Level 3
              = base       otherwise
```

**Derating count (`derateNumConductors`), NEC 310.15(E)(3):** on a 3-phase 4-wire circuit the neutral is treated as non-current-carrying.
```
derateNumConductors = numConductors − 1   if neutral present AND hots ≥ 3
                    = numConductors       otherwise
```

**Default ground and neutral by equipment type**

| Equipment | Ground | Neutral |
|---|---|---|
| Panel (top-level) | NONE | Same as conductor |
| Sub Panel | EGC | Same as conductor |
| EVSE Charger, 3-pole | EGC | Same as conductor |
| EVSE Charger, 2-pole | EGC | NONE |
| Other | EGC | NONE |

### 4.2 Algorithm (`calculateConductorSizingSingle`)

```
P            = parallel feeders (default 1)
A            = max AC current
A_eff        = A / P                       (current per run)

Step 1  x    = tempFactor(ambientTemp)
Step 2  y    = fillFactor(derateNumConductors)
Step 3  Pick the first row in the Cu/Al table with amp75 ≥ A_eff
        (if none, use the largest size)
        If P > 1 and the size is below 1/0 AWG → force 1/0 AWG  (NEC 310.10(H)(1))
        z = size, w = amp75 (terminal rating), v = amp90
Step 4  u    = round2(x × y × v)           (adjusted ampacity)

wCheck = w ≥ A_eff
uCheck = u ≥ A_eff

Auto-upsize (if enabled and either check fails):
    walk to larger sizes until amp75 ≥ A_eff AND round2(x·y·amp90) ≥ A_eff

Manual size override: recompute w, v, u, wCheck, uCheck from the override row

Governing:  u < w → "ADJUSTED CONDUCTOR AMPACITY GOVERNS"
            else  → "TERMINAL RATING GOVERNS"
Result:     wCheck AND uCheck → "SUFFICIENT"
            else              → "NOT SUFFICIENT – SELECT LARGER CONDUCTOR"
```

### 4.3 Auto parallel feeders (`resolveAutoParallelFeeders`)

This runs unless the feeder count was set by hand.
```
P = requested P (usually 1)
while P < 10:
    run the sizing with P
    if z ≤ 500 KCMIL AND result == SUFFICIENT: stop
    P = P + 1
```
A manual feeder count is used exactly as entered, even if that puts the size above 500 KCMIL.

### 4.4 Ground conductor size (`computeAutoGroundSize`)

| Ground type | Size |
|---|---|
| NONE | NONE |
| GEC | `getGecSize(z, material)`: Table 250.66 keyed on the phase size |
| EGC | `getDefaultGroundSize(A, material)`: Table 250.122 keyed on the **total current A** (not A_eff) |

A manually entered ground size overrides this.

### 4.5 Code-reference text by NEC year

| Year | Temp table | Fill table | Ampacity table |
|---|---|---|---|
| 2014 / 2017 | 310.15(B)(2)(a) | 310.15(B)(3)(a) | 310.15(B)(16) |
| 2020 | 310.15(B)(1) | 310.15(C)(1) | 310.16 |
| 2023 (default) | 310.15(B)(1)(1) | 310.15(C)(1) | 310.16 |

### 4.6 Printed block (plain version)

```
WIRE SIZING (TAG 1) (Cu):
NO OF PARALLEL FEEDERS: 2                       ← only when P > 1
MAX AC OUTPUT CURRENT = MAX AC INPUT CURRENT/PARALLEL FEEDERS = 400A/2 = 200A
ADJUSTED CONDUCTOR AMPACITY = (HIGH TEMP) [PER …] X (CONDUIT FILL)
[PER …] X (CONDUCTOR AMPACITY) [PER …] = 0.91 X 0.80 X 260A = 189.28A
TERMINAL RATING, [PER CEC 110.14(C)] - 4/0 AWG, 75°C RATED = 230A
<check line 1: the governing value vs A_eff>
ALSO, <the other value vs A_eff>, AND <z> IS SUFFICIENT / NOT SUFFICIENT
```
If "installed by others" is checked, the block prints only the utility note. All numbers are still computed and still feed the Conduit and Voltage Drop schedules.

### 4.7 Worked example

Inputs: A = 50 A, Cu, 40 °C, 4 current-carrying conductors, P = 1, auto-upsize on.

- x = 0.91 (36–40 °C); y = 0.80 (4–6 conductors)
- First amp75 ≥ 50 is **8 AWG** (w = 50, v = 55), giving u = 0.91 × 0.80 × 55 = 40.04 A, which is less than 50 and fails
- Auto-upsize moves to **6 AWG** (w = 65, v = 75), giving u = 0.91 × 0.80 × 75 = 54.60 A, which passes; 65 ≥ 50 also passes
- u < w, so **adjusted ampacity governs**; the result is 6 AWG, SUFFICIENT
- EGC at 50 A gives 10 AWG Cu

---

## 5. Conduit sizing — `computeConduitSize` / `buildConduitScheduleRow`

```
conductorSize = manual override, else z from wire sizing
hotCount      = numConductors − 1   if a neutral is present
              = numConductors       otherwise
neutralSize   = conductorSize        ("Same as conductor"), or the custom size

totalArea  = area(conductorSize) × hotCount
           + area(neutralSize)   (if neutral present; uses the phase area if the size isn't listed)
           + area(groundSize)    (if ground present; 0 if not listed)
totalCount = hotCount + neutral(0/1) + ground(0/1)

fill = 53 %  if totalCount ≤ 1
     = 31 %  if totalCount = 2
     = 40 %  if totalCount ≥ 3

trade size = the smallest size of the chosen conduit type where area × fill ≥ totalArea
(null if none fits up to 4")
```

**Printed row (one per tag, sorted by tag ID):** `TAG | #RUNS | CONDUIT (e.g. 1" PVC) | (n) size INSUL (Cu/Al) | (1) neutral … | (1) ground …`. A manually entered conduit size overrides the auto size. For an "installed by others" row, the note text spans the Conductor, Neutral and Ground cells.

---

## 6. Voltage drop — `calculateVoltageDrop`

### 6.1 Resistance tables (Ω/ft, from Voltage_drop_Calculator.xlsx)

| Size | Cu DC | Cu AC | Al DC | Al AC |
|---|---|---|---|---|
| 14 AWG | 0.00314 | 0.0031 | 0.00517 | — |
| 12 AWG | 0.00198 | 0.002 | 0.00325 | 0.0032 |
| 10 AWG | 0.00124 | 0.0012 | 0.00204 | 0.002 |
| 8 AWG | 0.000778 | 0.00078 | 0.00128 | 0.0013 |
| 6 AWG | 0.000491 | 0.00049 | 0.000808 | 0.00081 |
| 4 AWG | 0.000308 | 0.00031 | 0.000508 | 0.00051 |
| 3 AWG | 0.000245 | 0.00025 | 0.000403 | 0.00041 |
| 2 AWG | 0.000194 | 0.0002 | 0.000319 | 0.00032 |
| 1 AWG | 0.000154 | 0.00016 | 0.000253 | 0.00026 |
| 1/0 | 0.000122 | 0.00013 | 0.000201 | 0.00021 |
| 2/0 | 0.0000967 | 0.0001 | 0.000159 | 0.00016 |
| 3/0 | 0.0000766 | 0.000082 | 0.000126 | 0.00013 |
| 4/0 | 0.0000608 | 0.000067 | 0.0001 | 0.00011 |
| 250 | 0.0000515 | 0.000057 | 0.0000847 | 0.00009 |
| 300 | 0.0000429 | 0.000049 | 0.0000707 | 0.000076 |
| 350 | 0.0000367 | 0.000043 | 0.0000605 | 0.000066 |
| 400 | 0.0000321 | 0.000038 | 0.0000529 | 0.000059 |
| 500 | 0.0000258 | 0.000032 | 0.0000424 | 0.000048 |
| 600 | 0.0000214 | 0.000028 | 0.0000353 | 0.000041 |
| 750 | 0.0000171 | 0.000024 | 0.0000282 | 0.000034 |

DC circuits use the DC column; AC circuits use the AC column. Temperature coefficient α: Cu 0.00323, Al 0.0033.

### 6.2 Formulas

```
R_adj = R_base × (1 + α × (T_ambient − 75))

DC:               Vd = 2     × L × I × R_adj
AC single-phase:  Vd = 2     × L × I × R_adj
AC 3-phase:       Vd = 1.732 × L × I × R_adj / parallelSets

%Vd       = Vd / V × 100
Pass      = %Vd ≤ 2.5 %
```

**Guards:** I < 1 or blank → blank result. Missing V, L or conductor size → error. A size with no resistance entry → error.

### 6.3 Auto-filled row inputs (`syncVoltageDropRowsFromEquipment`)

- **Rows:** one per New-status connection (Source = parent, Termination = node). Utility meters and Existing equipment are excluded. EV chargers with the **same parent** collapse into one row, for example "EV CHARGER 01-04".
- **Voltage:** the L-L voltage of the node's system. For chargers it is the parent panel's voltage.
- **Current**
  - **Charger group:** one charger's rated current, not the group total. For a Power-mode charger: `VA / (V_LL × √3)` on 3-phase, or `VA / V_LL` on 1-phase. No 1.25 factor.
  - **Panel or other node:** `breakerRating / 1.25`, which backs the NEC 625.41 factor back out.
- **Conductor size and parallel sets:** taken from the matching Wire Sizing tag (matched by name; a comma-separated member match also counts). Without a match, it uses the smallest 75 °C size with amp75 ≥ I, with 1 set and no derating.
- **Conduit type:** from the matching Wire Sizing tag, else PVC Sch 40.
- **Circuit type:** AC 3-Phase. **Material:** Copper.
- **Length:** always entered by hand. When rows are split by charger or sub panel, each unit can have its own length, and %Vd is recalculated for that unit.

### 6.4 Cumulative path drop (`computeVoltageDropPaths`)

- **Links:** each row's Source text is matched to another row's Termination text, both trimmed and upper-cased.
- **Leaves:** rows whose Termination is never used as anyone's Source.
- **Per leaf:** walk up to the root, then `totalLength = Σ L` and `total%Vd = Σ %Vd`. Each total is undefined if any segment is missing that value.
- **Pass:** `total%Vd ≤ 2.5 %`. Results are sorted worst first.
- **Printed footer:** `MAX VOLTAGE DROP = max(total%Vd)` and `AVERAGE VOLTAGE DROP = mean(total%Vd)`, both over path totals. On-screen per-row max and average are also shown.

### 6.5 Printed formatting

Resistances are printed to 6 decimals and %Vd to 2 decimals. Current is printed as `"<I> A"` and length as `"<L> FT"`.

---

## 7. Panel load schedule — `computePanelTotals`

### 7.1 Slot → phase mapping

```
row(slot)   = ceil(slot / 2)          (slots 1 & 2 are row 1, 3 & 4 row 2, …)
pattern     = [A]        for 1PH 2W
              [A, B]     for 1PH 3W
              [A, B, C]  for 3PH 3W / 3PH 4W
phase(slot) = pattern[(row − 1) mod pattern.length]
poles       = how many circuit numbers are listed (minimum 1)
```

### 7.2 Circuit VA

- **Direct Load, per phase leg:** `connectedVA / poles`
- **Downstream Panel, per phase leg:** the sub panel's own **connected** VA on that same phase letter, which keeps phase identity through the feeder. It never uses the sub panel's demand VA, so the 1.25 factor isn't applied twice.
- **Space:** 0
- **Circular references:** guarded with a visited set; a repeat visit returns 0.

**Connected VA from charger current** (PanelLoadSchedule / equipment sync):
```
1-pole : VA = I × V_LN
2-pole : VA = I × V_LL
3-pole : VA = I × V_LL × 1.732
Power mode (sync): I = VA / (V_LL × phaseFactor)
Charger breaker   = getNextStandardOcpdRating(I × 1.25)
```

### 7.3 Totals

```
For each phase p ∈ {A, B, C}  (C = 0 unless 3PH):
  connectedVA_p  = Σ of leg VA on p
  demandVA_p     = connectedVA_p × continuousFactor   (default 1.25)
  lineCurrent_p  = demandVA_p / V_LN

totalConnectedVA = Σ connectedVA_p
totalDemandVA    = Σ demandVA_p
totalDemandA     = totalDemandVA / (V_LL × 1.732)   (3-phase)
                 = totalDemandVA / V_LL             (1-phase)
maxLineCurrentA  = max(lineCurrent_A, lineCurrent_B, lineCurrent_C)
```

The continuous factor is applied to **all** connected load on the panel.

**Printed formatting:** VA is rounded to whole numbers with thousands separators; amps are printed to 2 decimals.

**Banner:** `(N|E) <rating>A <NAME>[ WITH <main>A MAIN BREAKER] - <LL>Y/<LN>V - 3PH - 4W`. The main-breaker text appears only when the main breaker differs from the bus rating.

### 7.4 Slot assignment and balancing

- **`findFreeCircuitSlot(poles)`:** starting at row 1, try the **odd** (left) slots of `poles` consecutive rows, then the **even** (right) slots of those same rows, then move down one row. Circuits therefore alternate between left and right.
- **`findBalancedCircuitSlot`:** currently identical to `findFreeCircuitSlot`. Phase rotation comes from the row pattern itself.
- **"Balance Phases" (`rebalancePanelCircuits`):** sort circuits by VA, heaviest first, and re-place each one in the next free slot (greedy). Only the circuit numbers change.

### 7.5 Header auto-sync from equipment

The following fields stay auto-synced until the user edits them: panel name, New/Existing, bus rating (panel rating), main breaker (breaker rating), voltages (from the system voltage map), and phase config. Phase config is forced to **3PH 4W** if any directly connected charger is 3-pole.

A sub-panel feeder circuit is **3-pole** on a 3-phase system and **2-pole** on 120/240.

---

## 8. Equipment auto-ratings (EquipmentTagList.tsx)

### 8.1 Suggested breaker rating for a Panel or Sub Panel (`suggestedBreakerAmps`)

```
If Panel has Sub Panel children or Step-Down Transformer children:
    sum = Σ subPanel.breakerRating
        + Σ kvaToAmps(transformer.kVA, at this panel's voltage)
    → getNextStandardOcpdRating(sum)           (no extra 1.25)

Else, if there are EV Chargers directly connected:
    I = Σ over chargers: (Current mode) I_charger × count
                         (Power mode)   VA × count / (V_LL × 1.732)
    → getNextStandardOcpdRating(I × 1.25)

Else → undefined (manual entry)
```

A value applied from an OCPD calc takes priority over this suggestion.

### 8.2 Panel rating (bus) and breaker cap

```
panelRating = getNextStandardOcpdRating(suggestedBreaker)       (while auto)
breaker     = min(suggestedBreaker, panelRating)
```

### 8.3 Transformer

```
FLA (rated current) = kVA × 1000 / V_LL              (1-phase, 120/240)
                    = kVA × 1000 / (V_LL × √3)       (3-phase)
                    rounded to 0.1 A; V taken from the secondary voltage in the block name

Suggested kVA = getNextStandardTransformerKva(
                  Σ panelRating of the Panels/Sub Panels fed (passing through meters, CT cabinets and disconnects)
                  × V_secondary × phaseFactor / 1000 )
                phaseFactor = 1 for 120/240, else 1.732
```

---

## 9. Tag and numbering logic

- **Charger unit numbers (`computeEvChargerUnitRanges`):** a running count across all EV charger nodes in array order. A node with count n gets start…end, for example 01-04, then 05-08. Numbers are zero-padded to 2 digits.
- **Auto wire tags (`computeAutoWireTags`):** New-status connected nodes get sequential tags 1, 2, 3…, one per **parent group**. Siblings fed from the same parent share a tag, and **all EV chargers share one tag** project-wide. Utility meters, CT cabinets and AC disconnects pass through, so they and their children take the upstream group's tag. Existing equipment is shown as "E".
- **Tag sorting:** by numeric prefix, then by suffix (1, 1A, 1B, 2, 10).
- **Next tag:** (highest numeric prefix) + 1.

---

## 10. Re-sync order (`calcSync.ts → syncCalcsFromEquipment`)

1. **Wire sizing.** Every saved tag whose current is still auto is re-pulled (§4.1), the ambient temp is refreshed, then sizing is re-run, and the conduit grid and wire-calc MText are rebuilt.
2. **Load schedules.** Each linked panel's circuits and header are re-synced from equipment (§7.5).
3. **Voltage drop.** Rows are re-synced (§6.3) using the **freshly re-sized** wire tags.

---

## 11. Discrepancies and points to verify

These came up while tracing the code. They aren't necessarily bugs, but each is worth an engineering check.

1. **Single-phase voltage drop and parallel sets.** `voltage-drop-calculator.md` (the spreadsheet spec) divides AC single-phase drop by #ParallelConductors. The code does **not**; only 3-phase divides. The code comment says the spreadsheet omits it, so the spec and code disagree on what the spreadsheet does.
2. **EGC is sized from load current, not the OCPD rating.** NEC 250.122 keys on the overcurrent device rating. The tool passes the total current `A`, which in some flows is already the breaker rating and in others is the load current.
3. **Conduit fill uses the computed ground size, not an override.** `buildConduitScheduleRow` displays the overridden ground size (`inputs.groundSize`) but passes `outputs.groundSize` into `computeConduitSize`. A manually upsized ground isn't counted in fill.
4. **The voltage-drop resistance table has no 700 or 1000 KCMIL entries**, while the ampacity table does. A tag sized at those sizes returns a "No resistance data" error.
5. **XHHW-2 areas equal THHN areas**, and the Chapter 9 tables are marked best-effort in the code.
6. **Panel demand applies 1.25 to every connected load**, not just continuous loads.
7. **Mixed √3 constants.** 1.732 is used in most places, `Math.sqrt(3)` in transformer FLA and VD charger current. The difference is at most ~0.003 %.
8. **"TERMINAL RATING, [PER CEC 110.14(C)]"** is printed even when the code standard is NEC.
9. **Wire sizing uses the 90 °C column for derating and the 75 °C column for terminations.** This is correct for THHN/THWN-2 with 75 °C terminals; confirm it suits other insulation or terminal ratings.
