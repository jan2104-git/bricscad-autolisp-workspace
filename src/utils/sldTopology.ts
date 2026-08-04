import { SldEquipmentNode, SldEquipmentKind } from '../types/sld';

// Shared equipment-kind display labels, e.g. "Sub Panel", "EV Charger" — used anywhere a node
// needs a human-readable name and has none of its own set yet.
export const SLD_KIND_LABELS: Record<SldEquipmentKind, string> = {
  transformer: 'Transformer', meter: 'Utility Meter', panel: 'Panel', subPanel: 'Sub Panel', evCharger: 'EV Charger'
};

export function sldNodeLabel(n: SldEquipmentNode): string {
  if (n.name) return n.name;
  // Existing equipment's Tag ID is always the single letter "E" — real SLD convention reads that
  // as "Existing {Kind}" (e.g. "Existing Transformer"), not the literal, confusing "Transformer E".
  if (n.status === 'Existing') return `Existing ${SLD_KIND_LABELS[n.kind]}`;
  return n.tagName ? `${SLD_KIND_LABELS[n.kind]} ${n.tagName}` : SLD_KIND_LABELS[n.kind];
}

// Single Line Diagram layout — the MANUAL equipment/connection graph a user builds in the
// Equipment Details editor (SldEquipmentNode[] with kind + connectedToId), tiered top to bottom
// (utility gear -> panel -> sub panel -> EV charger) and centered per-parent so sibling
// subtrees never overlap. Shared by SldMiniPreview.tsx (screen px) and lispGenerator.ts
// (model-space inches) via the same `units` sizing knobs, so the browser preview and the CAD
// output always agree on which equipment sits where.

export interface SldEquipmentLayoutUnits {
  nodeW: number;
  nodeH: number;
  colGap: number;
  branchGap: number; // extra gap between sibling subtrees so distinct branches read as separate
  rowGap: number;
  marginX: number;
  marginY: number;
}

export interface SldEquipmentPosition {
  x: number;
  y: number;
}

export interface SldEquipmentLayoutResult {
  positions: Map<string, SldEquipmentPosition>;
  width: number;
  height: number;
}

const SLD_EQUIPMENT_TIERS: SldEquipmentKind[][] = [
  ['transformer', 'meter'],
  ['panel'],
  ['subPanel'],
  ['evCharger']
];

function sldEquipmentTierIndex(kind: SldEquipmentKind): number {
  return SLD_EQUIPMENT_TIERS.findIndex(kinds => kinds.includes(kind));
}

export function layoutSldEquipmentTree(nodes: SldEquipmentNode[], units: SldEquipmentLayoutUnits): SldEquipmentLayoutResult {
  const { nodeW, nodeH, colGap, branchGap, rowGap, marginX, marginY } = units;
  const positions = new Map<string, SldEquipmentPosition>();
  const nodeIds = new Set(nodes.map(n => n.id));
  const childrenOf = new Map<string, SldEquipmentNode[]>();
  nodes.forEach(n => {
    if (n.connectedToId && nodeIds.has(n.connectedToId)) {
      const list = childrenOf.get(n.connectedToId) || [];
      list.push(n);
      childrenOf.set(n.connectedToId, list);
    }
  });
  // Roots: nothing feeds them, or their declared source isn't in this diagram.
  const roots = nodes.filter(n => !n.connectedToId || !nodeIds.has(n.connectedToId));

  let cursorX = nodeW / 2 + marginX;
  // Post-order: leaves get sequential slots (with a branch gap between sibling subtrees),
  // parents are centered over the mean of their children's x — a standard centered tree layout.
  const layoutNode = (n: SldEquipmentNode, isFirstOfParent: boolean): number => {
    const children = childrenOf.get(n.id) || [];
    let x: number;
    if (children.length === 0) {
      if (!isFirstOfParent) cursorX += branchGap;
      x = cursorX;
      cursorX += nodeW + colGap;
    } else {
      const childXs = children.map((c, i) => layoutNode(c, i === 0));
      x = (Math.min(...childXs) + Math.max(...childXs)) / 2;
    }
    positions.set(n.id, { x, y: sldEquipmentTierIndex(n.kind) * rowGap + nodeH / 2 + marginY });
    return x;
  };
  roots.forEach((r, i) => layoutNode(r, i === 0));

  const allX = Array.from(positions.values()).map(p => p.x);
  const width = Math.max(nodeW * 3, (allX.length ? Math.max(...allX) : 0) + nodeW / 2 + marginX);
  const height = SLD_EQUIPMENT_TIERS.length * rowGap + nodeH + marginY * 2;
  return { positions, width, height };
}

// Global physical-unit numbering for EV Charger nodes — one running counter across every
// EV Charger node project-wide (in array order), never resetting per panel/sub panel, so the
// Single-Line Preview, the Wire Sizer equipment picker, and the Load Schedule all call the same
// physical charger by the same number. A node with Charger Count > 1 (one entry representing
// several identical physical chargers) claims a whole contiguous range.
export function computeEvChargerUnitRanges(nodes: SldEquipmentNode[]): Map<string, { start: number; end: number }> {
  const ranges = new Map<string, { start: number; end: number }>();
  let running = 0;
  nodes.filter(n => n.kind === 'evCharger').forEach(n => {
    const count = n.chargerCount ?? 1;
    const start = running + 1;
    running += count;
    ranges.set(n.id, { start, end: running });
  });
  return ranges;
}

export function padChargerNum(v: number): string {
  return String(v).padStart(2, '0');
}

export function formatChargerRange(r: { start: number; end: number }): string {
  return r.start === r.end ? padChargerNum(r.start) : `${padChargerNum(r.start)}-${padChargerNum(r.end)}`;
}
