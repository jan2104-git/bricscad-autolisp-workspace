import React, { useState, useEffect } from 'react';
import { LayoutConfig, ensureCustomTableBlock } from '../utils/lispGenerator';
import { SldEquipmentNode, SldEquipmentKind, SldEquipmentStatus } from '../types/sld';
import { Plus, Trash2, GripVertical } from 'lucide-react';
import { STANDARD_OCPD_RATINGS, getNextStandardOcpdRating } from '../utils/ocpdCalculator';
import { padChargerNum } from '../utils/sldTopology';
import { transformerFullLoadAmps } from '../utils/necCalculator';

const OCPD_VOLTAGE_MAP: Record<string, number> = { '120/240': 240, '208Y/120': 208, '480Y/277': 480 };

// Transformer/Meter/Panel block-type dropdowns already spell the voltage out in their option text
// (e.g. "EVCS 3Ø 480Y/277V PANEL") — deriving systemVoltage from that selection instead of asking
// for it a second time in the standalone voltage picker above, so the two fields can't disagree.
function voltageFromParamValue(paramValue: string): '120/240' | '208Y/120' | '480Y/277' {
  if (paramValue.includes('480Y/277')) return '480Y/277';
  if (paramValue.includes('208Y/120')) return '208Y/120';
  return '120/240';
}
const OCPD_CONTINUOUS_FACTOR = 1.25;
const OCPD_PHASE_FACTOR = 1.732; // matches the fixed isThreePhase=true used throughout OcpdSizer

// Suggested main/feeder breaker rating for a Panel or Sub Panel, scoped to only what's actually
// wired straight to it (never the whole project) — mirrors the 625.40 formula in
// calculateOcpd(), just aggregated across possibly-mixed charger specs since a node can have
// several EV Charger children with different current/power values:
//   - Panel feeding one or more Sub Panels: sum of those Sub Panels' own Breaker Ratings (each
//     already sized off ITS OWN chargers) — a Panel with Sub Panels doesn't also look at any
//     chargers wired directly to it, since real EVCS panels either distribute to Sub Panels or
//     serve chargers directly, not both.
//   - Panel or Sub Panel feeding EV Chargers directly: standard 625.40 sizing from those
//     chargers' combined current.
// Returns undefined when there's nothing downstream yet, leaving the field a plain manual entry.
function suggestedBreakerAmps(node: SldEquipmentNode, allNodes: SldEquipmentNode[]): number | undefined {
  const children = allNodes.filter(c => c.connectedToId === node.id);
  const childSubPanels = children.filter(c => c.kind === 'subPanel');
  if (node.kind === 'panel' && childSubPanels.length > 0) {
    const sum = childSubPanels.reduce((s, sp) => s + (sp.breakerRatingAmps ?? 0), 0);
    return sum > 0 ? getNextStandardOcpdRating(sum) : undefined;
  }
  const directChargers = children.filter(c => c.kind === 'evCharger');
  if (directChargers.length === 0) return undefined;
  const voltage = OCPD_VOLTAGE_MAP[node.systemVoltage || '208Y/120'] ?? 208;
  let totalCurrent = 0;
  directChargers.forEach(ch => {
    const count = ch.chargerCount ?? 1;
    if ((ch.chargerInputMode || 'Current') === 'Power') {
      totalCurrent += ((ch.connectedVA ?? 0) * count) / (voltage * OCPD_PHASE_FACTOR);
    } else {
      totalCurrent += (ch.chargerCurrentAmps ?? 0) * count;
    }
  });
  if (totalCurrent <= 0) return undefined;
  return getNextStandardOcpdRating(totalCurrent * OCPD_CONTINUOUS_FACTOR);
}

interface EquipmentTagListProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
}

const ADDABLE_KINDS: [SldEquipmentKind, string][] = [
  ['transformer', 'Transformer'],
  ['meter', 'Utility Meter'],
  ['panel', 'Panel'],
  ['subPanel', 'Sub Panel'],
  ['evCharger', 'EV Charger'],
];

const KIND_LABELS: Record<SldEquipmentKind, string> = {
  transformer: 'Transformer',
  meter: 'Utility Meter',
  panel: 'Panel',
  subPanel: 'Sub Panel',
  evCharger: 'EV Charger'
};

// Plain add-and-list tag manager for equipment (Transformer/Utility Meter/Panel/Sub Panel/EV
// Charger). Feeds the same layout.sldEquipment.nodes list the Wire Sizing tag picker already
// reads from. Existing equipment doesn't get a new wire-sizing tag number — it's already
// installed — so its Tag ID auto-locks to "E" instead of picking 1-5.
export default function EquipmentTagList({ layout, layouts, selectedLayoutIndex, updateLayouts, saveLispToDisk }: EquipmentTagListProps) {
  const nodes = layout.sldEquipment?.nodes || [];
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const persist = (updatedNodes: SldEquipmentNode[]) => {
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = {
      ...layout,
      sldEquipment: { nodes: updatedNodes, connections: layout.sldEquipment?.connections || [] }
    };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  const handleAdd = (kind: SldEquipmentKind) => {
    const newNode: SldEquipmentNode = { id: `sld-${Date.now()}`, kind, tagName: '', status: 'New', x: 0, y: 0 };
    // Default EV Charger Name to the next sequential number (01, 02, 03…) — same zero-padded
    // convention padChargerNum already uses for auto-generated Load Schedule circuit names.
    if (kind === 'evCharger') {
      newNode.name = padChargerNum(nodes.filter(n => n.kind === 'evCharger').length + 1);
    }
    persist([...nodes, newNode]);
  };

  // Panel/Sub Panel Breaker Rating auto-syncs from suggestedBreakerAmps() above — scoped to
  // whichever specific node it's on, not one shared project-wide value. Still freely editable:
  // breakerRatingAuto (persisted on the node itself, not a ref) tracks whether THIS field is
  // still auto-managed — picking a value by hand in the dropdown below sets it to false so it's
  // never overwritten again, and clearing the dropdown resets it so auto-sync resumes. A ref
  // here would reset to empty on every remount (switching tabs away and back, a page reload) and
  // "forget" which values were already auto-set, permanently freezing them at whatever was last
  // saved — that's a real bug this ran into, not just stale data.
  const nodesSyncKey = JSON.stringify(nodes.map(n => ({
    id: n.id, kind: n.kind, connectedToId: n.connectedToId, systemVoltage: n.systemVoltage,
    chargerCount: n.chargerCount, chargerCurrentAmps: n.chargerCurrentAmps,
    connectedVA: n.connectedVA, chargerInputMode: n.chargerInputMode,
    breakerRatingAmps: n.breakerRatingAmps, breakerRatingAuto: n.breakerRatingAuto
  })));
  // A node's OWN breaker, once actually Applied in the OCPD tab, is the authoritative rating —
  // it already reflects any manual "upsize" override picked there (Auto vs a specific standard
  // size), which suggestedBreakerAmps() has no way to know about since it only re-derives a
  // fresh recommended size from the raw chargers. Only falls back to that recomputation for a
  // node that hasn't had OCPD applied yet, so Equipment Details still shows a sensible default.
  const ocpdCalcsKey = JSON.stringify((layout.ocpdCalculations || [])
    .filter(c => c.inputs.equipmentType === 'EV Distribution Panel')
    .map(c => ({ nodeId: c.inputs.equipmentNodeId, amps: c.outputs.selectedAmpacity })));
  useEffect(() => {
    const appliedAmps = (nodeId: string): number | undefined =>
      (layout.ocpdCalculations || []).find(c =>
        c.inputs.equipmentType === 'EV Distribution Panel' && c.inputs.equipmentNodeId === nodeId
      )?.outputs.selectedAmpacity;

    const patches = new Map<string, number>();
    nodes.forEach(n => {
      if (n.kind !== 'panel' && n.kind !== 'subPanel') return;
      if (n.breakerRatingAmps !== undefined && n.breakerRatingAuto === false) return; // user took manual control
      const suggested = appliedAmps(n.id) ?? suggestedBreakerAmps(n, nodes);
      if (suggested === undefined) return;
      if (n.breakerRatingAmps !== suggested) patches.set(n.id, suggested);
    });
    if (patches.size === 0) return;
    persist(nodes.map(n => patches.has(n.id) ? { ...n, breakerRatingAmps: patches.get(n.id), breakerRatingAuto: true } : n));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodesSyncKey, ocpdCalcsKey]);

  const patchNode = (id: string, patch: Partial<SldEquipmentNode>) => {
    persist(nodes.map(n => n.id === id ? { ...n, ...patch } : n));
  };

  const setStatus = (n: SldEquipmentNode, status: SldEquipmentStatus) => {
    patchNode(n.id, { status, tagName: status === 'Existing' ? 'E' : '' });
  };

  const handleDelete = (id: string) => {
    persist(
      nodes
        .filter(n => n.id !== id)
        .map(n => n.connectedToId === id ? { ...n, connectedToId: undefined } : n)
    );
  };

  // Eligible upstream nodes for a "Feeds From" / "Connects To" dropdown — any node of the
  // given kinds, excluding the node itself (no self-feeding).
  const sourceOptions = (self: SldEquipmentNode, kinds: SldEquipmentKind[]) =>
    nodes
      .filter(n => n.id !== self.id && kinds.includes(n.kind))
      .map(n => ({ id: n.id, label: n.name || KIND_LABELS[n.kind] }));

  // Drag-and-drop reordering — tag numbers are freeform now (repeats allowed), so
  // reordering is purely presentational and doesn't touch tagName.
  const reorder = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return;
    const updated = [...nodes];
    const [moved] = updated.splice(fromIndex, 1);
    updated.splice(toIndex, 0, moved);
    persist(updated);
  };

  const handleDragStart = (index: number) => setDragIndex(index);
  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (index !== dragOverIndex) setDragOverIndex(index);
  };
  const handleDrop = (index: number) => {
    if (dragIndex !== null) reorder(dragIndex, index);
    setDragIndex(null);
    setDragOverIndex(null);
  };
  const handleDragEnd = () => {
    setDragIndex(null);
    setDragOverIndex(null);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5">
        {ADDABLE_KINDS.map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            onClick={() => handleAdd(kind)}
            className="px-2.5 py-1.5 text-[10px] font-mono font-bold rounded-lg border border-dashed border-border text-ink-muted hover:text-ok hover:border-ok/50 transition-all flex items-center gap-1"
          >
            <Plus className="w-3 h-3" />
            {label}
          </button>
        ))}
      </div>

      {nodes.length === 0 ? (
        <p className="text-[10px] font-mono text-ink-muted italic">No equipment tagged yet.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {nodes.map((n, i) => (
            <div
              key={n.id}
              draggable
              onDragStart={() => handleDragStart(i)}
              onDragOver={e => handleDragOver(e, i)}
              onDrop={() => handleDrop(i)}
              onDragEnd={handleDragEnd}
              className={`flex flex-col gap-2 bg-surface-2/60 border rounded-lg px-3 py-2 transition-colors ${
                dragOverIndex === i && dragIndex !== null && dragIndex !== i
                  ? 'border-ok/60'
                  : 'border-border/80'
              } ${dragIndex === i ? 'opacity-40' : ''}`}
            >
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className="text-ink-muted hover:text-ok cursor-grab active:cursor-grabbing shrink-0"
                  title="Drag to reorder"
                >
                  <GripVertical className="w-3.5 h-3.5" />
                </span>
                <span className="text-[10px] font-mono font-bold text-ok uppercase tracking-wider w-20 shrink-0">{KIND_LABELS[n.kind]}</span>
                {n.status === 'Existing' ? (
                  <span className="bg-surface-2 border border-border px-2 py-1 rounded text-ink-muted text-xs font-mono w-14 text-center shrink-0">E</span>
                ) : (
                  <>
                    <select
                      value={['1', '2', '3', '4', '5'].includes(n.tagName) ? n.tagName : ''}
                      onChange={e => patchNode(n.id, { tagName: e.target.value })}
                      className="bg-surface-2 border border-border focus:border-ok px-1.5 py-1 rounded text-ink text-xs font-mono focus:outline-none w-14 shrink-0"
                      title="Quick-pick a tag number"
                    >
                      <option value="">Tag…</option>
                      {['1', '2', '3', '4', '5'].map(id => <option key={id} value={id}>{id}</option>)}
                    </select>
                    <input
                      type="text"
                      value={n.tagName}
                      onChange={e => patchNode(n.id, { tagName: e.target.value })}
                      title="Type any custom tag ID"
                      className="bg-surface-2 border border-border focus:border-ok px-1.5 py-1 rounded text-ink text-xs font-mono focus:outline-none w-16 shrink-0"
                    />
                  </>
                )}
                <div className="grid grid-cols-2 gap-1 bg-surface-2 p-0.5 rounded-lg border border-border shrink-0">
                  {(['New', 'Existing'] as SldEquipmentStatus[]).map(s => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setStatus(n, s)}
                      className={`px-2 py-1 rounded font-mono font-bold text-[10px] transition-all ${
                        n.status === s ? 'bg-ok text-white' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                {n.kind === 'subPanel' && (
                  <select
                    value={n.systemVoltage || '208Y/120'}
                    onChange={e => patchNode(n.id, { systemVoltage: e.target.value as '120/240' | '208Y/120' | '480Y/277' })}
                    className="bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none shrink-0"
                  >
                    <option value="120/240">120/240V</option>
                    <option value="208Y/120">208Y/120V</option>
                    <option value="480Y/277">480Y/277V</option>
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => handleDelete(n.id)}
                  className="ml-auto text-ink-muted hover:text-danger transition-all"
                  title="Delete"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {n.kind === 'transformer' && (
                <div className="grid grid-cols-3 gap-2 pl-[112px]">
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Transformer Rating (kVA)</label>
                    <input
                      type="number"
                      value={n.ratingKVA ?? ''}
                      onChange={e => patchNode(n.id, { ratingKVA: e.target.value === '' ? undefined : Number(e.target.value) })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Secondary Voltage (block)</label>
                    <select
                      value={n.paramValue || ''}
                      onChange={e => patchNode(n.id, { paramValue: e.target.value || undefined })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value="1Ø 120/240V SECONDARY">1Ø 120/240V SECONDARY</option>
                      <option value="1Ø 208Y/120V SECONDARY">1Ø 208Y/120V SECONDARY</option>
                      <option value="3Ø 480Y/277V SECONDARY">3Ø 480Y/277V SECONDARY</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Rated Current (Calculated)</label>
                    <div
                      title="FLA = kVA x 1000 / V (single-phase) or / (V x sqrt(3)) (three-phase) — same formula behind the standard NEC Full Load Current tables"
                      className="w-full bg-surface-2/60 border border-border px-2 py-1 rounded text-ok text-xs font-mono"
                    >
                      {(() => {
                        const fla = transformerFullLoadAmps(n.ratingKVA, n.paramValue);
                        return fla !== undefined ? `${fla} A` : '—';
                      })()}
                    </div>
                  </div>
                </div>
              )}

              {n.kind === 'meter' && (
                <div className="grid grid-cols-2 gap-2 pl-[112px]">
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Feeds From</label>
                    <select
                      value={n.connectedToId ?? ''}
                      onChange={e => patchNode(n.id, { connectedToId: e.target.value || undefined })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value="">Select source…</option>
                      {sourceOptions(n, ['transformer']).map(s => (
                        <option key={s.id} value={s.id}>{s.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Meter Type (block)</label>
                    <select
                      value={n.paramValue || ''}
                      onChange={e => patchNode(n.id, { paramValue: e.target.value || undefined })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value="1Ø 120/240V METER">1Ø 120/240V METER</option>
                      <option value="1Ø 208Y/120V METER">1Ø 208Y/120V METER</option>
                      <option value="3Ø 480Y/277V METER">3Ø 480Y/277V METER</option>
                    </select>
                  </div>
                </div>
              )}

              {n.kind === 'panel' && (
                <div className="grid grid-cols-3 gap-2 pl-[112px]">
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Panel Name</label>
                    <input
                      type="text"
                      value={n.name ?? ''}
                      onChange={e => patchNode(n.id, { name: e.target.value })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Panel Rating (A)</label>
                    <select
                      value={n.panelRatingAmps ?? ''}
                      onChange={e => patchNode(n.id, { panelRatingAmps: e.target.value === '' ? undefined : Number(e.target.value) })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value="">Select…</option>
                      {STANDARD_OCPD_RATINGS.map(r => <option key={r} value={r}>{r}A</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Breaker Rating (A)</label>
                    <select
                      value={n.breakerRatingAmps ?? ''}
                      onChange={e => patchNode(n.id, {
                        breakerRatingAmps: e.target.value === '' ? undefined : Number(e.target.value),
                        breakerRatingAuto: e.target.value === '' ? undefined : false
                      })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value="">Select…</option>
                      {STANDARD_OCPD_RATINGS.map(r => <option key={r} value={r}>{r}A</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Feeds From</label>
                    <select
                      value={n.connectedToId ?? ''}
                      onChange={e => patchNode(n.id, { connectedToId: e.target.value || undefined })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value="">Select source…</option>
                      {sourceOptions(n, ['transformer', 'meter']).map(s => (
                        <option key={s.id} value={s.id}>{s.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Panel Type (block)</label>
                    <select
                      value={n.paramValue || ''}
                      onChange={e => patchNode(n.id, { paramValue: e.target.value || undefined })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value="EVCS 1Ø 120/240V PANEL">EVCS 1Ø 120/240V PANEL</option>
                      <option value="EVCS 1Ø 208Y/120V PANEL">EVCS 1Ø 208Y/120V PANEL</option>
                      <option value="EVCS 3Ø 480Y/277V PANEL">EVCS 3Ø 480Y/277V PANEL</option>
                    </select>
                  </div>
                </div>
              )}

              {n.kind === 'subPanel' && (
                <div className="grid grid-cols-2 gap-2 pl-[112px]">
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Panel Name</label>
                    <input
                      type="text"
                      value={n.name ?? ''}
                      onChange={e => patchNode(n.id, { name: e.target.value })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Connects To Panel</label>
                    <select
                      value={n.connectedToId ?? ''}
                      onChange={e => patchNode(n.id, { connectedToId: e.target.value || undefined })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value="">Select panel…</option>
                      {sourceOptions(n, ['panel', 'subPanel']).map(s => (
                        <option key={s.id} value={s.id}>{s.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Panel Rating (A)</label>
                    <select
                      value={n.panelRatingAmps ?? ''}
                      onChange={e => patchNode(n.id, { panelRatingAmps: e.target.value === '' ? undefined : Number(e.target.value) })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value="">Select…</option>
                      {STANDARD_OCPD_RATINGS.map(r => <option key={r} value={r}>{r}A</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Breaker Rating (A)</label>
                    <select
                      value={n.breakerRatingAmps ?? ''}
                      onChange={e => patchNode(n.id, {
                        breakerRatingAmps: e.target.value === '' ? undefined : Number(e.target.value),
                        breakerRatingAuto: e.target.value === '' ? undefined : false
                      })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value="">Select…</option>
                      {STANDARD_OCPD_RATINGS.map(r => <option key={r} value={r}>{r}A</option>)}
                    </select>
                  </div>
                </div>
              )}

              {n.kind === 'evCharger' && (
                <div className="flex flex-col gap-2 pl-[112px]">
                  <div className="grid grid-cols-2 gap-2 max-w-md">
                    <div>
                      <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">EV Charger Name</label>
                      <input
                        type="text"
                        value={n.name ?? ''}
                        onChange={e => patchNode(n.id, { name: e.target.value })}
                        className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Connects To Panel</label>
                      <select
                        value={n.connectedToId ?? ''}
                        onChange={e => patchNode(n.id, { connectedToId: e.target.value || undefined })}
                        className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                      >
                        <option value="">Select panel…</option>
                        {sourceOptions(n, ['panel', 'subPanel']).map(s => (
                          <option key={s.id} value={s.id}>{s.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1 bg-surface-2 p-0.5 rounded-lg border border-border max-w-[220px]">
                    {(['Current', 'Power'] as const).map(mode => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => patchNode(n.id, { chargerInputMode: mode })}
                        className={`px-2 py-1 rounded font-mono font-bold text-[10px] transition-all ${
                          (n.chargerInputMode || 'Current') === mode ? 'bg-ok text-white' : 'text-ink-muted hover:text-ink'
                        }`}
                      >
                        {mode === 'Current' ? 'Current (A)' : 'Power (VA)'}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                  {(n.chargerInputMode || 'Current') === 'Power' ? (
                    <div>
                      <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Charger Power (VA)</label>
                      <input
                        type="number"
                        value={n.connectedVA ?? ''}
                        onChange={e => patchNode(n.id, { connectedVA: e.target.value === '' ? undefined : Number(e.target.value) })}
                        className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Charger Current (A)</label>
                      <input
                        type="number"
                        value={n.chargerCurrentAmps ?? ''}
                        onChange={e => patchNode(n.id, { chargerCurrentAmps: e.target.value === '' ? undefined : Number(e.target.value) })}
                        className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Charger Count</label>
                    <input
                      type="number"
                      value={n.chargerCount ?? ''}
                      onChange={e => patchNode(n.id, { chargerCount: e.target.value === '' ? undefined : Number(e.target.value) })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Poles</label>
                    <select
                      value={n.chargerPoles ?? 2}
                      onChange={e => patchNode(n.id, { chargerPoles: Number(e.target.value) as 2 | 3 })}
                      className="w-full bg-surface-2 border border-border focus:border-ok px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                    >
                      <option value={2}>Level 2 Charger</option>
                      <option value={3}>Level 3 Charger</option>
                    </select>
                  </div>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
