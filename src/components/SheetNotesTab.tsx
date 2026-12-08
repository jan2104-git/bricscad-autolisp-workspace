import React, { useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import { BlockConfig, LayoutConfig, ProjectInfo } from '../utils/lispGenerator';
import coordinatesConfig from '../config/coordinates.json';
import { parseNotesItems, formatNotesContent, getActiveNotesLines } from './NotesEditor';

interface SheetNotesTabProps {
  layouts: LayoutConfig[];
  updateLayouts: (next: LayoutConfig[]) => void;
  projectInfo: ProjectInfo;
  /** Notes Library with {CODE_YEAR} etc. already resolved (resolveNotesLibrary). */
  library: string[];
  disabled?: boolean;
}

// Only a sheet's own "NOTES (MText)" block — not G-01/G-02's GENERAL / CONTRACTOR PROCEDURAL /
// EV CHARGING NOTES sections, which are owned by the General Notes editor.
const SHEET_NOTES_BLOCK = 'NOTES (MTEXT)';
const noteBlockIndex = (l: LayoutConfig) => (l.blocks || []).findIndex(b => b.name.trim().toUpperCase() === SHEET_NOTES_BLOCK);

// Where a sheet with no Notes block gets one on its first note: its own coordinates.json entry
// if it has one, else E-03's (the template sheet that ships with a Notes block).
const notesBlockSeed = (sheet: string): BlockConfig => {
  const sheets = coordinatesConfig.sheets as Record<string, { name: string; x: number; y: number; scale: number }[]>;
  const find = (s: string) => (sheets[s] || []).find(e => e.name.trim().toUpperCase() === SHEET_NOTES_BLOCK);
  const c = find(sheet) || find('E-03')!;
  return { name: c.name, x: c.x, y: c.y, scale: c.scale, visible: true, textContent: '' };
};

/**
 * General Inputs > NOTES: search the Notes Library and click a result to add/remove it on the
 * selected sheet; every sheet's Notes block is previewed on the right as it will print.
 * Edits whichever text prints for this project (CEC text when the project is CEC and has one,
 * else the NEC text — same rule as blockNotesText in lispGenerator).
 */
export default function SheetNotesTab({ layouts, updateLayouts, projectInfo, library, disabled }: SheetNotesTabProps) {
  const eligible = layouts;
  const [sheetName, setSheetName] = useState('');
  const [search, setSearch] = useState('');

  const projectCec = projectInfo.codeStandard === 'CEC';
  const blockOf = (l: LayoutConfig): BlockConfig | undefined => (l.blocks || [])[noteBlockIndex(l)];
  const usesCec = (l: LayoutConfig) => projectCec && !!(blockOf(l)?.textContentCec || '').trim();
  const printedText = (l: LayoutConfig) => {
    const b = blockOf(l);
    return (usesCec(l) ? b?.textContentCec : b?.textContent) || '';
  };

  const sheet = eligible.find(l => l.name === sheetName) || eligible[0];
  if (!sheet) {
    return (
      <div className="flex-1 p-5">
        <div className="text-center text-ink-muted italic py-12 border border-border rounded-lg text-xs font-mono">
          No sheets yet.
        </div>
      </div>
    );
  }

  const locked = disabled || blockOf(sheet)?.locked === true;
  const items = parseNotesItems(printedText(sheet));

  const writeItems = (l: LayoutConfig, next: ReturnType<typeof parseNotesItems>) => {
    const bi = noteBlockIndex(l);
    const field = usesCec(l) ? 'textContentCec' : 'textContent';
    updateLayouts(layouts.map(x => {
      if (x.name !== l.name) return x;
      const blocks = [...(x.blocks || [])];
      if (bi === -1) blocks.push({ ...notesBlockSeed(x.name), [field]: formatNotesContent(next) });
      else blocks[bi] = { ...blocks[bi], [field]: formatNotesContent(next) };
      return { ...x, blocks };
    }));
  };

  const isOn = (text: string) => items.some(i => i.enabled && i.text.trim() === text.trim());
  const toggle = (text: string) => {
    if (locked || !text.trim()) return;
    const idx = items.findIndex(i => i.text.trim() === text.trim());
    writeItems(sheet, idx === -1
      ? [...items, { id: `note_${Date.now()}`, text, enabled: true }]
      : items.map((it, i) => (i === idx ? { ...it, enabled: !it.enabled } : it)));
  };
  const removeLine = (l: LayoutConfig, line: string) => {
    if (disabled) return;
    writeItems(l, parseNotesItems(printedText(l)).filter(i => i.text.trim() !== line.trim()));
  };

  const q = search.trim().toUpperCase();
  const results = library.filter(t => t.trim() && (!q || t.toUpperCase().includes(q)));
  const canAddTyped = !!q && !library.some(t => t.trim().toUpperCase() === q) && !isOn(q);

  return (
    <div className="flex-1 p-5 grid grid-cols-1 lg:grid-cols-2 gap-5 items-start overflow-y-auto font-mono">
      {/* Left: sheet + search */}
      <div className="flex flex-col gap-3 min-w-0">
        <label className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
          Sheet
          <select
            value={sheet.name}
            onChange={e => setSheetName(e.target.value)}
            className="bg-surface-2 border border-border focus:border-accent text-ink text-xs font-mono px-3 py-2 rounded-lg focus:outline-none cursor-pointer min-w-[12rem]"
          >
            {eligible.map(l => (
              <option key={l.name} value={l.name}>{l.title ? `${l.name} — ${l.title}` : l.name}</option>
            ))}
          </select>
        </label>

        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-ok absolute left-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value.toUpperCase())}
            onKeyDown={e => { if (e.key === 'Enter' && canAddTyped) { toggle(q); setSearch(''); } }}
            placeholder={`Search notes for ${sheet.name}…`}
            className="w-full bg-surface-2 border border-border focus:border-accent text-ink focus:outline-none text-xs pl-9 pr-8 py-2.5 rounded-xl placeholder-ink-muted"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} className="absolute right-3 text-ink-muted hover:text-ink">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="space-y-1">
          {results.map((text, i) => {
            const on = isOn(text);
            return (
              <button
                key={i}
                type="button"
                disabled={locked}
                onClick={() => toggle(text)}
                title={on ? `Remove from ${sheet.name}` : `Add to ${sheet.name}`}
                className={`w-full flex items-start gap-2 text-left p-2 rounded-lg border text-[11px] transition-all disabled:opacity-50 ${
                  on ? 'bg-ok/10 border-ok/60 text-ink' : 'border-border text-ink-muted hover:border-accent hover:text-ink'}`}
              >
                {on ? <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 text-ok" /> : <Plus className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
                <span>{text}</span>
              </button>
            );
          })}
          {canAddTyped && (
            <button
              type="button"
              disabled={locked}
              onClick={() => { toggle(q); setSearch(''); }}
              title={`Add as a manual note on ${sheet.name} (Enter)`}
              className="w-full flex items-start gap-2 text-left p-2 rounded-lg border border-dashed border-ok/60 text-ok text-[11px] disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>Add "{q}"</span>
            </button>
          )}
        </div>
      </div>

      {/* Right: preview of every sheet's Notes block */}
      <div className="flex flex-col gap-3 min-w-0">
        {eligible.map(l => {
          const lines = getActiveNotesLines(printedText(l));
          const active = l.name === sheet.name;
          return (
            <div key={l.name} onClick={() => setSheetName(l.name)} className="cursor-pointer">
              <div className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${active ? 'text-accent' : 'text-ink-muted'}`}>{l.name}</div>
              <div
                className={`bg-white text-black rounded-lg p-4 border-2 ${active ? 'border-accent' : 'border-transparent'}`}
                style={{ fontFamily: 'Verdana, sans-serif' }}
              >
                {lines.length === 0 ? (
                  <p className="text-[11px] italic text-neutral-400">No notes.</p>
                ) : (
                  <>
                    <p className="text-[12px] font-bold underline">{lines.length === 1 ? 'NOTE:' : 'NOTES:'}</p>
                    <ol className="space-y-1">
                      {lines.map((line, i) => (
                        <li key={i} className="group flex gap-2 text-[11px] leading-snug">
                          <span className="shrink-0 w-5">{i + 1}.</span>
                          <span className="flex-1 text-justify">{line.toUpperCase()}</span>
                          {!disabled && (
                            <button
                              type="button"
                              onClick={e => { e.stopPropagation(); removeLine(l, line); }}
                              title="Remove from this sheet"
                              className="opacity-0 group-hover:opacity-100 text-neutral-400 hover:text-red-600 shrink-0"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
