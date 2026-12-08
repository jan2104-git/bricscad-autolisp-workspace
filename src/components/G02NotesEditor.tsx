import React from "react";
import { ImagePlus, Plus, RotateCcw, X } from "lucide-react";
import {
  LayoutConfig,
  ProjectInfo,
  GeneralNotesColumn,
  DEFAULT_G02_COLUMNS,
  DEFAULT_CONDUCTOR_KEY,
  ConductorKeyData,
  GeneralNotesSection,
  ABBREV_SECTION_ID,
  LEGEND_SECTION_ID,
  legendConditionMet,
  EV_NOTES_SECTION_ID,
  abbreviationsForStandard,
  g02SectionHeading,
  DEFAULT_LAYOUTS_CONFIG,
} from "../utils/lispGenerator";
import generalNotesConfig from "../config/generalNotes.json";
import legendConfig from "../config/legend.json";

const CONDUCTOR_TABLE_TITLE = "GENERAL CONDUCTOR TABLE";
const blockNameFor = (title: string) => `${title} (MText)`;

type Props = {
  layouts: LayoutConfig[];
  updateLayouts: (updated: LayoutConfig[]) => void;
  projectInfo: ProjectInfo;
  updateProjectInfo: (updated: ProjectInfo) => void;
  readOnly?: boolean; // editPermissions.json notesEditable = false (and not Developer mode)
};

// Abbreviations are stored as the G-02 "ELECTRICAL ABBREVIATIONS" section text: one
// "CODE<TAB>MEANING" entry per line (same text the Sheet Manager G-02 editor and LISP use).
const parseAbbrev = (text: string): [string, string][] =>
  text.split("\n").filter(l => l.trim() !== "").map(l => {
    const i = l.indexOf("\t");
    return i === -1 ? [l, ""] : [l.slice(0, i), l.slice(i + 1)];
  });
const formatAbbrev = (rows: [string, string][]) => rows.map(([a, b]) => `${a}\t${b}`).join("\n");

const defaultAbbrevText = () =>
  DEFAULT_G02_COLUMNS.flatMap(c => c.sections).find(s => s.id === ABBREV_SECTION_ID)?.textContentNec || "";

const DEFAULT_SECTION_IDS = new Set(DEFAULT_G02_COLUMNS.flatMap(c => c.sections).map(s => s.id));
const noteHasText = (s: GeneralNotesSection) => !!((s.textContentNec || "").trim() || (s.textContentCec || "").trim());

/**
 * G-02 "Other Notes" sharing a heading (title / NEC / CEC heading). In each such group the one
 * kept is the first with any text (a built-in section first), else the built-in / first one;
 * every other member — built-in sections included — is returned as a duplicate of it.
 */
export function findDuplicateNotes(columns: GeneralNotesColumn[]): { sec: GeneralNotesSection; keeper: GeneralNotesSection }[] {
  const notes = columns.flatMap(c => c.sections).filter(s =>
    s.id !== ABBREV_SECTION_ID && s.id !== LEGEND_SECTION_ID && s.title.toUpperCase() !== CONDUCTOR_TABLE_TITLE);
  const names = (s: GeneralNotesSection) =>
    [s.title, s.titleNec, s.titleCec].map(t => (t || "").trim().toUpperCase()).filter(Boolean);
  const groupByName = new Map<string, GeneralNotesSection[]>();
  const groups: GeneralNotesSection[][] = [];
  for (const s of notes) {
    let g = names(s).map(n => groupByName.get(n)).find(Boolean);
    if (!g) { g = []; groups.push(g); }
    g.push(s);
    names(s).forEach(n => { if (!groupByName.has(n)) groupByName.set(n, g!); });
  }
  const builtIn = (s: GeneralNotesSection) => DEFAULT_SECTION_IDS.has(s.id);
  const dups: { sec: GeneralNotesSection; keeper: GeneralNotesSection }[] = [];
  for (const g of groups) {
    if (g.length < 2) continue;
    const keeper = g.find(s => builtIn(s) && noteHasText(s)) || g.find(noteHasText) || g.find(builtIn) || g[0];
    g.filter(s => s !== keeper).forEach(sec => dups.push({ sec, keeper }));
  }
  return dups;
}

const td = "border border-border p-0";
const cellInput = "w-full bg-transparent px-2 py-1 text-ink text-xs font-mono focus:outline-none focus:bg-accent/10";
const boldInput = `${cellInput} font-bold text-center`;
const addBtn = "flex items-center justify-center gap-1 w-full py-1 text-ink-muted hover:bg-accent hover:text-white text-[10px] font-mono font-bold transition-all";
const resetBtn = "flex items-center gap-1 text-[10px] font-mono text-ink-muted hover:text-accent";

export default function G02NotesEditor({ layouts, updateLayouts, projectInfo, updateProjectInfo, readOnly }: Props) {
  const g02Idx = layouts.findIndex(l => l.name === "G-02");
  const g02 = g02Idx >= 0 ? layouts[g02Idx] : undefined;
  const g02Blocks = g02?.blocks || DEFAULT_LAYOUTS_CONFIG.find(l => l.name === "G-02")?.blocks || [];
  const columns: GeneralNotesColumn[] = g02?.generalNotesColumns || DEFAULT_G02_COLUMNS;
  const abbrevSection = columns.flatMap(c => c.sections).find(s => s.id === ABBREV_SECTION_ID);
  const isCec = projectInfo.codeStandard === "CEC";
  // Other Notes edit either variant regardless of the project's code standard (default: its own).
  const [editCec, setEditCecAll] = React.useState(isCec);
  // Per-note NEC/CEC tag; a note without its own choice follows the header switch.
  const [rowCec, setRowCec] = React.useState<Record<string, boolean>>({});
  const setEditCec = (cec: boolean) => { setEditCecAll(cec); setRowCec({}); };
  const noteCec = (id: string) => rowCec[id] ?? editCec;
  const copyNecToCec = () => {
    saveG02(columns.map(c => ({
      ...c,
      sections: c.sections.map(s2 => otherNotes.some(o => o.id === s2.id) && !(s2.textContentCec || "").trim() ? { ...s2, textContentCec: s2.textContentNec || "" } : s2),
    })));
  };
  // Shown for the active standard (NEC row <-> CEC row); stored as the NEC variant in both fields.
  const abbrevRows = parseAbbrev(abbreviationsForStandard(abbrevSection?.textContentNec || "", isCec));

  const saveG02 = (nextColumns: GeneralNotesColumn[], blocks = g02?.blocks) => {
    if (!g02) return;
    const updated = [...layouts];
    updated[g02Idx] = { ...g02, generalNotesColumns: nextColumns, blocks };
    updateLayouts(updated);
  };
  const setAbbrevRows = (rows: [string, string][]) => {
    const text = abbreviationsForStandard(formatAbbrev(rows), false);
    saveG02(columns.map(c => ({
      ...c,
      sections: c.sections.map(s => s.id === ABBREV_SECTION_ID ? { ...s, textContentNec: text, textContentCec: text } : s),
    })));
  };

  // Every other G-02 MTEXT note section (not the abbreviation list or the conductor key table).
  // ADA-only sections are listed too (tagged) so both versions can be written ahead of time.
  const otherNotes = columns.flatMap(c => c.sections).filter(s =>
    s.id !== ABBREV_SECTION_ID && s.id !== LEGEND_SECTION_ID && s.title.toUpperCase() !== CONDUCTOR_TABLE_TITLE);
  const updateNote = (id: string, patch: Partial<GeneralNotesSection>) => {
    const old = columns.flatMap(c => c.sections).find(s => s.id === id);
    const nextColumns = columns.map(c => ({ ...c, sections: c.sections.map(s => s.id === id ? { ...s, ...patch } : s) }));
    // Renaming a section renames its sheet block too — the generator matches them by title.
    const blocks = patch.title !== undefined && old
      ? g02Blocks.map(b => b.name.replace(/\s*\((MText|Table)\)/i, "").trim().toUpperCase() === old.title.toUpperCase() ? { ...b, name: blockNameFor(patch.title!) } : b)
      : g02?.blocks;
    saveG02(nextColumns, blocks);
  };
  // Added notes (not in the default config) are positioned by their own block's x/y; default
  // sections are positioned by coordinates.json instead, so only added notes get X/Y fields.
  const defaultSectionIds = new Set(DEFAULT_G02_COLUMNS.flatMap(c => c.sections).map(s => s.id));
  const blockTitle = (name: string) => name.replace(/\s*\((MText|Table)\)/i, "").trim().toUpperCase();
  const noteBlock = (title: string) => g02Blocks.find(b => blockTitle(b.name) === title.toUpperCase());
  const setNotePos = (title: string, axis: "x" | "y", value: number) => {
    if (!Number.isFinite(value)) return;
    const existing = noteBlock(title);
    const blocks = existing
      ? g02Blocks.map(b => b === existing ? { ...b, [axis]: value } : b)
      : [...g02Blocks, { name: blockNameFor(title), ...generalNotesConfig.newSectionPosition, [axis]: value, scale: 1.0, visible: true }];
    saveG02(columns, blocks);
  };

  // Removing an added note drops its section and ONE sheet block with its title (two added notes
  // can share a title, and the other one still needs its own block).
  const withoutNote = (cols: GeneralNotesColumn[], sec: GeneralNotesSection) => {
    const blk = noteBlock(sec.title);
    return {
      // By identity, not id — two notes can end up sharing an id, and only this one should go.
      cols: cols.map(c => ({ ...c, sections: c.sections.filter(s2 => s2 !== sec) })),
      blocks: g02Blocks.filter(b => b !== blk),
    };
  };
  const removeNote = (sec: GeneralNotesSection) => {
    if (!window.confirm(`Remove the note "${sec.title}" (both NEC and CEC text)?`)) return;
    const { cols, blocks } = withoutNote(columns, sec);
    saveG02(cols, blocks);
  };
  // Built-in ADA EV charging notes section (NEC/CEC heading, printed only when ADA Required = Yes).
  const evNotes = columns.flatMap(c => c.sections).find(s2 => s2.id === EV_NOTES_SECTION_ID);
  const moveIntoEvNotes = (sec: GeneralNotesSection) => {
    if (!evNotes) return;
    const pick = (mine?: string, theirs?: string) => ((mine || "").trim() ? mine : theirs) || "";
    const merged = { textContentNec: pick(sec.textContentNec, evNotes.textContentNec), textContentCec: pick(sec.textContentCec, evNotes.textContentCec) };
    const { cols, blocks } = withoutNote(columns.map(c => ({ ...c, sections: c.sections.map(s2 => s2.id === evNotes.id ? { ...s2, ...merged } : s2) })), sec);
    saveG02(cols, blocks);
  };

  const duplicateNotes = React.useMemo(() => findDuplicateNotes(columns), [columns]);
  // Drops every duplicate, first copying its NEC/CEC text into the kept note's versions that are
  // still empty (same rule as "Move into EV notes"), so no written text is lost.
  const removeDuplicates = () => {
    if (!window.confirm(`Remove ${duplicateNotes.length} duplicate note(s)? Any text they hold is copied into the matching note's empty NEC/CEC version first.`)) return;
    const pick = (mine?: string, theirs?: string) => ((mine || "").trim() ? mine : theirs) || "";
    // Matched by object identity (never by id — two notes can share an id), in one pass.
    const dropped = new Set(duplicateNotes.map(d => d.sec));
    const merged = new Map<GeneralNotesSection, GeneralNotesSection>();
    for (const { sec, keeper } of duplicateNotes) {
      const cur = merged.get(keeper) || keeper;
      merged.set(keeper, { ...cur, textContentNec: pick(cur.textContentNec, sec.textContentNec), textContentCec: pick(cur.textContentCec, sec.textContentCec) });
    }
    const cols = columns.map(c => ({
      ...c,
      sections: c.sections.filter(s2 => !dropped.has(s2)).map(s2 => merged.get(s2) || s2),
    }));
    let blocks = g02Blocks;
    for (const { sec } of duplicateNotes) {
      // Drop one sheet block with its title only while there are more such blocks than notes
      // still using that title (the kept note may share it and still needs its own).
      const t = sec.title.toUpperCase();
      const stillUsing = cols.flatMap(c => c.sections).filter(s2 => s2.title.toUpperCase() === t).length;
      const withTitle = blocks.filter(b => blockTitle(b.name) === t);
      if (withTitle.length > stillUsing) blocks = blocks.filter(b => b !== withTitle[0]);
    }
    saveG02(cols, blocks);
  };

  // Predefined notes (src/config/g02NotesPresets.json, saved server-side via the config-file API
  // so they don't depend on this browser's storage).
  type PresetNote = Pick<GeneralNotesSection, "title" | "titleNec" | "titleCec" | "textContentNec" | "textContentCec" | "condition"> & { x?: number; y?: number };
  const PRESET_FILE = "/api/config-file/g02NotesPresets.json";
  const [presetBusy, setPresetBusy] = React.useState(false);
  const readPresets = async (): Promise<{ _note?: string; notes: PresetNote[] }> => {
    const res = await fetch(PRESET_FILE);
    if (!res.ok) return { notes: [] };
    const parsed = JSON.parse((await res.json()).content || "{}");
    return { ...parsed, notes: Array.isArray(parsed.notes) ? parsed.notes : [] };
  };
  // Every note with text replaces the preset entry with its title; other entries are kept.
  const savePresets = async () => {
    const withText = otherNotes.filter(noteHasText);
    if (withText.length === 0) { window.alert("No notes with text to save."); return; }
    if (!window.confirm(`Save ${withText.length} note(s) as the predefined G-02 notes? Preset entries with the same titles are replaced.`)) return;
    setPresetBusy(true);
    try {
      const file = await readPresets();
      const key = (t: string) => t.trim().toUpperCase();
      const byTitle = new Map(file.notes.map(n => [key(n.title), n]));
      for (const s of withText) {
        const blk = defaultSectionIds.has(s.id) ? undefined : noteBlock(s.title);
        byTitle.set(key(s.title), {
          title: s.title, titleNec: s.titleNec, titleCec: s.titleCec, condition: s.condition,
          textContentNec: s.textContentNec || "", textContentCec: s.textContentCec || "",
          ...(blk ? { x: blk.x, y: blk.y } : {}),
        });
      }
      const res = await fetch(PRESET_FILE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: JSON.stringify({ ...file, notes: [...byTitle.values()] }, null, 2) }),
      });
      if (!res.ok) throw new Error((await res.json()).error || res.statusText);
      window.alert(`Saved ${withText.length} note(s) as presets.`);
    } catch (err: any) {
      window.alert(`Couldn't save presets: ${err.message || err}`);
    } finally {
      setPresetBusy(false);
    }
  };
  // Fills only EMPTY NEC/CEC versions of matching notes, and adds preset notes this project lacks.
  const loadPresets = async () => {
    setPresetBusy(true);
    try {
      const { notes } = await readPresets();
      if (notes.length === 0) { window.alert("No presets saved yet — use 'Save as preset' first."); return; }
      const fill = (mine?: string, preset?: string) => ((mine || "").trim() ? mine : preset) || "";
      const key = (t: string) => t.trim().toUpperCase();
      const byTitle = new Map(notes.map(n => [key(n.title), n]));
      const existing = new Set(columns.flatMap(c => c.sections).map(s => key(s.title)));
      let cols = columns.map(c => ({
        ...c,
        sections: c.sections.map(s => {
          const p = byTitle.get(key(s.title));
          return p ? { ...s, textContentNec: fill(s.textContentNec, p.textContentNec), textContentCec: fill(s.textContentCec, p.textContentCec) } : s;
        }),
      }));
      const missing = notes.filter(n => !existing.has(key(n.title)));
      let blocks = g02Blocks;
      if (missing.length > 0) {
        const lastCol = cols.length - 1;
        const added: GeneralNotesSection[] = missing.map((n, i) => ({
          id: `sec-${Date.now()}-${i}`, title: n.title, titleNec: n.titleNec, titleCec: n.titleCec, condition: n.condition,
          textContentNec: n.textContentNec || "", textContentCec: n.textContentCec || "",
        }));
        cols = cols.map((c, ci) => ci === lastCol ? { ...c, sections: [...c.sections, ...added] } : c);
        const { x, y } = generalNotesConfig.newSectionPosition;
        blocks = [...blocks, ...missing.map(n => ({ name: blockNameFor(n.title), x: n.x ?? x, y: n.y ?? y, scale: 1.0, visible: true }))];
      }
      if (!window.confirm(`Load presets? Empty NEC/CEC text is filled from ${notes.length} preset(s)${missing.length ? ` and ${missing.length} missing note(s) are added` : ""}. Text you've typed is kept.`)) return;
      saveG02(cols, blocks);
    } catch (err: any) {
      window.alert(`Couldn't load presets: ${err.message || err}`);
    } finally {
      setPresetBusy(false);
    }
  };

  const addNote = () => {
    const titles = new Set(columns.flatMap(c => c.sections).map(s => s.title.toUpperCase()));
    let n = 1;
    while (titles.has(n === 1 ? "NEW NOTE" : `NEW NOTE ${n}`)) n++;
    const title = n === 1 ? "NEW NOTE" : `NEW NOTE ${n}`;
    const section: GeneralNotesSection = { id: `sec-${Date.now()}`, title, textContentNec: "", textContentCec: "" };
    const lastCol = columns.length - 1;
    const nextColumns = columns.map((c, ci) => ci === lastCol ? { ...c, sections: [...c.sections, section] } : c);
    const { x, y } = generalNotesConfig.newSectionPosition;
    saveG02(nextColumns, [...g02Blocks, { name: blockNameFor(title), x, y, scale: 1.0, visible: true }]);
  };

  const legendHidden = new Set(projectInfo.legendHidden || []);
  const toggleLegend = (block: string) => {
    const next = new Set(legendHidden);
    if (next.has(block)) next.delete(block); else next.add(block);
    updateProjectInfo({ ...projectInfo, legendHidden: [...next] });
  };
  const legendRowCount = Math.max(...legendConfig.columns.map(c => c.length));
  const setLegendImage = (block: string, dataUri: string | undefined) => {
    const next = { ...(projectInfo.legendImages || {}) };
    if (dataUri) next[block] = dataUri; else delete next[block];
    updateProjectInfo({ ...projectInfo, legendImages: next });
  };
  const uploadLegendImage = (block: string, file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { if (typeof reader.result === "string") setLegendImage(block, reader.result); };
    reader.readAsDataURL(file);
  };

  const key: ConductorKeyData = projectInfo.conductorKey || DEFAULT_CONDUCTOR_KEY;
  const setKey = (next: ConductorKeyData) => updateProjectInfo({ ...projectInfo, conductorKey: next });
  const setSection = (si: number, patch: Partial<ConductorKeyData["sections"][number]>) =>
    setKey({ ...key, sections: key.sections.map((s, i) => i === si ? { ...s, ...patch } : s) });

  return (
    <div className="flex-1 p-5 flex flex-wrap items-start gap-8 overflow-y-auto font-mono">
      {/* One disabled fieldset locks every input/button below when read-only (display:contents keeps the layout). */}
      <fieldset disabled={readOnly} className="contents">
      {/* ELECTRICAL ABBREVIATIONS */}
      <section className="flex flex-col gap-2 w-[34rem] max-w-full">
        <div className="flex items-center justify-between border-b border-border pb-2.5">
          <h3 className="text-xs font-bold text-ok uppercase tracking-wider">Electrical Abbreviations (G-02)</h3>
          <button type="button" className={resetBtn} disabled={!g02} title="Replace with the default abbreviation list" onClick={() => setAbbrevRows(parseAbbrev(defaultAbbrevText()))}>
            <RotateCcw className="w-3 h-3" /> Reset to default
          </button>
        </div>
        {!g02 ? (
          <span className="text-xs text-ink-muted italic">No G-02 sheet in this project.</span>
        ) : (
          <table className="w-full border-collapse bg-surface-2/40 text-xs">
            <thead>
              <tr>
                <th colSpan={2} className="border border-border px-2 py-1.5 text-left font-bold text-ink underline">ELECTRICAL ABBREVIATION:</th>
              </tr>
            </thead>
            <tbody>
              {abbrevRows.map(([abbr, meaning], i) => (
                <tr key={i}>
                  <td className={`${td} w-32`}>
                    <input className={cellInput} value={abbr} onChange={e => setAbbrevRows(abbrevRows.map((r, ri) => ri === i ? [e.target.value, r[1]] : r))} />
                  </td>
                  <td className={td}>
                    <input className={cellInput} value={meaning} onChange={e => setAbbrevRows(abbrevRows.map((r, ri) => ri === i ? [r[0], e.target.value.toUpperCase()] : r))} />
                  </td>
                </tr>
              ))}
              <tr>
                <td colSpan={2} className={td}>
                  <button type="button" className={addBtn} onClick={() => setAbbrevRows([...abbrevRows, ["", ""]])}>
                    <Plus className="w-3 h-3" /> Add Abbreviation
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </section>

      {/* GENERAL CONDUCTOR INSULATION KEY */}
      <section className="flex flex-col gap-2 w-[34rem] max-w-full">
        <div className="flex items-center justify-between border-b border-border pb-2.5">
          <h3 className="text-xs font-bold text-ok uppercase tracking-wider">Conductor Insulation Key (G-02)</h3>
          <button type="button" className={resetBtn} title="Replace with the default key" onClick={() => setKey(DEFAULT_CONDUCTOR_KEY)}>
            <RotateCcw className="w-3 h-3" /> Reset to default
          </button>
        </div>
        <table className="w-full border-collapse bg-surface-2/40 text-xs">
          <tbody>
            <tr>
              <td colSpan={2} className={td}>
                <input className={boldInput} value={key.title} onChange={e => setKey({ ...key, title: e.target.value.toUpperCase() })} />
              </td>
            </tr>
            {key.sections.map((sec, si) => (
              <React.Fragment key={si}>
                <tr>
                  <td colSpan={2} className={td}>
                    <input className={boldInput} value={sec.heading} onChange={e => setSection(si, { heading: e.target.value.toUpperCase() })} />
                  </td>
                </tr>
                {sec.rows.map(([label, color], ri) => (
                  <tr key={ri}>
                    <td className={`${td} w-1/2`}>
                      <input className={cellInput} value={label} onChange={e => setSection(si, { rows: sec.rows.map((r, i) => i === ri ? [e.target.value.toUpperCase(), r[1]] : r) })} />
                    </td>
                    <td className={`${td} w-1/2`}>
                      <input className={cellInput} value={color} onChange={e => setSection(si, { rows: sec.rows.map((r, i) => i === ri ? [r[0], e.target.value] : r) })} />
                    </td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={2} className={td}>
                    <button type="button" className={addBtn} onClick={() => setSection(si, { rows: [...sec.rows, ["", ""]] })}>
                      <Plus className="w-3 h-3" /> Add Row
                    </button>
                  </td>
                </tr>
              </React.Fragment>
            ))}
            <tr>
              <td colSpan={2} className={td}>
                <button type="button" className={addBtn} onClick={() => setKey({ ...key, sections: [...key.sections, { heading: "NEW SECTION", rows: [] }] })}>
                  <Plus className="w-3 h-3" /> Add Section
                </button>
              </td>
            </tr>
            <tr>
              <td colSpan={2} className={td}>
                <div className="flex items-start">
                  <span className="px-2 py-1 font-bold text-ink shrink-0">{key.note.label}</span>
                  <textarea
                    rows={2}
                    className={`${cellInput} resize-y`}
                    value={key.note.text}
                    onChange={e => setKey({ ...key, note: { ...key.note, text: e.target.value.toUpperCase() } })}
                  />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* LEGEND */}
      <section className="flex flex-col gap-2 w-full">
        <div className="flex items-center justify-between border-b border-border pb-2.5">
          <h3 className="text-xs font-bold text-ok uppercase tracking-wider">Legend (G-02)</h3>
        </div>
        <table className="w-full border-collapse bg-surface-2/40 text-xs">
          <tbody>
            {Array.from({ length: legendRowCount }, (_, r) => (
              <tr key={r}>
                {legendConfig.columns.map((col, ci) => {
                  const item = col[r] as { block: string; label: string; condition?: string } | undefined;
                  const conditionMet = !item || legendConditionMet(item.condition, layouts, projectInfo);
                  const shown = !!item && conditionMet && !legendHidden.has(item.block);
                  return (
                    <td key={ci} className={td}>
                      {item && (
                        <div className="flex items-center gap-2 px-2 py-1">
                          <label
                            className={`flex flex-1 items-center gap-2 ${conditionMet ? "cursor-pointer" : "cursor-not-allowed"}`}
                            title={conditionMet ? `Block: ${item.block}` : (legendConfig.conditionTitles as Record<string, string>)[item.condition || ""]}
                          >
                            <input type="checkbox" checked={shown} disabled={!conditionMet} onChange={() => toggleLegend(item.block)} />
                            <span className={shown ? "text-ink" : "text-ink-muted line-through"}>{item.label}</span>
                          </label>
                          {projectInfo.legendImages?.[item.block] ? (
                            <span className="flex items-center gap-1">
                              <img src={projectInfo.legendImages[item.block]} alt={item.label} className="h-6 w-8 object-contain rounded border border-border bg-white" />
                              <button
                                type="button"
                                onClick={() => setLegendImage(item.block, undefined)}
                                className="text-ink-muted hover:text-ink"
                                title="Remove image — use the CAD block again"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ) : (
                            <label className="cursor-pointer text-ink-muted hover:text-ink" title="Upload a symbol image to use instead of the CAD block">
                              <ImagePlus className="w-4 h-4" />
                              <input
                                type="file"
                                accept="image/png,image/jpeg"
                                className="hidden"
                                onChange={(e) => { uploadLegendImage(item.block, e.target.files?.[0]); e.target.value = ""; }}
                              />
                            </label>
                          )}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* OTHER G-02 NOTES */}
      {g02 && (
        <section className="flex flex-col gap-2 w-full">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-bold text-ok uppercase tracking-wider">Other Notes (G-02)</h3>
            <div className="flex items-center gap-2">
              <button type="button" className={resetBtn} disabled={presetBusy} title="Fill empty notes from the predefined G-02 notes (typed text is kept)" onClick={loadPresets}>
                Load preset
              </button>
              <button type="button" className={resetBtn} disabled={presetBusy} title="Save every note with text as the predefined G-02 notes (stored on the server)" onClick={savePresets}>
                Save as preset
              </button>
              {duplicateNotes.length > 0 && (
                <button
                  type="button"
                  className={resetBtn}
                  title={`Duplicates: ${duplicateNotes.map(d => d.sec.title).join(", ")}`}
                  onClick={removeDuplicates}
                >
                  Remove duplicates ({duplicateNotes.length})
                </button>
              )}
              {editCec && (
                <button type="button" className={resetBtn} title="Fill every empty CEC note with its NEC text" onClick={copyNecToCec}>
                  Copy NEC → empty CEC
                </button>
              )}
              <div className="flex rounded-lg border border-border overflow-hidden text-[10px] font-mono font-bold">
                {([false, true] as const).map(cec => (
                  <button
                    key={String(cec)}
                    type="button"
                    onClick={() => setEditCec(cec)}
                    title={`Edit the ${cec ? "CEC" : "NEC"} version${cec === isCec ? " (this project's code standard)" : ""}`}
                    className={`px-2.5 py-1 ${editCec === cec ? "bg-accent text-white" : "text-ink-muted hover:text-ink"}`}
                  >
                    {cec ? "CEC" : "NEC"}{cec === isCec ? " ✓" : ""}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <table className="w-full border-collapse bg-surface-2/40 text-xs">
            <tbody>
              {otherNotes.map(sec => (
                <tr key={sec.id}>
                  <td className={`${td} w-64 align-top`}>
                    {g02SectionHeading(sec, noteCec(sec.id)) !== undefined ? (
                      <input
                        className={`${cellInput} font-bold`}
                        title={`Heading printed when the code standard is ${noteCec(sec.id) ? "CEC" : "NEC"}`}
                        value={g02SectionHeading(sec, noteCec(sec.id)) || ""}
                        onChange={e => updateNote(sec.id, noteCec(sec.id) ? { titleCec: e.target.value.toUpperCase() } : { titleNec: e.target.value.toUpperCase() })}
                      />
                    ) : (
                      <input className={`${cellInput} font-bold`} value={sec.title} onChange={e => updateNote(sec.id, { title: e.target.value.toUpperCase() })} />
                    )}
                    {!defaultSectionIds.has(sec.id) && (
                      <div className="flex gap-1 px-2 pb-1 text-[10px] text-ink-muted" title="Top-left position on the sheet, in inches">
                        {(["x", "y"] as const).map(axis => (
                          <label key={axis} className="flex items-center gap-1">
                            {axis.toUpperCase()}
                            <input
                              type="number"
                              step={0.0625}
                              className="w-20 bg-surface-2 border border-border focus:border-accent focus:outline-none px-1 py-0.5 rounded text-ink text-[10px] font-mono"
                              value={noteBlock(sec.title)?.[axis] ?? generalNotesConfig.newSectionPosition[axis]}
                              onChange={e => setNotePos(sec.title, axis, parseFloat(e.target.value))}
                            />
                          </label>
                        ))}
                      </div>
                    )}
                    {!defaultSectionIds.has(sec.id) && (
                      <div className="flex gap-2 px-2 pb-1 text-[10px] font-mono">
                        {evNotes && (
                          <button
                            type="button"
                            className="text-ink-muted hover:text-accent"
                            title="Copy this note's NEC and CEC text into the built-in ADA EV charging notes (only into versions it hasn't filled yet), then remove this note"
                            onClick={() => moveIntoEvNotes(sec)}
                          >
                            Move into EV notes
                          </button>
                        )}
                        <button type="button" className="text-ink-muted hover:text-danger" title="Remove this note" onClick={() => removeNote(sec)}>
                          Remove
                        </button>
                      </div>
                    )}
                  </td>
                  <td className={td}>
                    <div className="flex items-center gap-1 px-2 pt-1">
                      {defaultSectionIds.has(sec.id) ? (
                        sec.condition === "ada" && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border ${projectInfo.adaRequired === "Yes" ? "border-ok/40 text-ok" : "border-border text-ink-muted"}`}
                            title={projectInfo.adaRequired === "Yes" ? "Printed — ADA Required = Yes" : "Not printed — only when ADA Required = Yes"}
                          >
                            ADA ONLY
                          </span>
                        )
                      ) : (
                        // Added notes: click to make the note ADA-only (printed only when ADA Required = Yes).
                        <button
                          type="button"
                          onClick={() => updateNote(sec.id, { condition: sec.condition === "ada" ? undefined : "ada" })}
                          title={sec.condition === "ada" ? "ADA only — printed only when ADA Required = Yes (click to print always)" : "Printed on every project (click to print only when ADA Required = Yes)"}
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border ${sec.condition === "ada" ? "bg-ok/15 border-ok/40 text-ok" : "border-border text-ink-muted hover:text-ink"}`}
                        >
                          ADA ONLY{sec.condition === "ada" ? " ✓" : ""}
                        </button>
                      )}
                      {([false, true] as const).map(cec => {
                        const hasText = !!((cec ? sec.textContentCec : sec.textContentNec) || "").trim();
                        return (
                          <button
                            key={String(cec)}
                            type="button"
                            onClick={() => setRowCec(prev => ({ ...prev, [sec.id]: cec }))}
                            title={`${cec ? "CEC" : "NEC"} version${hasText ? "" : " (empty)"}${cec === isCec ? " — printed for this project" : ""}`}
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border ${noteCec(sec.id) === cec ? "bg-accent text-white border-accent" : "border-border text-ink-muted hover:text-ink"}`}
                          >
                            {cec ? "CEC" : "NEC"}{hasText ? " •" : ""}{cec === isCec ? " ✓" : ""}
                          </button>
                        );
                      })}
                    </div>
                    <textarea
                      rows={3}
                      // Grows to fit the whole note (no inner scrollbar); rows is the minimum.
                      style={{ fieldSizing: "content" } as React.CSSProperties}
                      className={`${cellInput} resize-y block`}
                      value={(noteCec(sec.id) ? sec.textContentCec : sec.textContentNec) || ""}
                      placeholder={noteCec(sec.id) ? "CEC version (printed when the code standard is CEC)" : "NEC version (printed when the code standard is NEC)"}
                      onChange={e => updateNote(sec.id, noteCec(sec.id) ? { textContentCec: e.target.value } : { textContentNec: e.target.value })}
                    />
                  </td>
                </tr>
              ))}
              <tr>
                <td colSpan={2} className={td}>
                  <button type="button" className={addBtn} onClick={addNote}>
                    <Plus className="w-3 h-3" /> Add Note
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      )}
      </fieldset>
    </div>
  );
}
