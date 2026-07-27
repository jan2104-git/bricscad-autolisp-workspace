import React, { useState } from 'react';
import { LayoutConfig } from '../utils/lispGenerator';
import { buildConduitScheduleRow, buildConduitTableGrid, sortByTagId } from '../utils/necCalculator';
import { CalculationInputs } from '../types/nec';
import { CONDUIT_TYPES, ConduitType, INSULATION_TYPES, InsulationType, copperAmpacityTable, aluminumAmpacityTable } from '../utils/necTables';
import { Table, X, Eye } from 'lucide-react';

interface ConduitScheduleProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
  compact?: boolean;
  hidePreview?: boolean; // Input Tab mode — the schedule is entirely computed/derived (no separate input form), so hidden means a placeholder until revealed
}

export default function ConduitSchedule({
  layout,
  layouts,
  selectedLayoutIndex,
  updateLayouts,
  saveLispToDisk,
  compact,
  hidePreview
}: ConduitScheduleProps) {
  const calculations = sortByTagId(layout.calculations || []);

  if (hidePreview) {
    return (
      <div className="flex flex-col items-center justify-center text-slate-500 py-12 text-center bg-slate-950/20 border border-dashed border-slate-800 rounded-lg gap-1.5">
        <Eye className="w-6 h-6 opacity-30 text-sky-400" />
        <p className="italic text-xs font-mono text-slate-400">Right-click "Conduit Schedule" above to preview.</p>
      </div>
    );
  }

  // Right-click an auto-filled Conduit Size cell to unlock manual editing for that row
  const [editingConduitCalcId, setEditingConduitCalcId] = useState<string | null>(null);

  // Right-click a Tag ID to open a combined Wire Size / Wire Type / Conduit Type popup
  const [editPopup, setEditPopup] = useState<{ calcId: string; x: number; y: number } | null>(null);

  const patchTagInputs = (calcId: string, patch: Partial<CalculationInputs>) => {
    const updatedCalcs = calculations.map(c =>
      c.id === calcId ? { ...c, inputs: { ...c.inputs, ...patch } } : c
    );
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = {
      ...layout,
      calculations: updatedCalcs,
      conduitTableData: buildConduitTableGrid(updatedCalcs)
    };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  if (calculations.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center text-slate-500 py-12 text-center bg-slate-950/20 border border-slate-850 rounded-lg">
        <Table className="w-8 h-8 opacity-20 mb-2 text-sky-400" />
        <p className="italic text-xs font-mono text-slate-400">No tags yet — add tags in the Wire Size tab and they'll appear here.</p>
      </div>
    );
  }

  const cellCls = compact ? "px-1.5 py-1" : "px-2 py-2";

  return (
    <div className={compact ? "flex flex-col gap-1.5" : "flex flex-col gap-3"}>
      <h4 className={`font-mono font-bold text-sky-400 uppercase tracking-wider ${compact ? "text-[11px]" : "text-xs"}`}>Conduit Schedule ({layout.name})</h4>
      {!compact && (
        <p className="text-[9px] font-mono text-amber-500">
          Conduit size auto-calculates per NEC Ch. 9 Table 4/5 fill (best-effort published values — verify against your code book). Right-click a size to override it manually.
        </p>
      )}

      <div className="overflow-x-auto border border-slate-800 rounded-lg">
        <table className="w-full text-xs font-mono border-collapse">
          <thead>
            <tr className="bg-slate-900 text-slate-400 uppercase text-[10px]">
              <th className={`${cellCls} border border-slate-800 text-left`}>Tag ID</th>
              <th className={`${cellCls} border border-slate-800 text-left`}>No. of Parallel Run</th>
              <th className={`${cellCls} border border-slate-800 text-left`}>Conduit Size</th>
              <th className={`${cellCls} border border-slate-800 text-left`}>Conductor</th>
              <th className={`${cellCls} border border-slate-800 text-left`}>Neutral</th>
              <th className={`${cellCls} border border-slate-800 text-left`}>Ground</th>
              <th className={`${cellCls} border border-slate-800 text-center w-10`}>Others</th>
            </tr>
          </thead>
          <tbody>
            {calculations.map(calc => {
              const row = buildConduitScheduleRow(calc);
              const isEditingConduit = editingConduitCalcId === calc.id || !row.conduitSizeIsAuto;
              return (
                <tr key={calc.id} className="bg-slate-950/40 hover:bg-slate-900/40 transition-all">
                  <td
                    className={`${cellCls} border border-slate-800 text-slate-200 font-bold whitespace-nowrap cursor-context-menu`}
                    title="Right-click to edit wire size / wire type / conduit type"
                    onContextMenu={e => {
                      e.preventDefault();
                      setEditPopup({ calcId: calc.id, x: e.clientX, y: e.clientY });
                    }}
                  >
                    {row.tagId}
                  </td>
                  <td className={`${cellCls} border border-slate-800 text-slate-300 whitespace-nowrap`}>{row.parallelRuns}</td>
                  <td className={`${cellCls} border border-slate-800`}>
                    <input
                      type="text"
                      readOnly={!isEditingConduit}
                      value={row.conduitSize}
                      onChange={e => patchTagInputs(calc.id, { conduitSize: e.target.value })}
                      onContextMenu={e => {
                        e.preventDefault();
                        if (row.conduitSizeIsAuto) setEditingConduitCalcId(calc.id);
                      }}
                      onBlur={() => {
                        if (editingConduitCalcId === calc.id) setEditingConduitCalcId(null);
                      }}
                      title={row.conduitSizeIsAuto ? 'Auto — right-click to override' : 'Manual override'}
                      placeholder="—"
                      className={`w-full border px-1.5 py-1 rounded text-xs font-mono focus:outline-none ${
                        isEditingConduit
                          ? 'bg-slate-950 border-slate-800/80 text-slate-200 focus:border-emerald-500'
                          : 'bg-slate-900 border-slate-800/50 text-emerald-400 cursor-context-menu'
                      }`}
                    />
                    {!row.conduitSizeIsAuto && (
                      <button
                        type="button"
                        onClick={() => patchTagInputs(calc.id, { conduitSize: undefined })}
                        className="text-[8px] font-mono text-amber-500 hover:underline mt-0.5"
                      >
                        Reset to auto
                      </button>
                    )}
                  </td>
                  {row.installedByOthers ? (
                    <td className={`${cellCls} border border-slate-800`} colSpan={3}>
                      <textarea
                        rows={2}
                        value={row.note}
                        onChange={e => patchTagInputs(calc.id, { installedByOthersNote: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800/80 px-1.5 py-1 rounded text-amber-300 focus:outline-none focus:border-emerald-500 text-[11px] font-mono resize-none"
                      />
                    </td>
                  ) : (
                    <>
                      <td className={`${cellCls} border border-slate-800 text-slate-300 whitespace-nowrap`}>{row.conductor}</td>
                      <td className={`${cellCls} border border-slate-800 text-slate-300 whitespace-nowrap`}>{row.neutral}</td>
                      <td className={`${cellCls} border border-slate-800 text-slate-300 whitespace-nowrap`}>{row.ground}</td>
                    </>
                  )}
                  <td className={`${cellCls} border border-slate-800 text-center`}>
                    <input
                      type="checkbox"
                      title="Installed by utility/others — not sized by this tool"
                      checked={row.installedByOthers}
                      onChange={e => patchTagInputs(calc.id, { installedByOthers: e.target.checked })}
                      className="rounded bg-slate-950 border-slate-800 text-amber-500 focus:ring-0 cursor-pointer"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!compact && (
        <p className="text-[9px] font-mono text-slate-500">"Others" = conductors/conduit installed by utility/others, not sized by this tool.</p>
      )}

      {editPopup && (() => {
        const calc = calculations.find(c => c.id === editPopup.calcId);
        if (!calc) return null;
        const row = buildConduitScheduleRow(calc);
        const sizeOptions = (calc.inputs.material === 'Aluminum' ? aluminumAmpacityTable : copperAmpacityTable).map(r => r.size);
        return (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setEditPopup(null)} />
            <div
              className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-56"
              style={{ top: editPopup.y, left: editPopup.x }}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">TAG {row.tagId}</span>
                <button type="button" onClick={() => setEditPopup(null)} className="text-slate-500 hover:text-slate-200">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div>
                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Wire Size</label>
                <select
                  value={row.conductorSize}
                  onChange={e => patchTagInputs(calc.id, { conductorSizeOverride: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800/80 px-2 py-1 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono"
                >
                  {sizeOptions.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Wire Type</label>
                <select
                  value={row.insulationType}
                  onChange={e => patchTagInputs(calc.id, { insulationType: e.target.value as InsulationType })}
                  className="w-full bg-slate-950 border border-slate-800/80 px-2 py-1 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono"
                >
                  {INSULATION_TYPES.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Conduit Type</label>
                <select
                  value={row.conduitType}
                  onChange={e => patchTagInputs(calc.id, { conduitType: e.target.value as ConduitType, conduitSize: undefined })}
                  className="w-full bg-slate-950 border border-slate-800/80 px-2 py-1 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono"
                >
                  {CONDUIT_TYPES.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>

              {calc.inputs.conductorSizeOverride && (
                <button
                  type="button"
                  onClick={() => patchTagInputs(calc.id, { conductorSizeOverride: undefined })}
                  className="text-[9px] font-mono text-amber-500 hover:underline self-start"
                >
                  Reset wire size to auto
                </button>
              )}
            </div>
          </>
        );
      })()}
    </div>
  );
}
