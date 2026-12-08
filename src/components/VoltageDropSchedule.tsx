import React, { useState, useEffect, useRef } from 'react';
import { LayoutConfig, DEFAULT_LAYOUTS_CONFIG, ensureVoltageDropBlocks, stripVoltageDropBlocks, computeVoltageDropOverflow, reflowVoltageDropTable, VOLTAGE_DROP_TABLE_HEADERS, VOLTAGE_DROP_TABLE_COL_WIDTHS } from '../utils/lispGenerator';
import { VoltageDropRowInputs, SavedVoltageDropRow, ConductorMaterial } from '../types/nec';
import { sortByTagId, getNextTagId, buildVoltageDropDisplayRows, resolveVoltageDropDisplayInputs, calculateConductorSizing, buildConduitTableGrid, buildWireCalcHeaderMText, wireCalcMatchesTermination, computeVoltageDropPaths } from '../utils/necCalculator';
import { CONDUIT_TYPES, CONDUIT_TYPE_LABELS, ConduitType, copperAmpacityTable, aluminumAmpacityTable } from '../utils/necTables';
import { VOLTAGE_DROP_BLOCK_DEFAULTS } from '../utils/calcSync';
import { calculateVoltageDrop, DEFAULT_AMBIENT_TEMP_C, DEFAULT_VDROP_LIMIT_PERCENT } from '../utils/voltageDropCalculator';
import SectionTitle from './ui/SectionTitle';
import Button from './ui/Button';
import { Plus, Trash2, Layers, AlertTriangle, Eye, EyeOff, RotateCcw } from 'lucide-react';

interface VoltageDropScheduleProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
  onNavigateToSheet?: (sheetName: string) => void; // switches the Sheet picker to wherever the table's real rows already live
}

const inputCls = "w-full bg-surface-2 border border-border/80 px-1.5 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono";
const selectCls = inputCls + " font-bold";
// Same auto/manual tint convention as Equipment Details and Wire Sizing — green border/fill while
// a field still tracks its linked equipment node, plain once the user overrides it (or the row was
// hand-added and never had a link to begin with).
const autoInputCls = "w-full bg-ok-tint/60 border-2 border-ok focus:border-ok px-1.5 py-1 rounded text-ink focus:outline-none text-xs font-mono";
const autoSelectCls = autoInputCls + " font-bold";

export default function VoltageDropSchedule({
  layout,
  layouts,
  selectedLayoutIndex,
  updateLayouts,
  saveLispToDisk,
  onNavigateToSheet
}: VoltageDropScheduleProps) {
  const rows = sortByTagId(layout.voltageDropRows || []);
  // Split view — a combined EV Charger row (termination "EV CHARGER 01-04") expands into one row
  // per physical unit (same circuit spec repeated) instead of one combined row. Persisted
  // per-sheet (not local state) so it's also what the exported VOLTAGE DROP CALCULATIONS table on
  // the drawing reflects — see buildVoltageDropTableRows in lispGenerator.ts, which reads this
  // same flag.
  const splitByCharger = !!layout.voltageDropSplitByCharger;
  const setSplitByCharger = (value: boolean) => {
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, voltageDropSplitByCharger: value };
    // Expanding split rows grows the table's row count (and so its height) without touching
    // voltageDropRows itself — still needs the same overflow check every other edit gets.
    const reflowed = reflowVoltageDropTable(updatedLayouts);
    updateLayouts(reflowed, false);
    saveLispToDisk(reflowed);
  };
  // Same idea, independent toggle, for a combined Sub Panel row (termination "SUB PANEL 01-04").
  const splitBySubPanel = !!layout.voltageDropSplitBySubPanel;
  const setSplitBySubPanel = (value: boolean) => {
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, voltageDropSplitBySubPanel: value };
    const reflowed = reflowVoltageDropTable(updatedLayouts);
    updateLayouts(reflowed, false);
    saveLispToDisk(reflowed);
  };

  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editingTagValue, setEditingTagValue] = useState('');
  const [newSheetName, setNewSheetName] = useState('');

  // Compact toolbar popovers — Split by Charger/Sub Panel (Options) and the new-sheet form (+
  // Sheet) used to sit fully expanded in the toolbar/sheet row at all times; tucked behind a
  // small icon + click-outside-to-close popover instead so the default view stays uncluttered.
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const optionsMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showOptionsMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (optionsMenuRef.current && !optionsMenuRef.current.contains(e.target as Node)) setShowOptionsMenu(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showOptionsMenu]);

  const [showAddSheetMenu, setShowAddSheetMenu] = useState(false);
  const addSheetMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showAddSheetMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (addSheetMenuRef.current && !addSheetMenuRef.current.contains(e.target as Node)) setShowAddSheetMenu(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showAddSheetMenu]);
  // Display-only — whether the MAX/AVERAGE Vdrop summary rows show, on both the main table's
  // footer and the Cumulative Path panel's footer below it. Not persisted to layout: these rows
  // never print to the CAD table, so there's nothing for BricsCAD output to stay in sync with.
  const [showMaxVDrop, setShowMaxVDrop] = useState(true);
  const [showAvgVDrop, setShowAvgVDrop] = useState(true);
  // Display-only precision toggle for the Current cell, keyed per displayed row (so a Split by
  // Charger unit can be toggled independently of its siblings even though they share one
  // underlying current value) — never touches inp.current itself, so %V.Drop and the printed CAD
  // table always use the true auto-computed number regardless of how this cell currently reads.
  // Double-click switches between 2-decimal (the default, since a raw kVA-derived current like
  // 320.0297162... reads badly) and a rounded whole number; double-click again restores decimals.
  const [roundedCurrentKeys, setRoundedCurrentKeys] = useState<Set<string>>(new Set());
  const toggleRoundedCurrent = (key: string) => {
    setRoundedCurrentKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  // "VOLTAGE DROP" table block defaults — shared with the project-wide sync (calcSync.ts).
  const voltageDropBlockDefaults = VOLTAGE_DROP_BLOCK_DEFAULTS;

  const persist = (updatedRows: SavedVoltageDropRow[]) => {
    const updatedLayouts = [...layouts];
    const blocks = updatedRows.length === 0 ? stripVoltageDropBlocks(layout.blocks || []) : ensureVoltageDropBlocks(layout, voltageDropBlockDefaults);
    updatedLayouts[selectedLayoutIndex] = { ...layout, voltageDropRows: updatedRows, blocks };
    // Auto-flow: if this edit made the table overflow the sheet's bottom margin, move the WHOLE
    // table onto the next E-03.x sheet (creating one from template if needed) instead of silently
    // letting it print past the sheet border — see reflowVoltageDropTable. This is also what keeps
    // Voltage Drop always AFTER every Load Schedule panel in sheet order, never ahead of one.
    const reflowed = reflowVoltageDropTable(updatedLayouts);
    updateLayouts(reflowed, false);
    saveLispToDisk(reflowed);
  };

  // Self-heals sheets whose rows were created/edited before this auto-block-adding logic
  // existed — persist() above only fires when the auto-computed rows actually change, so
  // already-populated rows would otherwise never get their table block backfilled. This runs
  // unconditionally on the block's presence, independent of that data-changed gate. Checks for
  // BOTH the Title and Table block (not just the table) — a sheet can have the table (added by an
  // older version of this effect) but still be missing the heading above it. Also checks for a
  // table block stuck on the pre-rename name, or the pre-"AC VOLTAGE DROP CALCULATION" 13-column
  // shape (both migrated by ensureVoltageDropBlocks) — otherwise the loose 'VOLTAGE'+'DROP'
  // substring match below would count either as "has table" and this effect would never fire to
  // fix it.
  useEffect(() => {
    if (rows.length === 0) return;
    const blocks = layout.blocks || [];
    const voltageDropTable = blocks.find(b => b.isCustomTable && b.name.toUpperCase().includes('VOLTAGE') && b.name.toUpperCase().includes('DROP'));
    const hasTable = !!voltageDropTable;
    const hasTitle = blocks.some(b => b.name.toUpperCase().includes('VOLTAGE DROP TITLE'));
    const hasStaleTableName = blocks.some(b => b.name.toUpperCase() === 'VOLTAGE DROP CALCULATIONS SCHEDULE (TABLE)');
    const hasStaleColumns = !!voltageDropTable && voltageDropTable.customTableProps?.numCols !== VOLTAGE_DROP_TABLE_HEADERS.length;
    if (hasTable && hasTitle && !hasStaleTableName && !hasStaleColumns) return;
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: ensureVoltageDropBlocks(layout, voltageDropBlockDefaults) };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layouts, rows.length]);

  const allCalculations = layouts.flatMap(l => l.calculations || []);

  // This sheet has no rows of its own — if the project's real (auto-synced) table already lives
  // on another sheet, jump there automatically instead of showing an empty "No rows yet" state
  // that just hides the data. Only fires when THIS sheet is completely empty, so a sheet that
  // already has even one row (a deliberate second table) is never navigated away from.
  const elsewhereSheetName = rows.length === 0
    ? layouts.find(l => l.name !== layout.name && (l.voltageDropRows || []).some(r => r.inputs.sourceNodeId))?.name
    : undefined;
  useEffect(() => {
    if (elsewhereSheetName) onNavigateToSheet?.(elsewhereSheetName);
  }, [elsewhereSheetName, onNavigateToSheet]);

  // Moves the WHOLE table (every row on this sheet) to another sheet entirely — Voltage Drop is
  // one schedule per sheet, not per-panel like the Load Schedule, so there's no per-row picker.
  const handleMoveToSheet = (targetLayoutName: string) => {
    if (!targetLayoutName || targetLayoutName === layout.name || rows.length === 0) return;
    const targetIdx = layouts.findIndex(l => l.name === targetLayoutName);
    if (targetIdx < 0) return;
    const targetLayout = layouts[targetIdx];
    const targetRows = [...(targetLayout.voltageDropRows || []), ...rows];

    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, voltageDropRows: [], blocks: stripVoltageDropBlocks(layout.blocks || []) };
    updatedLayouts[targetIdx] = {
      ...targetLayout,
      voltageDropRows: targetRows,
      blocks: ensureVoltageDropBlocks(targetLayout, voltageDropBlockDefaults)
    };
    // If landing the table on the chosen target sheet overflows it, push it forward the same way
    // persist() does — see reflowVoltageDropTable.
    const reflowed = reflowVoltageDropTable(updatedLayouts);
    updateLayouts(reflowed, false);
    saveLispToDisk(reflowed);
  };

  const otherSheetNames = layouts.map(l => l.name).filter(n => n !== layout.name);

  // Whether this table runs past the sheet's bottom margin — see computeVoltageDropOverflow,
  // shared with reflowVoltageDropTable (persist above) so this warning and the auto-flow that
  // actually acts on it can never disagree about when a sheet is over its limit.
  const { overflowsSheet, overflowAmountIn } = computeVoltageDropOverflow(layout, layouts);

  const handleAddSheet = () => {
    const trimmed = newSheetName.trim().toUpperCase();
    if (!trimmed || trimmed === 'MODEL') return;
    if (layouts.some(l => l.name === trimmed)) return;
    const prefix = trimmed.substring(0, 2);
    let title = `${trimmed} PLAN`;
    let scale = '1:1';
    if (prefix === 'G-') { title = 'GENERAL SHEET'; scale = '1:1'; }
    else if (prefix === 'A-') { title = 'ARCHITECTURAL DETAILS'; scale = '1/4" = 1\'-0"'; }
    else if (prefix === 'E-') { title = 'ELECTRICAL DETAILS'; scale = 'N.T.S'; }
    else if (prefix === 'S-') { title = 'SPECIPICATION SHEET'; scale = 'N.T.S'; }
    const newLayout: LayoutConfig = { name: trimmed, title, scale };
    const updated = [...layouts, newLayout];
    updateLayouts(updated, false);
    saveLispToDisk(updated);
    setNewSheetName('');
  };

  // Quick-add a standard sheet this project doesn't have yet (e.g. "E-03.2", the dedicated
  // Voltage Drop sheet) — pulled from its real DEFAULT_LAYOUTS_CONFIG template, not just a blank
  // {name, title, scale} shell like handleAddSheet above builds. Typing "E-03.2" into "Add Sheet"
  // would create an empty layout with none of E-03.2's own Sheet Title/Voltage Drop Title blocks,
  // so picking it here instead is what actually gets a properly pre-configured sheet.
  const existingSheetNames = new Set(layouts.map(l => l.name));
  const suggestedSheetNames = DEFAULT_LAYOUTS_CONFIG.map(d => d.name).filter(n => !existingSheetNames.has(n));
  const handleQuickAddSheet = (name: string) => {
    if (!name || existingSheetNames.has(name)) return;
    const defaultConfig = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === name);
    if (!defaultConfig) return;
    const updated = [...layouts, { ...defaultConfig }];
    updateLayouts(updated, false);
    saveLispToDisk(updated);
  };

  const patchRow = (id: string, patch: Partial<VoltageDropRowInputs>) => {
    persist(rows.map(r => {
      if (r.id !== id) return r;
      const mergedInputs = { ...r.inputs, ...patch };
      const result = calculateVoltageDrop(mergedInputs);
      return {
        ...r,
        inputs: {
          ...mergedInputs,
          baseResistanceOhmsPerFt: result.baseResistanceOhmsPerFt,
          resistanceAdjustedOhmsPerFt: result.resistanceAdjustedOhmsPerFt,
          percentVDrop: result.percentVDrop
        }
      };
    }));
  };

  // A manually-picked Conductor Size here (e.g. upsized past what ampacity alone requires to
  // clear the %V.Drop limit) is the same physical wire Wire Sizing and Conduit Schedule need to
  // show — so this pushes it into the linked Wire Sizing tag's own conductorSizeOverride (the
  // exact field Wire Sizing's own manual-override toggle and Conduit Schedule's inline override
  // both already write to — see WireSizer.tsx/ConduitSchedule.tsx), recomputed through
  // calculateConductorSizing so Wire Sizing's own ampacity check/printed text and Conduit
  // Schedule's cached table both reflect it immediately, not just this one row. Both this row's
  // own patch and the linked tag's patch land in ONE updateLayouts call — building two separate
  // calls off the same stale `layouts` snapshot would let the second silently clobber the first.
  const patchConductorSizeRow = (rowId: string, newSize: string) => {
    const row = rows.find(r => r.id === rowId);
    if (!row) return;
    const mergedInputs: VoltageDropRowInputs = { ...row.inputs, conductorSize: newSize, conductorSizeAuto: false };
    const result = calculateVoltageDrop(mergedInputs);
    const updatedRows = rows.map(r => r.id === rowId ? {
      ...r,
      inputs: { ...mergedInputs, baseResistanceOhmsPerFt: result.baseResistanceOhmsPerFt, resistanceAdjustedOhmsPerFt: result.resistanceAdjustedOhmsPerFt, percentVDrop: result.percentVDrop }
    } : r);

    const updatedLayouts = [...layouts];
    const blocks = updatedRows.length === 0 ? stripVoltageDropBlocks(layout.blocks || []) : ensureVoltageDropBlocks(layout, voltageDropBlockDefaults);
    updatedLayouts[selectedLayoutIndex] = { ...layout, voltageDropRows: updatedRows, blocks };

    const termination = (mergedInputs.termination || '').trim().toUpperCase();
    const wireLayoutIdx = layouts.findIndex(l => (l.calculations || []).some(c => wireCalcMatchesTermination(c.inputs.equipmentName, termination)));
    if (wireLayoutIdx >= 0) {
      // updatedLayouts[wireLayoutIdx] already reflects the voltageDropRows patch above when the
      // Wire Sizing tag happens to live on this same sheet (wireLayoutIdx === selectedLayoutIndex)
      // — indexing updatedLayouts here (not layouts) picks that up instead of a stale copy.
      const wireLayout = updatedLayouts[wireLayoutIdx];
      const updatedCalcs = (wireLayout.calculations || []).map(c => {
        if (!wireCalcMatchesTermination(c.inputs.equipmentName, termination)) return c;
        const calcInputs = { ...c.inputs, conductorSizeOverride: newSize };
        return { ...c, inputs: calcInputs, outputs: calculateConductorSizing(calcInputs) };
      });
      // wireCalculationText is the actual "ELECTRICAL CALCULATIONS:" text block printed on the
      // sheet (and what pdfGenerator.ts reads for PDF export) — a separate cache from
      // `calculations` itself, normally only rebuilt by WireSizer.tsx's own syncLayoutData()
      // whenever a tag is saved there. Without rebuilding it here too, the Wire Sizing tab and
      // Conduit Schedule would already show the synced size, but the printed sheet/PDF would stay
      // stale until someone opened Wire Sizing and manually re-saved that exact tag — same
      // "ELECTRICAL CALCULATIONS:" header + per-tag text, tag-ID ordered, that syncLayoutData
      // builds.
      const wireCalculationText = updatedCalcs.length === 0
        ? ""
        : buildWireCalcHeaderMText() + sortByTagId(updatedCalcs).map(c => c.outputs.formattedMText || c.outputs.rawOutputText).join("\n\n");
      updatedLayouts[wireLayoutIdx] = { ...wireLayout, calculations: updatedCalcs, conduitTableData: buildConduitTableGrid(updatedCalcs), wireCalculationText };
    }

    const reflowed = reflowVoltageDropTable(updatedLayouts);
    updateLayouts(reflowed, false);
    saveLispToDisk(reflowed);
  };

  const handleAddRow = () => {
    const newRow: SavedVoltageDropRow = {
      id: `vd-${Date.now()}`,
      inputs: {
        tagId: getNextTagId(rows.map(r => r.inputs.tagId)),
        source: '',
        termination: '',
        conduitType: 'PVC Sch 40',
        circuitType: 'AC 3-Phase',
        numParallelSets: 1,
        material: 'Copper',
        ambientTempC: DEFAULT_AMBIENT_TEMP_C
      },
      createdAt: new Date().toISOString()
    };
    persist([...rows, newRow]);
  };

  const handleDeleteRow = (id: string) => {
    persist(rows.filter(r => r.id !== id));
  };

  const handleRenameTag = (id: string, newTagId: string) => {
    const trimmed = newTagId.trim();
    if (!trimmed) return;
    patchRow(id, { tagId: trimmed, tagIdAuto: false });
  };

  const patchFooterNote = (note: string) => {
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, voltageDropFooterNote: note };
    // A footer note adds its own extra printed row — same overflow check every other edit gets.
    const reflowed = reflowVoltageDropTable(updatedLayouts);
    updateLayouts(reflowed, false);
    saveLispToDisk(reflowed);
  };

  const vdValues = rows.map(r => r.inputs.percentVDrop).filter((v): v is number => v !== undefined && !isNaN(v));
  const maxVDrop = vdValues.length > 0 ? Math.max(...vdValues) : null;
  const avgVDrop = vdValues.length > 0 ? vdValues.reduce((a, b) => a + b, 0) / vdValues.length : null;

  // Full root-to-leaf (Transformer -> ... -> EV Charger) cumulative paths, worst first — see
  // computeVoltageDropPaths for why this can catch a violation the per-row MAX Vdrop above
  // can't: every individual segment can pass 2.5% while the whole run still doesn't.
  const voltageDropPaths = computeVoltageDropPaths(rows, splitByCharger, splitBySubPanel);
  const showVoltageDropPaths = voltageDropPaths.some(p => p.segments.length > 1);
  const pathVDropValues = voltageDropPaths.map(p => p.totalPercentVDrop).filter((v): v is number => v !== undefined);
  const maxPathVDrop = pathVDropValues.length > 0 ? Math.max(...pathVDropValues) : null;
  const avgPathVDrop = pathVDropValues.length > 0 ? pathVDropValues.reduce((a, b) => a + b, 0) / pathVDropValues.length : null;

  return (
    <div className="flex flex-col gap-3">
      <SectionTitle action={
        <div className="flex items-center gap-1.5">
          <div className="relative" ref={optionsMenuRef}>
            <button
              type="button"
              onClick={() => setShowOptionsMenu(v => !v)}
              title="Display options (split-by-unit views)"
              className={`flex items-center gap-1 px-2 py-1 border rounded-lg text-[10px] font-mono font-bold transition-all cursor-pointer ${
                splitByCharger || splitBySubPanel
                  ? 'option-block-opened'
                  : 'bg-surface-2 border-border text-ink-muted option-block-hovered'
              }`}
            >
              <Layers className="w-3 h-3" />
              {(splitByCharger || splitBySubPanel) && <span className="w-1.5 h-1.5 rounded-full bg-current" />}
            </button>
            {showOptionsMenu && (
              <div className="absolute right-0 top-full mt-1 z-20 w-60 bg-surface-2 border border-border rounded-lg shadow-xl p-1.5 flex flex-col gap-0.5">
                <label
                  title="Split a combined EV Charger row (termination 'EV CHARGER 01-04') into one row per physical unit (same circuit spec repeated) — also updates the printed VOLTAGE DROP CALCULATIONS table on this sheet"
                  className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-surface cursor-pointer text-[10px] font-mono text-ink"
                >
                  <input type="checkbox" checked={splitByCharger} onChange={e => setSplitByCharger(e.target.checked)} className="accent-accent" />
                  Split by Charger
                </label>
                <label
                  title="Split a combined Sub Panel row (termination 'SUB PANEL 01-04') into one row per physical unit (same circuit spec repeated) — also updates the printed VOLTAGE DROP CALCULATIONS table on this sheet"
                  className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-surface cursor-pointer text-[10px] font-mono text-ink"
                >
                  <input type="checkbox" checked={splitBySubPanel} onChange={e => setSplitBySubPanel(e.target.checked)} className="accent-accent" />
                  Split by Sub Panel
                </label>
              </div>
            )}
          </div>
          <Button variant="ok" onClick={handleAddRow} className="inline-flex items-center gap-1.5 !px-2.5 !py-1">
            <Plus className="w-3.5 h-3.5" />
            Add Row
          </Button>
        </div>
      }>
        Voltage Drop Schedule ({layout.name})
      </SectionTitle>

      {/* Which physical sheet this whole table actually draws on — defaults to wherever it was
          created, but isn't stuck there. Picking a different sheet moves every row there
          immediately (and rebuilds both sheets' blocks to match). */}
      <div className="flex items-center gap-2">
        <label className="text-[9px] uppercase font-mono font-semibold text-ink-muted shrink-0">Sheet</label>
        <select
          value={layout.name}
          onChange={e => handleMoveToSheet(e.target.value)}
          disabled={rows.length === 0}
          title="Move this whole table to a different sheet"
          className={inputCls + " font-bold w-auto disabled:opacity-50"}
        >
          <option value={layout.name}>{layout.name}</option>
          {otherSheetNames.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        <div className="relative ml-auto" ref={addSheetMenuRef}>
          <button
            type="button"
            onClick={() => setShowAddSheetMenu(v => !v)}
            title="Add a new sheet"
            className="flex items-center gap-1 px-1.5 py-0.5 border border-border rounded-lg text-[10px] font-mono font-bold text-ink-muted hover:text-ink hover:border-accent transition-all"
          >
            <Plus className="w-3 h-3" />
            Sheet
          </button>
          {showAddSheetMenu && (
            <div className="absolute right-0 top-full mt-1 z-20 w-64 bg-surface-2 border border-border rounded-lg shadow-xl p-2 flex flex-col gap-1.5">
              {suggestedSheetNames.length > 0 && (
                <select
                  value=""
                  onChange={e => { if (e.target.value) { handleQuickAddSheet(e.target.value); setShowAddSheetMenu(false); } }}
                  title="Add a standard sheet this project doesn't have yet, pre-configured from its own template (e.g. E-03.2's Sheet Title / Voltage Drop Title blocks) — not a blank sheet"
                  className={inputCls + " font-bold"}
                >
                  <option value="">+ Quick Add Sheet…</option>
                  {suggestedSheetNames.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              )}
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newSheetName}
                  onChange={e => setNewSheetName(e.target.value.toUpperCase())}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddSheet(); setShowAddSheetMenu(false); } }}
                  placeholder="e.g. E-03.2"
                  className={inputCls + " flex-1"}
                />
                <button
                  type="button"
                  onClick={() => { handleAddSheet(); setShowAddSheetMenu(false); }}
                  disabled={!newSheetName.trim()}
                  className="px-2 py-1 bg-ok hover:bg-ok disabled:bg-surface disabled:text-ink-muted text-white rounded font-mono font-bold text-[10px] shrink-0"
                >
                  Add
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {overflowsSheet && (
        <div className="flex items-center gap-1.5 border border-gold/50 bg-gold/10 rounded-lg px-3 py-1.5 text-[10px] font-mono text-gold">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            This table runs {overflowAmountIn.toFixed(2)}" past {layout.name}'s bottom margin — move it to another sheet using the "Sheet" picker above, or add a new one.
          </span>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="border border-dashed border-border rounded-xl p-4 text-center text-ink-muted text-xs font-mono italic bg-surface-2/30">
          No rows yet. Click "Add Row" to start building the circuit list (e.g. Utility Transformer → MSEV2 Panel).
        </div>
      ) : (
        <>
        <div className="overflow-x-auto border border-border rounded-lg">
          <table className="w-full text-xs font-mono border-collapse">
            <thead>
              <tr className="bg-surface-2 text-ink-muted uppercase text-[9px]">
                <th className="px-1.5 py-1 border border-border text-left">Source</th>
                <th className="px-1.5 py-1 border border-border text-left">Termination</th>
                <th className="px-1.5 py-1 border border-border text-left">Tag</th>
                <th className="px-1.5 py-1 border border-border text-left">Conduit Type</th>
                <th className="px-1.5 py-1 border border-border text-left">Current</th>
                <th className="px-1.5 py-1 border border-border text-left">Voltage</th>
                <th className="px-1.5 py-1 border border-border text-left">Length (ft)</th>
                <th className="px-1.5 py-1 border border-border text-left"># Sets Parallel</th>
                <th className="px-1.5 py-1 border border-border text-left">Conductor</th>
                <th className="px-1.5 py-1 border border-border text-left">Material</th>
                <th className="px-1.5 py-1 border border-border text-left">R @75°C (Ω/ft)</th>
                <th className="px-1.5 py-1 border border-border text-left">R @2%DB (Ω/ft)</th>
                <th className="px-1.5 py-1 border border-border text-left">%V.Drop</th>
                <th className="px-1.5 py-1 border border-border w-8"></th>
              </tr>
            </thead>
            <tbody>
              {buildVoltageDropDisplayRows(rows, splitByCharger, splitBySubPanel).map(({ row, key, displayTermination, unit }) => {
                const inp = row.inputs;
                const isSplitRow = displayTermination !== inp.termination;
                // Split rows get their own effective length (+ recalculated %V.Drop/resistance) —
                // see resolveVoltageDropDisplayInputs. Falls straight back to `inp` when this row
                // isn't split, or this particular unit has no override yet.
                const displayInputs = resolveVoltageDropDisplayInputs({ row, key, displayTermination, unit });
                const sizeOptions = (inp.material === 'Aluminum' ? aluminumAmpacityTable : copperAmpacityTable).map(r => r.size);
                const isEditingTag = editingTagId === row.id;
                // Only a row auto-generated from a linked equipment node ever has these flags
                // meaningfully set — a hand-added row has no sourceNodeId and its fields must
                // never show as "auto" even though the *Auto flags themselves are undefined.
                const isRowAuto = !!inp.sourceNodeId;
                const isLinkAuto = isRowAuto && inp.linkAuto !== false;
                const isCurrentAuto = isRowAuto && inp.currentAuto !== false;
                const isVoltageAuto = isRowAuto && inp.voltageAuto !== false;
                const isConductorSizeAuto = isRowAuto && inp.conductorSizeAuto !== false;
                const isTagIdAuto = isRowAuto && inp.tagIdAuto !== false;
                const isConduitTypeAuto = isRowAuto && inp.conduitTypeAuto !== false;
                // A manual Conductor override here now pushes straight into the linked Wire
                // Sizing tag's own conductorSizeOverride (see patchConductorSizeRow) — Wire Sizing
                // and Conduit Schedule pick it up immediately, so there's no lasting mismatch to
                // flag. Only surfaced now: whether a link even EXISTS to sync to. Matched by
                // equipmentName the same way resolveDesired (necCalculator.ts) links a Voltage
                // Drop row to its tag.
                const linkedWireCalc = [...allCalculations].reverse().find(c =>
                  wireCalcMatchesTermination(c.inputs.equipmentName, inp.termination || '')
                );
                const conductorSizeUnlinked = !isConductorSizeAuto && !!inp.conductorSize && !linkedWireCalc;
                return (
                  <tr key={key} className="bg-surface-2/40 hover:bg-surface-2/40 transition-all">
                    <td className="px-1.5 py-0.5 border border-border min-w-[140px]">
                      <input
                        type="text"
                        value={inp.source}
                        onChange={e => patchRow(row.id, { source: e.target.value.toUpperCase(), linkAuto: false })}
                        title={isLinkAuto ? "Auto-tracks the linked equipment's name — type to override" : undefined}
                        className={isLinkAuto ? autoInputCls : inputCls}
                      />
                    </td>
                    <td className="px-1.5 py-0.5 border border-border min-w-[140px]">
                      {isSplitRow ? (
                        // Split view (by Charger or by Sub Panel) — this one physical unit's own
                        // label, derived from the shared row's real termination text rather than
                        // a separate editable field, so typing here can never overwrite the
                        // combined range text every other split row for this same tag is still
                        // deriving from.
                        <input
                          type="text"
                          readOnly
                          value={displayTermination}
                          title={`Split by ${displayTermination.toUpperCase().startsWith('SUB PANEL') ? 'Sub Panel' : 'Charger'} view — edit the combined Termination by turning the toggle off first`}
                          className={`${autoInputCls} cursor-not-allowed`}
                        />
                      ) : (
                        <input
                          type="text"
                          value={inp.termination}
                          onChange={e => patchRow(row.id, { termination: e.target.value.toUpperCase(), linkAuto: false })}
                          title={isLinkAuto ? "Auto-tracks the linked equipment's name — type to override" : undefined}
                          className={isLinkAuto ? autoInputCls : inputCls}
                        />
                      )}
                    </td>
                    <td className="px-1.5 py-0.5 border border-border w-16 text-center">
                      {isEditingTag ? (
                        <input
                          type="text"
                          autoFocus
                          value={editingTagValue}
                          onChange={e => setEditingTagValue(e.target.value.toUpperCase())}
                          onBlur={() => { handleRenameTag(row.id, editingTagValue); setEditingTagId(null); }}
                          onKeyDown={e => {
                            if (e.key === 'Enter') { handleRenameTag(row.id, editingTagValue); setEditingTagId(null); }
                            if (e.key === 'Escape') setEditingTagId(null);
                          }}
                          className="w-14 bg-surface-2 border border-ok/60 rounded px-1 py-0.5 text-xs font-mono font-bold text-ink focus:outline-none"
                        />
                      ) : (
                        <span
                          className={`font-bold cursor-context-menu ${isTagIdAuto ? 'text-ok' : 'text-ink'}`}
                          title="Right-click to rename (e.g. 2A for a sibling branch)"
                          onContextMenu={e => { e.preventDefault(); setEditingTagValue(inp.tagId); setEditingTagId(row.id); }}
                        >
                          {inp.tagId}
                        </span>
                      )}
                    </td>
                    <td className="px-1.5 py-0.5 border border-border w-24">
                      <select
                        value={inp.conduitType || 'PVC Sch 40'}
                        onChange={e => patchRow(row.id, { conduitType: e.target.value as ConduitType, conduitTypeAuto: false })}
                        title={isConduitTypeAuto ? "Auto-tracks this equipment's own Wire Sizing tag — pick a value to override" : undefined}
                        className={isConduitTypeAuto ? autoSelectCls : selectCls}
                      >
                        {CONDUIT_TYPES.map(t => <option key={t} value={t}>{CONDUIT_TYPE_LABELS[t]}</option>)}
                      </select>
                    </td>
                    <td className="px-1.5 py-0.5 border border-border w-20">
                      <div className="flex items-center gap-0.5">
                        <input
                          type="number"
                          required
                          value={inp.current === undefined ? '' : roundedCurrentKeys.has(key) ? Math.round(inp.current).toString() : Number.isInteger(inp.current) ? inp.current.toString() : inp.current.toFixed(2)}
                          onChange={e => patchRow(row.id, { current: e.target.value === '' ? undefined : Number(e.target.value), currentAuto: false })}
                          onDoubleClick={() => toggleRoundedCurrent(key)}
                          onContextMenu={e => {
                            if (!isRowAuto) return;
                            e.preventDefault();
                            patchRow(row.id, { current: undefined, currentAuto: true });
                          }}
                          title={`${isCurrentAuto ? "Auto-tracks the linked equipment's own current — type to override." : isRowAuto ? "Manually overridden — click the reset icon (or right-click) to restore auto-tracking." : ""} Double-click to ${roundedCurrentKeys.has(key) ? 'show 2 decimal places' : 'round off'} (display only).`.trim()}
                          className={isCurrentAuto ? autoInputCls : inputCls}
                        />
                        {/* Once overridden there was previously no way back short of deleting the
                            row — clearing the value alone still left currentAuto:false, so a blank
                            cell stayed blank forever even after whatever made it wrong upstream got
                            fixed. A visible icon here, not just the right-click gesture above,
                            since right-click on a number input isn't a reliably discoverable
                            affordance across browsers. */}
                        {isRowAuto && !isCurrentAuto && (
                          <button
                            type="button"
                            onClick={() => patchRow(row.id, { current: undefined, currentAuto: true })}
                            title="Restore auto-tracking"
                            className="shrink-0 text-ink-muted hover:text-ok"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-1.5 py-0.5 border border-border w-16">
                      <input
                        type="number"
                        required
                        value={inp.voltage ?? ''}
                        onChange={e => patchRow(row.id, { voltage: e.target.value === '' ? undefined : Number(e.target.value), voltageAuto: false })}
                        title={isVoltageAuto ? "Auto-tracks the linked equipment's own system voltage — type to override" : undefined}
                        className={isVoltageAuto ? autoInputCls : inputCls}
                      />
                    </td>
                    <td className="px-1.5 py-0.5 border border-border w-20">
                      <input
                        type="number"
                        required
                        value={displayInputs.circuitLengthFt ?? ''}
                        onChange={e => {
                          const val = e.target.value === '' ? undefined : Number(e.target.value);
                          if (unit === undefined) {
                            patchRow(row.id, { circuitLengthFt: val });
                          } else {
                            // Per-unit override — this charger/sub panel's own real run length,
                            // independent of every sibling split row's length (see
                            // VoltageDropRowInputs.unitLengthOverridesFt). Clearing the field drops
                            // the override so this unit falls back to the shared Length above.
                            const nextOverrides = { ...(inp.unitLengthOverridesFt || {}) };
                            if (val === undefined) delete nextOverrides[unit]; else nextOverrides[unit] = val;
                            patchRow(row.id, { unitLengthOverridesFt: nextOverrides });
                          }
                        }}
                        title={unit !== undefined ? "This unit's own run length — defaults to the shared Length until overridden here" : undefined}
                        className={inputCls}
                      />
                    </td>
                    <td className="px-1.5 py-0.5 border border-border w-14">
                      <input type="number" min={1} value={inp.numParallelSets ?? ''} onChange={e => patchRow(row.id, { numParallelSets: e.target.value === '' ? undefined : Number(e.target.value) })} className={inputCls} />
                    </td>
                    <td className="px-1.5 py-0.5 border border-border w-24">
                      <div className="flex items-center gap-1">
                        <select
                          value={inp.conductorSize || ''}
                          onChange={e => {
                            const val = e.target.value;
                            if (val === '') { patchRow(row.id, { conductorSize: undefined, conductorSizeAuto: false }); return; }
                            patchConductorSizeRow(row.id, val);
                          }}
                          title={isConductorSizeAuto
                            ? "Auto-sized from the circuit's current — pick a value to override"
                            : "Manual override — also pushed into this circuit's Wire Sizing tag and Conduit Schedule so all three stay consistent"}
                          className={`${isConductorSizeAuto ? autoSelectCls : selectCls} flex-1 min-w-0`}
                        >
                          <option value="">—</option>
                          {sizeOptions.map(s => <option key={s} value={s}>{s}</option>)}
                        </select>
                        {conductorSizeUnlinked && (
                          <AlertTriangle
                            className="w-3.5 h-3.5 text-gold shrink-0"
                            title="No Wire Sizing tag found with a matching Termination name — this override only affects this Voltage Drop row, nothing to sync it to."
                          />
                        )}
                      </div>
                    </td>
                    <td className="px-1.5 py-0.5 border border-border w-20">
                      <select value={inp.material || 'Copper'} onChange={e => patchRow(row.id, { material: e.target.value as ConductorMaterial })} className={selectCls}>
                        <option value="Copper">Cu</option>
                        <option value="Aluminum">Al</option>
                      </select>
                    </td>
                    <td className="px-1.5 py-0.5 border border-border w-20 text-ink-muted">
                      {displayInputs.baseResistanceOhmsPerFt !== undefined ? displayInputs.baseResistanceOhmsPerFt.toFixed(6) : '—'}
                    </td>
                    <td className="px-1.5 py-0.5 border border-border w-20 text-ink-muted">
                      {displayInputs.resistanceAdjustedOhmsPerFt !== undefined ? displayInputs.resistanceAdjustedOhmsPerFt.toFixed(6) : '—'}
                    </td>
                    <td className={`px-1.5 py-0.5 border border-border w-16 font-bold ${
                      displayInputs.percentVDrop === undefined ? 'text-ink-muted' : displayInputs.percentVDrop <= DEFAULT_VDROP_LIMIT_PERCENT ? 'text-ok' : 'text-danger'
                    }`}>
                      {displayInputs.percentVDrop !== undefined ? `${displayInputs.percentVDrop.toFixed(2)}%` : '—'}
                    </td>
                    <td className="px-1.5 py-0.5 border border-border text-center">
                      <button type="button" title="Delete Row" onClick={() => handleDeleteRow(row.id)} className="text-ink-muted hover:text-danger transition-all">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {vdValues.length > 0 && (
              <tfoot>
                <tr className="bg-surface-2/60">
                  <td colSpan={12} className="px-1.5 py-1 border border-border text-right text-[10px] font-mono font-bold text-ink-muted uppercase">
                    <button
                      type="button"
                      onClick={() => setShowMaxVDrop(!showMaxVDrop)}
                      title={showMaxVDrop ? "Hide the MAX Vdrop row" : "Show the MAX Vdrop row"}
                      className="inline-flex align-middle mr-1.5 text-ink-muted/60 hover:text-ink-muted"
                    >
                      {showMaxVDrop ? <Eye className="w-2 h-2" /> : <EyeOff className="w-2 h-2" />}
                    </button>
                    MAX Vdrop
                  </td>
                  <td colSpan={2} className={`px-1.5 py-1 border border-border font-bold ${!showMaxVDrop ? 'text-ink-muted' : maxVDrop! <= DEFAULT_VDROP_LIMIT_PERCENT ? 'text-ok' : 'text-danger'}`}>
                    {showMaxVDrop ? `${maxVDrop!.toFixed(2)}%` : '—'}
                  </td>
                </tr>
                <tr className="bg-surface-2/60">
                  <td colSpan={12} className="px-1.5 py-1 border border-border text-right text-[10px] font-mono font-bold text-ink-muted uppercase">
                    <button
                      type="button"
                      onClick={() => setShowAvgVDrop(!showAvgVDrop)}
                      title={showAvgVDrop ? "Hide the AVERAGE Vdrop row" : "Show the AVERAGE Vdrop row"}
                      className="inline-flex align-middle mr-1.5 text-ink-muted/60 hover:text-ink-muted"
                    >
                      {showAvgVDrop ? <Eye className="w-2 h-2" /> : <EyeOff className="w-2 h-2" />}
                    </button>
                    AVERAGE Vdrop
                  </td>
                  <td colSpan={2} className={`px-1.5 py-1 border border-border font-bold ${showAvgVDrop ? 'text-ok' : 'text-ink-muted'}`}>
                    {showAvgVDrop ? `${avgVDrop!.toFixed(2)}%` : '—'}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {showVoltageDropPaths && (
          <div className="border border-border rounded-lg overflow-hidden">
            <div
              className="bg-surface-2 px-3 py-2 text-[9px] uppercase font-mono font-semibold text-ink-muted border-b border-border"
              title="Each physical run's full Transformer-to-termination path, lengths and %V.Drop summed across every segment — the end-to-end drop a single row's own %V.Drop can't show"
            >
              Cumulative Path Voltage Drop
            </div>
            <table className="w-full text-xs font-mono border-collapse">
              <thead>
                <tr className="bg-surface-2 text-ink-muted uppercase text-[9px]">
                  <th className="px-1.5 py-1 border border-border text-left">Path</th>
                  <th className="px-1.5 py-1 border border-border text-left w-28">Total Length (ft)</th>
                  <th className="px-1.5 py-1 border border-border text-left w-24">Total %V.Drop</th>
                </tr>
              </thead>
              <tbody>
                {voltageDropPaths.map((p, i) => (
                  <tr key={p.leafKey} className={`bg-surface-2/40 ${i === 0 ? 'border-l-2 border-l-danger' : ''}`}>
                    <td className={`px-1.5 py-0.5 border border-border ${i === 0 ? 'font-bold' : ''}`}>
                      {[p.segments[0]?.source, ...p.segments.map(s => s.termination)].filter(Boolean).join(' → ')}
                    </td>
                    <td className="px-1.5 py-0.5 border border-border">
                      {p.totalLengthFt !== undefined ? p.totalLengthFt.toFixed(0) : '—'}
                    </td>
                    <td className={`px-1.5 py-0.5 border border-border font-bold ${
                      p.totalPercentVDrop === undefined ? 'text-ink-muted' : p.withinLimit ? 'text-ok' : 'text-danger'
                    }`}>
                      {p.totalPercentVDrop !== undefined ? `${p.totalPercentVDrop.toFixed(2)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              {pathVDropValues.length > 0 && (showMaxVDrop || showAvgVDrop) && (
                <tfoot>
                  {showMaxVDrop && (
                    <tr className="bg-surface-2/60">
                      <td colSpan={2} className="px-1.5 py-1 border border-border text-right text-[10px] font-mono font-bold text-ink-muted uppercase">MAX Total Vdrop</td>
                      <td className={`px-1.5 py-1 border border-border font-bold ${maxPathVDrop! <= DEFAULT_VDROP_LIMIT_PERCENT ? 'text-ok' : 'text-danger'}`}>{maxPathVDrop!.toFixed(2)}%</td>
                    </tr>
                  )}
                  {showAvgVDrop && (
                    <tr className="bg-surface-2/60">
                      <td colSpan={2} className="px-1.5 py-1 border border-border text-right text-[10px] font-mono font-bold text-ink-muted uppercase">AVERAGE Total Vdrop</td>
                      <td className="px-1.5 py-1 border border-border text-ok font-bold">{avgPathVDrop!.toFixed(2)}%</td>
                    </tr>
                  )}
                </tfoot>
              )}
            </table>
          </div>
        )}
        </>
      )}

      {/* Optional Footer Note — prints as its own row at the bottom of this sheet's real Voltage
          Drop Calculations table when non-blank; left empty, nothing extra is added. */}
      {rows.length > 0 && (
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Footer Note (optional)</label>
            <input
              type="text"
              value={layout.voltageDropFooterNote || ''}
              onChange={e => patchFooterNote(e.target.value.toUpperCase())}
              placeholder="e.g. WORST-CASE CIRCUIT SHOWN; ALL OTHERS WITHIN LIMIT"
              className={inputCls + " w-full"}
            />
          </div>
        </div>
      )}
    </div>
  );
}
