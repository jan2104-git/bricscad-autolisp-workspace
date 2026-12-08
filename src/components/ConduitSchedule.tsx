import React, { useState, useEffect } from 'react';
import { LayoutConfig, ensureCustomTableBlock } from '../utils/lispGenerator';
import { buildConduitScheduleRow, buildConduitTableGrid, sortByTagId } from '../utils/necCalculator';
import { CalculationInputs } from '../types/nec';
import { CONDUIT_TYPES, CONDUIT_TYPE_LABELS, ConduitType, INSULATION_TYPES, InsulationType, copperAmpacityTable, aluminumAmpacityTable } from '../utils/necTables';
import { Table, X, Eye } from 'lucide-react';
import SectionTitle from './ui/SectionTitle';
import { clampPopupX, clampPopupY } from '../utils/popupPosition';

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

  // Right-click an auto-filled Conduit Size cell to unlock manual editing for that row
  const [editingConduitCalcId, setEditingConduitCalcId] = useState<string | null>(null);

  // Right-click a Tag ID to open a combined Wire Size / Wire Type / Conduit Type popup
  const [editPopup, setEditPopup] = useState<{ calcId: string; x: number; y: number } | null>(null);

  // Auto-syncs conduitTableData and the CONDUIT SCHEDULE (Table) block the moment tags exist
  // (added in the Wire Size tab) — the table shouldn't need this tab opened by hand to reach
  // the drawing.
  useEffect(() => {
    if (calculations.length === 0) return;
    const grid = buildConduitTableGrid(calculations);
    const blocks = ensureCustomTableBlock(layout, ['CONDUIT'], {
      name: 'CONDUIT SCHEDULE (Table)',
      x: 10.625,
      y: 7.0,
      customTableProps: {
        numRows: 5,
        numCols: 6,
        // Total width kept at 1'-7 1/16" (19.0625") — TAG ID/PARALLEL RUNS only ever hold a
        // one/two-digit number, so both are trimmed down and the freed width goes to GROUND,
        // whose single-conductor text ("(1) 6 AWG THHN/THWN-2 (Cu)") was wrapping to 2 lines at
        // the old 2.8926" width. Kept in sync with App.tsx's own "correctColWidths" migration.
        colWidths: [1.7, 2.5, 3.0638, 3.7446, 3.7446, 4.3095],
        headers: ["TAG ID", "PARALLEL RUNS", "CONDUIT SIZE", "CONDUCTOR", "NEUTRAL", "GROUND"]
      }
    });
    const dataChanged = JSON.stringify(layout.conduitTableData) !== JSON.stringify(grid);
    const blocksChanged = blocks !== (layout.blocks || []);
    if (!dataChanged && !blocksChanged) return;
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, conduitTableData: grid, blocks };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layouts, layout.calculations]);

  if (hidePreview) {
    return (
      <div className="flex flex-col items-center justify-center text-ink-muted py-12 text-center bg-surface-2/20 border border-dashed border-border rounded-lg gap-1.5">
        <Eye className="w-6 h-6 opacity-30 text-accent" />
        <p className="italic text-xs font-mono text-ink-muted">Right-click "Conduit Schedule" above to preview.</p>
      </div>
    );
  }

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
      <div className="flex flex-col items-center justify-center text-ink-muted py-12 text-center bg-surface-2/20 border border-border rounded-lg">
        <Table className="w-8 h-8 opacity-20 mb-2 text-accent" />
        <p className="italic text-xs font-mono text-ink-muted">No tags yet — add tags in the Wire Size tab and they'll appear here.</p>
      </div>
    );
  }

  const cellCls = compact ? "px-1.5 py-1" : "px-2 py-2";

  return (
    <div className={compact ? "flex flex-col gap-1.5" : "flex flex-col gap-3"}>
      <SectionTitle className={compact ? "pb-2 mb-2" : undefined}>Conduit Schedule ({layout.name})</SectionTitle>

      <div className="preview-card overflow-x-auto border border-border rounded-lg shadow-lg">
        <table className="w-full text-xs font-mono border-collapse">
          <thead>
            <tr className="bg-surface-2/60 text-ink-muted uppercase text-[10px]">
              <th className={`${cellCls} border border-border text-left`}>Tag ID</th>
              <th className={`${cellCls} border border-border text-left`}>No. of Parallel Run</th>
              <th className={`${cellCls} border border-border text-left`}>Conduit Size</th>
              <th className={`${cellCls} border border-border text-left`}>Conductor</th>
              <th className={`${cellCls} border border-border text-left`}>Neutral</th>
              <th className={`${cellCls} border border-border text-left`}>Ground</th>
              <th className={`${cellCls} border border-border text-center w-10`}>Others</th>
            </tr>
          </thead>
          <tbody>
            {calculations.map(calc => {
              const row = buildConduitScheduleRow(calc);
              const isEditingConduit = editingConduitCalcId === calc.id || !row.conduitSizeIsAuto;
              return (
                <tr key={calc.id} className="hover:bg-white/5 transition-all">
                  <td
                    className={`${cellCls} border border-border text-ink font-bold whitespace-nowrap cursor-context-menu`}
                    title="Right-click to edit wire size / wire type / conduit type"
                    onContextMenu={e => {
                      e.preventDefault();
                      setEditPopup({ calcId: calc.id, x: clampPopupX(e.clientX), y: clampPopupY(e.clientY) });
                    }}
                  >
                    {row.tagId}
                  </td>
                  <td className={`${cellCls} border border-border text-ink whitespace-nowrap`}>{row.parallelRuns}</td>
                  <td className={`${cellCls} border border-border`}>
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
                      className={`w-full border px-1.5 py-1 rounded text-xs font-mono focus:outline-none ${
                        isEditingConduit
                          ? 'bg-surface-2 border-border/80 text-ink focus:border-accent'
                          : 'bg-surface-2 border-border/50 text-ok cursor-context-menu'
                      }`}
                    />
                    {!row.conduitSizeIsAuto && (
                      <button
                        type="button"
                        onClick={() => patchTagInputs(calc.id, { conduitSize: undefined })}
                        className="text-[8px] font-mono text-gold hover:underline mt-0.5"
                      >
                        Reset to auto
                      </button>
                    )}
                  </td>
                  {row.installedByOthers ? (
                    <td className={`${cellCls} border border-border`} colSpan={3}>
                      <textarea
                        rows={2}
                        value={row.note}
                        onChange={e => patchTagInputs(calc.id, { installedByOthersNote: e.target.value.toUpperCase() })}
                        className="w-full bg-surface-2 border border-border/80 px-1.5 py-1 rounded text-gold focus:outline-none focus:border-accent text-[11px] font-mono resize-none"
                      />
                    </td>
                  ) : (
                    <>
                      {/* Conductor/Neutral/Ground all open the same edit popup as Tag ID — Wire
                          Type and Ground Size live there too, so a right-click on any of these
                          three cells reaches every editable field for this tag in one place. */}
                      <td
                        className={`${cellCls} border border-border text-ink whitespace-nowrap cursor-context-menu`}
                        title="Right-click to edit wire size / wire type / conduit type"
                        onContextMenu={e => { e.preventDefault(); setEditPopup({ calcId: calc.id, x: clampPopupX(e.clientX), y: clampPopupY(e.clientY) }); }}
                      >
                        {row.conductor}
                      </td>
                      <td
                        className={`${cellCls} border border-border text-ink whitespace-nowrap cursor-context-menu`}
                        title="Right-click to edit neutral size"
                        onContextMenu={e => { e.preventDefault(); setEditPopup({ calcId: calc.id, x: clampPopupX(e.clientX), y: clampPopupY(e.clientY) }); }}
                      >
                        {row.neutral}
                      </td>
                      <td
                        className={`${cellCls} border border-border text-ink whitespace-nowrap cursor-context-menu`}
                        title="Right-click to edit ground size"
                        onContextMenu={e => { e.preventDefault(); setEditPopup({ calcId: calc.id, x: clampPopupX(e.clientX), y: clampPopupY(e.clientY) }); }}
                      >
                        {row.ground}
                      </td>
                    </>
                  )}
                  <td className={`${cellCls} border border-border text-center`}>
                    <input
                      type="checkbox"
                      title="Installed by utility/others — not sized by this tool"
                      checked={row.installedByOthers}
                      onChange={e => patchTagInputs(calc.id, { installedByOthers: e.target.checked })}
                      className="rounded bg-surface-2 border-border text-gold focus:ring-0 cursor-pointer"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!compact && (
        <p className="text-[9px] font-mono text-ink-muted">"Installed by Utility/Others" = conductors/conduit installed by utility/others, not sized by this tool.</p>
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
              className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-56"
              style={{ top: editPopup.y, left: editPopup.x }}
            >
              <div className="flex items-center justify-between border-b border-border pb-1.5">
                <span className="text-[10px] font-mono font-bold text-ok uppercase">TAG {row.tagId}</span>
                <button type="button" onClick={() => setEditPopup(null)} className="text-ink-muted hover:text-ink">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div>
                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Wire Size</label>
                <select
                  value={row.conductorSize}
                  onChange={e => patchTagInputs(calc.id, { conductorSizeOverride: e.target.value })}
                  className="w-full bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono"
                >
                  {sizeOptions.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Wire Type</label>
                <select
                  value={row.insulationType}
                  onChange={e => patchTagInputs(calc.id, { insulationType: e.target.value as InsulationType })}
                  className="w-full bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono"
                >
                  {INSULATION_TYPES.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Neutral</label>
                <select
                  value={calc.inputs.neutralOption}
                  onChange={e => patchTagInputs(calc.id, { neutralOption: e.target.value as CalculationInputs['neutralOption'] })}
                  className="w-full bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono"
                >
                  <option value="NONE">NONE</option>
                  <option value="Same as conductor">Same as conductor</option>
                  <option value="Custom">Custom</option>
                </select>
                {calc.inputs.neutralOption === 'Custom' && (
                  <select
                    value={calc.inputs.neutralSizeCustom || row.conductorSize}
                    onChange={e => patchTagInputs(calc.id, { neutralSizeCustom: e.target.value })}
                    className="w-full bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono mt-1"
                  >
                    {sizeOptions.map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Ground Size</label>
                <select
                  value={(calc.inputs.groundSize || calc.outputs.groundSize) === 'NONE' ? 'NONE' : (calc.inputs.groundSize || calc.outputs.groundSize)}
                  onChange={e => patchTagInputs(calc.id, { groundSize: e.target.value })}
                  className="w-full bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono"
                >
                  <option value="NONE">NONE</option>
                  {sizeOptions.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                {calc.inputs.groundSize && (
                  <button
                    type="button"
                    onClick={() => patchTagInputs(calc.id, { groundSize: undefined })}
                    className="text-[9px] font-mono text-gold hover:underline self-start mt-1"
                  >
                    Reset ground size to auto
                  </button>
                )}
              </div>

              <div>
                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Conduit Type</label>
                <div
                  title="Set in Wire Calculations, not editable here"
                  className="w-full bg-surface-2/60 border border-border/60 px-2 py-1 rounded text-ink-muted text-xs font-mono"
                >
                  {CONDUIT_TYPE_LABELS[row.conduitType]}
                </div>
              </div>

              {calc.inputs.conductorSizeOverride && (
                <button
                  type="button"
                  onClick={() => patchTagInputs(calc.id, { conductorSizeOverride: undefined })}
                  className="text-[9px] font-mono text-gold hover:underline self-start"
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
