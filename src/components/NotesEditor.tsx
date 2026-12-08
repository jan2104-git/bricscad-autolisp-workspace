import React, { useState } from 'react';
import { Plus, Trash2, CheckSquare, Square, Search, X, BookOpen } from 'lucide-react';

export interface NoteItem {
  id: string;
  text: string;
  enabled: boolean;
}

interface NotesEditorProps {
  textContent: string;
  onUpdateContent: (newContent: string) => void;
  disabled?: boolean;
  compact?: boolean;
  library?: string[]; // Predefined note points — empty until the user builds it up in Input Tab's
                       // Notes Library; callers should pass projectInfo.notesLibrary so that
                       // library (Template > Notes Library) is what actually populates this list.
}

export function parseNotesItems(content: string): NoteItem[] {
  if (!content || !content.trim()) return [];
  const lines = content.split(/\r?\n/).filter(Boolean);
  return lines.map((line, idx) => {
    const trimmed = line.trim();
    // Matched by regex, not startsWith('[x] ') — an EMPTY note round-trips through
    // formatNotesContent as "[x] " (marker, space, nothing), and .trim() above strips that
    // trailing space back off, leaving bare "[x]" with no space at all. startsWith('[x] ')
    // would then miss it and fall through to the "legacy" branch below, which took the whole
    // "[x]" as if it were the note's literal text — corrupting an empty note into one that
    // prints the string "[x]" on the sheet.
    if (/^\[[xX]\]/.test(trimmed)) {
      return {
        id: `note_${idx}`,
        enabled: true,
        text: trimmed.replace(/^\[[xX]\]\s*(\d+\.\s*)?/, '').trim()
      };
    }
    if (/^\[\s*\]/.test(trimmed)) {
      return {
        id: `note_${idx}`,
        enabled: false,
        text: trimmed.replace(/^\[\s*\]\s*(\d+\.\s*)?/, '').trim()
      };
    }
    // Legacy format or default: enabled
    return {
      id: `note_${idx}`,
      enabled: true,
      text: trimmed.replace(/^\d+\.\s*/, '').trim()
    };
  });
}

export function formatNotesContent(items: NoteItem[]): string {
  return items.map(item => `${item.enabled ? '[x]' : '[ ]'} ${item.text}`).join('\n');
}

export function getActiveNotesLines(content: string): string[] {
  const items = parseNotesItems(content);
  return items.filter(i => i.enabled && i.text.trim()).map(i => i.text.trim());
}

export default function NotesEditor({ textContent, onUpdateContent, disabled, compact, library }: NotesEditorProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const notesLibrary = library || [];
  const items = parseNotesItems(textContent);
  const activeItems = items.filter(i => i.enabled && i.text.trim());
  const activeCount = activeItems.length;
  const headerText = activeCount === 1 ? "NOTE:" : activeCount > 1 ? "NOTES:" : "NO NOTES POPULATED";

  // Filter items by search query
  const filteredItems = items.map((item, originalIndex) => ({ ...item, originalIndex }))
    .filter(item => !searchQuery.trim() || item.text.toLowerCase().includes(searchQuery.toLowerCase().trim()));

  // Filter predefined library by search query
  const filteredPredefined = notesLibrary.filter(note =>
    !searchQuery.trim() || note.toLowerCase().includes(searchQuery.toLowerCase().trim())
  );

  let activeIndexCounter = 0;

  const handleToggleItem = (originalIndex: number) => {
    const updated = [...items];
    updated[originalIndex] = { ...updated[originalIndex], enabled: !updated[originalIndex].enabled };
    onUpdateContent(formatNotesContent(updated));
  };

  const handleUpdateText = (originalIndex: number, newText: string) => {
    const updated = [...items];
    updated[originalIndex] = { ...updated[originalIndex], text: newText };
    onUpdateContent(formatNotesContent(updated));
  };

  const handleAddLine = (textToAdd = "", enabled = true) => {
    const updated = [...items, { id: `note_${Date.now()}`, text: textToAdd, enabled }];
    onUpdateContent(formatNotesContent(updated));
    if (searchQuery) setSearchQuery("");
  };

  const handleRemoveLine = (originalIndex: number) => {
    const updated = items.filter((_, idx) => idx !== originalIndex);
    onUpdateContent(formatNotesContent(updated));
  };

  const handleSelectAll = (select: boolean) => {
    const updated = items.map(i => ({ ...i, enabled: select }));
    onUpdateContent(formatNotesContent(updated));
  };

  return (
    <div className={`font-mono ${compact ? "space-y-2 pt-0.5" : "space-y-3 pt-1"}`}>
      {/* Header Banner showing bold NOTE: vs NOTES: */}
      <div className={`flex flex-wrap items-center justify-between bg-surface-2 rounded-xl border border-border gap-2 ${compact ? "px-2.5 py-1.5" : "px-3.5 py-2.5"}`}>
        <div className="flex items-center gap-2">
          <span
            className={`font-extrabold uppercase tracking-wider underline decoration-2 ${compact ? "text-xs" : "text-sm"} ${
              activeCount > 0 ? "text-ok decoration-emerald-500/50" : "text-ink-muted decoration-slate-700"
            }`}
            style={{ fontFamily: "Verdana, sans-serif" }}
          >
            {headerText}
          </span>
          {!compact && (
            <span className="text-[10px] text-ink-muted bg-surface-2 border border-border px-2 py-0.5 rounded font-mono">
              {activeCount} of {items.length} Selected to Populate in LISP
            </span>
          )}
        </div>

        {/* Action controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleSelectAll(true)}
            className="text-[9px] text-ok hover:text-ok hover:bg-surface-2 px-1.5 py-0.5 rounded font-mono font-semibold transition-all"
          >
            All
          </button>
          <span className="text-ink-muted">|</span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => handleSelectAll(false)}
            className="text-[9px] text-ink-muted hover:text-ink hover:bg-surface-2 px-1.5 py-0.5 rounded font-mono font-semibold transition-all"
          >
            None
          </button>

          {/* Quick Add Predefined Dropdown */}
          <select
            disabled={disabled}
            value=""
            onChange={(e) => {
              if (e.target.value) {
                handleAddLine(e.target.value, true);
              }
            }}
            className={`bg-surface-2 border border-border hover:border-border text-ink px-2 rounded-lg focus:outline-none focus:border-accent font-mono cursor-pointer ${compact ? "text-[10px] py-0.5 max-w-[110px]" : "text-xs py-1"}`}
          >
            <option value="">+ Add Predefined ({filteredPredefined.length})...</option>
            {filteredPredefined.map((note, idx) => (
              <option key={idx} value={note}>
                #{idx + 1}: {note.slice(0, 45)}...
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* SEARCH BAR INPUT */}
      <div className="relative flex items-center">
        <Search className={`text-ok absolute pointer-events-none ${compact ? "w-3.5 h-3.5 left-2.5" : "w-4 h-4 left-3"}`} />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value.toUpperCase())}
          className={`w-full bg-surface-2 border border-border focus:border-accent/70 text-ink font-mono focus:outline-none transition-all placeholder-ink-muted shadow-inner ${
            compact ? "text-[11px] pl-8 pr-7 py-1.5 rounded-lg" : "text-xs pl-9 pr-8 py-2.5 rounded-xl"
          }`}
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            className="absolute right-2.5 text-ink-muted hover:text-ink p-0.5 rounded transition-all"
            title="Clear search filter"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Search Filter Status Badge */}
      {searchQuery.trim() && (
        <div className="flex items-center justify-between text-[11px] font-mono text-ink-muted bg-surface-2/60 px-3 py-1.5 rounded-lg border border-border">
          <span>
            Showing <strong className="text-ok">{filteredItems.length}</strong> of {items.length} notes matching &quot;{searchQuery}&quot;
          </span>
          <button
            type="button"
            onClick={() => handleAddLine(searchQuery.toUpperCase(), true)}
            className="text-xs text-ok hover:text-ok font-bold underline"
          >
            + Add &quot;{searchQuery}&quot; as New Note
          </button>
        </div>
      )}

      {/* Selectable Points List */}
      <div className={compact ? "space-y-1" : "space-y-2"}>
        {items.map((item, originalIdx) => {
          const isMatchingSearch = !searchQuery.trim() || item.text.toLowerCase().includes(searchQuery.toLowerCase().trim());
          if (!isMatchingSearch) return null;

          let numberLabel = "-";
          if (item.enabled && item.text.trim()) {
            // Count active index up to this point
            const activeBefore = items.slice(0, originalIdx).filter(i => i.enabled && i.text.trim()).length;
            numberLabel = `${activeBefore + 1}.`;
          }

          return (
            <div
              key={originalIdx}
              className={`flex items-start rounded-xl border transition-all ${compact ? "gap-1.5 p-1.5" : "gap-2.5 p-2"} ${
                item.enabled
                  ? "bg-surface-2/60 border-border hover:border-border"
                  : "bg-surface-2/40 border-border opacity-55"
              } ${searchQuery.trim() ? "ring-1 ring-emerald-500/20" : ""}`}
            >
              {/* Checkbox Toggle */}
              <button
                type="button"
                disabled={disabled}
                onClick={() => handleToggleItem(originalIdx)}
                className={`pt-1 shrink-0 transition-all ${
                  item.enabled ? "text-ok hover:text-ok" : "text-ink-muted hover:text-ink-muted"
                }`}
                title={item.enabled ? "Included in LISP output (Click to exclude)" : "Excluded from LISP output (Click to include)"}
              >
                {item.enabled ? <CheckSquare className={compact ? "w-3.5 h-3.5" : "w-4 h-4"} /> : <Square className={compact ? "w-3.5 h-3.5" : "w-4 h-4"} />}
              </button>

              {/* Number Badge */}
              {!compact && (
                <span className={`text-xs font-bold shrink-0 w-5 text-right font-mono select-none pt-1 ${
                  item.enabled ? "text-ok" : "text-ink-muted"
                }`}>
                  {numberLabel}
                </span>
              )}

              {/* Editable Textarea */}
              <div className="flex-1 flex flex-col gap-1">
                <textarea
                  rows={compact ? 1 : 2}
                  value={item.text}
                  disabled={disabled}
                  onChange={(e) => handleUpdateText(originalIdx, e.target.value.toUpperCase())}
                  className={`w-full bg-surface-2 border focus:border-accent font-mono focus:outline-none transition-all resize-y ${
                    compact ? "text-[11px] p-1.5 rounded-lg min-h-[28px]" : "text-xs p-2.5 rounded-xl min-h-[48px]"
                  } ${
                    item.enabled ? "border-border text-ink" : "border-border text-ink-muted line-through"
                  }`}
                />
                {!compact && (
                  <div className="flex items-center justify-between text-[9px] font-mono px-1">
                    <span className={item.enabled ? "text-ok/80 font-semibold" : "text-ink-muted"}>
                      {item.enabled ? "✓ Included in LISP output" : "✗ Excluded from LISP output"}
                    </span>
                  </div>
                )}
              </div>

              {/* Delete Button */}
              <button
                type="button"
                disabled={disabled}
                onClick={() => handleRemoveLine(originalIdx)}
                className={`text-ink-muted hover:text-danger hover:bg-surface-2 rounded-lg transition-all shrink-0 ${compact ? "p-1 mt-0" : "p-2 mt-0.5"}`}
                title="Delete Note Point"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}

        {filteredItems.length === 0 && (
          <div className={`text-center text-ink-muted italic border border-dashed border-border rounded-xl space-y-2 ${compact ? "p-3 text-[11px]" : "p-6 text-xs"}`}>
            <div>No notes match search query &quot;{searchQuery}&quot;.</div>
            <button
              type="button"
              onClick={() => handleAddLine(searchQuery.toUpperCase(), true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-ok-tint hover:bg-ok/15 border border-ok/60 text-ok rounded-lg font-mono font-bold transition-all text-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add &quot;{searchQuery}&quot; as New Note</span>
            </button>
          </div>
        )}
      </div>

      {/* Add New Blank Note Button */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => handleAddLine("", true)}
        className={`flex items-center gap-1.5 bg-ok-tint hover:bg-ok/15 border border-ok/60 text-ok rounded-xl font-mono font-bold transition-all ${
          compact ? "px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-xs"
        }`}
      >
        <Plus className="w-3.5 h-3.5" />
        <span>Add Custom Note Point</span>
      </button>
    </div>
  );
}
