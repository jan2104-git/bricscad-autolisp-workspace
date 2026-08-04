import React, { useEffect, useMemo, useState } from 'react';
import { SldEquipmentNode, SldEquipmentKind } from '../types/sld';
import { computeEvChargerUnitRanges, padChargerNum } from '../utils/sldTopology';
import { Maximize2, X } from 'lucide-react';

// Horizontal, web-preview-only layout (left = utility gear, right = EV chargers) with strictly
// orthogonal (90-degree-only) connector routing — kept local to this component instead of
// sldTopology.ts, since the actual CAD/model-space SLD (lispGenerator.ts) intentionally stays on
// the existing vertical block-touching system; only this on-screen preview changes.
const SLD_TIERS: SldEquipmentKind[][] = [
  ['transformer', 'meter'],
  ['panel'],
  ['subPanel'],
  ['evCharger']
];
function tierIndex(kind: SldEquipmentKind): number {
  return SLD_TIERS.findIndex(kinds => kinds.includes(kind));
}
interface HPos { x: number; y: number; }
interface HLayoutResult { positions: Map<string, HPos>; width: number; height: number; }
function layoutSldEquipmentTreeHorizontal(
  nodes: SldEquipmentNode[],
  units: { nodeW: number; nodeH: number; colGap: number; branchGap: number; marginX: number; marginY: number }
): HLayoutResult {
  const { nodeW, nodeH, colGap, branchGap, marginX, marginY } = units;
  const positions = new Map<string, HPos>();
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
    positions.set(n.id, { x: tierIndex(n.kind) * (nodeW + colGap * 3) + nodeW / 2 + marginX, y });
    return y;
  };
  roots.forEach((r, i) => layoutNode(r, i === 0));

  const allY = Array.from(positions.values()).map(p => p.y);
  const width = SLD_TIERS.length * (nodeW + colGap * 3) + marginX * 2;
  const height = Math.max(nodeH * 3, (allY.length ? Math.max(...allY) : 0) + nodeH / 2 + marginY);
  return { positions, width, height };
}

interface SldMiniPreviewProps {
  nodes: SldEquipmentNode[];
}

const KIND_LABELS: Record<SldEquipmentKind, string> = {
  transformer: 'Transformer',
  meter: 'Utility Meter',
  panel: 'Panel',
  subPanel: 'Sub Panel',
  evCharger: 'EV Charger'
};

const KIND_COLOR: Record<SldEquipmentKind, string> = {
  transformer: '#0ea5e9',
  meter: '#22d3ee',
  panel: '#38bdf8',
  subPanel: '#a78bfa',
  evCharger: '#6366f1'
};

// Layout tiers/spacing (top to bottom: utility-side gear, then panels, sub panels, chargers)
// live in the shared layoutSldEquipmentTree — same tree math the AutoLISP model-space SLD uses,
// just in screen pixels instead of drawing inches, so this preview and the CAD output agree on
// which equipment sits where.
const NODE_W = 78;
const NODE_H = 30;
const LAYOUT_UNITS = { nodeW: NODE_W, nodeH: NODE_H, colGap: 22, branchGap: 46, marginX: 14, marginY: 18 };

function nodeLabel(n: SldEquipmentNode) {
  return n.name || KIND_LABELS[n.kind];
}

// Real one-line-diagram convention: "(E)"/"(N)" status prefix directly on the equipment label,
// e.g. "(E)MAIN DISTRIBUTION PANEL" — the synthetic "EXISTING SERVICE" block (see
// collapseExistingService) already says "existing" in its name, so it's skipped there to avoid
// "(E)EXISTING SERVICE".
function statusPrefix(n: SldEquipmentNode): string {
  if (nodeLabel(n) === 'EXISTING SERVICE') return '';
  return n.status === 'Existing' ? '(E)' : '(N)';
}

// Real conductors are 1PH,3W for both 120/240 and 208Y/120 in this project (208Y/120V was
// explicitly confirmed single-phase), and 3PH,4W for 480Y/277.
function phaseWireLabel(v?: string): string {
  if (v === '480Y/277') return '3PH,4W';
  if (v === '208Y/120' || v === '120/240') return '1PH,3W';
  return '';
}

// Number of "hot" conductors to draw for the wire feeding INTO this node — 3 for a 480Y/277
// system or a 3-pole EV Charger, 2 otherwise. Purely a schematic convention (like the existing
// KIND_COLOR palette below), not project data, so it stays inline here rather than in
// src/config — nothing here is a default/label a user could ever need to edit.
function hotConductorCount(n: SldEquipmentNode): number {
  if (n.kind === 'evCharger') return (n.chargerPoles ?? 2) >= 3 ? 3 : 2;
  return n.systemVoltage === '480Y/277' ? 3 : 2;
}
const PHASE_COLORS = ['#94a3b8', '#ef4444', '#3b82f6']; // black, red, blue phase legs (NEC-style)
const NEUTRAL_COLOR = '#e2e8f0';

// Nameplate text (2 short lines max) drawn under each box — only ever built from real fields
// already on the node (rating/voltage/amp values the user entered), never invented defaults.
function nameplateLines(n: SldEquipmentNode): string[] {
  const lines: string[] = [];
  const pw = phaseWireLabel(n.systemVoltage);
  if (n.kind === 'transformer') {
    if (n.ratingKVA !== undefined) lines.push(`${n.ratingKVA} KVA`);
    if (n.systemVoltage) lines.push(`${n.systemVoltage}V${pw ? `, ${pw}` : ''}`);
  } else if (n.kind === 'meter') {
    if (n.systemVoltage) lines.push(`${n.systemVoltage}V${pw ? `, ${pw}` : ''}`);
  } else if (n.kind === 'panel' || n.kind === 'subPanel') {
    if (n.systemVoltage) lines.push(`${n.systemVoltage}V${pw ? `, ${pw}` : ''}`);
    if (n.panelRatingAmps !== undefined) lines.push(`${n.panelRatingAmps}A BUS`);
  } else if (n.kind === 'evCharger') {
    const mode = n.chargerInputMode || 'Current';
    if (mode === 'Power' && n.connectedVA !== undefined) lines.push(`${n.connectedVA} VA`);
    if (mode === 'Current' && n.chargerCurrentAmps !== undefined) lines.push(`${n.chargerCurrentAmps} A`);
    lines.push((n.chargerPoles ?? 2) >= 3 ? '3PH' : '1PH');
  }
  return lines;
}

// -- Schematic equipment glyphs (small, stylized — not to CAD block scale) -----------------

function TransformerGlyph({ cx, cy }: { cx: number; cy: number }) {
  return (
    <g stroke="#7dd3fc" strokeWidth={1} fill="none">
      <circle cx={cx - 5} cy={cy} r={4.5} />
      <circle cx={cx} cy={cy} r={4.5} />
      <circle cx={cx + 5} cy={cy} r={4.5} />
    </g>
  );
}

function MeterGlyph({ cx, cy }: { cx: number; cy: number }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={8} fill="none" stroke="#67e8f9" strokeWidth={1.25} />
      <text x={cx} y={cy + 2.75} textAnchor="middle" fontSize={8} fontWeight="bold" fill="#67e8f9">M</text>
    </g>
  );
}

function BreakerGlyph({ cx, cy }: { cx: number; cy: number }) {
  return (
    <g stroke="#fbbf24" strokeWidth={1} fill="none">
      <rect x={cx - 4} y={cy - 5} width={8} height={10} rx={1} />
      <line x1={cx - 2.5} y1={cy + 3} x2={cx + 2.5} y2={cy - 3} />
    </g>
  );
}

function ChargerGlyph({ cx, cy }: { cx: number; cy: number }) {
  return (
    <g stroke="#a5b4fc" strokeWidth={1} fill="none">
      <rect x={cx - 5} y={cy - 6} width={10} height={12} rx={2} />
      <path d={`M ${cx - 3} ${cy + 6} q 0 5 5 5`} />
    </g>
  );
}

function EquipmentGlyph({ kind, cx, cy }: { kind: SldEquipmentKind; cx: number; cy: number }) {
  if (kind === 'transformer') return <TransformerGlyph cx={cx} cy={cy} />;
  if (kind === 'meter') return <MeterGlyph cx={cx} cy={cy} />;
  if (kind === 'panel' || kind === 'subPanel') return <BreakerGlyph cx={cx} cy={cy} />;
  return <ChargerGlyph cx={cx} cy={cy} />;
}

// Multi-conductor connector: N color-coded "hot" legs (black/red/blue) + one neutral leg, each
// on its own nested elbow offset (real schematic convention) instead of one plain wire, plus a
// small parallel-run tick mark and — when the fed node has a Tag ID — a circled tag number, the
// same TAG ID already used across Conduit Schedule / Voltage Drop / Wire Sizer for this circuit.
const ConnectorWires: React.FC<{ from: HPos; to: HPos; child: SldEquipmentNode }> = ({ from, to, child }) => {
  const hots = hotConductorCount(child);
  const colors = [...PHASE_COLORS.slice(0, hots), NEUTRAL_COLOR];
  const x1 = from.x + NODE_W / 2;
  const x2 = to.x - NODE_W / 2;
  const midX = (x1 + x2) / 2;
  const n = colors.length;
  const spacing = 2.6;
  const startOffset = -((n - 1) * spacing) / 2;
  const midY = (from.y + to.y) / 2;
  const tag = (child.tagName || '').trim();

  return (
    <g>
      {colors.map((c, i) => {
        const off = startOffset + i * spacing;
        const path = `M ${x1} ${from.y + off} L ${midX + off} ${from.y + off} L ${midX + off} ${to.y + off} L ${x2} ${to.y + off}`;
        return <path key={i} d={path} fill="none" stroke={c} strokeWidth={1.1} />;
      })}
      <ellipse
        cx={midX}
        cy={midY}
        rx={2.75}
        ry={6.5}
        fill="none"
        stroke="#64748b"
        strokeWidth={1}
        transform={`rotate(20 ${midX} ${midY})`}
      />
      {tag && (
        <g>
          <circle cx={midX} cy={midY - 13} r={6} fill="#020617" stroke="#e2e8f0" strokeWidth={1} />
          <text x={midX} y={midY - 10.25} textAnchor="middle" fontSize={6.5} fill="#e2e8f0">{tag}</text>
        </g>
      )}
    </g>
  );
};

// A real EV Charger node with chargerCount > 1 represents multiple physical chargers — the
// diagram should show one box per charger, not one box labeled "Count: 4". Expanded here into N
// display-only sibling entries (same connectedToId as the real node, so they fan out from the
// same parent with their own wires); selecting any of them still opens the real node's own
// details (chargerCount, current, etc.) via __realId. The auto-assigned number is a single
// counter running across every charger group in the whole project (not reset per panel), so
// e.g. a first panel's 4 chargers read 01-04 and the next panel's continue at 05.
type DisplayNode = SldEquipmentNode & { __realId: string };

// When a Transformer and the Utility Meter feeding from it are BOTH marked Existing, real SLD
// convention simplifies them to one "EXISTING SERVICE" block feeding the Panel, instead of
// drawing full transformer/meter detail for equipment that's already installed and out of scope.
// Any node that fed from the (now-hidden) meter gets re-pointed to the new combined block.
function collapseExistingService(nodes: SldEquipmentNode[]): SldEquipmentNode[] {
  const hiddenIds = new Set<string>();
  const remap = new Map<string, string>(); // old (meter) id -> new "existing service" id
  const combined: SldEquipmentNode[] = [];

  nodes.filter(n => n.kind === 'transformer' && n.status === 'Existing').forEach(transformer => {
    const meter = nodes.find(n => n.kind === 'meter' && n.status === 'Existing' && n.connectedToId === transformer.id);
    if (!meter) return;
    hiddenIds.add(transformer.id);
    hiddenIds.add(meter.id);
    const svcId = `existing-svc-${transformer.id}`;
    remap.set(meter.id, svcId);
    combined.push({
      ...transformer,
      id: svcId,
      kind: 'transformer',
      name: 'EXISTING SERVICE',
      tagName: '',
    });
  });

  return [
    ...combined,
    ...nodes
      .filter(n => !hiddenIds.has(n.id))
      .map(n => n.connectedToId && remap.has(n.connectedToId) ? { ...n, connectedToId: remap.get(n.connectedToId) } : n),
  ];
}

function expandChargers(nodes: SldEquipmentNode[]): DisplayNode[] {
  // Shared with the Wire Sizer equipment picker and Load Schedule sync — same global "01, 02…"
  // counter across every EV Charger node project-wide, so a physical charger is called the same
  // number everywhere. Every charger node gets a number now (even a lone Charger Count 1 entry),
  // not just multi-count groups, so the diagram never disagrees with those other tabs.
  const unitRanges = computeEvChargerUnitRanges(nodes);
  return nodes.flatMap(n => {
    if (n.kind === 'evCharger') {
      const range = unitRanges.get(n.id);
      const count = n.chargerCount ?? 1;
      if (!range) return [{ ...n, __realId: n.id }];
      return Array.from({ length: count }, (_, i) => ({
        ...n,
        id: `${n.id}__${i}`,
        name: `${n.name || 'EV Charger'} ${padChargerNum(range.start + i)}`,
        __realId: n.id,
      }));
    }
    return [{ ...n, __realId: n.id }];
  });
}

export default function SldMiniPreview({ nodes }: SldMiniPreviewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const displayNodes = useMemo(() => expandChargers(collapseExistingService(nodes)), [nodes]);
  const layout = useMemo(() => layoutSldEquipmentTreeHorizontal(displayNodes, LAYOUT_UNITS), [displayNodes]);

  const selected = nodes.find(n => n.id === selectedId) || null;
  const nodeById = (id?: string) => nodes.find(n => n.id === id);

  // Escape closes fullscreen, same as any modal/overlay in the app.
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setIsFullscreen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  if (nodes.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-[10px] font-mono text-ink-muted italic p-6 text-center">
        Add equipment on the left to see a live single-line preview here.
      </div>
    );
  }

  // Shared SVG markup — rendered both inline (capped height, scrollable) and, when isFullscreen
  // is on, inside a full-viewport overlay at a larger scale. Same layout/data either way.
  const diagramSvg = (
    <svg viewBox={`0 0 ${layout.width} ${layout.height}`} width="100%" height="auto" className="font-mono block">
      <rect x={0} y={0} width={layout.width} height={layout.height} fill="#020617" />
          {displayNodes.map(n => {
            if (!n.connectedToId) return null;
            const from = layout.positions.get(n.connectedToId);
            const to = layout.positions.get(n.id);
            if (!from || !to) return null;
            return <ConnectorWires key={`c-${n.id}`} from={from} to={to} child={n} />;
          })}
          {displayNodes.map(n => {
            const pos = layout.positions.get(n.id);
            if (!pos) return null;
            const color = KIND_COLOR[n.kind];
            const isSelected = selectedId === n.__realId;
            const plate = nameplateLines(n);
            const label = `${statusPrefix(n)}${nodeLabel(n)}`.toUpperCase();
            return (
              <g
                key={n.id}
                onClick={() => setSelectedId(n.__realId === selectedId ? null : n.__realId)}
                style={{ cursor: 'pointer' }}
              >
                <rect
                  x={pos.x - NODE_W / 2}
                  y={pos.y - NODE_H / 2}
                  width={NODE_W}
                  height={NODE_H}
                  rx={4}
                  fill="#0f172a"
                  stroke={isSelected ? '#34d399' : color}
                  strokeWidth={isSelected ? 2 : 1.25}
                />
                <EquipmentGlyph kind={n.kind} cx={pos.x} cy={pos.y - 8} />
                <text
                  x={pos.x}
                  y={pos.y + 11}
                  fill="#e2e8f0"
                  fontSize={6.5}
                  fontWeight="bold"
                  textAnchor="middle"
                >
                  {label.length > 16 ? `${label.slice(0, 16)}…` : label}
                </text>
                {plate.map((line, i) => (
                  <text
                    key={i}
                    x={pos.x}
                    y={pos.y + NODE_H / 2 + 9 + i * 7}
                    fill="#64748b"
                    fontSize={6}
                    textAnchor="middle"
                  >
                    {line}
                  </text>
                ))}
              </g>
            );
          })}
    </svg>
  );

  const detailsPanel = selected ? (
    <div className="bg-surface-2/60 border border-border rounded-lg p-3 flex flex-col gap-1.5 text-[10px] font-mono">
      <h6 className="text-ok font-bold uppercase tracking-wider">{KIND_LABELS[selected.kind]} Details</h6>
      <div className="text-ink">Label: <span className="text-ink">{nodeLabel(selected)}</span></div>
      <div className="text-ink">Status: <span className="text-ink">{selected.status}</span></div>
      {selected.kind === 'transformer' && selected.ratingKVA !== undefined && (
        <div className="text-ink">Rating: <span className="text-ink">{selected.ratingKVA} kVA</span></div>
      )}
      {selected.systemVoltage && selected.kind !== 'evCharger' && (
        <div className="text-ink">Voltage: <span className="text-ink">{selected.systemVoltage}</span></div>
      )}
      {selected.connectedToId && (
        <div className="text-ink">
          {selected.kind === 'panel' ? 'Feeds From' : 'Connects To'}: <span className="text-ink">{nodeLabel(nodeById(selected.connectedToId) || selected)}</span>
        </div>
      )}
      {selected.kind === 'evCharger' && (
        <>
          <div className="text-ink">Mode: <span className="text-ink">{selected.chargerInputMode || 'Current'}</span></div>
          {(selected.chargerInputMode || 'Current') === 'Current' ? (
            <div className="text-ink">Current: <span className="text-ink">{selected.chargerCurrentAmps ?? '—'} A</span></div>
          ) : (
            <div className="text-ink">Power: <span className="text-ink">{selected.connectedVA ?? '—'} VA</span></div>
          )}
          <div className="text-ink">Count: <span className="text-ink">{selected.chargerCount ?? '—'}</span></div>
          <div className="text-ink">Poles: <span className="text-ink">{selected.chargerPoles ?? 2}</span></div>
        </>
      )}
      {(() => {
        const children = nodes.filter(c => c.connectedToId === selected.id);
        if (children.length === 0) return null;
        return (
          <div className="text-ink pt-1 border-t border-border mt-1">
            Feeds: <span className="text-ink">{children.map(nodeLabel).join(', ')}</span>
          </div>
        );
      })()}
    </div>
  ) : (
    <p className="text-[9px] font-mono text-ink-muted italic">Click a symbol above to see its details.</p>
  );

  if (isFullscreen) {
    return (
      <div className="fixed inset-0 z-50 bg-black/97 flex flex-col p-4 gap-3">
        <div className="flex items-center justify-between shrink-0">
          <span className="text-[11px] font-mono font-bold text-ink uppercase tracking-wider">Single-Line Diagram</span>
          <button
            type="button"
            onClick={() => setIsFullscreen(false)}
            className="text-ink-muted hover:text-ok bg-surface-2 border border-border rounded-lg p-1.5 transition-all"
            title="Exit fullscreen (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {/* items-start (not center) + explicit padding — a centered flex child that overflows its
            scroll container clips at the start edge in most browsers (scrollTop/scrollLeft can't
            go negative), so centering here would silently crop the top/left of a large diagram. */}
        <div
          className="flex-1 min-h-0 border border-border rounded-[14px] bg-black overflow-auto flex items-start justify-start p-6"
          style={{ borderTop: '2px solid var(--accent)' }}
        >
          {diagramSvg}
        </div>
        <div className="shrink-0 max-h-40 overflow-y-auto">{detailsPanel}</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div
        className="border border-border rounded-[14px] bg-black max-h-[520px] overflow-auto relative"
        style={{ borderTop: '2px solid var(--accent)' }}
      >
        <button
          type="button"
          onClick={() => setIsFullscreen(true)}
          className="absolute top-1.5 right-1.5 z-10 text-ink-muted hover:text-ok bg-surface-2/80 border border-border rounded-lg p-1.5 transition-all"
          title="View fullscreen"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        {/* viewBox + width="100%" instead of literal pixel dimensions — the diagram scales to
            fill whatever width its container actually has (no dead canvas space when the panel
            is wider than the diagram, and it keeps scaling up as the diagram itself grows).
            max-h + overflow-auto on the wrapper is the fallback for a diagram tall enough
            (many stacked EV Chargers) that scaling to full width would make it too tall. */}
        {diagramSvg}
      </div>

      {detailsPanel}
    </div>
  );
}
