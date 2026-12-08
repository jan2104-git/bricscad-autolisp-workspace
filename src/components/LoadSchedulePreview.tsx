import React, { useState } from 'react';
import {
  LayoutConfig,
  LoadScheduleTableGrid,
  buildLoadScheduleTableGrid,
  computeLoadScheduleCascadeLayout,
  getLoadSchedulePanels,
  getAllLoadSchedulePanels,
  loadPanelGlobalOffset
} from '../utils/lispGenerator';

interface LoadSchedulePreviewProps {
  layouts: LayoutConfig[];
  defaultSheetName: string;
}

// Renders one buildLoadScheduleTableGrid() result as a real HTML table with merged cells — same
// grid/mergeRanges the LISP generator hands InsertLoadScheduleTable, so this can never show
// different content, column count, or merges than what actually gets drawn in BricsCAD. Columns
// are rendered equal-width (table-layout: fixed, no explicit widths) because the real table does
// the same — total width is fixed regardless of circuit count, split evenly across numCols.
function GridTable({ grid }: { grid: LoadScheduleTableGrid }) {
  // grid.mergeRanges are 0-indexed with row 0 = the title/banner row (handled as its own row
  // below, outside this array) and row 1 = column headers — bodyRows starts at that row 1, so
  // every merge range's row needs -1 to line up with bodyRows' own indexing.
  const bodyRows: string[][] = [grid.columnHeaders, ...grid.dataRows, ...grid.summaryRows];
  const summaryStartIdx = 1 + grid.dataRows.length; // index into bodyRows of the first summary row
  const coveredCells = new Set<string>();
  const mergeAt = new Map<string, { rowSpan: number; colSpan: number }>();
  grid.mergeRanges.forEach(([r0, r1, c0, c1]) => {
    if (r0 === 0) return; // title row — not part of bodyRows, drawn separately below
    const row0 = r0 - 1, row1 = r1 - 1;
    mergeAt.set(`${row0},${c0}`, { rowSpan: row1 - row0 + 1, colSpan: c1 - c0 + 1 });
    for (let r = row0; r <= row1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (r === row0 && c === c0) continue;
        coveredCells.add(`${r},${c}`);
      }
    }
  });

  return (
    <table className="border-collapse text-[9px] font-mono w-full" style={{ tableLayout: 'fixed' }}>
      <tbody>
        <tr>
          <td colSpan={grid.numCols} className="border border-black bg-[#c00000] text-white text-center font-bold py-1 px-1 whitespace-nowrap overflow-hidden text-ellipsis">
            {grid.bannerText}
          </td>
        </tr>
        {bodyRows.map((row, rIdx) => {
          const isHeader = rIdx === 0;
          const isSummary = rIdx >= summaryStartIdx;
          return (
            <tr key={rIdx}>
              {row.map((cell, cIdx) => {
                if (coveredCells.has(`${rIdx},${cIdx}`)) return null;
                const merge = mergeAt.get(`${rIdx},${cIdx}`);
                return (
                  <td
                    key={cIdx}
                    rowSpan={merge?.rowSpan}
                    colSpan={merge?.colSpan}
                    className={`border border-black px-1 py-0.5 text-center overflow-hidden text-ellipsis whitespace-nowrap ${
                      isHeader ? "bg-[#e5e5e5] font-bold uppercase text-black" :
                      isSummary ? "bg-[#f2f2f2] font-bold text-black" :
                      "text-black"
                    }`}
                  >
                    {cell}
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// Preview of every Load Schedule table actually cascaded onto ONE selected sheet — same
// buildLoadScheduleTableGrid/computeLoadScheduleCascadeLayout the LISP generator itself uses, so
// what shows here (table order, divider lines, "LOAD CALCULATION-0N" labels) is a real mockup of
// what BricsCAD will draw, not a rough approximation. Sheet picker defaults to whichever layout
// is currently open, but any sheet with at least one Load Schedule table can be previewed.
export default function LoadSchedulePreview({ layouts, defaultSheetName }: LoadSchedulePreviewProps) {
  const sheetsWithLoadSchedules = layouts.filter(l => getLoadSchedulePanels(l).length > 0);
  const [selectedSheet, setSelectedSheet] = useState(defaultSheetName);

  if (sheetsWithLoadSchedules.length === 0) {
    return (
      <div className="mt-5 pt-4 border-t border-border">
        <p className="text-[10px] uppercase font-mono font-bold text-ink-muted mb-2">Sheet Preview</p>
        <p className="text-xs text-ink-muted italic">No Load Schedule tables exist on any sheet yet.</p>
      </div>
    );
  }

  // Falls back to the first sheet that actually has a Load Schedule if the currently-open sheet
  // (or a previously-selected one) doesn't — e.g. right after a panel's own "Sheet" selector
  // (see PanelLoadSchedule.tsx handleMoveToSheet) moves it off the sheet this was showing.
  const effectiveSheetName = sheetsWithLoadSchedules.some(l => l.name === selectedSheet)
    ? selectedSheet
    : sheetsWithLoadSchedules[0].name;
  const layout = layouts.find(l => l.name === effectiveSheetName)!;
  const panels = getLoadSchedulePanels(layout);
  const allPanelsForGrid = getAllLoadSchedulePanels(layouts);
  const cascade = computeLoadScheduleCascadeLayout(layout, layouts);
  // How many panels precede this sheet's own — see loadPanelGlobalOffset — so a sheet that's a
  // numbering CONTINUATION (not the project's first Load Schedule sheet) shows its own local
  // index-0 panel as "LOAD CALCULATION-04" etc. instead of silently unlabeled, matching the real
  // LISP output.
  const panelGlobalOffset = loadPanelGlobalOffset(layout, layouts);

  return (
    <div className="mt-5 pt-4 border-t border-border">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <label className="text-[10px] uppercase font-mono font-bold text-ink-muted">Sheet Preview</label>
        <select
          value={effectiveSheetName}
          onChange={e => setSelectedSheet(e.target.value)}
          className="bg-surface-2 border border-border px-2 py-1 rounded text-ink font-mono text-xs focus:outline-none focus:border-accent"
        >
          {sheetsWithLoadSchedules.map(l => (
            <option key={l.name} value={l.name}>{l.name}</option>
          ))}
        </select>
        <span className="text-[9px] text-ink-muted font-mono">
          {panels.length} table{panels.length !== 1 ? "s" : ""} on this sheet
          {!cascade && " — position not resolved yet (no starting coordinate on this sheet)"}
        </span>
        {cascade && !cascade.fitsOnSheet && (
          <span className="text-[9px] font-mono font-bold text-gold">
            ⚠ Overflows {effectiveSheetName}'s bottom margin by {cascade.overflowIn.toFixed(2)}" — move a panel or the Voltage Drop table to another sheet
          </span>
        )}
      </div>

      <div className="bg-white rounded-lg border border-border p-4 overflow-x-auto">
        <div className="flex flex-col gap-4" style={{ minWidth: 640 }}>
          {panels.map((p, i) => {
            const grid = buildLoadScheduleTableGrid(p, allPanelsForGrid);
            const globalPanelIndex = panelGlobalOffset + i;
            return (
              <div key={p.id}>
                {globalPanelIndex >= 1 && (
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-[9px] font-mono font-bold text-black/60 uppercase whitespace-nowrap">
                      Load Calculation-{String(globalPanelIndex + 1).padStart(2, "0")}
                    </span>
                    <div className="flex-1 border-t border-black/30" />
                  </div>
                )}
                <GridTable grid={grid} />
                {i < panels.length - 1 && <div className="mt-2 border-t-2 border-black" />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
