import React, { useEffect, useState } from 'react';
import { Bold, Underline, Type } from 'lucide-react';

interface MtextFormatBarProps {
  blockId: string; // key inside src/config/mtextFormats.json (e.g. "wireCalculation")
}

// Inline bold/underline toggle for a whole generated MTEXT block, backed directly by
// src/config/mtextFormats.json via the JSON CONFIG API — same shared default every project draws
// from, editable right above the calculation text it affects.
export default function MtextFormatBar({ blockId }: MtextFormatBarProps) {
  const [bold, setBoldState] = useState(false);
  const [underline, setUnderlineState] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    fetch('/api/config-file/mtextFormats.json')
      .then(r => r.json())
      .then(data => {
        const parsed = JSON.parse(data.content || '{}');
        const entry = parsed[blockId];
        if (entry) {
          setBoldState(!!entry.bold);
          setUnderlineState(!!entry.underline);
        }
        setLoaded(true);
      })
      .catch(err => console.error('Failed to load mtextFormats.json:', err));
  }, [blockId]);

  const persist = async (nextBold: boolean, nextUnderline: boolean) => {
    setSaving(true);
    try {
      const getRes = await fetch('/api/config-file/mtextFormats.json');
      const getData = await getRes.json();
      const parsed = JSON.parse(getData.content || '{}');
      parsed[blockId] = { ...parsed[blockId], bold: nextBold, underline: nextUnderline };
      await fetch('/api/config-file/mtextFormats.json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: JSON.stringify(parsed, null, 2) }),
      });
    } catch (err) {
      console.error('Failed to save mtextFormats.json:', err);
    } finally {
      setSaving(false);
    }
  };

  if (!loaded) return null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 px-2.5 py-1.5 mb-2 bg-surface-2/60 border border-border rounded-lg text-[10px] font-mono text-ink-muted hover:text-ink hover:border-border transition-all"
      >
        <Type className="w-3 h-3" />
        Text Format
      </button>
    );
  }

  return (
    <div className="flex items-center gap-2 px-3 py-2 bg-surface-2/60 border border-border rounded-lg mb-2 text-[10px] font-mono">
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="text-ink-muted uppercase tracking-wider font-semibold hover:text-ink transition-all"
      >
        Text Format{saving ? ' (saving...)' : ''} ✕
      </button>
      <button
        type="button"
        title="Bold"
        onClick={() => { const next = !bold; setBoldState(next); persist(next, underline); }}
        className={`p-1 rounded transition-all ${
          bold ? 'bg-ok text-white' : 'text-ink-muted hover:text-ink hover:bg-surface-2'
        }`}
      >
        <Bold className="w-3 h-3" />
      </button>
      <button
        type="button"
        title="Underline"
        onClick={() => { const next = !underline; setUnderlineState(next); persist(bold, next); }}
        className={`p-1 rounded transition-all ${
          underline ? 'bg-ok text-white' : 'text-ink-muted hover:text-ink hover:bg-surface-2'
        }`}
      >
        <Underline className="w-3 h-3" />
      </button>
    </div>
  );
}
