# BricsCAD Sheet Layout Automation Tool

An AutoLISP-powered sheet generation and CAD permit plan template replication system designed for BricsCAD (V20+) and AutoCAD.

---

## Active Engine Scripts

1. **Sheet Generator**: [`generate_sheets.lsp`](./generate_sheets.lsp)
   - Automated builder which deletes old layouts, creates new tabs in sequence, and applies page setups.
   - Configures linear/angular units, precision format, and measurement scales.
   - Positions title blocks, catalog tables, text watermarks, and specific coordinate block references.
2. **Template UI Engine**: [`src/utils/lispGenerator.ts`](./src/utils/lispGenerator.ts)
   - Synchronizes layouts setup selections from the Web UI dashboard into LISP commands.

---

## Running Guide

### Step 1: Open Target Project DWG
Open the DWG project drawing that you want to configure with layouts in BricsCAD.

### Step 2: Load the Automation Script
Load the sheet generator:
```lisp
(load "generate_sheets.lsp")
```

### Step 3: Run Sheet Generation
Execute drawing layout setup:
```lisp
LAYOUTSSETUP
```
or
```lisp
MAIN
```
Verify layouts (`E-01`, `E-02`, `E-03`, `SS-01`, etc.) are created and positioned correctly in sequence.

### Reloading During Development
If you make changes to the script file, you can reload it instantly in BricsCAD by typing:
```lisp
RL
```

