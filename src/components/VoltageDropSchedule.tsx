import React, { useState, useEffect } from 'react';
import { LayoutConfig, ensureCustomTableBlock } from '../utils/lispGenerator';
import { VoltageDropRowInputs, SavedVoltageDropRow, ConductorMaterial } from '../types/nec';
import { sortByTagId, getNextTagId, syncVoltageDropRowsFromEquipment } from '../utils/necCalculator';
import { CONDUIT_TYPES, CONDUIT_TYPE_LABELS, ConduitType, copperAmpacityTable, aluminumAmpacityTable } from '../utils/necTables';
import { calculateVoltageDrop, DEFAULT_AMBIENT_TEMP_C, DEFAULT_VDROP_LIMIT_PERCENT } from '../utils/voltageDropCalculator';
import SectionTitle from './ui/SectionTitle';
import Button from './ui/Button';
import { Plus, Trash2 } from 'lucide-react';

interface VoltageDropScheduleProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
  onNavigateToSheet?: (sheetName: string) => void; // switches the Sheet picker to wherever the table's real rows already live
  notesLibrary?: string[]; // Template Manager > Notes Library — quick-pick source for the optional Footer Note row below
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
  onNavigateToSheet,
  notesLibrary
}: VoltageDropScheduleProps) {
  const rows = sortByTagId(layout.voltageDropRows || []);

  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editingTagValue, setEditingTagValue] = useState('');
  const [newSheetName, setNewSheetName] = useState('');

  // "VOLTAGE DROP" custom table block this sheet needs the moment a row exists on it, so Sheet
  // Manager and the AutoLISP output stay in sync with the calc tab.
  const voltageDropBlockDefaults = {
    name: 'VOLTAGE DROP CALCULATIONS SCHEDULE (Table)',
    x: 14.5,
    y: 19.5,
    customTableProps: {
      numRows: 5,
      numCols: 13,
      // Every column the web tab itself shows (see buildVoltageDropTableRows in lispGenerator.ts)
      // — total width kept at 2'-5 11/16" (29.6875"), same convention as before.
      colWidths: [3.7, 3.7, 1.3, 2.4, 1.6, 1.6, 1.9, 1.8, 2.5, 1.3, 2.6, 2.6, 2.6875],
      headers: ["SOURCE", "TERMINATION", "TAG", "CONDUIT TYPE", "CURRENT", "VOLTAGE", "LENGTH (FT)", "# SETS PARALLEL", "CONDUCTOR", "MATERIAL", "R @75°C (Ω/FT)", "R @2%DB (Ω/FT)", "%V.DROP"]
    }
  };

  const persist = (updatedRows: SavedVoltageDropRow[]) => {
    const updatedLayouts = [...layouts];
    const blocks = updatedRows.length === 0 ? (layout.blocks || []) : ensureCustomTableBlock(layout, ['VOLTAGE', 'DROP'], voltageDropBlockDefaults);
    updatedLayouts[selectedLayoutIndex] = { ...layout, voltageDropRows: updatedRows, blocks };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  // Self-heals sheets whose rows were created/edited before this auto-block-adding logic
  // existed — persist() above only fires when the auto-computed rows actually change, so
  // already-populated rows would otherwise never get their table block backfilled. This runs
  // unconditionally on the block's presence, independent of that data-changed gate.
  useEffect(() => {
    if (rows.length === 0) return;
    const hasBlock = (layout.blocks || []).some(b => b.isCustomTable && b.name.toUpperCase().includes('VOLTAGE') && b.name.toUpperCase().includes('DROP'));
    if (hasBlock) return;
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: ensureCustomTableBlock(layout, ['VOLTAGE', 'DROP'], voltageDropBlockDefaults) };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layouts, rows.length]);

  // Auto-populates one row per NEW-status equipment connection (Equipment Details, E-03) — see
  // syncVoltageDropRowsFromEquipment for exactly which fields stay auto vs. manual. allRows spans
  // every sheet so a connection already covered elsewhere never gets a duplicate row here.
  const e03Nodes = layouts.find(l => l.name === 'E-03')?.sldEquipment?.nodes || [];
  const allRows = layouts.flatMap(l => l.voltageDropRows || []);
  const allCalculations = layouts.flatMap(l => l.calculations || []);
  const syncKey = JSON.stringify({
    rows: rows.map(r => ({
      id: r.id, sourceNodeId: r.inputs.sourceNodeId, source: r.inputs.source, termination: r.inputs.termination,
      current: r.inputs.current, voltage: r.inputs.voltage, conductorSize: r.inputs.conductorSize, material: r.inputs.material,
      conduitType: r.inputs.conduitType, tagId: r.inputs.tagId,
      linkAuto: r.inputs.linkAuto, currentAuto: r.inputs.currentAuto, voltageAuto: r.inputs.voltageAuto,
      conductorSizeAuto: r.inputs.conductorSizeAuto, tagIdAuto: r.inputs.tagIdAuto, conduitTypeAuto: r.inputs.conduitTypeAuto
    })),
    e03Nodes: e03Nodes.map(n => ({
      id: n.id, kind: n.kind, connectedToId: n.connectedToId, name: n.name, tagName: n.tagName, status: n.status,
      systemVoltage: n.systemVoltage, breakerRatingAmps: n.breakerRatingAmps, chargerCurrentAmps: n.chargerCurrentAmps, chargerCount: n.chargerCount
    })),
    otherSheetsAutoIds: allRows.filter(r => !rows.some(x => x.id === r.id) && r.inputs.sourceNodeId).map(r => r.inputs.sourceNodeId),
    wireCalcs: allCalculations.map(c => ({ equipmentName: c.inputs.equipmentName, conduitType: c.inputs.conduitType }))
  });
  useEffect(() => {
    const { rows: updatedRows, changed } = syncVoltageDropRowsFromEquipment(rows, e03Nodes, allRows, allCalculations);
    if (!changed) return;
    persist(updatedRows);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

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
    updatedLayouts[selectedLayoutIndex] = { ...layout, voltageDropRows: [] };
    updatedLayouts[targetIdx] = {
      ...targetLayout,
      voltageDropRows: targetRows,
      blocks: ensureCustomTableBlock(targetLayout, ['VOLTAGE', 'DROP'], voltageDropBlockDefaults)
    };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  const otherSheetNames = layouts.map(l => l.name).filter(n => n !== layout.name);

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
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  const vdValues = rows.map(r => r.inputs.percentVDrop).filter((v): v is number => v !== undefined && !isNaN(v));
  const maxVDrop = vdValues.length > 0 ? Math.max(...vdValues) : null;
  const avgVDrop = vdValues.length > 0 ? vdValues.reduce((a, b) => a + b, 0) / vdValues.length : null;

  return (
    <div className="flex flex-col gap-3">
      <SectionTitle action={
        <Button variant="ok" onClick={handleAddRow} className="inline-flex items-center gap-1.5 !px-3 !py-1.5">
          <Plus className="w-3.5 h-3.5" />
          Add Row
        </Button>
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
          className={inputCls + " font-bold w-auto disabled:opacity-50"}
        >
          <option value={layout.name}>{layout.name}</option>
          {otherSheetNames.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        <span className="text-[9px] font-mono text-ink-muted">Move this whole table to a different sheet</span>
        <div className="flex items-center gap-1.5 ml-auto">
          <input
            type="text"
            value={newSheetName}
            onChange={e => setNewSheetName(e.target.value.toUpperCase())}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddSheet(); } }}
            className={inputCls + " w-28"}
          />
          <button
            type="button"
            onClick={handleAddSheet}
            disabled={!newSheetName.trim()}
            className="px-2.5 py-1.5 bg-ok hover:bg-ok disabled:bg-surface-2 disabled:text-ink-muted text-white rounded-lg font-mono font-bold text-[10px] uppercase tracking-wider flex items-center gap-1 transition-all shrink-0"
          >
            <Plus className="w-3 h-3" />
            Add Sheet
          </button>
        </div>
      </div>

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
                <th className="px-2 py-2 border border-border text-left">Source</th>
                <th className="px-2 py-2 border border-border text-left">Termination</th>
                <th className="px-2 py-2 border border-border text-left">Tag</th>
                <th className="px-2 py-2 border border-border text-left">Conduit Type</th>
                <th className="px-2 py-2 border border-border text-left">Current</th>
                <th className="px-2 py-2 border border-border text-left">Voltage</th>
                <th className="px-2 py-2 border border-border text-left">Length (ft)</th>
                <th className="px-2 py-2 border border-border text-left"># Sets Parallel</th>
                <th className="px-2 py-2 border border-border text-left">Conductor</th>
                <th className="px-2 py-2 border border-border text-left">Material</th>
                <th className="px-2 py-2 border border-border text-left">R @75°C (Ω/ft)</th>
                <th className="px-2 py-2 border border-border text-left">R @2%DB (Ω/ft)</th>
                <th className="px-2 py-2 border border-border text-left">%V.Drop</th>
                <th className="px-2 py-2 border border-border w-8"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const inp = row.inputs;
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
                return (
                  <tr key={row.id} className="bg-surface-2/40 hover:bg-surface-2/40 transition-all">
                    <td className="px-2 py-1 border border-border min-w-[140px]">
                      <input
                        type="text"
                        value={inp.source}
                        onChange={e => patchRow(row.id, { source: e.target.value.toUpperCase(), linkAuto: false })}
                        title={isLinkAuto ? "Auto-tracks the linked equipment's name — type to override" : undefined}
                        className={isLinkAuto ? autoInputCls : inputCls}
                      />
                    </td>
                    <td className="px-2 py-1 border border-border min-w-[140px]">
                      <input
                        type="text"
                        value={inp.termination}
                        onChange={e => patchRow(row.id, { termination: e.target.value.toUpperCase(), linkAuto: false })}
                        title={isLinkAuto ? "Auto-tracks the linked equipment's name — type to override" : undefined}
                        className={isLinkAuto ? autoInputCls : inputCls}
                      />
                    </td>
                    <td className="px-2 py-1 border border-border w-16 text-center">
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
                    <td className="px-2 py-1 border border-border w-24">
                      <select
                        value={inp.conduitType || 'PVC Sch 40'}
                        onChange={e => patchRow(row.id, { conduitType: e.target.value as ConduitType, conduitTypeAuto: false })}
                        title={isConduitTypeAuto ? "Auto-tracks this equipment's own Wire Sizing tag — pick a value to override" : undefined}
                        className={isConduitTypeAuto ? autoSelectCls : selectCls}
                      >
                        {CONDUIT_TYPES.map(t => <option key={t} value={t}>{CONDUIT_TYPE_LABELS[t]}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1 border border-border w-16">
                      <input
                        type="number"
                        required
                        value={inp.current ?? ''}
                        onChange={e => patchRow(row.id, { current: e.target.value === '' ? undefined : Number(e.target.value), currentAuto: false })}
                        title={isCurrentAuto ? "Auto-tracks the linked equipment's own current — type to override" : undefined}
                        className={isCurrentAuto ? autoInputCls : inputCls}
                      />
                    </td>
                    <td className="px-2 py-1 border border-border w-16">
                      <input
                        type="number"
                        required
                        value={inp.voltage ?? ''}
                        onChange={e => patchRow(row.id, { voltage: e.target.value === '' ? undefined : Number(e.target.value), voltageAuto: false })}
                        title={isVoltageAuto ? "Auto-tracks the linked equipment's own system voltage — type to override" : undefined}
                        className={isVoltageAuto ? autoInputCls : inputCls}
                      />
                    </td>
                    <td className="px-2 py-1 border border-border w-20">
                      <input type="number" required value={inp.circuitLengthFt ?? ''} onChange={e => patchRow(row.id, { circuitLengthFt: e.target.value === '' ? undefined : Number(e.target.value) })} className={inputCls} />
                    </td>
                    <td className="px-2 py-1 border border-border w-14">
                      <input type="number" min={1} value={inp.numParallelSets ?? ''} onChange={e => patchRow(row.id, { numParallelSets: e.target.value === '' ? undefined : Number(e.target.value) })} className={inputCls} />
                    </td>
                    <td className="px-2 py-1 border border-border w-24">
                      <select
                        value={inp.conductorSize || ''}
                        onChange={e => patchRow(row.id, { conductorSize: e.target.value, conductorSizeAuto: false })}
                        title={isConductorSizeAuto ? "Auto-sized from the circuit's current — pick a value to override" : undefined}
                        className={isConductorSizeAuto ? autoSelectCls : selectCls}
                      >
                        <option value="">—</option>
                        {sizeOptions.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1 border border-border w-20">
                      <select value={inp.material || 'Copper'} onChange={e => patchRow(row.id, { material: e.target.value as ConductorMaterial })} className={selectCls}>
                        <option value="Copper">Cu</option>
                        <option value="Aluminum">Al</option>
                      </select>
                    </td>
                    <td className="px-2 py-1 border border-border w-20 text-ink-muted">
                      {inp.baseResistanceOhmsPerFt !== undefined ? inp.baseResistanceOhmsPerFt.toFixed(6) : '—'}
                    </td>
                    <td className="px-2 py-1 border border-border w-20 text-ink-muted">
                      {inp.resistanceAdjustedOhmsPerFt !== undefined ? inp.resistanceAdjustedOhmsPerFt.toFixed(6) : '—'}
                    </td>
                    <td className={`px-2 py-1 border border-border w-16 font-bold ${
                      inp.percentVDrop === undefined ? 'text-ink-muted' : inp.percentVDrop <= DEFAULT_VDROP_LIMIT_PERCENT ? 'text-ok' : 'text-danger'
                    }`}>
                      {inp.percentVDrop !== undefined ? `${inp.percentVDrop.toFixed(2)}%` : '—'}
                    </td>
                    <td className="px-2 py-1 border border-border text-center">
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
                  <td colSpan={12} className="px-2 py-1.5 border border-border text-right text-[10px] font-mono font-bold text-ink-muted uppercase">MAX Vdrop</td>
                  <td colSpan={2} className={`px-2 py-1.5 border border-border font-bold ${maxVDrop! <= DEFAULT_VDROP_LIMIT_PERCENT ? 'text-ok' : 'text-danger'}`}>{maxVDrop!.toFixed(2)}%</td>
                </tr>
                <tr className="bg-surface-2/60">
                  <td colSpan={12} className="px-2 py-1.5 border border-border text-right text-[10px] font-mono font-bold text-ink-muted uppercase">AVERAGE Vdrop</td>
                  <td colSpan={2} className="px-2 py-1.5 border border-border text-ok font-bold">{avgVDrop!.toFixed(2)}%</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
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
          {notesLibrary && notesLibrary.length > 0 && (
            <select
              value=""
              onChange={e => { if (e.target.value) patchFooterNote(e.target.value); }}
              className={inputCls + " font-bold max-w-[160px]"}
              title="Insert from Notes Library"
            >
              <option value="">+ From Library…</option>
              {notesLibrary.map((note, idx) => (
                <option key={idx} value={note}>{note.slice(0, 45)}{note.length > 45 ? "…" : ""}</option>
              ))}
            </select>
          )}
        </div>
      )}
    </div>
  );
}
