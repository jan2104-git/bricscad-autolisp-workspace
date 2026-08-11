import { SldEquipmentNode, SldEquipmentKind } from '../types/sld';

// Shared equipment-kind display labels, e.g. "Sub Panel", "EV Charger" — used anywhere a node
// needs a human-readable name and has none of its own set yet.
export const SLD_KIND_LABELS: Record<SldEquipmentKind, string> = {
  transformer: 'Transformer', panel: 'Panel', subPanel: 'Sub Panel', evCharger: 'EV Charger'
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
  ['transformer'],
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

  // Row-height tiers only for kinds actually present — a project with no Sub Panels shouldn't
  // still reserve a full rowGap of blank space between Panel and EV Charger for the unused tier.
  const usedTierIndices = SLD_EQUIPMENT_TIERS
    .map((kinds, i) => (nodes.some(n => kinds.includes(n.kind)) ? i : -1))
    .filter(i => i !== -1);
  const rowIndexForTier = new Map(usedTierIndices.map((tierIdx, rowIdx) => [tierIdx, rowIdx]));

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
    const rowIdx = rowIndexForTier.get(sldEquipmentTierIndex(n.kind)) ?? 0;
    positions.set(n.id, { x, y: rowIdx * rowGap + nodeH / 2 + marginY });
    return x;
  };
  roots.forEach((r, i) => layoutNode(r, i === 0));

  // Sized purely to actual content, right up to the rightmost node's own edge — no artificial
  // multi-node-width floor. A floor here (e.g. nodeW * 3) bakes dead space directly into the
  // SVG's own coordinate system on any tree narrower than that, which no amount of CSS sizing on
  // the <svg> element can undo since the content itself sits left-aligned inside that extra room.
  const allX = Array.from(positions.values()).map(p => p.x);
  const width = (allX.length ? Math.max(...allX) : nodeW / 2) + nodeW / 2 + marginX;
  // rowGap only applies BETWEEN tiers (numTiers - 1 of them) — a full extra rowGap here (as if
  // there were a tier after the last one) baked a spare row's worth of dead space into the SVG's
  // own coordinate system below the last node, which no amount of CSS sizing on the <svg> element
  // can undo since it's part of the content's own bounding box, not layout overflow.
  const height = Math.max(0, usedTierIndices.length - 1) * rowGap + nodeH + marginY * 2;
  return { positions, width, height };
}

export interface SldEquipmentLayoutUnitsHorizontal {
  nodeW: number;
  nodeH: number;
  colGap: number;
  branchGap: number; // extra gap between sibling subtrees so distinct branches read as separate
  marginX: number;
  marginY: number;
}

// Horizontal variant of layoutSldEquipmentTree — tiers run left to right (utility gear -> panel
// -> sub panel -> EV charger) instead of top to bottom, siblings spread down the Y axis instead
// of across X. Same post-order, centered-over-children algorithm, just with the two axes swapped.
export function layoutSldEquipmentTreeHorizontal(nodes: SldEquipmentNode[], units: SldEquipmentLayoutUnitsHorizontal): SldEquipmentLayoutResult {
  const { nodeW, nodeH, colGap, branchGap, marginX, marginY } = units;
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
  const roots = nodes.filter(n => !n.connectedToId || !nodeIds.has(n.connectedToId));

  let cursorY = nodeH / 2 + marginY;
  const layoutNode = (n: SldEquipmentNode, isFirstOfParent: boolean): number => {
    const children = childrenOf.get(n.id) || [];
    let y: number;
    if (children.length === 0) {
      if (!isFirstOfParent) cursorY += branchGap;
      y = cursorY;
      cursorY += nodeH + colGap;
    } else {
      const childYs = children.map((c, i) => layoutNode(c, i === 0));
      y = (Math.min(...childYs) + Math.max(...childYs)) / 2;
    }
    positions.set(n.id, { x: sldEquipmentTierIndex(n.kind) * (nodeW + colGap * 3) + nodeW / 2 + marginX, y });
    return y;
  };
  roots.forEach((r, i) => layoutNode(r, i === 0));

  const allY = Array.from(positions.values()).map(p => p.y);
  const width = SLD_EQUIPMENT_TIERS.length * (nodeW + colGap * 3) + marginX * 2;
  const height = Math.max(nodeH * 3, (allY.length ? Math.max(...allY) : 0) + nodeH / 2 + marginY);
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

// Auto Tag ID for each wire (New-status node with a connectedToId) — sequential "1, 2, 3…" in
// node array order, one number per PARENT: every sibling fed from the same upstream equipment
// (e.g. two Sub Panels both wired to the same Panel) shares that one tag rather than each
// getting its own, since the tag identifies the parent's outgoing circuit grouping, not the
// individual downstream node. EV Chargers go further — ALL of them share one single tag
// project-wide regardless of which Panel/Sub Panel actually feeds them, same "one shared tag"
// treatment as Sub Panel siblings, just scoped to the whole project instead of one parent.
// Existing-status nodes are skipped — those always read "E" instead (see setStatus in
// EquipmentTagList).
export function computeAutoWireTags(nodes: SldEquipmentNode[]): Map<string, string> {
  const tags = new Map<string, string>();
  const parentGroupTag = new Map<string, string>();
  let next = 1;
  let evChargerTag: string | undefined;
  nodes.forEach(n => {
    if (!n.connectedToId || n.status === 'Existing') return;
    if (n.kind === 'evCharger') {
      if (evChargerTag === undefined) evChargerTag = String(next++);
      tags.set(n.id, evChargerTag);
      return;
    }
    let tag = parentGroupTag.get(n.connectedToId);
    if (tag === undefined) {
      tag = String(next++);
      parentGroupTag.set(n.connectedToId, tag);
    }
    tags.set(n.id, tag);
  });
  return tags;
}

export function padChargerNum(v: number): string {
  return String(v).padStart(2, '0');
}

export function formatChargerRange(r: { start: number; end: number }): string {
  return r.start === r.end ? padChargerNum(r.start) : `${padChargerNum(r.start)}-${padChargerNum(r.end)}`;
}
