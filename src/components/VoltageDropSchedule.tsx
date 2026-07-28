import React, { useState } from 'react';
import { LayoutConfig } from '../utils/lispGenerator';
import { VoltageDropRowInputs, SavedVoltageDropRow, ConductorMaterial } from '../types/nec';
import { sortByTagId, getNextTagId } from '../utils/necCalculator';
import { CONDUIT_TYPES, ConduitType, copperAmpacityTable, aluminumAmpacityTable } from '../utils/necTables';
import { Plus, Trash2 } from 'lucide-react';

interface VoltageDropScheduleProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
}

const inputCls = "w-full bg-slate-950 border border-slate-800/80 px-1.5 py-1 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono";
const selectCls = inputCls + " font-bold";

export default function VoltageDropSchedule({
  layout,
  layouts,
  selectedLayoutIndex,
  updateLayouts,
  saveLispToDisk
}: VoltageDropScheduleProps) {
  const rows = sortByTagId(layout.voltageDropRows || []);

  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editingTagValue, setEditingTagValue] = useState('');

  const persist = (updatedRows: SavedVoltageDropRow[]) => {
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, voltageDropRows: updatedRows };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  const patchRow = (id: string, patch: Partial<VoltageDropRowInputs>) => {
    persist(rows.map(r => r.id === id ? { ...r, inputs: { ...r.inputs, ...patch } } : r));
  };

  const handleAddRow = () => {
    const newRow: SavedVoltageDropRow = {
      id: `vd-${Date.now()}`,
      inputs: {
        tagId: getNextTagId(rows.map(r => r.inputs.tagId)),
        source: '',
        termination: '',
        conduitType: 'PVC Sch 40',
        numParallelSets: 1,
        material: 'Copper'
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
    patchRow(id, { tagId: trimmed });
  };

  const vdValues = rows.map(r => r.inputs.percentVDrop).filter((v): v is number => v !== undefined && !isNaN(v));
  const maxVDrop = vdValues.length > 0 ? Math.max(...vdValues) : null;
  const avgVDrop = vdValues.length > 0 ? vdValues.reduce((a, b) => a + b, 0) / vdValues.length : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider">Voltage Drop Schedule ({layout.name})</h4>
        <button
          type="button"
          onClick={handleAddRow}
          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-mono font-bold text-[10px] uppercase tracking-wider flex items-center gap-1.5 transition-all"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Row
        </button>
      </div>
      <p className="text-[9px] font-mono text-amber-500">
        Each row is one SLD branch (source equipment → termination equipment), not a wire-sizing tag. Resistance, max length and %V.Drop are entered manually for now — formulas per tag to be refined.
      </p>

      {rows.length === 0 ? (
        <div className="border border-dashed border-slate-800 rounded-xl p-4 text-center text-slate-500 text-xs font-mono italic bg-slate-950/30">
          No rows yet. Click "Add Row" to start building the SLD branch list (e.g. Utility Transformer → MSEV2 Panel).
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono border-collapse">
            <thead>
              <tr className="bg-slate-900 text-slate-400 uppercase text-[9px]">
                <th className="px-2 py-2 border border-slate-800 text-left">Source</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Termination</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Tag</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Conduit Type</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Current</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Voltage</th>
                <th className="px-2 py-2 border border-slate-800 text-left"># Sets Parallel</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Conductor</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Material</th>
                <th className="px-2 py-2 border border-slate-800 text-left">R @75°C</th>
                <th className="px-2 py-2 border border-slate-800 text-left">R @2%DB</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Max Length (ft)</th>
                <th className="px-2 py-2 border border-slate-800 text-left">%V.Drop</th>
                <th className="px-2 py-2 border border-slate-800 w-8"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const inp = row.inputs;
                const sizeOptions = (inp.material === 'Aluminum' ? aluminumAmpacityTable : copperAmpacityTable).map(r => r.size);
                const isEditingTag = editingTagId === row.id;
                return (
                  <tr key={row.id} className="bg-slate-950/40 hover:bg-slate-900/40 transition-all">
                    <td className="px-2 py-1 border border-slate-800 min-w-[140px]">
                      <input type="text" value={inp.source} onChange={e => patchRow(row.id, { source: e.target.value })} placeholder="UTILITY TRANSFORMER" className={inputCls} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 min-w-[140px]">
                      <input type="text" value={inp.termination} onChange={e => patchRow(row.id, { termination: e.target.value })} placeholder="MSEV2 PANEL" className={inputCls} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-16 text-center">
                      {isEditingTag ? (
                        <input
                          type="text"
                          autoFocus
                          value={editingTagValue}
                          onChange={e => setEditingTagValue(e.target.value)}
                          onBlur={() => { handleRenameTag(row.id, editingTagValue); setEditingTagId(null); }}
                          onKeyDown={e => {
                            if (e.key === 'Enter') { handleRenameTag(row.id, editingTagValue); setEditingTagId(null); }
                            if (e.key === 'Escape') setEditingTagId(null);
                          }}
                          className="w-14 bg-slate-950 border border-emerald-500/60 rounded px-1 py-0.5 text-xs font-mono font-bold text-slate-100 focus:outline-none"
                        />
                      ) : (
                        <span
                          className="font-bold text-slate-200 cursor-context-menu"
                          title="Right-click to rename (e.g. 2A for a sibling branch)"
                          onContextMenu={e => { e.preventDefault(); setEditingTagValue(inp.tagId); setEditingTagId(row.id); }}
                        >
                          {inp.tagId}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-24">
                      <select value={inp.conduitType || 'PVC Sch 40'} onChange={e => patchRow(row.id, { conduitType: e.target.value as ConduitType })} className={selectCls}>
                        {CONDUIT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-16">
                      <input type="number" value={inp.current ?? ''} onChange={e => patchRow(row.id, { current: e.target.value === '' ? undefined : Number(e.target.value) })} placeholder="A" className={inputCls} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-16">
                      <input type="number" value={inp.voltage ?? ''} onChange={e => patchRow(row.id, { voltage: e.target.value === '' ? undefined : Number(e.target.value) })} placeholder="V" className={inputCls} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-14">
                      <input type="number" min={1} value={inp.numParallelSets ?? ''} onChange={e => patchRow(row.id, { numParallelSets: e.target.value === '' ? undefined : Number(e.target.value) })} className={inputCls} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-24">
                      <select value={inp.conductorSize || ''} onChange={e => patchRow(row.id, { conductorSize: e.target.value })} className={selectCls}>
                        <option value="">—</option>
                        {sizeOptions.map(s => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-20">
                      <select value={inp.material || 'Copper'} onChange={e => patchRow(row.id, { material: e.target.value as ConductorMaterial })} className={selectCls}>
                        <option value="Copper">Cu</option>
                        <option value="Aluminum">Al</option>
                      </select>
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-20">
                      <input type="number" step="any" value={inp.resistanceAt75C ?? ''} onChange={e => patchRow(row.id, { resistanceAt75C: e.target.value === '' ? undefined : Number(e.target.value) })} className={inputCls} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-20">
                      <input type="number" step="any" value={inp.resistanceAt2PctDb ?? ''} onChange={e => patchRow(row.id, { resistanceAt2PctDb: e.target.value === '' ? undefined : Number(e.target.value) })} className={inputCls} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-20">
                      <input type="number" value={inp.maxConductorLengthFt ?? ''} onChange={e => patchRow(row.id, { maxConductorLengthFt: e.target.value === '' ? undefined : Number(e.target.value) })} className={inputCls} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-16">
                      <input type="number" step="any" value={inp.percentVDrop ?? ''} onChange={e => patchRow(row.id, { percentVDrop: e.target.value === '' ? undefined : Number(e.target.value) })} className={`${inputCls} text-emerald-400 font-bold`} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 text-center">
                      <button type="button" title="Delete Row" onClick={() => handleDeleteRow(row.id)} className="text-slate-600 hover:text-rose-400 transition-all">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {vdValues.length > 0 && (
              <tfoot>
                <tr className="bg-slate-900/60">
                  <td colSpan={12} className="px-2 py-1.5 border border-slate-800 text-right text-[10px] font-mono font-bold text-slate-400 uppercase">MAX Vdrop</td>
                  <td colSpan={2} className="px-2 py-1.5 border border-slate-800 text-emerald-400 font-bold">{maxVDrop!.toFixed(2)}%</td>
                </tr>
                <tr className="bg-slate-900/60">
                  <td colSpan={12} className="px-2 py-1.5 border border-slate-800 text-right text-[10px] font-mono font-bold text-slate-400 uppercase">AVERAGE Vdrop</td>
                  <td colSpan={2} className="px-2 py-1.5 border border-slate-800 text-emerald-400 font-bold">{avgVDrop!.toFixed(2)}%</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
}
