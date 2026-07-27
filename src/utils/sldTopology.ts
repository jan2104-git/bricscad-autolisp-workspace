import type { LayoutConfig } from './lispGenerator';
import { SavedPanel } from '../types/nec';

// Single Line Diagram topology — derives a node tree (meter -> main panel -> sub-panels/loads)
// from the same panel/circuit graph the Load Schedule already edits (SavedPanel.circuits with
// feedType/downstreamPanelId). Shared by the live preview (SldDiagram.tsx) and, later, the
// AutoLISP emitter, so both draw exactly the same tree.

export type SldNodeKind = 'transformer' | 'meter' | 'panel' | 'evseCharger' | 'genericLoad' | 'upstreamRef';

export interface SldNode {
  id: string;
  kind: SldNodeKind;
  label: string;
  sublabel?: string;
  sheetName?: string;
  children: SldNode[];
  warning?: string;
}

export interface SldTreeResult {
  root: SldNode | null; // null when this sheet has no Load Schedule panel yet
  isRootSheet: boolean;
  warnings: string[];
}

interface PanelEntry {
  sheetName: string;
  panel: SavedPanel;
}

function panelSublabel(panel: SavedPanel): string {
  const h = panel.header;
  const parts: string[] = [];
  if (h.isNew) parts.push('(N)');
  if (h.ratingAmps) parts.push(`${h.ratingAmps}A`);
  if (h.voltageLL || h.voltageLN) parts.push(`${h.voltageLL || ''}${h.voltageLN ? '/' + h.voltageLN : ''}V`);
  if (h.phaseConfig) parts.push(h.phaseConfig);
  if (h.enclosureType) parts.push(h.enclosureType);
  return parts.join(' · ');
}

function circuitSublabel(ocpdRatingAmps: number | undefined, poles: number | undefined, connectedVA: number | undefined): string {
  const parts: string[] = [];
  if (ocpdRatingAmps) parts.push(`${ocpdRatingAmps}A/${poles || 1}P`);
  if (connectedVA) parts.push(`${connectedVA.toLocaleString('en-US')} VA`);
  return parts.join(' · ');
}

function buildPanelNode(panel: SavedPanel, sheetName: string, allPanels: PanelEntry[], visited: Set<string>): SldNode {
  const children: SldNode[] = [];

  panel.circuits.forEach(c => {
    if (c.isSpace) return;

    if (c.feedType === 'Downstream Panel') {
      const target = allPanels.find(e => e.panel.id === c.downstreamPanelId);
      if (!target) {
        children.push({
          id: `missing:${panel.id}:${c.id}`,
          kind: 'genericLoad',
          label: c.name || 'DOWNSTREAM PANEL',
          sublabel: 'Not found — check Load Schedule',
          children: [],
          warning: 'Downstream panel reference not found on any sheet.'
        });
        return;
      }
      if (visited.has(target.panel.id)) {
        children.push({
          id: `circular:${panel.id}:${c.id}`,
          kind: 'panel',
          label: target.panel.header.panelName || target.sheetName,
          sublabel: 'Circular reference — skipped',
          children: [],
          warning: 'Circular downstream panel reference.'
        });
        return;
      }
      children.push(buildPanelNode(target.panel, target.sheetName, allPanels, new Set(visited).add(target.panel.id)));
      return;
    }

    const isCharger = /EV|CHARG/i.test(c.name || '');
    children.push({
      id: `circuit:${panel.id}:${c.id}`,
      kind: isCharger ? 'evseCharger' : 'genericLoad',
      label: c.name || (isCharger ? 'EV CHARGER' : 'LOAD'),
      sublabel: circuitSublabel(c.ocpdRatingAmps, c.poles, c.connectedVA),
      children: []
    });
  });

  return {
    id: `panel:${panel.id}`,
    kind: 'panel',
    label: panel.header.panelName || `${sheetName} PANEL`,
    sublabel: panelSublabel(panel),
    sheetName,
    children
  };
}

function collectLabels(node: SldNode): string[] {
  return [node.label, ...node.children.flatMap(collectLabels)];
}

export function buildSldTree(layout: LayoutConfig, allLayouts: LayoutConfig[]): SldTreeResult {
  const panel = layout.loadSchedulePanel;
  if (!panel) return { root: null, isRootSheet: true, warnings: [] };

  const allPanels: PanelEntry[] = allLayouts
    .filter(l => l.loadSchedulePanel)
    .map(l => ({ sheetName: l.name, panel: l.loadSchedulePanel! }));

  const isRootSheet = !allPanels.some(e =>
    e.panel.id !== panel.id &&
    e.panel.circuits.some(c => c.feedType === 'Downstream Panel' && c.downstreamPanelId === panel.id)
  );

  const panelNode = buildPanelNode(panel, layout.name, allPanels, new Set([panel.id]));
  const warnings: string[] = [];

  let root: SldNode;
  if (isRootSheet) {
    root = {
      id: 'transformer',
      kind: 'transformer',
      label: 'UTILITY TRANSFORMER',
      children: [{ id: 'meter', kind: 'meter', label: 'UTILITY METER', children: [panelNode] }]
    };
  } else {
    const upstream = allPanels.find(e =>
      e.panel.circuits.some(c => c.feedType === 'Downstream Panel' && c.downstreamPanelId === panel.id)
    );
    root = {
      id: 'upstream-ref',
      kind: 'upstreamRef',
      label: upstream
        ? `FED FROM ${upstream.panel.header.panelName || upstream.sheetName} — SEE SHEET ${upstream.sheetName}`
        : 'UPSTREAM FEED — SEE MAIN SHEET',
      children: [panelNode]
    };
  }

  // Cross-check: OCPD-sized charger count vs. actual EV charger circuits on this panel
  const ocpdCalc = (layout.ocpdCalculations || []).find(c => c.inputs.equipmentType === 'EV Distribution Panel');
  if (ocpdCalc) {
    const chargerCircuitCount = panel.circuits.filter(c => !c.isSpace && c.feedType === 'Direct Load' && /EV|CHARG/i.test(c.name || '')).length;
    if (chargerCircuitCount !== ocpdCalc.inputs.numChargers) {
      warnings.push(`OCPD sizing assumes ${ocpdCalc.inputs.numChargers} charger(s), but ${chargerCircuitCount} EV charger circuit(s) found on this panel's Load Schedule.`);
    }
  }

  // Cross-check: Voltage Drop Schedule source/termination text against this tree's node labels
  const vdRows = layout.voltageDropRows || [];
  if (vdRows.length > 0) {
    const labels = collectLabels(root).map(l => l.toUpperCase());
    const isLabeled = (text: string | undefined) => {
      if (!text || !text.trim()) return true;
      const t = text.trim().toUpperCase();
      return labels.some(l => l.includes(t) || t.includes(l));
    };
    vdRows.forEach(row => {
      if (!isLabeled(row.inputs.source)) {
        warnings.push(`Voltage Drop row "${row.inputs.tagId}": source "${row.inputs.source}" doesn't match any diagram node — check spelling.`);
      }
      if (!isLabeled(row.inputs.termination)) {
        warnings.push(`Voltage Drop row "${row.inputs.tagId}": termination "${row.inputs.termination}" doesn't match any diagram node — check spelling.`);
      }
    });
  }

  return { root, isRootSheet, warnings };
}

export interface SldPositionedNode extends SldNode {
  x: number;
  y: number;
  children: SldPositionedNode[];
}

export interface SldLayoutResult {
  root: SldPositionedNode;
  width: number;
  height: number;
}

const COLUMN_SPACING = 6.5;
const ROW_SPACING = 1.75;

function leafCount(node: SldNode): number {
  return node.children.length === 0 ? 1 : node.children.reduce((sum, c) => sum + leafCount(c), 0);
}

function maxDepth(node: SldNode): number {
  return node.children.length === 0 ? 0 : 1 + Math.max(...node.children.map(maxDepth));
}

// Simple hand-rolled tree layout (no graph library needed for a shallow tree): depth -> X
// (columns, service entrance to loads), sibling fan-out -> Y (rows within a column). A leaf
// gets the next free row slot; a parent centers on its children's combined span.
export function layoutSldTree(root: SldNode): SldLayoutResult {
  let cursor = 0;

  function place(node: SldNode, depth: number): SldPositionedNode {
    const x = depth * COLUMN_SPACING;
    if (node.children.length === 0) {
      const y = cursor * ROW_SPACING;
      cursor += 1;
      return { ...node, x, y, children: [] };
    }
    const placedChildren = node.children.map(c => place(c, depth + 1));
    const y = (placedChildren[0].y + placedChildren[placedChildren.length - 1].y) / 2;
    return { ...node, x, y, children: placedChildren };
  }

  const positioned = place(root, 0);
  const height = Math.max(leafCount(root) - 1, 0) * ROW_SPACING + ROW_SPACING;
  const width = maxDepth(root) * COLUMN_SPACING + COLUMN_SPACING;

  return { root: positioned, width, height };
}
