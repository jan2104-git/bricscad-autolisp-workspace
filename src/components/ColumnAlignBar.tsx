import React, { useEffect, useState } from 'react';
import { AlignLeft, AlignCenter, AlignRight, Bold, Underline, Type } from 'lucide-react';

type Align = 'left' | 'center' | 'right';

interface ColumnAlignBarProps {
  tableId: string; // key inside src/config/tableFormats.json (e.g. "conduitSchedule")
}

// Inline per-column text-formatting toolbar (justification, bold, underline), backed directly by
// src/config/tableFormats.json via the JSON CONFIG API — the same shared default every project
// draws from, editable right above the table it affects instead of requiring a trip to the JSON
// CONFIG tab.
export default function ColumnAlignBar({ tableId }: ColumnAlignBarProps) {
  const [columns, setColumns] = useState<string[]>([]);
  const [align, setAlign] = useState<Align[]>([]);
  const [bold, setBold] = useState<boolean[]>([]);
  const [underline, setUnderline] = useState<boolean[]>([]);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    fetch('/api/config-file/tableFormats.json')
      .then(r => r.json())
      .then(data => {
        const parsed = JSON.parse(data.content || '{}');
        const entry = parsed[tableId];
        if (entry) {
          setColumns(entry.columns || []);
          setAlign(entry.align || []);
          setBold(entry.bold || []);
          setUnderline(entry.underline || []);
        }
      })
      .catch(err => console.error('Failed to load tableFormats.json:', err));
  }, [tableId]);

  const persist = async (nextAlign: Align[], nextBold: boolean[], nextUnderline: boolean[]) => {
    setSaving(true);
    try {
      const getRes = await fetch('/api/config-file/tableFormats.json');
      const getData = await getRes.json();
      const parsed = JSON.parse(getData.content || '{}');
      parsed[tableId] = { columns, align: nextAlign, bold: nextBold, underline: nextUnderline };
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

  const setColumnAlign = (colIndex: number, value: Align) => {
    const next = [...align];
    next[colIndex] = value;
    setAlign(next);
    persist(next, bold, underline);
  };

  const toggleBold = (colIndex: number) => {
    const next = [...bold];
    next[colIndex] = !next[colIndex];
    setBold(next);
    persist(align, next, underline);
  };

  const toggleUnderline = (colIndex: number) => {
    const next = [...underline];
    next[colIndex] = !next[colIndex];
    setUnderline(next);
    persist(align, bold, next);
  };

  if (columns.length === 0) return null;

  const icons: Record<Align, React.ComponentType<{ className?: string }>> = {
    left: AlignLeft,
    center: AlignCenter,
    right: AlignRight,
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 px-2.5 py-1.5 mb-2 bg-surface-2/60 border border-border rounded-lg text-[10px] font-mono text-ink-muted hover:text-ink hover:border-border transition-all"
      >
        <Type className="w-3 h-3" />
        Column Format
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-surface-2/60 border border-border rounded-lg mb-2 text-[10px] font-mono">
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="text-ink-muted uppercase tracking-wider font-semibold hover:text-ink transition-all"
      >
        Column Format{saving ? ' (saving...)' : ''} ✕
      </button>
      {columns.map((col, i) => (
        <div key={col} className="flex items-center gap-1 bg-surface-2 border border-border rounded-md px-1.5 py-1">
          <span className="text-ink-muted mr-1">{col}</span>
          {(['left', 'center', 'right'] as Align[]).map(a => {
            const Icon = icons[a];
            const active = (align[i] || 'center') === a;
            return (
              <button
                key={a}
                type="button"
                title={a}
                onClick={() => setColumnAlign(i, a)}
                className={`p-1 rounded transition-all ${
                  active ? 'bg-ok text-white' : 'text-ink-muted hover:text-ink hover:bg-surface-2'
                }`}
              >
                <Icon className="w-3 h-3" />
              </button>
            );
          })}
          <span className="w-px h-3.5 bg-surface-2 mx-0.5" />
          <button
            type="button"
            title="Bold"
            onClick={() => toggleBold(i)}
            className={`p-1 rounded transition-all ${
              bold[i] ? 'bg-ok text-white' : 'text-ink-muted hover:text-ink hover:bg-surface-2'
            }`}
          >
            <Bold className="w-3 h-3" />
          </button>
          <button
            type="button"
            title="Underline"
            onClick={() => toggleUnderline(i)}
            className={`p-1 rounded transition-all ${
              underline[i] ? 'bg-ok text-white' : 'text-ink-muted hover:text-ink hover:bg-surface-2'
            }`}
          >
            <Underline className="w-3 h-3" />
          </button>
        </div>
      ))}
    </div>
  );
}
