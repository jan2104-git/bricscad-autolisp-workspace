import React, { useRef } from 'react';
import { Bold, Italic, Underline, Strikethrough, Type } from 'lucide-react';

interface RichMtextEditorProps {
  value: string;
  onChange: (next: string) => void;
  rows?: number;
  className?: string;
  hideToolbar?: boolean;
}

// ACI (AutoCAD Color Index) presets — the standard palette used throughout AutoCAD/BricsCAD's
// own color picker, not arbitrary hex values, so \C<n>; codes match what a drafter already expects.
const COLOR_PRESETS: { name: string; aci: number; swatch: string }[] = [
  { name: 'Default', aci: 256, swatch: '#e2e8f0' },
  { name: 'Red', aci: 1, swatch: '#ff0000' },
  { name: 'Yellow', aci: 2, swatch: '#ffff00' },
  { name: 'Green', aci: 3, swatch: '#00ff00' },
  { name: 'Cyan', aci: 4, swatch: '#00ffff' },
  { name: 'Blue', aci: 5, swatch: '#0000ff' },
  { name: 'Magenta', aci: 6, swatch: '#ff00ff' },
];

const SIZE_PRESETS = [
  { label: '0.5x', mult: 0.5 },
  { label: '0.75x', mult: 0.75 },
  { label: '1x', mult: 1 },
  { label: '1.25x', mult: 1.25 },
  { label: '1.5x', mult: 1.5 },
  { label: '2x', mult: 2 },
];

// Full MTEXT rich-text toolbar operating on the textarea's current selection — wraps the selected
// substring with real AutoCAD/BricsCAD MTEXT format codes (bold via the full \fVerdana|b1|...;
// descriptor since there's no standalone \b code, \L/\l underline, \O/\o overline used for
// strikethrough-adjacent emphasis... actually \K/\k is strikethrough, \C<n>; color, \H#x; relative
// height), so what you select and click here is exactly what BricsCAD renders — no separate
// "format settings" step, this IS the format setting, scoped to only the text you selected.
export default function RichMtextEditor({ value, onChange, rows = 8, className, hideToolbar }: RichMtextEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const wrapSelection = (before: string, after: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) return; // nothing selected — no-op, matches standard editor toolbar behavior
    const selected = value.slice(start, end);
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    onChange(next);
    // Restore selection around the (now-wrapped) text after React re-renders the new value.
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const applyBold = () => wrapSelection('{\\fVerdana|b1|i0|c0|p34;', '}');
  const applyItalic = () => wrapSelection('{\\fVerdana|b0|i1|c0|p34;', '}');
  const applyUnderline = () => wrapSelection('\\L', '\\l');
  const applyStrikethrough = () => wrapSelection('\\K', '\\k');
  const applyColor = (aci: number) => wrapSelection(`{\\C${aci};`, '}');
  const applySize = (mult: number) => wrapSelection(`{\\H${mult}x;`, '}');

  return (
    <div className="flex flex-col gap-1.5">
      {!hideToolbar && (
      <div className="flex flex-wrap items-center gap-1 px-2 py-1.5 bg-surface-2 border border-border rounded-lg">
        <button type="button" title="Bold selection" onClick={applyBold} className="p-1.5 rounded text-ink-muted hover:text-ink hover:bg-surface-2 transition-all">
          <Bold className="w-3.5 h-3.5" />
        </button>
        <button type="button" title="Italic selection" onClick={applyItalic} className="p-1.5 rounded text-ink-muted hover:text-ink hover:bg-surface-2 transition-all">
          <Italic className="w-3.5 h-3.5" />
        </button>
        <button type="button" title="Underline selection" onClick={applyUnderline} className="p-1.5 rounded text-ink-muted hover:text-ink hover:bg-surface-2 transition-all">
          <Underline className="w-3.5 h-3.5" />
        </button>
        <button type="button" title="Strikethrough selection" onClick={applyStrikethrough} className="p-1.5 rounded text-ink-muted hover:text-ink hover:bg-surface-2 transition-all">
          <Strikethrough className="w-3.5 h-3.5" />
        </button>

        <span className="w-px h-4 bg-surface-2 mx-1" />

        <Type className="w-3 h-3 text-ink-muted" />
        <select
          defaultValue=""
          onChange={e => { const mult = Number(e.target.value); if (mult) applySize(mult); e.target.value = ''; }}
          className="bg-surface-2 border border-border rounded px-1.5 py-1 text-[10px] font-mono text-ink focus:outline-none"
          title="Font size for selection"
        >
          <option value="" disabled>Size…</option>
          {SIZE_PRESETS.map(s => <option key={s.mult} value={s.mult}>{s.label}</option>)}
        </select>

        <span className="w-px h-4 bg-surface-2 mx-1" />

        <div className="flex items-center gap-1">
          {COLOR_PRESETS.map(c => (
            <button
              key={c.aci}
              type="button"
              title={c.name}
              onClick={() => applyColor(c.aci)}
              className="w-4 h-4 rounded-full border border-border hover:scale-110 transition-transform"
              style={{ backgroundColor: c.swatch }}
            />
          ))}
        </div>

        <span className="ml-auto text-[9px] text-ink-muted font-mono italic">select text, then click a style</span>
      </div>
      )}
      <textarea
        ref={textareaRef}
        value={value}
        onChange={e => onChange(e.target.value)}
        rows={rows}
        className={className || "w-full preview-textarea border border-border px-3 py-2 rounded-lg text-white font-mono text-xs focus:outline-none resize-none leading-relaxed"}
      />
    </div>
  );
}
