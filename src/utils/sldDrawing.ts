// SLD tab: turns E-03's Equipment Details graph into a drawing built from the equipment blocks
// in sldSymbols.json — placed blocks (with attribute values), feeder wires and wire tags — in
// CAD inches (y up). The web view (SldGeneratorTab.tsx), the DXF export and the LISP model-space
// SLD's web-drawn blocks (lispGenerator.ts) all use these symbols, so they can't disagree.

import { SldEquipmentKind, SldEquipmentNode } from '../types/sld';
import { layoutSldEquipmentTreeHorizontal, sldNameplateLines, sldPrintedLabel, sldPhaseWireLabel } from './sldTopology';
import sldSymbolsConfig from '../config/sldSymbols.json';
import { DxfWriter, DxfLayer, dxfClean } from './dxfWriter';

/** Linetype names (sldSymbols.json linetypes); omitted = CONTINUOUS. */
export type SldLinetype = string;

/** color = AutoCAD color index (omitted = ByLayer / ByBlock); fill = solid fill color index;
 *  linetype = sldSymbols.json linetypes name. Polyline bulges[i] = tan(sweep/4) of the segment from
 *  point i to i+1 (0/omitted = straight, + = counter-clockwise arc) — same as AutoCAD LWPOLYLINE. */
export type SldShape =
  | { type: 'line'; x1: number; y1: number; x2: number; y2: number; color?: number; linetype?: SldLinetype }
  | { type: 'polyline'; points: [number, number][]; bulges?: number[]; closed?: boolean; color?: number; fill?: number; linetype?: SldLinetype }
  | { type: 'circle'; cx: number; cy: number; r: number; color?: number; fill?: number; linetype?: SldLinetype }
  | { type: 'arc'; cx: number; cy: number; r: number; start: number; end: number; color?: number; linetype?: SldLinetype }
  | { type: 'rect'; x: number; y: number; w: number; h: number; color?: number; linetype?: SldLinetype }
  | { type: 'text'; x: number; y: number; h: number; text: string; align?: 'center' | 'left'; rotation?: number; color?: number };

/** Block attribute: its value is `template` with {field} placeholders filled per node (sldTemplateValues). */
export interface SldAttributeDef {
  tag: string;
  x: number;
  y: number;
  h: number;
  template: string;
  align?: 'center' | 'left';
  rotation?: number;
}

export interface SldSymbol {
  blockName: string;
  width: number;   // default terminals: input (-width/2, 0), output (+width/2, 0)
  height: number;
  shapes: SldShape[];
  attributes?: SldAttributeDef[]; // omitted = LABEL above, RATING1/RATING2 below
  input?: [number, number];  // input terminal (where the feeder arrives), overrides -width/2
  output?: [number, number]; // output terminal (where downstream feeders leave), overrides +width/2
}

/** A symbol's input/output terminal points (relative to its insertion point). */
export const symbolInput = (s: SldSymbol): [number, number] => s.input ?? [-s.width / 2, 0];
export const symbolOutput = (s: SldSymbol): [number, number] => s.output ?? [s.width / 2, 0];

export interface SldAttribute extends SldAttributeDef { value: string }

export interface SldPlacedBlock {
  node: SldEquipmentNode;
  symbol: SldSymbol;
  x: number;
  y: number;
  attributes: SldAttribute[]; // absolute positions
}

export interface SldDrawing {
  blocks: SldPlacedBlock[];
  wires: [number, number][][];
  tags: { x: number; y: number; text: string }[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

/** sldSymbols.json — loaded at runtime (SLD tab) so Block Editor saves apply without a rebuild. */
export interface SldSymbolsConfig {
  layers: Record<'symbols' | 'wires' | 'text', { name: string; color: number }>;
  layout: { nodeW: number; nodeH: number; colGap: number; branchGap: number; marginX: number; marginY: number };
  attributeText: { height: number; gap: number; lineSpacing: number };
  wireTag: { radius: number; textHeight: number; offsetY: number };
  editor: { gridSize: number; gridSnap: number; snapAperturePx: number };
  aciRgb: Record<string, string>;
  placeholder: string;
  linetypes?: Record<string, { description: string; dashes: number[] }>; // dash pattern, inches (+ dash, - gap)
  symbols: Record<SldEquipmentKind, SldSymbol>;
  customBlocks?: Record<string, SldSymbol>; // extra named blocks made in the Block Editor
  [key: string]: unknown; // "_readme"/"_…Note" comment keys
}

/** A polyline as straight / arc segments (bulge -> center, radius, start/end angle, CCW). */
export type PolySegment =
  | { kind: 'line'; a: [number, number]; b: [number, number] }
  | { kind: 'arc'; a: [number, number]; b: [number, number]; cx: number; cy: number; r: number; start: number; end: number; bulge: number };

export function bulgeArc(a: [number, number], b: [number, number], bulge: number) {
  const dx = b[0] - a[0], dy = b[1] - a[1], chord = Math.hypot(dx, dy);
  const theta = 4 * Math.atan(bulge);                // signed sweep
  const r = chord / (2 * Math.sin(Math.abs(theta) / 2));
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  // Center = chord midpoint + left normal * d. CCW (+) arcs under 180 deg bend left of a->b, so
  // their center is on the left (d > 0); cos flips the side past 180 deg, the sign flips it for CW.
  const d = Math.sign(bulge) * r * Math.cos(Math.abs(theta) / 2);
  const cx = mx + (-dy / chord) * d;
  const cy = my + (dx / chord) * d;
  const ang = (p: [number, number]) => ((Math.atan2(p[1] - cy, p[0] - cx) * 180) / Math.PI + 360) % 360;
  // CCW arcs run a -> b; CW arcs are the same circle drawn b -> a.
  return bulge > 0 ? { cx, cy, r, start: ang(a), end: ang(b) } : { cx, cy, r, start: ang(b), end: ang(a) };
}

export function polylineSegments(s: Extract<SldShape, { type: 'polyline' }>): PolySegment[] {
  const pts = s.points;
  const n = s.closed && pts.length > 2 ? pts.length : pts.length - 1;
  const out: PolySegment[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const bulge = s.bulges?.[i] || 0;
    if (Math.abs(bulge) < 1e-9 || (a[0] === b[0] && a[1] === b[1])) out.push({ kind: 'line', a, b });
    else out.push({ kind: 'arc', a, b, bulge, ...bulgeArc(a, b, bulge) });
  }
  return out;
}

/** Bundled copy — the fallback when the server's copy can't be loaded, and "Reset to default". */
export const DEFAULT_SLD_SYMBOLS_CONFIG = sldSymbolsConfig as unknown as SldSymbolsConfig;

/** Attribute definitions of a symbol, relative to its insertion point. */
export function symbolAttributeDefs(s: SldSymbol, cfg: SldSymbolsConfig = DEFAULT_SLD_SYMBOLS_CONFIG): SldAttributeDef[] {
  if (s.attributes) return s.attributes;
  const A = cfg.attributeText;
  const below = -s.height / 2 - A.gap - A.height;
  return [
    { tag: 'LABEL', x: 0, y: s.height / 2 + A.gap, h: A.height, template: '{label}' },
    { tag: 'RATING1', x: 0, y: below, h: A.height, template: '{rating1}' },
    { tag: 'RATING2', x: 0, y: below - A.lineSpacing, h: A.height, template: '{rating2}' },
  ];
}

// "208Y/120" -> "120/208V" (line-to-neutral / line-to-line, as printed on panel schedules).
function voltageLabel(v?: string): string | undefined {
  if (!v) return undefined;
  const m = v.match(/^(\d+)Y\/(\d+)$/);
  return m ? `${m[2]}/${m[1]}V` : `${v}V`;
}

/** Values a symbol attribute template can use: {status} {label} {rating1} {rating2} {name} {panelRatingAmps}
 *  {breakerRatingAmps} {voltage} {phaseWire} {chargerCount} {evChargerName} {tag}. Unknown/empty -> placeholder. */
export function sldTemplateValues(n: SldEquipmentNode, nodes: SldEquipmentNode[], extra: { evChargerName?: string } = {}): Record<string, string | undefined> {
  const plate = sldNameplateLines(n);
  // EV chargers fed from this node, directly or through sub panels below it.
  const below = (id: string): SldEquipmentNode[] => nodes.filter(c => c.connectedToId === id).flatMap(c => [c, ...below(c.id)]);
  const chargers = below(n.id).filter(c => c.kind === 'evCharger').reduce((sum, c) => sum + (c.chargerCount ?? 1), 0);
  const str = (v?: number) => (v === undefined ? undefined : String(v));
  return {
    status: n.status === 'Existing' ? 'E' : 'N',
    label: sldPrintedLabel(n),
    rating1: plate[0],
    rating2: plate[1],
    name: n.name?.toUpperCase(),
    tag: n.tagName,
    panelRatingAmps: str(n.panelRatingAmps),
    breakerRatingAmps: str(n.breakerRatingAmps),
    voltage: voltageLabel(n.systemVoltage),
    phaseWire: sldPhaseWireLabel(n.systemVoltage) || undefined,
    chargerCount: chargers ? String(chargers) : undefined,
    evChargerName: extra.evChargerName?.toUpperCase(),
  };
}

export function fillSldTemplate(template: string, values: Record<string, string | undefined>, placeholder: string): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => (values[k] !== undefined && values[k] !== '' ? values[k]! : placeholder));
}

/** Approximate extent of a symbol (shapes + attribute text) around its insertion point. */
export function symbolExtents(s: SldSymbol, cfg: SldSymbolsConfig = DEFAULT_SLD_SYMBOLS_CONFIG) {
  let minX = -s.width / 2, maxX = s.width / 2, minY = -s.height / 2, maxY = s.height / 2;
  const grow = (x: number, y: number) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); };
  const text = (x: number, y: number, h: number, len: number, align?: string, rotation?: number) => {
    const w = len * h * 0.62;
    if (rotation) { grow(x - h, y); grow(x + h, y + w); return; }
    const x0 = align === 'left' ? x : x - w / 2;
    grow(x0, y - h * 0.3); grow(x0 + w, y + h);
  };
  s.shapes.forEach(sh => {
    if (sh.type === 'line') { grow(sh.x1, sh.y1); grow(sh.x2, sh.y2); }
    else if (sh.type === 'polyline') polylineSegments(sh).forEach(seg => {
      if (seg.kind === 'line') { grow(seg.a[0], seg.a[1]); grow(seg.b[0], seg.b[1]); }
      else { grow(seg.cx - seg.r, seg.cy - seg.r); grow(seg.cx + seg.r, seg.cy + seg.r); }
    });
    else if (sh.type === 'rect') { grow(sh.x, sh.y); grow(sh.x + sh.w, sh.y + sh.h); }
    else if (sh.type === 'circle' || sh.type === 'arc') { grow(sh.cx - sh.r, sh.cy - sh.r); grow(sh.cx + sh.r, sh.cy + sh.r); }
    else text(sh.x, sh.y, sh.h, sh.text.length, sh.align, sh.rotation);
  });
  symbolAttributeDefs(s, cfg).forEach(a => text(a.x, a.y, a.h, Math.max(a.template.length, 8), a.align, a.rotation));
  return { minX, maxX, minY, maxY };
}

export function buildSldDrawing(nodes: SldEquipmentNode[], cfg: SldSymbolsConfig = DEFAULT_SLD_SYMBOLS_CONFIG, extra: { evChargerName?: string } = {}): SldDrawing {
  const TAG = cfg.wireTag;
  const lay = cfg.layout;
  const known = nodes.filter(n => cfg.symbols[n.kind]);
  const ext = new Map(known.map(n => [n.id, symbolExtents(cfg.symbols[n.kind], cfg)]));

  // Columns: the shared tree's tier order (utility side left, chargers right), packed, each as wide
  // as its widest symbol.
  const { positions } = layoutSldEquipmentTreeHorizontal(known, lay);
  const tierXs = Array.from(new Set(Array.from(positions.values()).map(p => p.x))).sort((a, b) => a - b);
  const colOf = (n: SldEquipmentNode) => tierXs.indexOf(positions.get(n.id)!.x);
  const colW = tierXs.map((_, c) => Math.max(0, ...known.filter(n => colOf(n) === c).map(n => ext.get(n.id)!.maxX - ext.get(n.id)!.minX)));
  const colLeft: number[] = [];
  colW.forEach((w, c) => colLeft.push(c === 0 ? lay.marginX : colLeft[c - 1] + colW[c - 1] + lay.colGap * 3));

  // Rows: leaves stacked by their real heights; a parent centered on its children, pushed down
  // (with its whole subtree) if it would overlap the node above it in its own column.
  const ids = new Set(known.map(n => n.id));
  const childrenOf = new Map<string, SldEquipmentNode[]>();
  known.forEach(n => { if (n.connectedToId && ids.has(n.connectedToId)) childrenOf.set(n.connectedToId, [...(childrenOf.get(n.connectedToId) || []), n]); });
  const roots = known.filter(n => !n.connectedToId || !ids.has(n.connectedToId));
  const y = new Map<string, number>();
  const colBottom = new Map<number, number>(); // lowest occupied y per column so far
  let cursor = -lay.marginY;
  const shift = (n: SldEquipmentNode, dy: number) => { y.set(n.id, y.get(n.id)! + dy); (childrenOf.get(n.id) || []).forEach(c => shift(c, dy)); };
  const place = (n: SldEquipmentNode, first: boolean): number => {
    const e = ext.get(n.id)!;
    const kids = childrenOf.get(n.id) || [];
    let yy: number;
    if (!kids.length) {
      if (!first) cursor -= lay.branchGap;
      yy = cursor - e.maxY;
      cursor = yy + e.minY - lay.colGap;
    } else {
      const ys = kids.map((c, i) => place(c, i === 0));
      yy = (Math.max(...ys) + Math.min(...ys)) / 2;
    }
    y.set(n.id, yy);
    const c = colOf(n), floor = colBottom.get(c);
    if (floor !== undefined && yy + e.maxY > floor - lay.colGap) {
      const dy = floor - lay.colGap - (yy + e.maxY);
      shift(n, dy);
      cursor = Math.min(cursor + dy, cursor);
      yy += dy;
    }
    colBottom.set(c, Math.min(colBottom.get(c) ?? Infinity, yy + e.minY));
    cursor = Math.min(cursor, yy + e.minY - lay.colGap);
    return yy;
  };
  roots.forEach((r, i) => place(r, i === 0));

  const blocks: SldPlacedBlock[] = [];
  const byId = new Map<string, SldPlacedBlock>();
  known.forEach(n => {
    const symbol = cfg.symbols[n.kind];
    const e = ext.get(n.id)!;
    const x = colLeft[colOf(n)] - e.minX, yy = y.get(n.id)!;
    const values = sldTemplateValues(n, known, extra);
    const placed: SldPlacedBlock = {
      node: n, symbol, x, y: yy,
      attributes: symbolAttributeDefs(symbol, cfg).map(a => ({ ...a, x: x + a.x, y: yy + a.y, value: fillSldTemplate(a.template, values, symbol.attributes ? cfg.placeholder : '') })),
    };
    blocks.push(placed);
    byId.set(n.id, placed);
  });

  // Feeder wires: parent's output terminal -> elbow at mid-span -> child's input terminal.
  const wires: [number, number][][] = [];
  const tags: SldDrawing['tags'] = [];
  blocks.forEach(child => {
    const parent = child.node.connectedToId ? byId.get(child.node.connectedToId) : undefined;
    if (!parent) return;
    const [pox, poy] = symbolOutput(parent.symbol), [cix, ciy] = symbolInput(child.symbol);
    const x1 = parent.x + pox, y1 = parent.y + poy;
    const x2 = child.x + cix, y2 = child.y + ciy;
    const mx = (x1 + x2) / 2;
    wires.push(Math.abs(y1 - y2) < 1e-9 ? [[x1, y1], [x2, y2]] : [[x1, y1], [mx, y1], [mx, y2], [x2, y2]]);
    const tag = (child.node.tagName || '').trim();
    if (tag) tags.push({ x: (mx + x2) / 2, y: y2 + TAG.offsetY, text: tag });
  });

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  blocks.forEach(b => {
    const e = ext.get(b.node.id)!;
    minX = Math.min(minX, b.x + e.minX); maxX = Math.max(maxX, b.x + e.maxX);
    minY = Math.min(minY, b.y + e.minY); maxY = Math.max(maxY, b.y + e.maxY);
  });
  tags.forEach(t => { minY = Math.min(minY, t.y - TAG.radius); maxY = Math.max(maxY, t.y + TAG.radius); });
  if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 1; maxY = 1; }
  return { blocks, wires, tags, bounds: { minX, minY, maxX, maxY } };
}

// ---------------------------------------------------------------------------------------------
// DXF (R12 / AC1009 ASCII — opens directly in BricsCAD/AutoCAD). Each equipment kind used is a
// real BLOCK with its ATTDEFs; the diagram is INSERTs + ATTRIBs, wire LINEs and circled tag
// numbers, on the layers in sldSymbols.json. (R12 has no LWPOLYLINE/HATCH: polylines are written
// as LINE segments, solid-filled dots as plain circles.) The BLOCKS and ENTITIES parts are
// separate so the whole sheet-set export (dxfSheetSet.ts) can include the SLD too.

function writeShape(w: DxfWriter, s: SldShape, layer: string, ox = 0, oy = 0) {
  const lt = 'linetype' in s ? s.linetype : undefined;
  if (s.type === 'line') w.line(layer, ox + s.x1, oy + s.y1, ox + s.x2, oy + s.y2, s.color, lt);
  else if (s.type === 'polyline') {
    polylineSegments(s).forEach(seg => {
      if (seg.kind === 'line') w.line(layer, ox + seg.a[0], oy + seg.a[1], ox + seg.b[0], oy + seg.b[1], s.color, lt);
      else w.arc(layer, ox + seg.cx, oy + seg.cy, seg.r, seg.start, seg.end, s.color, lt);
    });
  } else if (s.type === 'rect') {
    const [x1, y1, x2, y2] = [ox + s.x, oy + s.y, ox + s.x + s.w, oy + s.y + s.h];
    w.line(layer, x1, y1, x2, y1, s.color, lt); w.line(layer, x2, y1, x2, y2, s.color, lt);
    w.line(layer, x2, y2, x1, y2, s.color, lt); w.line(layer, x1, y2, x1, y1, s.color, lt);
  } else if (s.type === 'circle') {
    w.circle(layer, ox + s.cx, oy + s.cy, s.r, s.color, lt);
  } else if (s.type === 'arc') {
    w.arc(layer, ox + s.cx, oy + s.cy, s.r, s.start, s.end, s.color, lt);
  } else {
    w.textEntity(layer, ox + s.x, oy + s.y, s.h, s.text, { center: s.align !== 'left', rotation: s.rotation, color: s.color });
  }
}

/** ATTRIB text body: position, height, value, tag, rotation and justification. */
function attribBody(w: DxfWriter, a: SldAttribute, ox: number, oy: number) {
  const x = ox + a.x, y = oy + a.y;
  w.pair(10, x); w.pair(20, y); w.pair(30, 0); w.pair(40, a.h); w.pair(1, dxfClean(a.value));
  w.pair(2, a.tag); w.pair(70, '0');
  if (a.rotation) w.pair(50, a.rotation);
  if (a.align !== 'left') { w.pair(72, '1'); w.pair(11, x); w.pair(21, y); w.pair(31, 0); }
}

/** Layers the SLD uses (sldSymbols.json). */
export function sldDxfLayers(cfg: SldSymbolsConfig = DEFAULT_SLD_SYMBOLS_CONFIG): DxfLayer[] {
  return [cfg.layers.symbols, cfg.layers.wires, cfg.layers.text];
}

/** BLOCKS section body: one BLOCK per equipment kind used (geometry on layer 0, follows the INSERT). */
export function writeSldBlocks(w: DxfWriter, d: SldDrawing, cfg: SldSymbolsConfig = DEFAULT_SLD_SYMBOLS_CONFIG) {
  Array.from(new Set(d.blocks.map(b => b.symbol))).forEach(s => {
    w.pair(0, 'BLOCK'); w.pair(8, '0'); w.pair(2, s.blockName); w.pair(70, '2');
    w.pair(10, 0); w.pair(20, 0); w.pair(30, 0); w.pair(3, s.blockName);
    s.shapes.forEach(sh => writeShape(w, sh, '0'));
    symbolAttributeDefs(s, cfg).forEach(a => {
      w.pair(0, 'ATTDEF'); w.pair(8, '0');
      w.pair(10, a.x); w.pair(20, a.y); w.pair(30, 0); w.pair(40, a.h);
      w.pair(1, ''); w.pair(3, a.tag); w.pair(2, a.tag); w.pair(70, '0');
      if (a.rotation) w.pair(50, a.rotation);
      if (a.align !== 'left') { w.pair(72, '1'); w.pair(11, a.x); w.pair(21, a.y); w.pair(31, 0); }
    });
    w.pair(0, 'ENDBLK'); w.pair(8, '0');
  });
}

/** ENTITIES section body: INSERTs + ATTRIBs, wires and tags, shifted by (ox, oy). */
export function writeSldEntities(w: DxfWriter, d: SldDrawing, cfg: SldSymbolsConfig = DEFAULT_SLD_SYMBOLS_CONFIG, ox = 0, oy = 0) {
  const L = cfg.layers;
  const TAG = cfg.wireTag;
  d.blocks.forEach(b => {
    w.pair(0, 'INSERT'); w.pair(8, L.symbols.name); w.pair(66, '1'); w.pair(2, b.symbol.blockName);
    w.pair(10, ox + b.x); w.pair(20, oy + b.y); w.pair(30, 0);
    b.attributes.forEach(a => { w.pair(0, 'ATTRIB'); w.pair(8, L.text.name); attribBody(w, a, ox, oy); });
    w.pair(0, 'SEQEND'); w.pair(8, L.symbols.name);
  });
  d.wires.forEach(pts => writeShape(w, { type: 'polyline', points: pts }, L.wires.name, ox, oy));
  d.tags.forEach(t => {
    w.circle(L.wires.name, ox + t.x, oy + t.y, TAG.radius);
    w.textEntity(L.text.name, ox + t.x, oy + t.y - TAG.textHeight / 2, TAG.textHeight, t.text, { center: true });
  });
}

export function sldDrawingToDxf(d: SldDrawing, cfg: SldSymbolsConfig = DEFAULT_SLD_SYMBOLS_CONFIG): string {
  const w = new DxfWriter();
  w.begin(d.bounds, sldDxfLayers(cfg), cfg.linetypes || {});
  w.pair(0, 'SECTION'); w.pair(2, 'BLOCKS');
  writeSldBlocks(w, d, cfg);
  w.pair(0, 'ENDSEC');
  w.pair(0, 'SECTION'); w.pair(2, 'ENTITIES');
  writeSldEntities(w, d, cfg);
  w.pair(0, 'ENDSEC');
  w.pair(0, 'EOF');
  return w.text();
}
