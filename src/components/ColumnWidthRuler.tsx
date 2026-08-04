import React, { useEffect, useRef, useState } from 'react';
import { GripVertical, Ruler } from 'lucide-react';

interface ColumnWidthRulerProps {
  tableId: string; // key inside src/config/tableFormats.json (e.g. "conduitSchedule")
}

const MIN_COL_WIDTH = 0.5; // inches — a column can never be dragged narrower than this

// Excel-style column-width ruler: drag the handle between two column segments to resize them —
// growing one shrinks its immediate neighbor by the same amount, so the table's total width
// (fixed for the physical CAD sheet) never changes. Backed by src/config/tableFormats.json's
// colWidths, which lispGenerator.ts reads in place of each table's own static customTableProps.
export default function ColumnWidthRuler({ tableId }: ColumnWidthRulerProps) {
  const [columns, setColumns] = useState<string[]>([]);
  const [colWidths, setColWidths] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; widths: number[] } | null>(null);

  useEffect(() => {
    fetch('/api/config-file/tableFormats.json')
      .then(r => r.json())
      .then(data => {
        const parsed = JSON.parse(data.content || '{}');
        const entry = parsed[tableId];
        if (entry) {
          setColumns(entry.columns || []);
          setColWidths(entry.colWidths || []);
        }
      })
      .catch(err => console.error('Failed to load tableFormats.json:', err));
  }, [tableId]);

  const persist = async (nextWidths: number[]) => {
    setSaving(true);
    try {
      const getRes = await fetch('/api/config-file/tableFormats.json');
      const getData = await getRes.json();
      const parsed = JSON.parse(getData.content || '{}');
      parsed[tableId] = { ...parsed[tableId], colWidths: nextWidths.map(w => Math.round(w * 10000) / 10000) };
      await fetch('/api/config-file/tableFormats.json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: JSON.stringify(parsed, null, 2) }),
      });
    } catch (err) {
      console.error('Failed to save tableFormats.json:', err);
    } finally {
      setSaving(false);
    }
  };

  const totalWidth = colWidths.reduce((s, w) => s + w, 0);

  const handlePointerDown = (index: number, e: React.PointerEvent) => {
    e.preventDefault();
    setDragIndex(index);
    dragStartRef.current = { x: e.clientX, widths: [...colWidths] };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (dragIndex === null || !dragStartRef.current || !barRef.current) return;
    const barPx = barRef.current.getBoundingClientRect().width;
    const deltaPx = e.clientX - dragStartRef.current.x;
    const deltaIn = (deltaPx / barPx) * totalWidth;
    const startWidths = dragStartRef.current.widths;
    const left = startWidths[dragIndex];
    const right = startWidths[dragIndex + 1];
    // Clamp so neither side goes below the minimum — growing one always shrinks the other by
    // the exact same amount, keeping the table's total width fixed.
    const clampedDelta = Math.max(MIN_COL_WIDTH - left, Math.min(right - MIN_COL_WIDTH, deltaIn));
    const next = [...startWidths];
    next[dragIndex] = left + clampedDelta;
    next[dragIndex + 1] = right - clampedDelta;
    setColWidths(next);
  };

  const endDrag = () => {
    if (dragIndex === null) return;
    setDragIndex(null);
    dragStartRef.current = null;
    persist(colWidths);
  };

  if (columns.length === 0) return null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 px-2.5 py-1.5 mb-2 bg-surface-2/60 border border-border rounded-lg text-[10px] font-mono text-ink-muted hover:text-ink hover:border-border transition-all"
      >
        <Ruler className="w-3 h-3" />
        Column Widths
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-1.5 px-3 py-2.5 bg-surface-2/60 border border-border rounded-lg mb-2 text-[10px] font-mono">
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="text-ink-muted uppercase tracking-wider font-semibold hover:text-ink transition-all text-left"
      >
        Column Widths{saving ? ' (saving...)' : ''} ✕
      </button>
      <div ref={barRef} className="relative flex h-8 rounded overflow-visible select-none">
        {columns.map((col, i) => (
          <div
            key={col}
            className="relative flex items-center justify-center bg-surface-2 border border-border first:rounded-l last:rounded-r overflow-hidden"
            style={{ width: `${(colWidths[i] / totalWidth) * 100}%` }}
            title={`${col}: ${colWidths[i]?.toFixed(2)}"`}
          >
            <span className="text-ink-muted truncate px-1">{colWidths[i]?.toFixed(2)}"</span>
            {i < columns.length - 1 && (
              <div
                onPointerDown={e => handlePointerDown(i, e)}
                onPointerMove={handlePointerMove}
                onPointerUp={endDrag}
                className={`absolute right-0 top-0 h-full w-2.5 -mr-1.5 flex items-center justify-center cursor-col-resize z-10 ${
                  dragIndex === i ? 'text-ok' : 'text-ink-muted hover:text-ok'
                }`}
              >
                <GripVertical className="w-3 h-3" />
              </div>
            )}
          </div>
        ))}
      </div>
      <span className="text-ink-muted italic">Drag a handle to resize — the neighboring column always gives/takes the same amount, so the total ({totalWidth.toFixed(2)}") never changes.</span>
    </div>
  );
}
