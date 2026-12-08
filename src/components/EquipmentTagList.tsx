import React, { useState, useEffect, useRef } from 'react';
import { LayoutConfig, ensureCustomTableBlock } from '../utils/lispGenerator';
import { SldEquipmentNode, SldEquipmentKind, SldEquipmentStatus } from '../types/sld';
import { Plus, Trash2, Copy, Pencil, RotateCcw, ChevronDown } from 'lucide-react';
import { STANDARD_OCPD_RATINGS, getNextStandardOcpdRating } from '../utils/ocpdCalculator';
import { padChargerNum, computeEvChargerUnitRanges, formatChargerRange, computeAutoWireTags, layoutSldEquipmentTree, sldNodeLabel, equipmentVoltageRequired, PASSTHROUGH_KINDS } from '../utils/sldTopology';
import { transformerFullLoadAmps, kvaToAmpsAtVoltage, getNextStandardTransformerKva, STANDARD_TRANSFORMER_KVA_RATINGS } from '../utils/necCalculator';
import panelNameOptionsConfig from '../config/panelNameOptions.json';

const PANEL_NAME_OPTIONS: string[] = panelNameOptionsConfig.options;
// Sentinel value for the Panel/Sub Panel Name <select>'s "Custom…" choice — never a real preset
// string, so it can't collide with one loaded from panelNameOptions.json.
const PANEL_NAME_CUSTOM = '__custom__';

const OCPD_VOLTAGE_MAP: Record<string, number> = { '120/240': 240, '208Y/120': 208, '480Y/277': 480 };

// Transformer/Panel block-type dropdowns already spell the voltage out in their option text
// (e.g. "EVCS 3Ø 480Y/277V PANEL") — deriving systemVoltage from that selection instead of asking
// for it a second time in the standalone voltage picker above, so the two fields can't disagree.
function voltageFromParamValue(paramValue: string): '120/240' | '208Y/120' | '480Y/277' {
  if (paramValue.includes('480Y/277')) return '480Y/277';
  if (paramValue.includes('208Y/120')) return '208Y/120';
  return '120/240';
}

// Strips a previously-appended charger-unit number ("… 01", "… 05-08") off an EV Charger name so
// re-deriving it never stacks a second number onto the same base — recovers a manually-typed
// product name (e.g. "ZEROVATECH AX48 SERIES EV CHARGER") cleanly every time, whether that's
// happening via Duplicate or the auto-sync effect below keeping its trailing number current as
// Charger Count changes.
function stripChargerRangeSuffix(name: string): string {
  return name.replace(/\s+\d{2,}(-\d{2,})?$/, '');
}
const OCPD_CONTINUOUS_FACTOR = 1.25;
const OCPD_PHASE_FACTOR = 1.732; // matches the fixed isThreePhase=true used throughout OcpdSizer

// Two distinct field-box styles so a glance at the table tells you which fields you need to type
// yourself vs which ones the tool already worked out — manual keeps the plain neutral box, auto/
// calculated gets a light ok-green tint (same green already used for "Rated Current (Calculated)").
// No w-full — these size to their own column instead of stretching to fill a wide <td>, since
// every kind's fields live in a row/column table now, not a stacked one-field-per-line card.
const manualFieldCls = "bg-surface-2 border border-border focus:border-accent px-2 py-1.5 rounded-lg text-ink text-xs font-mono focus:outline-none";
const autoFieldCls = "bg-ok-tint/60 border-2 border-ok focus:border-ok px-2 py-1.5 rounded-lg text-ink text-xs font-mono focus:outline-none";
const tableWrapCls = "overflow-x-auto border border-border rounded-lg";
const tableCls = "w-full text-xs font-mono border-collapse";
const thCls = "px-2 py-2 border border-border text-left whitespace-nowrap";
const tdCls = "px-2 py-2 border border-border align-top";

// Suggested main/feeder breaker rating for a Panel or Sub Panel, scoped to only what's actually
// wired straight to it (never the whole project) — mirrors the NEC 625.41 formula in
// calculateOcpd(), just aggregated across possibly-mixed charger specs since a node can have
// several EV Charger children with different current/power values:
//   - Panel feeding one or more Sub Panels: sum of those Sub Panels' own Breaker Ratings (each
//     already sized off ITS OWN chargers) — a Panel with Sub Panels doesn't also look at any
//     chargers wired directly to it, since real EVCS panels either distribute to Sub Panels or
//     serve chargers directly, not both.
//   - Panel or Sub Panel feeding EV Chargers directly: standard 625.41 sizing from those
//     chargers' combined current.
// Returns undefined when there's nothing downstream yet, leaving the field a plain manual entry.
function suggestedBreakerAmps(node: SldEquipmentNode, allNodes: SldEquipmentNode[]): number | undefined {
  const children = allNodes.filter(c => c.connectedToId === node.id);
  const childSubPanels = children.filter(c => c.kind === 'subPanel');
  // A Sub Panel wired through a Step-Down Transformer (its usual position — see PARENT_KINDS)
  // isn't a DIRECT child of the Panel, so it's missed by childSubPanels above — handled
  // separately below since a voltage change in between means its breaker rating can't just be
  // summed onto the Panel's the way a directly-wired Sub Panel's amps can.
  const childStepDownTransformers = children.filter(c => c.kind === 'stepDownTransformer');
  if (node.kind === 'panel' && (childSubPanels.length > 0 || childStepDownTransformers.length > 0)) {
    const directSum = childSubPanels.reduce((s, sp) => s + (sp.breakerRatingAmps ?? 0), 0);
    // Each Step-Down Transformer's own kVA Rating already reflects everything IT feeds (see
    // suggestedTransformerRatingKva) — kVA doesn't change across an ideal transformer's windings,
    // only volts/amps do, so converting that same kVA to amps at THIS Panel's own voltage (its
    // primary side) gives the current this Panel's breaker actually needs to carry, instead of
    // wrongly treating the transformer's secondary-side Sub Panel amps as if they were already at
    // the Panel's own voltage.
    const throughTransformerSum = childStepDownTransformers.reduce(
      (s, xfmr) => s + (kvaToAmpsAtVoltage(xfmr.ratingKVA, node.systemVoltage) ?? 0), 0
    );
    const sum = directSum + throughTransformerSum;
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

// Every Panel/Sub Panel fed by a given equipment node, seeing straight through any Utility
// Meter/CT Cabinet/AC Disconnect in between — those are just pass-through metering/disconnect
// points on the same conductor run, not a real load of their own, so a Panel wired to a
// Transformer through any of them still counts toward that Transformer's rating exactly like a
// Panel wired to it directly would. Sub Panel is included as a terminal match (not just Panel) so
// a Step-Down Transformer feeding a Sub Panel directly (its usual position — see PARENT_KINDS)
// still gets sized off that Sub Panel's own Panel Rating.
function panelsFedThroughMeters(sourceId: string, allNodes: SldEquipmentNode[]): SldEquipmentNode[] {
  const directChildren = allNodes.filter(n => n.connectedToId === sourceId);
  return directChildren.flatMap(c =>
    (c.kind === 'panel' || c.kind === 'subPanel') ? [c] : PASSTHROUGH_KINDS.includes(c.kind) ? panelsFedThroughMeters(c.id, allNodes) : []
  );
}

// Every kind that behaves like a Transformer (rating/kVA, secondary voltage, FLA) — generic
// Transformer plus the Step-Up/Step-Down variants, which share the exact same fields and
// auto-sizing logic and differ only in label/tier position/CAD block.
const TRANSFORMER_KINDS: SldEquipmentKind[] = ['transformer', 'stepUpTransformer', 'stepDownTransformer'];

// Suggested Transformer Rating (kVA), sized off the current it actually feeds downstream — every
// Panel wired straight to it (or through a Utility Meter — see panelsFedThroughMeters). A Sub
// Panel's current is already rolled into its parent Panel's own Panel Rating (see
// suggestedBreakerAmps above), so only each top-level Panel's Panel Rating (bus ampacity — not its
// Breaker Rating) is summed here, not every Sub Panel underneath it too. Panel Rating is used
// instead of Breaker Rating so the transformer is sized against the panel's actual bus capacity,
// not just the breaker feeding it. Returns undefined when nothing's wired downstream yet, leaving
// Transformer Rating a plain manual entry.
function suggestedTransformerRatingKva(node: SldEquipmentNode, allNodes: SldEquipmentNode[]): number | undefined {
  const panels = panelsFedThroughMeters(node.id, allNodes);
  if (panels.length === 0) return undefined;
  const totalAmps = panels.reduce((s, p) => s + (p.panelRatingAmps ?? 0), 0);
  if (totalAmps <= 0) return undefined;
  const secondaryVoltageKey = voltageFromParamValue(node.paramValue || '');
  const voltage = OCPD_VOLTAGE_MAP[secondaryVoltageKey] ?? 208;
  const phaseFactor = secondaryVoltageKey === '120/240' ? 1 : OCPD_PHASE_FACTOR;
  const minKva = (totalAmps * voltage * phaseFactor) / 1000;
  return getNextStandardTransformerKva(minKva);
}

const MAIN_DISTRIBUTION_PANEL_NAME = 'MAIN DISTRIBUTION PANEL';

// Sequential "EV DISTRIBUTION PANEL 01", "EV DISTRIBUTION PANEL 02"… for every node that
// defaults to this name — a Sub Panel, or a Panel with no Sub Panel children of its own —
// numbered together in one running sequence (array order) so consecutive ones read as distinct
// instead of all sharing the identical literal "EV Distribution Panel" label. When only ONE node
// qualifies, the number is dropped entirely ("EV DISTRIBUTION PANEL") — numbering only earns its
// keep once there's a second one to distinguish it from.
function computeEvDistPanelNames(allNodes: SldEquipmentNode[]): Map<string, string> {
  const names = new Map<string, string>();
  const qualifying = allNodes.filter(n => {
    if (n.kind !== 'panel' && n.kind !== 'subPanel') return false;
    const hasSubPanelChild = allNodes.some(c => c.connectedToId === n.id && c.kind === 'subPanel');
    return !hasSubPanelChild; // Main Distribution Panels aren't part of this sequence
  });
  qualifying.forEach((n, idx) => {
    names.set(n.id, qualifying.length === 1
      ? 'EV DISTRIBUTION PANEL'
      : `EV DISTRIBUTION PANEL ${String(idx + 1).padStart(2, '0')}`);
  });
  return names;
}

// Default Panel Name — a Panel that feeds one or more Sub Panels is a "Main Distribution Panel"
// (it distributes, doesn't serve chargers directly); one with no Sub Panels underneath serves EV
// Chargers directly and gets the next "EV Distribution Panel NN" in sequence, same as every Sub
// Panel does.
function defaultPanelName(node: SldEquipmentNode, allNodes: SldEquipmentNode[]): string {
  const hasSubPanelChild = allNodes.some(c => c.connectedToId === node.id && c.kind === 'subPanel');
  if (hasSubPanelChild) return MAIN_DISTRIBUTION_PANEL_NAME;
  return computeEvDistPanelNames(allNodes).get(node.id) ?? 'EV DISTRIBUTION PANEL';
}

// Re-derives every auto-named Panel/Sub Panel's name against the given (already-updated) node
// array — used everywhere a structural change (add, delete, or re-wiring a connectedToId) can
// change what an EXISTING sibling's own name ought to be right now (a lone "EV DISTRIBUTION
// PANEL" needs "…01" the moment a second one appears; a Panel needs "MAIN DISTRIBUTION PANEL"
// the moment it gains — or loses — its last Sub Panel). Called synchronously in the same persist
// as the structural change itself, rather than left to the sync effect below to catch up on the
// next render, so two nodes are never even briefly saved with an identical name.
function reconcilePanelNames(allNodes: SldEquipmentNode[]): SldEquipmentNode[] {
  return allNodes.map(n => {
    if ((n.kind === 'panel' || n.kind === 'subPanel') && n.nameAuto !== false) {
      const desired = defaultPanelName(n, allNodes);
      if (n.name !== desired) return { ...n, name: desired };
    }
    return n;
  });
}

interface EquipmentTagListProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
}

// Every addable kind, upstream to downstream — the Equipment Order panel's "+" row. All five
// start unconnected (no connectedToId) when added from here, same as a top-level Transformer/
// Panel always has; Sub Panel/EV Charger get wired to a specific parent afterward via the
// wire-click tool on the tree below.
// (A Panel/Sub Panel card's own "Add Sub Panel"/"Add EV Charger" button is still the fast path
// when you already know the parent — that one pre-fills connectedToId — this row is the
// always-visible alternative for clarity on what's addable at all.)
const ADDABLE_KINDS: [SldEquipmentKind, string][] = [
  ['transformer', 'Transformer'],
  ['utilityMeter', 'Utility Meter'],
  ['panel', 'Panel'],
  ['subPanel', 'Sub Panel'],
  ['evCharger', 'EV Charger'],
];

// Less-common equipment tucked behind the "Other Equipment" dropdown instead of its own
// always-visible "+" button — keeps the main row focused on the five kinds every EVCS project
// has, while these four (utility-side transformer variants + optional metering/disconnect gear)
// stay one click away.
const OTHER_ADDABLE_KINDS: [SldEquipmentKind, string][] = [
  ['stepUpTransformer', 'Step-Up Transformer'],
  ['stepDownTransformer', 'Step-Down Transformer'],
  ['ctCabinet', 'CT Cabinet'],
  ['acDisconnect', 'AC Disconnect'],
];

const KIND_LABELS: Record<SldEquipmentKind, string> = {
  transformer: 'Transformer',
  stepUpTransformer: 'Step-Up Transformer',
  stepDownTransformer: 'Step-Down Transformer',
  ctCabinet: 'CT Cabinet',
  utilityMeter: 'Utility Meter',
  acDisconnect: 'AC Disconnect',
  panel: 'Panel',
  subPanel: 'Sub Panel',
  evCharger: 'EV Charger'
};

// Which kinds a node of a given kind is allowed to feed from — the only place wiring is legal
// to set, since the "Feeds From"/"Connects To" dropdowns were removed in favor of the Equipment
// Order wire-click tool below (click a node, then the node it feeds from). A Panel can still wire
// straight to a Transformer (no meter) — Utility Meter/CT Cabinet/AC Disconnect are all optional
// equipment, not a mandatory hop, so existing projects built without them keep working unchanged.
// Step-Down Transformer is NOT utility-side root equipment like Transformer/Step-Up Transformer —
// it's an optional in-line device between a Panel and its Sub Panel(s) (e.g. stepping a 480Y/277V
// main panel down to 208Y/120V for a sub panel's chargers), so it can only feed from a Panel, and
// a Sub Panel can be fed from one instead of straight from its Panel.
const PARENT_KINDS: Record<SldEquipmentKind, SldEquipmentKind[]> = {
  transformer: [],
  stepUpTransformer: [],
  stepDownTransformer: ['panel'],
  ctCabinet: ['transformer', 'stepUpTransformer'],
  utilityMeter: ['transformer', 'stepUpTransformer', 'ctCabinet'],
  acDisconnect: ['transformer', 'stepUpTransformer', 'ctCabinet', 'utilityMeter'],
  panel: ['transformer', 'stepUpTransformer', 'ctCabinet', 'utilityMeter', 'acDisconnect'],
  subPanel: ['panel', 'subPanel', 'stepDownTransformer'],
  evCharger: ['panel', 'subPanel'],
};

// Standard EVCS hierarchy a freshly-added node auto-wires to, in preference order — a Transformer
// (of any kind) feeds CT Cabinet, then Utility Meter, then AC Disconnect, then Panel, each
// skippable if that project doesn't have one; Panel always feeds Sub Panel (through a Step-Down
// Transformer first, if one exists), and an EV Charger prefers the most specific equipment
// actually feeding it (a Sub Panel if one exists, otherwise the Panel directly). Keeps new
// equipment connected (and the Equipment Order tree laid out in straight tiers instead of a
// staircase of disconnected roots) without requiring a manual wire-click for the common case —
// still just as re-wireable by hand afterward if the guess picks the wrong one among siblings.
// Each downstream kind prefers the nearest optional hop that actually exists (e.g. a Panel
// prefers a recently added AC Disconnect over wiring straight past it to the Utility
// Meter/Transformer), so once a project adds one, new equipment routes through it by default.
const AUTO_PARENT_KIND: Record<SldEquipmentKind, SldEquipmentKind[]> = {
  transformer: [],
  stepUpTransformer: [],
  stepDownTransformer: ['panel'],
  ctCabinet: ['transformer', 'stepUpTransformer'],
  utilityMeter: ['ctCabinet', 'transformer', 'stepUpTransformer'],
  acDisconnect: ['utilityMeter', 'ctCabinet', 'transformer', 'stepUpTransformer'],
  panel: ['acDisconnect', 'utilityMeter', 'ctCabinet', 'transformer', 'stepUpTransformer'],
  subPanel: ['stepDownTransformer', 'panel'],
  evCharger: ['subPanel', 'panel'],
};

// Same tiered/centered layout math (and tier order) as the model-space SLD in lispGenerator.ts,
// just screen-px sized for this compact web preview instead of drawing inches. rowGap must clear
// the 22px-tall Tag ID box (see renderOrderTree) on both sides of its midpoint, or the wire
// connecting two tiers reads as fully swallowed by that opaque box instead of visibly running
// into each node — the (rowGap-nodeH)/2 gap on either side of the tier midpoint must clear the
// 26px-tall Tag ID box (see renderOrderTree) for the wire to actually read as connecting the two.
// nodeW 240 leaves comfortable room for the longest default label, "EV DISTRIBUTION PANEL 01"
// (25 chars) at the tree text's 10px monospace-bold size — see the truncation length below.
const ORDER_CHART_UNITS = { nodeW: 240, nodeH: 40, colGap: 14, branchGap: 20, rowGap: 96, marginX: 14, marginY: 14 };

// Plain add-and-list tag manager for equipment (Transformer/Panel/Sub Panel/EV Charger). Feeds
// the same layout.sldEquipment.nodes list the Wire Sizing tag picker already
// reads from. Existing equipment doesn't get a new wire-sizing tag number — it's already
// installed — so its Tag ID auto-locks to "E" instead of picking 1-5.
export default function EquipmentTagList({ layout, layouts, selectedLayoutIndex, updateLayouts, saveLispToDisk }: EquipmentTagListProps) {
  const nodes = layout.sldEquipment?.nodes || [];
  // Equipment Order tree column is a fixed width now — no drag handle (see isTreeFullscreen below
  // for the "I need to see it bigger" case instead, which doesn't disturb the field tables' width).
  const [isTreeFullscreen, setIsTreeFullscreen] = useState(false);
  useEffect(() => {
    if (!isTreeFullscreen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setIsTreeFullscreen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isTreeFullscreen]);
  // Equipment Order wire tool: id of the node currently looking for a parent to feed from, or
  // null when idle. Clicking a node with no wire in progress starts one FROM that node (only if
  // it's a kind that can have a parent at all — Transformer never can); clicking again completes
  // it onto whatever node was just clicked — the only way to set connectedToId now.
  const [wireFrom, setWireFrom] = useState<string | null>(null);
  useEffect(() => {
    if (!wireFrom) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setWireFrom(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wireFrom]);

  // "Other Equipment" dropdown (Step-Up/Step-Down Transformer, CT Cabinet, AC Disconnect) — same
  // click-outside-to-close popover convention used elsewhere in the app (see VoltageDropSchedule's
  // Options menu).
  const [showOtherEquipment, setShowOtherEquipment] = useState(false);
  const otherEquipmentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showOtherEquipment) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (otherEquipmentRef.current && !otherEquipmentRef.current.contains(e.target as Node)) setShowOtherEquipment(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showOtherEquipment]);

  const persist = (updatedNodes: SldEquipmentNode[]) => {
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = {
      ...layout,
      sldEquipment: { nodes: updatedNodes, connections: layout.sldEquipment?.connections || [] }
    };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  // parentId wires the new node straight to whichever card it was added from (a Panel's "Add
  // Sub Panel" button, a Sub Panel's "Add EV Charger" button); when omitted (the top-level "+"
  // row), falls back to the most recently added node of the standard hierarchy's next kind up
  // (see AUTO_PARENT_KIND) so new equipment lands connected instead of as a disconnected root.
  const autoParentFor = (kind: SldEquipmentKind): string | undefined => {
    for (const parentKind of AUTO_PARENT_KIND[kind]) {
      const candidates = nodes.filter(n => n.kind === parentKind);
      if (candidates.length > 0) return candidates[candidates.length - 1].id;
    }
    return undefined;
  };

  const handleAdd = (kind: SldEquipmentKind, parentId?: string) => {
    const newNode: SldEquipmentNode = { id: `sld-${Date.now()}`, kind, tagName: '', status: 'New', x: 0, y: 0, connectedToId: parentId ?? autoParentFor(kind) };
    // EV Charger Name starts in auto mode, numbered off this node's own place in the shared
    // global charger-unit sequence (see the sync effect below) — same "01, 02…" counter Wire
    // Sizer/Load Schedule/Single-Line Preview all read, so a fresh node's default name already
    // matches everywhere else instead of just counting EV Charger NODES.
    if (kind === 'evCharger') {
      newNode.nameAuto = true;
      const range = computeEvChargerUnitRanges([...nodes, newNode]).get(newNode.id);
      const num = range ? formatChargerRange(range) : padChargerNum(nodes.filter(n => n.kind === 'evCharger').length + 1);
      newNode.name = `${KIND_LABELS.evCharger} ${num}`;
    }
    // Panel/Sub Panel Name starts in auto mode too, same default the sync effect below keeps in
    // sync as Sub Panels get wired/unwired — see defaultPanelName/reconcilePanelNames.
    if (kind === 'panel' || kind === 'subPanel') {
      newNode.nameAuto = true;
      const withNew = [...nodes, newNode];
      newNode.name = defaultPanelName(newNode, withNew);
      persist(reconcilePanelNames(withNew));
      return;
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
  // Every derived/auto field (breaker rating, transformer kVA, panel voltage, Panel/Sub
  // Panel/EV Charger Name, wire Tag ID) is computed and persisted in this ONE effect/ONE
  // persist() call rather than several independent effects. Two effects each doing their own
  // read-current-nodes -> persist() in the same render pass is a real clobbering hazard: both
  // read the same pre-update `nodes`/`layouts` snapshot, so whichever's persist() call lands
  // second silently overwrites the first's patch (e.g. a Sub Panel-triggered Panel rename getting
  // wiped out by a same-render Tag ID renumber) — hit exactly this while adding the Tag ID sync.
  const nodesSyncKey = JSON.stringify(nodes.map(n => ({
    id: n.id, kind: n.kind, connectedToId: n.connectedToId, status: n.status, systemVoltage: n.systemVoltage,
    chargerCount: n.chargerCount, chargerCurrentAmps: n.chargerCurrentAmps,
    connectedVA: n.connectedVA, chargerInputMode: n.chargerInputMode,
    breakerRatingAmps: n.breakerRatingAmps, breakerRatingAuto: n.breakerRatingAuto,
    panelRatingAmps: n.panelRatingAmps, panelRatingAuto: n.panelRatingAuto, ratingKVA: n.ratingKVA, ratingKVAAuto: n.ratingKVAAuto,
    ratedCurrentAmps: n.ratedCurrentAmps, ratedCurrentAmpsAuto: n.ratedCurrentAmpsAuto,
    paramValue: n.paramValue, name: n.name, nameAuto: n.nameAuto, tagName: n.tagName, tagNameAuto: n.tagNameAuto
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
    const kvaPatches = new Map<string, number>();
    const ratedCurrentPatches = new Map<string, number>();
    const panelRatingPatches = new Map<string, number>();
    // A Panel (not Sub Panel, which has its own direct System Voltage picker) has no standalone
    // voltage control — its systemVoltage is entirely derived from Panel Type (block), the same
    // way Transformer derives its own. Keeps existing nodes (saved before that dropdown wired
    // this up) self-healing too, not just freshly-picked ones.
    const voltagePatches = new Map<string, '120/240' | '208Y/120' | '480Y/277'>();
    const namePatches = new Map<string, string>();
    // ids whose namePatches entry must NOT flip nameAuto back to true when applied below — the
    // "keep this custom name's trailing number current" branch just below patches n.name while
    // deliberately staying in manual mode, unlike every other namePatches source (which really is
    // handing the field back to full auto).
    const namePatchKeepManual = new Set<string>();
    const tagPatches = new Map<string, string>();

    // EV Charger Name — off this node's own place in the shared global charger-unit sequence
    // (computeEvChargerUnitRanges — same counter Wire Sizer/Load Schedule/Single-Line Preview all
    // read), so bumping Charger Count from 1 to 4 turns "05" into "05-08" instead of going stale.
    const evRanges = computeEvChargerUnitRanges(nodes);
    // Wire Tag ID — "1, 2, 3…" off computeAutoWireTags; every sibling fed from the same parent
    // shares one tag, the next distinct parent picks up the next number.
    const autoTags = computeAutoWireTags(nodes);

    nodes.forEach(n => {
      if (n.kind === 'evCharger') {
        const range = evRanges.get(n.id);
        if (range) {
          if (n.nameAuto !== false) {
            const autoName = `${KIND_LABELS.evCharger} ${formatChargerRange(range)}`;
            if (n.name !== autoName) namePatches.set(n.id, autoName);
          } else if (n.name) {
            // A custom name (e.g. a real product name pushed onto every row by Duplicate) still
            // keeps its OWN trailing charger-unit number current as Charger Count/array position
            // shifts which range this row covers — a Count edit alone should turn "… 01" into
            // "… 01-04" without needing a fresh Duplicate click to re-run it. Only touches names
            // that already end in that number pattern (see stripChargerRangeSuffix) — a name with
            // no numeric suffix at all (nothing was ever appended) is left alone, since there's no
            // established "keep this number in sync" contract for it.
            const base = stripChargerRangeSuffix(n.name);
            if (base !== n.name) {
              const trackedName = `${base} ${formatChargerRange(range)}`;
              if (n.name !== trackedName) {
                namePatches.set(n.id, trackedName);
                namePatchKeepManual.add(n.id);
              }
            }
          }
        }
      }
      if (n.tagNameAuto !== false) {
        const autoTag = autoTags.get(n.id);
        if (autoTag !== undefined && n.tagName !== autoTag) tagPatches.set(n.id, autoTag);
      }
      if (n.kind === 'panel' || n.kind === 'subPanel') {
        if (n.kind === 'panel' && n.paramValue) {
          const derivedVoltage = voltageFromParamValue(n.paramValue);
          if (n.systemVoltage !== derivedVoltage) voltagePatches.set(n.id, derivedVoltage);
        }
        if (n.nameAuto !== false) {
          const desiredName = defaultPanelName(n, nodes);
          if (n.name !== desiredName) namePatches.set(n.id, desiredName);
        }
        const rawSuggested = appliedAmps(n.id) ?? suggestedBreakerAmps(n, nodes);
        // Panel Rating (bus ampacity) auto-sizes to the next standard bus size at or above the
        // RAW suggested breaker (before it gets capped below) — computed first so that cap, when
        // Panel Rating is auto, never actually binds; it still binds normally against a manually
        // fixed Panel Rating that's smaller than what the load now needs.
        let effectivePanelRatingAmps = n.panelRatingAmps;
        if (n.panelRatingAuto !== false && rawSuggested !== undefined) {
          const suggestedPanelRating = getNextStandardOcpdRating(rawSuggested);
          if (n.panelRatingAmps !== suggestedPanelRating) panelRatingPatches.set(n.id, suggestedPanelRating);
          effectivePanelRatingAmps = suggestedPanelRating;
        }
        if (n.breakerRatingAmps !== undefined && n.breakerRatingAuto === false) return; // user took manual control
        if (rawSuggested === undefined) return;
        // Breaker Rating must never exceed this node's own Panel Rating (bus ampacity) — same rule
        // enforced on the manual dropdowns below, applied here too so an OCPD-driven suggestion
        // can't silently push the breaker past what the panel bus can carry.
        const suggested = effectivePanelRatingAmps !== undefined && rawSuggested > effectivePanelRatingAmps
          ? effectivePanelRatingAmps
          : rawSuggested;
        if (n.breakerRatingAmps !== suggested) patches.set(n.id, suggested);
      } else if (TRANSFORMER_KINDS.includes(n.kind)) {
        // Rated Current (FLA) tracks whatever Rating (kVA) currently is — auto or manually
        // overridden — so it's computed independently of the kVA auto/manual branch below.
        if (n.ratedCurrentAmpsAuto !== false) {
          const fla = transformerFullLoadAmps(n.ratingKVA, n.paramValue);
          if (fla !== undefined && n.ratedCurrentAmps !== fla) ratedCurrentPatches.set(n.id, fla);
        }
        if (n.ratingKVA !== undefined && n.ratingKVAAuto === false) return; // user took manual control
        const suggested = suggestedTransformerRatingKva(n, nodes);
        if (suggested === undefined) return;
        if (n.ratingKVA !== suggested) kvaPatches.set(n.id, suggested);
      }
    });
    if (patches.size === 0 && kvaPatches.size === 0 && voltagePatches.size === 0 && namePatches.size === 0 && tagPatches.size === 0 && ratedCurrentPatches.size === 0 && panelRatingPatches.size === 0) return;
    persist(nodes.map(n => {
      if (voltagePatches.has(n.id)) n = { ...n, systemVoltage: voltagePatches.get(n.id) };
      if (namePatches.has(n.id)) n = { ...n, name: namePatches.get(n.id), nameAuto: namePatchKeepManual.has(n.id) ? false : true };
      if (tagPatches.has(n.id)) n = { ...n, tagName: tagPatches.get(n.id)!, tagNameAuto: true };
      if (panelRatingPatches.has(n.id)) n = { ...n, panelRatingAmps: panelRatingPatches.get(n.id), panelRatingAuto: true };
      if (patches.has(n.id)) n = { ...n, breakerRatingAmps: patches.get(n.id), breakerRatingAuto: true };
      if (kvaPatches.has(n.id)) n = { ...n, ratingKVA: kvaPatches.get(n.id), ratingKVAAuto: true };
      if (ratedCurrentPatches.has(n.id)) n = { ...n, ratedCurrentAmps: ratedCurrentPatches.get(n.id), ratedCurrentAmpsAuto: true };
      return n;
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodesSyncKey, ocpdCalcsKey]);

  const patchNode = (id: string, patch: Partial<SldEquipmentNode>) => {
    persist(nodes.map(n => n.id === id ? { ...n, ...patch } : n));
  };

  // Panel Rating (bus ampacity) must never be lower than the node's own Breaker Rating — if the
  // user drops Panel Rating below whatever Breaker Rating is currently set, the breaker is
  // clamped down to match instead of being left sitting above the bus it protects. Picking a
  // value here locks panelRatingAuto to false, same convention as breakerRatingAuto; clearing it
  // (blank "Select…") resumes auto-sizing to the next standard bus size above the load.
  const patchPanelRatingAmps = (n: SldEquipmentNode, raw: string) => {
    const panelRatingAmps = raw === '' ? undefined : Number(raw);
    const patch: Partial<SldEquipmentNode> = { panelRatingAmps, panelRatingAuto: raw === '' ? undefined : false };
    if (panelRatingAmps !== undefined && n.breakerRatingAmps !== undefined && n.breakerRatingAmps > panelRatingAmps) {
      patch.breakerRatingAmps = panelRatingAmps;
      patch.breakerRatingAuto = false;
    }
    patchNode(n.id, patch);
  };

  const setStatus = (n: SldEquipmentNode, status: SldEquipmentStatus) => {
    patchNode(n.id, {
      status,
      tagName: status === 'Existing' ? 'E' : '',
      tagNameAuto: status === 'Existing' ? undefined : true
    });
  };

  const handleDelete = (id: string) => {
    const remaining = nodes
      .filter(n => n.id !== id)
      .map(n => n.connectedToId === id ? { ...n, connectedToId: undefined } : n);
    persist(reconcilePanelNames(remaining));
  };

  // Only EV Charger/Sub Panel rows can be added at all (via the top "+" buttons — see handleAdd),
  // so Duplicate never creates a new row anymore. Instead it pushes this row's values (rating,
  // voltage, charger current/count/poles/mode, etc.) into every OTHER row of the same kind —
  // always, not just ones still blank, so editing the source row and clicking Duplicate again
  // re-syncs everything else to match, same as the first click did. Status/Tag ID/wiring stay as
  // bespoke to each piece of equipment as they were before — never touched here. Panel/Sub
  // Panel's own Panel Rating/Breaker Rating DO get copied (forced to manual — see below) — a
  // straight copy of source's auto-calculated value would otherwise get immediately overwritten
  // again by the very next auto-sync pass off the target's own downstream chargers, making the
  // duplicate look like it silently did nothing.
  const handleDuplicate = (source: SldEquipmentNode) => {
    const targets = nodes.filter(n => n.kind === source.kind && n.id !== source.id);
    if (targets.length === 0) {
      window.alert(`No other ${KIND_LABELS[source.kind]} rows yet. Add one with the "+ ${KIND_LABELS[source.kind]}" button above first, then Duplicate again.`);
      return;
    }
    const targetIds = new Set(targets.map(t => t.id));
    const withDuplicatedFields = nodes.map(n => {
      if (!targetIds.has(n.id)) return n;
      const merged: SldEquipmentNode = {
        ...n, ...source, id: n.id, connectedToId: n.connectedToId, tagName: n.tagName, tagNameAuto: n.tagNameAuto, name: n.name, nameAuto: n.nameAuto, status: n.status
      };
      // Never blank out a target's own Panel/Breaker Rating just because the source doesn't have
      // one set yet — only push it (and lock it manual so this copy sticks instead of getting
      // immediately overwritten by the next auto-sync pass off the target's own downstream
      // chargers) when the source actually has a real value.
      merged.panelRatingAmps = source.panelRatingAmps !== undefined ? source.panelRatingAmps : n.panelRatingAmps;
      merged.panelRatingAuto = source.panelRatingAmps !== undefined ? false : n.panelRatingAuto;
      merged.breakerRatingAmps = source.breakerRatingAmps !== undefined ? source.breakerRatingAmps : n.breakerRatingAmps;
      merged.breakerRatingAuto = source.breakerRatingAmps !== undefined ? false : n.breakerRatingAuto;
      return merged;
    });
    if (source.kind !== 'evCharger') { persist(withDuplicatedFields); return; }
    // EV Chargers additionally push the source's own Name onto every other charger too — as one
    // shared base name with each row's own charger-unit number still appended (recomputed off the
    // just-duplicated Charger Counts above, since those can shift which range every row lands on),
    // so several physical units of one model (e.g. "ZEROVATECH AX48 SERIES EV CHARGER 01/02/03/04")
    // read as distinct rows instead of four identical names. Plain auto-numbering (the nameAuto
    // sync effect elsewhere) only ever produces the generic "EV Charger NN" label — this is what
    // actually carries a real product name onto every row at once, each still uniquely numbered.
    const sharedBaseName = stripChargerRangeSuffix((source.name || KIND_LABELS.evCharger).trim());
    const ranges = computeEvChargerUnitRanges(withDuplicatedFields);
    persist(withDuplicatedFields.map(n => {
      if (n.kind !== 'evCharger') return n;
      const range = ranges.get(n.id);
      return range ? { ...n, name: `${sharedBaseName} ${formatChargerRange(range)}`, nameAuto: false } : n;
    }));
  };

  // Shared row cells — Status/Duplicate/Delete look the same in every kind's table, so the
  // markup lives here once instead of copy-pasted into four table-render functions below. Tag
  // ID isn't one of them — it's set on the wire between two equipment boxes in the Equipment
  // Order tree above instead of a table column, since a Tag ID really identifies the circuit
  // FEEDING a node, not the node itself.
  const renderStatusCell = (n: SldEquipmentNode) => (
    // w-[128px] — 92px let "Existing" (8 chars) overflow its grid-cols-2 cell at this font size,
    // visually overlapping the "New" button next to it.
    <div className="grid grid-cols-2 gap-0.5 bg-surface-2 p-0.5 rounded-lg border border-border w-[128px]">
      {(['New', 'Existing'] as SldEquipmentStatus[]).map(s => (
        <button
          key={s}
          type="button"
          onClick={() => setStatus(n, s)}
          className={`px-1.5 py-1 rounded font-mono font-bold text-[9px] transition-all cursor-pointer whitespace-nowrap ${
            n.status === s
              ? 'option-block-opened'
              : 'bg-surface-2/60 text-ink-muted option-block-hovered border border-transparent'
          }`}
        >
          {s}
        </button>
      ))}
    </div>
  );

  const renderDeleteCell = (n: SldEquipmentNode) => (
    <button type="button" onClick={() => handleDelete(n.id)} className="icon-btn text-ink-muted hover:text-danger transition-all" title="Delete">
      <Trash2 className="w-3.5 h-3.5" />
    </button>
  );

  // Panel/Sub Panel Name — a real <select> of common preset names (MAIN DISTRIBUTION PANEL, MAIN
  // SWITCHGEAR, EV DISTRIBUTION PANEL, CUSTOMER METER PANEL — see panelNameOptions.json), plus a
  // "Custom…" choice that reveals a free-text field. A plain <input list=…> datalist looked like
  // a dropdown but only ever showed matches for whatever text was ALREADY typed — with the field
  // pre-filled from the auto-computed name, every OTHER preset stayed hidden until the box was
  // cleared first, which read as "the dropdown is missing options." A <select> always shows all
  // of them regardless of the current value. Auto mode (still tracking defaultPanelName's smart
  // numbering) stays a read-only green field with an Edit toggle, same convention as Transformer
  // Rating (kVA) above.
  const renderPanelNameCell = (n: SldEquipmentNode) => {
    const isManual = n.nameAuto === false;
    if (!isManual) {
      return (
        <div className="flex items-center gap-1 w-56">
          <input
            type="text"
            readOnly
            value={n.name ?? ''}
            title="Auto — click the pencil to pick a preset or type a custom name"
            className={`${autoFieldCls} flex-1 min-w-0 cursor-not-allowed`}
          />
          <button
            type="button"
            onClick={() => patchNode(n.id, { nameAuto: false })}
            title="Pick a preset name or type a custom one"
            className="shrink-0 text-accent hover:text-accent-bright"
          >
            <Pencil className="w-3 h-3" />
          </button>
        </div>
      );
    }
    const isPreset = PANEL_NAME_OPTIONS.includes(n.name ?? '');
    return (
      <div className="flex items-center gap-1 w-64">
        <select
          value={isPreset ? n.name : PANEL_NAME_CUSTOM}
          onChange={e => patchNode(n.id, { name: e.target.value === PANEL_NAME_CUSTOM ? '' : e.target.value })}
          title="Pick a preset name, or Custom… to type your own"
          className={`${manualFieldCls} min-w-0 ${isPreset ? 'flex-1' : 'w-[92px] shrink-0'}`}
        >
          {PANEL_NAME_OPTIONS.map(opt => <option key={opt} value={opt}>{opt}</option>)}
          <option value={PANEL_NAME_CUSTOM}>Custom…</option>
        </select>
        {!isPreset && (
          <input
            type="text"
            required
            value={n.name ?? ''}
            onChange={e => patchNode(n.id, { name: e.target.value.toUpperCase() })}
            placeholder="Custom panel name"
            className={`${manualFieldCls} flex-1 min-w-0`}
          />
        )}
        <button
          type="button"
          onClick={() => patchNode(n.id, { nameAuto: true })}
          title="Reset to Auto"
          className="shrink-0 text-gold hover:text-gold/80"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>
    );
  };

  const renderDuplicateCell = (n: SldEquipmentNode) => (
    <button
      type="button"
      onClick={() => handleDuplicate(n)}
      className="icon-btn text-ink-muted hover:text-ok transition-all"
      title={`Copy this ${KIND_LABELS[n.kind]}'s values into every other ${KIND_LABELS[n.kind]} row (overwrites them, even ones already filled in)`}
    >
      <Copy className="w-3.5 h-3.5" />
    </button>
  );

  // Shared by Transformer/Step-Up Transformer/Step-Down Transformer — all three are the same
  // fields (secondary voltage + kVA rating), just a different kind/label/tier/CAD block.
  const renderTransformerTable = (nodesForKind: SldEquipmentNode[]) => nodesForKind.length === 0 ? null : (
    <div className={tableWrapCls}>
      <table className={tableCls}>
        <thead>
          <tr className="bg-surface-2/60 text-ink-muted uppercase text-[10px]">
            <th className={`${thCls} w-[144px]`}>Status</th>
            <th className={`${thCls} w-[200px]`}>Secondary Voltage (block)</th>
            <th className={thCls}>Rating (kVA)</th>
            <th className={`${thCls} w-8`}></th>
          </tr>
        </thead>
        <tbody>
          {nodesForKind.map(n => (
            <tr key={n.id} className="hover:bg-white/5 transition-all">
              <td className={tdCls}>{renderStatusCell(n)}</td>
              <td className={tdCls}>
                <select
                  value={n.paramValue || ''}
                  required={equipmentVoltageRequired(n, nodes)}
                  onChange={e => patchNode(n.id, { paramValue: e.target.value || undefined, ratedCurrentAmpsAuto: true })}
                  title={equipmentVoltageRequired(n, nodes) ? undefined : 'Not required — every EV Charger downstream of this Transformer is Level 3'}
                  className={`${manualFieldCls} w-[200px]`}
                >
                  <option value="">Select…</option>
                  <option value="1Ø 120/240V SECONDARY">1Ø 120/240V SECONDARY</option>
                  <option value="3Ø 208Y/120V SECONDARY">3Ø 208Y/120V SECONDARY</option>
                  <option value="3Ø 480Y/277V SECONDARY">3Ø 480Y/277V SECONDARY</option>
                </select>
              </td>
              <td className={tdCls}>
                <div className="flex items-center gap-1">
                  {n.ratingKVAAuto === false ? (
                    <select
                      value={n.ratingKVA ?? ''}
                      onChange={e => patchNode(n.id, {
                        ratingKVA: e.target.value === '' ? undefined : Number(e.target.value),
                        ratingKVAAuto: false,
                        ratedCurrentAmpsAuto: true
                      })}
                      title="Manual override — pick a standard transformer kVA rating (e.g. to upsize above the auto-calculated minimum)"
                      className={`${manualFieldCls} flex-1 min-w-0`}
                    >
                      <option value="">Select…</option>
                      {STANDARD_TRANSFORMER_KVA_RATINGS.map(kva => (
                        <option key={kva} value={kva}>{kva}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="number"
                      readOnly
                      value={n.ratingKVA ?? ''}
                      title="Auto-sized from the Panel Rating(s) this transformer feeds downstream — click the pencil to override"
                      className={`${autoFieldCls} flex-1 min-w-0 cursor-not-allowed`}
                    />
                  )}
                  {n.ratingKVAAuto === false ? (
                    <button
                      type="button"
                      onClick={() => patchNode(n.id, { ratingKVAAuto: true })}
                      title="Reset to Auto"
                      className="shrink-0 text-gold hover:text-gold/80"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => patchNode(n.id, { ratingKVAAuto: false })}
                      title="Upsize the transformer manually — pick a larger standard kVA rating"
                      className="shrink-0 text-accent hover:text-accent-bright"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </td>
              <td className={`${tdCls} text-center`}>{renderDeleteCell(n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  // Shared by Utility Meter/CT Cabinet/AC Disconnect — each is a pass-through point along the
  // same conductor run (see computeAutoWireTags/PASSTHROUGH_KINDS in sldTopology.ts, which treats
  // it as one continuous run with whatever feeds it), so its table is deliberately minimal: just
  // Status and an optional Name, the same shared fields every kind gets.
  const renderPassthroughTable = (nodesForKind: SldEquipmentNode[], namePlaceholder: string) => nodesForKind.length === 0 ? null : (
    <div className={tableWrapCls}>
      <table className={tableCls}>
        <thead>
          <tr className="bg-surface-2/60 text-ink-muted uppercase text-[10px]">
            <th className={`${thCls} w-[144px]`}>Status</th>
            <th className={thCls}>Name</th>
            <th className={`${thCls} w-8`}></th>
          </tr>
        </thead>
        <tbody>
          {nodesForKind.map(n => (
            <tr key={n.id} className="hover:bg-white/5 transition-all">
              <td className={tdCls}>{renderStatusCell(n)}</td>
              <td className={tdCls}>
                <input
                  type="text"
                  value={n.name || ''}
                  onChange={e => patchNode(n.id, { name: e.target.value || undefined, nameAuto: false })}
                  placeholder={namePlaceholder}
                  className={`${manualFieldCls} w-full`}
                />
              </td>
              <td className={`${tdCls} text-center`}>{renderDeleteCell(n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const renderPanelTable = () => panelNodes.length === 0 ? null : (
    <div className={tableWrapCls}>
      <table className={tableCls}>
        <thead>
          <tr className="bg-surface-2/60 text-ink-muted uppercase text-[10px]">
            <th className={`${thCls} w-[144px]`}>Status</th>
            <th className={`${thCls} w-[200px]`}>Panel Type (block)</th>
            <th className={thCls}>Panel Name</th>
            <th className={thCls}>Panel Rating (A)</th>
            <th className={thCls}>Breaker Rating (A)</th>
            <th className={`${thCls} w-8`}></th>
          </tr>
        </thead>
        <tbody>
          {panelNodes.map(n => (
            <tr key={n.id} className="hover:bg-white/5 transition-all">
              <td className={tdCls}>{renderStatusCell(n)}</td>
              <td className={tdCls}>
                <select
                  value={n.paramValue || ''}
                  required={equipmentVoltageRequired(n, nodes)}
                  onChange={e => patchNode(n.id, {
                    paramValue: e.target.value || undefined,
                    systemVoltage: e.target.value ? voltageFromParamValue(e.target.value) : undefined
                  })}
                  title={equipmentVoltageRequired(n, nodes) ? undefined : 'Not required — every EV Charger downstream of this Panel is Level 3'}
                  className={`${manualFieldCls} w-[200px]`}
                >
                  <option value="">Select…</option>
                  <option value="EVCS 1Ø 120/240V PANEL">EVCS 1Ø 120/240V PANEL</option>
                  <option value="EVCS 3Ø 208Y/120V PANEL">EVCS 3Ø 208Y/120V PANEL</option>
                  <option value="EVCS 3Ø 480Y/277V PANEL">EVCS 3Ø 480Y/277V PANEL</option>
                </select>
              </td>
              <td className={tdCls}>{renderPanelNameCell(n)}</td>
              <td className={tdCls}>
                <select
                  value={n.panelRatingAmps ?? ''}
                  onChange={e => patchPanelRatingAmps(n, e.target.value)}
                  title={n.panelRatingAuto !== false ? 'Auto — next standard bus size at or above this node\'s own Breaker Rating. Pick a value to override, clear it to resume auto-sizing.' : undefined}
                  className={`${n.panelRatingAuto !== false && n.panelRatingAmps !== undefined ? autoFieldCls : manualFieldCls} w-full`}
                >
                  <option value="">Select…</option>
                  {STANDARD_OCPD_RATINGS.map(r => <option key={r} value={r}>{r}A</option>)}
                </select>
              </td>
              <td className={tdCls}>
                <select
                  value={n.breakerRatingAmps ?? ''}
                  onChange={e => patchNode(n.id, {
                    breakerRatingAmps: e.target.value === '' ? undefined : Number(e.target.value),
                    breakerRatingAuto: e.target.value === '' ? undefined : false
                  })}
                  title={n.panelRatingAmps !== undefined ? `Capped at this panel's own Panel Rating (${n.panelRatingAmps}A)` : undefined}
                  className={`${n.breakerRatingAuto !== false && n.breakerRatingAmps !== undefined ? autoFieldCls : manualFieldCls} w-full`}
                >
                  <option value="">Select…</option>
                  {STANDARD_OCPD_RATINGS.filter(r => n.panelRatingAmps === undefined || r <= n.panelRatingAmps).map(r => <option key={r} value={r}>{r}A</option>)}
                </select>
              </td>
              <td className={`${tdCls} text-center`}>{renderDeleteCell(n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const renderSubPanelTable = () => subPanelNodes.length === 0 ? null : (
    <div className={tableWrapCls}>
      <table className={tableCls}>
        <thead>
          <tr className="bg-surface-2/60 text-ink-muted uppercase text-[10px]">
            <th className={`${thCls} w-[144px]`}>Status</th>
            <th className={`${thCls} w-[200px]`}>Voltage</th>
            <th className={thCls}>Panel Name</th>
            <th className={thCls}>Panel Rating (A)</th>
            <th className={thCls}>Breaker Rating (A)</th>
            <th className={`${thCls} w-8`}></th>
            <th className={`${thCls} w-8`}></th>
          </tr>
        </thead>
        <tbody>
          {subPanelNodes.map(n => (
            <tr key={n.id} className="hover:bg-white/5 transition-all">
              <td className={tdCls}>{renderStatusCell(n)}</td>
              <td className={tdCls}>
                <select
                  value={n.systemVoltage || ''}
                  required={equipmentVoltageRequired(n, nodes)}
                  onChange={e => patchNode(n.id, { systemVoltage: (e.target.value || undefined) as '120/240' | '208Y/120' | '480Y/277' | undefined })}
                  title={equipmentVoltageRequired(n, nodes) ? undefined : 'Not required — every EV Charger downstream of this Sub Panel is Level 3'}
                  className={`${manualFieldCls} w-[200px]`}
                >
                  <option value="">Select…</option>
                  <option value="120/240">120/240V</option>
                  <option value="208Y/120">208Y/120V</option>
                  <option value="480Y/277">480Y/277V</option>
                </select>
              </td>
              <td className={tdCls}>{renderPanelNameCell(n)}</td>
              <td className={tdCls}>
                <select
                  value={n.panelRatingAmps ?? ''}
                  onChange={e => patchPanelRatingAmps(n, e.target.value)}
                  title={n.panelRatingAuto !== false ? 'Auto — next standard bus size at or above this node\'s own Breaker Rating. Pick a value to override, clear it to resume auto-sizing.' : undefined}
                  className={`${n.panelRatingAuto !== false && n.panelRatingAmps !== undefined ? autoFieldCls : manualFieldCls} w-full`}
                >
                  <option value="">Select…</option>
                  {STANDARD_OCPD_RATINGS.map(r => <option key={r} value={r}>{r}A</option>)}
                </select>
              </td>
              <td className={tdCls}>
                <select
                  value={n.breakerRatingAmps ?? ''}
                  onChange={e => patchNode(n.id, {
                    breakerRatingAmps: e.target.value === '' ? undefined : Number(e.target.value),
                    breakerRatingAuto: e.target.value === '' ? undefined : false
                  })}
                  title={n.panelRatingAmps !== undefined ? `Capped at this panel's own Panel Rating (${n.panelRatingAmps}A)` : undefined}
                  className={`${n.breakerRatingAuto !== false && n.breakerRatingAmps !== undefined ? autoFieldCls : manualFieldCls} w-full`}
                >
                  <option value="">Select…</option>
                  {STANDARD_OCPD_RATINGS.filter(r => n.panelRatingAmps === undefined || r <= n.panelRatingAmps).map(r => <option key={r} value={r}>{r}A</option>)}
                </select>
              </td>
              <td className={`${tdCls} text-center`}>{renderDuplicateCell(n)}</td>
              <td className={`${tdCls} text-center`}>{renderDeleteCell(n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const renderEvChargerTable = () => evChargerNodes.length === 0 ? null : (
    <div className={tableWrapCls}>
      <table className={tableCls}>
        <thead>
          <tr className="bg-surface-2/60 text-ink-muted uppercase text-[10px]">
            <th className={`${thCls} w-[144px]`}>Status</th>
            <th className={`${thCls} min-w-[170px]`}>Name</th>
            <th className={thCls}>Mode</th>
            <th className="px-2 py-2 border border-border text-left w-24 whitespace-normal leading-tight">Current (A) / Power (kVA)</th>
            <th className={`${thCls} w-16`}>Count</th>
            <th className={thCls}>Poles</th>
            <th className={`${thCls} w-8`}></th>
            <th className={`${thCls} w-8`}></th>
          </tr>
        </thead>
        <tbody>
          {evChargerNodes.map(n => (
            <tr key={n.id} className="hover:bg-white/5 transition-all">
              <td className={tdCls}>{renderStatusCell(n)}</td>
              <td className={tdCls}>
                <input
                  type="text"
                  value={n.name ?? ''}
                  onChange={e => patchNode(n.id, { name: e.target.value.toUpperCase(), nameAuto: false })}
                  className={`${n.nameAuto !== false ? autoFieldCls : manualFieldCls} w-full`}
                />
              </td>
              <td className={tdCls}>
                <div className="grid grid-cols-2 gap-0.5 bg-surface-2 p-0.5 rounded-lg border border-border w-32">
                  {(['Current', 'Power'] as const).map(mode => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => patchNode(n.id, { chargerInputMode: mode })}
                      className={`px-1.5 py-1 rounded font-mono font-bold text-[9px] transition-all cursor-pointer ${
                        (n.chargerInputMode || 'Current') === mode
                          ? 'option-block-opened'
                          : 'bg-surface-2/60 text-ink-muted option-block-hovered border border-transparent'
                      }`}
                    >
                      {mode === 'Current' ? 'A' : 'VA'}
                    </button>
                  ))}
                </div>
              </td>
              <td className={tdCls}>
                {(n.chargerInputMode || 'Current') === 'Power' ? (
                  <input
                    type="number"
                    step="any"
                    required
                    value={n.connectedVA !== undefined ? n.connectedVA / 1000 : ''}
                    onChange={e => patchNode(n.id, { connectedVA: e.target.value === '' ? undefined : Number(e.target.value) * 1000 })}
                    title="Entered in kVA — stored/used everywhere downstream in VA"
                    className={`${manualFieldCls} w-full`}
                  />
                ) : (
                  <input
                    type="number"
                    required
                    value={n.chargerCurrentAmps ?? ''}
                    onChange={e => patchNode(n.id, { chargerCurrentAmps: e.target.value === '' ? undefined : Number(e.target.value) })}
                    className={`${manualFieldCls} w-full`}
                  />
                )}
              </td>
              <td className={tdCls}>
                <input
                  type="number"
                  required
                  value={n.chargerCount ?? ''}
                  onChange={e => patchNode(n.id, { chargerCount: e.target.value === '' ? undefined : Number(e.target.value) })}
                  className={`${manualFieldCls} w-full`}
                />
              </td>
              <td className={tdCls}>
                <select
                  value={n.chargerPoles ?? ''}
                  required
                  onChange={e => patchNode(n.id, { chargerPoles: e.target.value === '' ? undefined : Number(e.target.value) as 2 | 3 })}
                  className={`${manualFieldCls} w-full`}
                >
                  <option value="">Select…</option>
                  <option value={2}>Level 2</option>
                  <option value={3}>Level 3</option>
                </select>
              </td>
              <td className={`${tdCls} text-center`}>{renderDuplicateCell(n)}</td>
              <td className={`${tdCls} text-center`}>{renderDeleteCell(n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const transformerNodes = nodes.filter(n => n.kind === 'transformer');
  const stepUpTransformerNodes = nodes.filter(n => n.kind === 'stepUpTransformer');
  const stepDownTransformerNodes = nodes.filter(n => n.kind === 'stepDownTransformer');
  const ctCabinetNodes = nodes.filter(n => n.kind === 'ctCabinet');
  const utilityMeterNodes = nodes.filter(n => n.kind === 'utilityMeter');
  const acDisconnectNodes = nodes.filter(n => n.kind === 'acDisconnect');
  const panelNodes = nodes.filter(n => n.kind === 'panel');
  const subPanelNodes = nodes.filter(n => n.kind === 'subPanel');
  const evChargerNodes = nodes.filter(n => n.kind === 'evCharger');

  const kindCount = (kind: SldEquipmentKind) => nodes.filter(n => n.kind === kind).length;

  // One "+" per addable kind, all five in a single horizontal row, so it's immediately clear at
  // a glance what can be added — not just the two root-level kinds. Less-common equipment (Step-Up/
  // Step-Down Transformer, CT Cabinet, AC Disconnect) sits behind the "Other Equipment" dropdown
  // instead of its own always-visible button — see OTHER_ADDABLE_KINDS.
  const otherEquipmentCount = OTHER_ADDABLE_KINDS.reduce((sum, [kind]) => sum + kindCount(kind), 0);
  const renderAddButtons = () => (
    <div className="flex flex-wrap gap-1.5">
      {ADDABLE_KINDS.map(([kind, label]) => {
        const count = kindCount(kind);
        return (
          <button
            key={kind}
            type="button"
            onClick={() => handleAdd(kind)}
            title={`Add a ${label}${count > 0 ? ` (${count} already added)` : ''}`}
            className="relative px-2.5 py-1.5 text-[10px] font-mono font-bold rounded-lg border border-accent bg-accent text-white hover:bg-accent-bright hover:border-accent-bright active:scale-95 transition-all flex items-center gap-1 shadow-sm shadow-accent/30 whitespace-nowrap"
          >
            <Plus className="w-3 h-3" />
            {label}
            {count > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-white text-accent text-[9px] font-bold flex items-center justify-center border border-accent">
                {count}
              </span>
            )}
          </button>
        );
      })}
      <div className="relative" ref={otherEquipmentRef}>
        <button
          type="button"
          onClick={() => setShowOtherEquipment(v => !v)}
          title="Step-Up/Step-Down Transformer, CT Cabinet, AC Disconnect"
          className="relative px-2.5 py-1.5 text-[10px] font-mono font-bold rounded-lg border border-border bg-surface-2 text-ink-muted option-block-hovered active:scale-95 transition-all flex items-center gap-1 whitespace-nowrap"
        >
          <Plus className="w-3 h-3" />
          Other Equipment
          <ChevronDown className="w-3 h-3" />
          {otherEquipmentCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-white text-accent text-[9px] font-bold flex items-center justify-center border border-accent">
              {otherEquipmentCount}
            </span>
          )}
        </button>
        {showOtherEquipment && (
          <div className="absolute left-0 top-full mt-1 z-20 w-52 bg-surface-2 border border-border rounded-lg shadow-xl p-1.5 flex flex-col gap-0.5">
            {OTHER_ADDABLE_KINDS.map(([kind, label]) => {
              const count = kindCount(kind);
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => { handleAdd(kind); setShowOtherEquipment(false); }}
                  className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-surface cursor-pointer text-[10px] font-mono text-ink text-left"
                >
                  <Plus className="w-3 h-3 shrink-0" />
                  <span className="flex-1">{label}</span>
                  {count > 0 && <span className="text-ink-muted">{count}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  // Real equipment tree (Transformer -> Panel -> Sub Panel -> EV Charger), drawn with actual
  // wires between actual nodes — a Panel feeding two Sub Panels shows two
  // boxes forking off the same wire, not a single generic "Sub Panel" placeholder. Click a
  // node, then click the equipment it feeds from, to wire the two together — the only way to
  // set connectedToId. Esc, clicking the wiring node again, or clicking empty canvas all
  // cancel a wire in progress.
  const isValidParent = (parent: SldEquipmentNode, child: SldEquipmentNode) =>
    parent.id !== child.id && PARENT_KINDS[child.kind].includes(parent.kind);

  const handleWireClick = (n: SldEquipmentNode, e: React.MouseEvent) => {
    e.stopPropagation();
    if (wireFrom) {
      if (wireFrom === n.id) { setWireFrom(null); return; }
      const source = nodes.find(x => x.id === wireFrom);
      // Re-wiring can flip whether a Panel now has (or no longer has) a Sub Panel child, which
      // changes what it — and every other auto-named Panel/Sub Panel — should be called; see
      // reconcilePanelNames. Plain patchNode() would leave that to the sync effect below to catch
      // up on the next render instead of applying it in this same persist.
      if (source && isValidParent(n, source)) {
        persist(reconcilePanelNames(nodes.map(x => x.id === source.id ? { ...x, connectedToId: n.id } : x)));
      }
      setWireFrom(null);
      return;
    }
    if (PARENT_KINDS[n.kind].length > 0) setWireFrom(n.id);
  };

  const renderOrderTree = (clickToMaximize: boolean) => {
    if (nodes.length === 0) return null;
    const layout = layoutSldEquipmentTree(nodes, ORDER_CHART_UNITS);
    const source = wireFrom ? nodes.find(n => n.id === wireFrom) : undefined;
    return (
      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        // Intrinsic pixel width/height (not width="100%") + max-width:100%/height:auto — the
        // standard responsive-image sizing pattern. width="100%" with only a maxHeight cap forced
        // the box to always span the full container width regardless of how much content there
        // actually was, which on a wide container either stretched the tree into empty margins
        // (aspect mismatch letterboxing) or, once maxHeight clamped the height independently of
        // that forced width, left dead space below a shorter tree. This way the SVG never renders
        // larger than its own content's natural size — it only ever shrinks on a narrow container.
        width={layout.width}
        height={layout.height}
        style={{ maxWidth: '100%', height: 'auto' }}
        className={`font-mono block mx-auto border border-border rounded-lg bg-surface-2/40 ${clickToMaximize ? 'cursor-pointer' : ''}`}
        onClick={() => { setWireFrom(null); if (clickToMaximize) setIsTreeFullscreen(true); }}
        {...(clickToMaximize ? { title: 'Click to maximize' } : {})}
      >
        {/* Tag ID lives on the WIRE, not the box — it identifies the circuit feeding a node, not
            the node itself (same convention the Single-Line Preview's ConnectorWires uses), so
            it sits at the midpoint of the connection between the two pieces of equipment. A
            root node (e.g. a Transformer with nothing feeding it) has no wire at all, so it
            simply gets no Tag ID here — tags only ever exist between two equipments. Existing
            equipment's tag always reads "E" (see setStatus), so it's a plain label there
            instead of an editable box. */}
        {nodes.map(n => {
          if (!n.connectedToId) return null;
          const from = layout.positions.get(n.connectedToId);
          const to = layout.positions.get(n.id);
          if (!from || !to) return null;
          const midY = (from.y + to.y) / 2;
          const path = `M ${from.x} ${from.y + ORDER_CHART_UNITS.nodeH / 2} L ${from.x} ${midY} L ${to.x} ${midY} L ${to.x} ${to.y - ORDER_CHART_UNITS.nodeH / 2}`;
          const tagW = 52, tagH = 26;
          const tagX = to.x - tagW / 2;
          const tagY = midY - tagH / 2;
          return (
            <React.Fragment key={`wire-${n.id}`}>
              <path d={path} fill="none" stroke="var(--accent)" strokeWidth={1.5} />
              {n.status === 'Existing' ? (
                <>
                  <rect x={tagX} y={tagY} width={tagW} height={tagH} rx={4} fill="#020617" stroke="var(--border)" strokeWidth={1} />
                  <text x={to.x} y={midY + 5} textAnchor="middle" fontSize={13} fill="#e2e8f0">E</text>
                </>
              ) : (
                <foreignObject x={tagX} y={tagY} width={tagW} height={tagH} onClick={e => e.stopPropagation()}>
                  <input
                    value={n.tagName}
                    onChange={e => patchNode(n.id, { tagName: e.target.value.toUpperCase(), tagNameAuto: false })}
                    title={n.tagNameAuto === false ? 'Tag ID for the circuit feeding this equipment' : 'Auto-numbered Tag ID — type a value to override'}
                    style={{
                      width: '100%', height: '100%', boxSizing: 'border-box', textAlign: 'center',
                      fontSize: 13, fontFamily: 'monospace', borderRadius: 4, padding: 0,
                      background: n.tagNameAuto === false ? '#020617' : '#052e1f',
                      color: n.tagNameAuto === false ? '#e2e8f0' : '#6ee7b7',
                      border: `1px solid ${n.tagNameAuto === false ? 'var(--border)' : '#34d399'}`
                    }}
                  />
                </foreignObject>
              )}
            </React.Fragment>
          );
        })}
        {nodes.map(n => {
          const pos = layout.positions.get(n.id);
          if (!pos) return null;
          const isSource = wireFrom === n.id;
          const isValidTarget = !!source && !isSource && isValidParent(n, source);
          const isDimmed = !!wireFrom && !isSource && !isValidTarget;
          const canStartWire = !wireFrom && PARENT_KINDS[n.kind].length > 0;
          const label = sldNodeLabel(n);
          return (
            <g
              key={n.id}
              onClick={e => handleWireClick(n, e)}
              style={{ cursor: isSource || isValidTarget || canStartWire ? 'pointer' : 'default' }}
              opacity={isDimmed ? 0.35 : 1}
            >
              <rect
                x={pos.x - ORDER_CHART_UNITS.nodeW / 2}
                y={pos.y - ORDER_CHART_UNITS.nodeH / 2}
                width={ORDER_CHART_UNITS.nodeW}
                height={ORDER_CHART_UNITS.nodeH}
                rx={5}
                fill={isSource ? 'rgba(251,191,36,0.15)' : isValidTarget ? 'rgba(52,211,153,0.15)' : 'var(--surface)'}
                stroke={isSource ? '#fbbf24' : isValidTarget ? '#34d399' : 'var(--border)'}
                strokeWidth={isSource || isValidTarget ? 2 : 1.25}
                strokeDasharray={isValidTarget ? '3 2' : undefined}
              />
              <text x={pos.x} y={pos.y + 4} textAnchor="middle" fontSize={10} fontWeight="bold" fill="var(--text)">
                {label.length > 30 ? `${label.slice(0, 30)}…` : label}
              </text>
              <foreignObject
                x={pos.x + ORDER_CHART_UNITS.nodeW / 2 - 22}
                y={pos.y - ORDER_CHART_UNITS.nodeH / 2 + 2}
                width={18}
                height={18}
                onClick={e => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => handleDelete(n.id)}
                  title={`Delete this ${KIND_LABELS[n.kind]}`}
                  style={{
                    width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: 'transparent', border: 'none', cursor: 'pointer', color: '#f87171', padding: 0
                  }}
                >
                  <Trash2 style={{ width: 12, height: 12 }} />
                </button>
              </foreignObject>
            </g>
          );
        })}
      </svg>
    );
  };

  // Left column, always present: every addable kind's "+" in one row, then the real wired-up
  // tree right below it — add, then see how it connects, before ever touching an input field.
  // No separate Maximize button — clicking the tree's own background (not a node/wire/delete
  // button, which all stopPropagation) opens it fullscreen instead, via renderOrderTree's own
  // onClick — see clickToMaximize.
  const renderOrderSection = () => (
    <div className="flex flex-col gap-2">
      <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted">Equipment Order</span>
      {renderAddButtons()}
      {nodes.length > 0 && renderOrderTree(true)}
    </div>
  );

  if (isTreeFullscreen && nodes.length > 0) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/97 flex flex-col items-center p-6 gap-3"
        onClick={e => { if (e.target === e.currentTarget) setIsTreeFullscreen(false); }}
        title="Click outside the diagram or press Esc to close"
      >
        <div className="flex flex-col items-center gap-0.5 shrink-0">
          <span className="text-[11px] font-mono font-bold text-ink uppercase tracking-wider">Equipment Order</span>
          <span className="text-[9px] font-mono text-ink-muted italic">Click outside or press Esc to close</span>
        </div>
        <div
          className="flex-1 min-h-0 w-full border border-border rounded-[14px] bg-black overflow-auto flex items-start justify-center p-6"
          style={{ borderTop: '2px solid var(--accent)' }}
          onClick={e => { if (e.target === e.currentTarget) setIsTreeFullscreen(false); }}
        >
          {renderOrderTree(false)}
        </div>
      </div>
    );
  }

  if (nodes.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        {renderOrderSection()}
        <p className="text-xs font-mono text-ink-muted">No equipment tagged yet — start by adding one from the row above.</p>
      </div>
    );
  }

  // Equipment Order stays on the left, as the map of what's connected; every kind's fields are a
  // row/column table now instead of a stack of floating cards — each table needs its own full row
  // width to stay readable, so they stack in the remaining column rather than being squeezed side
  // by side. Sub Panel/EV Charger tables (the kinds a project usually has several of) get a
  // Duplicate button per row to clone a filled-in row instead of retyping it. Tree column is a
  // fixed width — see renderOrderSection's Maximize button for viewing the tree bigger instead of
  // shrinking the field tables.
  return (
    <div className="flex flex-col lg:flex-row items-stretch gap-5">
      <div className="shrink-0 w-full lg:w-1/3">
        {renderOrderSection()}
      </div>

      <div className="flex-1 min-w-0 w-full flex flex-col gap-5">
        {evChargerNodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted">EV Chargers</span>
            {renderEvChargerTable()}
          </div>
        )}

        {subPanelNodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted">Sub Panels</span>
            {renderSubPanelTable()}
          </div>
        )}

        {stepDownTransformerNodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted">Step-Down Transformer</span>
            {renderTransformerTable(stepDownTransformerNodes)}
          </div>
        )}

        {panelNodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted">Panel</span>
            {renderPanelTable()}
          </div>
        )}

        {acDisconnectNodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted">AC Disconnect</span>
            {renderPassthroughTable(acDisconnectNodes, 'AC DISCONNECT')}
          </div>
        )}

        {utilityMeterNodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted">Utility Meter</span>
            {renderPassthroughTable(utilityMeterNodes, 'UTILITY METER')}
          </div>
        )}

        {ctCabinetNodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted">CT Cabinet</span>
            {renderPassthroughTable(ctCabinetNodes, 'CT CABINET')}
          </div>
        )}

        {stepUpTransformerNodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted">Step-Up Transformer</span>
            {renderTransformerTable(stepUpTransformerNodes)}
          </div>
        )}

        {transformerNodes.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted">Transformer</span>
            {renderTransformerTable(transformerNodes)}
          </div>
        )}
      </div>
    </div>
  );
}
