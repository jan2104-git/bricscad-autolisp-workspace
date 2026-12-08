import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  MousePointer2, Slash, Spline, Circle, Square, Type, Tag, Move, Copy, RotateCw, Maximize2, FlipHorizontal2,
  Layers, Scissors, ArrowRightToLine, CornerDownRight, Grid3x3, Eraser, Paintbrush, Undo2, Redo2, Save, RotateCcw,
  RefreshCw, Trash2, Plus, Expand, Magnet, Crosshair, Hash, Unlink,
} from 'lucide-react';
import { SldEquipmentKind, SldEquipmentNode } from '../types/sld';
import { SLD_KIND_LABELS } from '../utils/sldTopology';
import {
  SldShape, SldSymbol, SldSymbolsConfig, SldAttributeDef, symbolAttributeDefs, symbolExtents, symbolInput, symbolOutput,
  sldTemplateValues, fillSldTemplate,
} from '../utils/sldDrawing';
import { findSnap, SnapKind, SnapResult, SnapShape } from '../utils/markupSnap';
import * as G from '../utils/cad/geom';
import type { V } from '../utils/cad/geom';
import { COMMANDS, CadApi, CadGen, Inp, Req, parseInput, resolveCommand } from '../utils/cad/commands';
import { ShapeSvg, SymbolSvg, svgTextProps, aciCss } from './SldSymbolSvg';

interface SldBlockEditorProps {
  cfg: SldSymbolsConfig;          // last saved/loaded blocks
  defaultCfg: SldSymbolsConfig;   // bundled copy, for "Reset block"
  onSave: (next: SldSymbolsConfig) => Promise<boolean>;
  nodes: SldEquipmentNode[];      // E-03 equipment, for the live attribute preview
  evChargerName?: string;
}

type Doc = { symbols: Record<SldEquipmentKind, SldSymbol>; customBlocks: Record<string, SldSymbol> };
type Cur = { group: 'kind'; key: SldEquipmentKind } | { group: 'custom'; key: string };
type Drag =
  | { kind: 'pan'; sx: number; sy: number; cx: number; cy: number }
  | { kind: 'box'; a: V; b: V }
  | { kind: 'grip'; shape: number; grip: number; orig: SldShape; preview: SldShape }
  | { kind: 'attr'; idx: number; from: V; orig: SldAttributeDef }
  | { kind: 'terminal'; which: 'input' | 'output'; p: V };

const KINDS = Object.keys(SLD_KIND_LABELS) as SldEquipmentKind[];
const BLOCK_NAME_RE = /^[A-Z0-9_]+$/;
const SNAP_KINDS = new Set<SnapKind>(['endpoint', 'midpoint', 'node', 'intersection', 'perpendicular', 'nearest']);
const clone = <T,>(v: T): T => structuredClone(v);

const TOOLBAR: { group: string; items: [string, string, typeof Square, string][] }[] = [
  { group: 'Draw', items: [
    ['LINE', 'Line', Slash, 'LINE (L)'], ['PLINE', 'Polyline', Spline, 'PLINE (PL) — Arc/Line/Close/Undo'], ['CIRCLE', 'Circle', Circle, 'CIRCLE (C)'],
    ['ARC', 'Arc', CornerDownRight, 'ARC (A) — 3 points, or Center'], ['RECTANG', 'Rectangle', Square, 'RECTANG (REC)'], ['TEXT', 'Text', Type, 'TEXT (T)'],
    ['ATTDEF', 'Attribute', Tag, 'ATTDEF (ATT) — attribute filled from equipment data'],
  ] },
  { group: 'Modify', items: [
    ['MOVE', 'Move', Move, 'MOVE (M)'], ['COPY', 'Copy', Copy, 'COPY (CO)'], ['ROTATE', 'Rotate', RotateCw, 'ROTATE (RO)'], ['SCALE', 'Scale', Maximize2, 'SCALE (SC)'],
    ['MIRROR', 'Mirror', FlipHorizontal2, 'MIRROR (MI)'], ['OFFSET', 'Offset', Layers, 'OFFSET (O)'], ['TRIM', 'Trim', Scissors, 'TRIM (TR)'],
    ['EXTEND', 'Extend', ArrowRightToLine, 'EXTEND (EX)'], ['FILLET', 'Fillet', CornerDownRight, 'FILLET (F) — Radius option'], ['ARRAY', 'Array', Grid3x3, 'ARRAY (AR) — Rectangular/Polar'],
    ['EXPLODE', 'Explode', Unlink, 'EXPLODE (X)'], ['MATCHPROP', 'Match', Paintbrush, 'MATCHPROP (MA)'], ['ERASE', 'Erase', Eraser, 'ERASE (E / Del)'],
  ] },
];

export default function SldBlockEditor({ cfg, defaultCfg, onSave, nodes, evChargerName }: SldBlockEditorProps) {
  // ---- document (all blocks) + undo -----------------------------------------------------------
  const fromCfg = (c: SldSymbolsConfig): Doc => ({ symbols: clone(c.symbols), customBlocks: clone(c.customBlocks || {}) });
  const [doc, setDocState] = useState<Doc>(() => fromCfg(cfg));
  const docRef = useRef(doc);
  const [past, setPast] = useState<Doc[]>([]);
  const [future, setFuture] = useState<Doc[]>([]);
  const setDoc = (next: Doc, history = true) => {
    if (history) { setPast(p => [...p.slice(-99), docRef.current]); setFuture([]); }
    docRef.current = next;
    setDocState(next);
  };
  useEffect(() => { const d = fromCfg(cfg); docRef.current = d; setDocState(d); setPast([]); setFuture([]); }, [cfg]);

  const [cur, setCur] = useState<Cur>({ group: 'kind', key: 'transformer' });
  const curRef = useRef(cur); curRef.current = cur;
  const symOf = (d: Doc, c: Cur): SldSymbol => (c.group === 'kind' ? d.symbols[c.key] : d.customBlocks[c.key]) || d.symbols.transformer;
  const sym = symOf(doc, cur);
  const editSym = (fn: (s: SldSymbol) => SldSymbol, history = true) => {
    const d = docRef.current, c = curRef.current, s = fn(symOf(d, c));
    setDoc(c.group === 'kind' ? { ...d, symbols: { ...d.symbols, [c.key]: s } } : { ...d, customBlocks: { ...d.customBlocks, [c.key]: s } }, history);
  };
  const shapes = sym.shapes;

  // ---- selection / view / UI state ------------------------------------------------------------
  const [sel, setSelState] = useState<number[]>([]);
  const selRef = useRef(sel); selRef.current = sel;
  const setSel = (ix: number[]) => setSelState(Array.from(new Set(ix)).filter(i => i >= 0 && i < docShapes().length).sort((a, b) => a - b));
  const docShapes = () => symOf(docRef.current, curRef.current).shapes;
  const [attrSel, setAttrSel] = useState<number | null>(null);
  const [view, setView] = useState({ cx: 0, cy: 0, scale: 120 }); // scale = px per inch
  const [size, setSize] = useState({ w: 800, h: 520 });
  const [cursor, setCursor] = useState<V | null>(null);
  const [snap, setSnap] = useState<SnapResult | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [ortho, setOrtho] = useState(false);
  const [osnap, setOsnap] = useState(true);
  const [gridSnap, setGridSnap] = useState(true);
  const [spaceDown, setSpaceDown] = useState(false);
  const [previewNode, setPreviewNode] = useState('');
  const [cmdText, setCmdText] = useState('');
  const [history, setHistory] = useState<string[]>(['Block Editor ready — type a command (L, PL, C, A, REC, T, M, CO, RO, SC, MI, O, TR, EX, F, AR, E, X, MA, ATT, Z).']);
  const [req, setReq] = useState<Req | null>(null);
  const [cmdName, setCmdName] = useState<string | null>(null);
  const [newBlockName, setNewBlockName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const genRef = useRef<CadGen | null>(null);
  const lastCmdRef = useRef<string | null>(null);
  const lastPointRef = useRef<V | null>(null);
  const cadState = useRef({ offsetDist: 0.25, filletRadius: 0, textHeight: cfg.attributeText.height, circleRadius: 0.25 });
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef(false); // pointer over / focus inside the editor -> it owns the keyboard
  const log = (m: string) => setHistory(h => [...h.slice(-40), m]);

  useEffect(() => { setSel([]); setAttrSel(null); cancelCommand(); }, [cur.group, cur.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- view -----------------------------------------------------------------------------------
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const defs = symbolAttributeDefs(sym, cfg);
  const extentsBox = (): G.Box => {
    const e = symbolExtents(sym, cfg);
    const b = G.boxUnion([{ minX: e.minX, minY: e.minY, maxX: e.maxX, maxY: e.maxY }, ...docShapes().map(G.shapeBox)])!;
    return b;
  };
  const zoomTo = (b: G.Box, pad = 1.15) => {
    const w = Math.max(b.maxX - b.minX, 0.5), h = Math.max(b.maxY - b.minY, 0.5);
    setView({ cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, scale: Math.min(size.w / (w * pad), size.h / (h * pad)) });
  };
  const zoomExtents = () => zoomTo(extentsBox());
  useEffect(() => { zoomExtents(); }, [cur.group, cur.key, size.w > 0 && size.h > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const vb = { x: view.cx - size.w / 2 / view.scale, y: -(view.cy + size.h / 2 / view.scale), w: size.w / view.scale, h: size.h / view.scale };
  const px = 1 / view.scale; // inches per screen pixel

  // ---- snapping -------------------------------------------------------------------------------
  const geo = useMemo(() => {
    const segs: SnapShape[] = [];
    const nodes: V[] = [];
    shapes.forEach(s => {
      G.shapePrims(s).forEach(pr => { if (pr.k === 'seg' && s.type !== 'text') segs.push({ points: [pr.a, pr.b], closed: false }); });
      nodes.push(...G.shapeKeyPoints(s));
    });
    nodes.push(...G.allIntersections(shapes.filter(s => s.type !== 'text')), symbolInput(sym), symbolOutput(sym));
    return { segs, nodes };
  }, [shapes, sym]);

  const toCad = (e: { clientX: number; clientY: number }): V => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return [p.x, -p.y];
  };
  const baseOf = (r: Req | null): V | undefined => (r && (r.kind === 'point' || r.kind === 'value') ? r.base : undefined);
  /** Cursor -> object snap (wins) / ortho from the request's base / grid snap. */
  const snapPoint = (raw: V, shift: boolean, skip?: number): { p: V; hit: SnapResult | null } => {
    const base = baseOf(req) ?? (drag?.kind === 'grip' ? undefined : undefined);
    let hit: SnapResult | null = null;
    if (osnap) {
      const segs = skip === undefined ? geo.segs : geo.segs; // grip drags snap to everything (incl. own other points)
      hit = findSnap({ cursor: raw, shapes: segs, nodes: geo.nodes, base, enabled: SNAP_KINDS, aperture: cfg.editor.snapAperturePx * px, parallelToleranceDeg: 0 });
    }
    if (hit) return { p: G.rv(hit.point as V), hit };
    let p: V = raw;
    if (gridSnap) { const g = cfg.editor.gridSnap; p = [G.r4(Math.round(raw[0] / g) * g), G.r4(Math.round(raw[1] / g) * g)]; }
    if ((ortho !== shift) && base) p = Math.abs(p[0] - base[0]) >= Math.abs(p[1] - base[1]) ? [p[0], base[1]] : [base[0], p[1]];
    return { p, hit: null };
  };
  const hitTest = (p: V): number | null => {
    const tol = 6 * px;
    let best: number | null = null, bestD = tol;
    shapes.forEach((s, i) => { const d = G.distToShape(p, s); if (d <= bestD) { bestD = d; best = i; } });
    return best;
  };

  // ---- command engine -------------------------------------------------------------------------
  const api: CadApi = {
    get: () => docShapes(),
    set: next => { editSym(s => ({ ...s, shapes: next })); setSelState(sl => sl.filter(i => i < next.length)); },
    sel: () => selRef.current,
    setSel: ix => setSel(ix),
    log,
    addAttribute: a => editSym(s => ({ ...s, attributes: [...symbolAttributeDefs(s, cfg), a] })),
    zoomExtents,
    zoomWindow: (a, b) => zoomTo({ minX: Math.min(a[0], b[0]), minY: Math.min(a[1], b[1]), maxX: Math.max(a[0], b[0]), maxY: Math.max(a[1], b[1]) }, 1.02),
    state: cadState.current,
  };
  const endCommand = () => { genRef.current = null; setReq(null); setCmdName(null); };
  const advance = (res: IteratorResult<Req, void>) => { if (res.done) endCommand(); else setReq(res.value); };
  const startCommand = (name: string) => {
    if (genRef.current) genRef.current.return(undefined);
    log(`Command: ${name}`);
    lastCmdRef.current = name;
    setCmdName(name);
    const gen = COMMANDS[name](api);
    genRef.current = gen;
    advance(gen.next(undefined as unknown as Inp));
  };
  const feed = (inp: Inp) => {
    const gen = genRef.current;
    if (!gen) return;
    if (inp.t === 'point') lastPointRef.current = inp.p;
    if (inp.t === 'select' && req?.kind === 'select') log(`${inp.ix.length} object(s) selected`);
    advance(gen.next(inp));
  };
  function cancelCommand() { if (genRef.current) { genRef.current.return(undefined); log('*Cancel*'); } endCommand(); setDrag(null); }
  const undo = () => { if (!past.length) return; setFuture(f => [docRef.current, ...f]); const p = past[past.length - 1]; setPast(ps => ps.slice(0, -1)); docRef.current = p; setDocState(p); setSel([]); };
  const redo = () => { if (!future.length) return; setPast(p => [...p, docRef.current]); const n = future[0]; setFuture(f => f.slice(1)); docRef.current = n; setDocState(n); setSel([]); };

  const submitCommandLine = (text: string) => {
    setCmdText('');
    if (!genRef.current) {
      const word = text.trim().toUpperCase();
      if (!word) { if (lastCmdRef.current) startCommand(lastCmdRef.current); return; }
      if (word === 'U' || word === 'UNDO') { undo(); log('Undo'); return; }
      if (word === 'REDO') { redo(); log('Redo'); return; }
      const name = resolveCommand(word);
      if (name) startCommand(name); else log(`Unknown command "${word}".`);
      return;
    }
    if (req?.kind === 'select') { feed({ t: 'select', ix: selRef.current }); return; }
    if (req?.kind === 'pick' && !text.trim()) { feed({ t: 'enter' }); return; }
    if (req?.kind === 'option' && !text.trim()) { feed({ t: 'option', o: req.def }); return; }
    if (req?.kind === 'option') {
      const o = req.options.find(x => x.toUpperCase().startsWith(text.trim().toUpperCase()));
      if (o) feed({ t: 'option', o }); else log('Invalid option.');
      return;
    }
    if (req?.kind === 'value' && !text.trim() && req.def !== undefined) { feed({ t: 'value', v: req.def }); return; }
    if (req?.kind === 'text' && !text.trim() && req.def !== undefined) { feed({ t: 'text', s: req.def }); return; }
    const base = baseOf(req);
    const dir = base && cursor ? G.sub(cursor, base) : null;
    const inp = req ? parseInput(text, req, lastPointRef.current, dir && G.len(dir) > 1e-9 ? dir : null) : null;
    if (!inp) { log('Invalid point / value.'); return; }
    log(`  ${text}`);
    feed(inp);
  };

  // ---- keyboard (owned while the pointer is over the editor or focus is inside it) -------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inEditor = activeRef.current || rootRef.current?.contains(document.activeElement);
      if (!inEditor) return;
      const target = e.target as HTMLElement;
      const inField = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
      const isCmdInput = target === inputRef.current;
      if (inField && !isCmdInput) return; // properties fields keep their own keys
      const key = e.key;
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (key === 'Escape') { stop(); cancelCommand(); setSel([]); setAttrSel(null); setCmdText(''); return; }
      if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'z') { stop(); undo(); return; }
      if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'y') { stop(); redo(); return; }
      if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'a') { stop(); setSel(docShapes().map((_, i) => i)); return; }
      if (key === 'F3') { stop(); setOsnap(o => !o); return; }
      if (key === 'F8') { stop(); setOrtho(o => !o); return; }
      if (key === 'F9') { stop(); setGridSnap(o => !o); return; }
      if (key === 'Delete' && !isCmdInput) { stop(); if (selRef.current.length) { api.set(docShapes().filter((_, i) => !selRef.current.includes(i))); setSel([]); } else if (attrSel !== null) deleteAttr(attrSel); return; }
      // Space = Enter, except while typing text
      if (key === 'Enter' || (key === ' ' && req?.kind !== 'text' && !(isCmdInput && cmdText.includes(' ')))) {
        if (key === ' ' && !isCmdInput && !genRef.current && !cmdText) { setSpaceDown(true); return; } // space-drag pan when idle
        stop(); submitCommandLine(isCmdInput ? (inputRef.current?.value ?? '') : cmdText); return;
      }
      // Typing anywhere goes to the command line
      if (!isCmdInput && key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { stop(); inputRef.current?.focus(); setCmdText(t => t + key); }
    };
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === ' ') setSpaceDown(false); };
    window.addEventListener('keydown', onKey, true); // capture: runs before the app's own global shortcuts
    window.addEventListener('keyup', onKeyUp, true);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKeyUp, true); };
  });

  // ---- pointer --------------------------------------------------------------------------------
  const gripsOf = useMemo(() => sel.map(i => ({ i, grips: shapes[i] ? G.shapeGrips(shapes[i]) : [] })), [sel, shapes]);
  const nearPt = (a: V, b: V, pxTol = 7) => G.dist(a, b) <= pxTol * px;

  const onPointerDown = (e: React.PointerEvent) => {
    const raw = toCad(e);
    if (e.button === 1 || (e.button === 0 && spaceDown)) {
      e.preventDefault();
      svgRef.current?.setPointerCapture(e.pointerId);
      setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, cx: view.cx, cy: view.cy });
      return;
    }
    if (e.button !== 0) return;
    svgRef.current?.setPointerCapture(e.pointerId);
    const { p } = snapPoint(raw, e.shiftKey);
    if (!genRef.current) {
      // Terminals, attribute grips, shape grips (only when idle)
      for (const which of ['input', 'output'] as const) {
        const t = which === 'input' ? symbolInput(sym) : symbolOutput(sym);
        if (nearPt(raw, t)) { setDrag({ kind: 'terminal', which, p: t }); return; }
      }
      const ai = defs.findIndex(a => nearPt(raw, [a.x, a.y]));
      if (ai >= 0) { setAttrSel(ai); setDrag({ kind: 'attr', idx: ai, from: [defs[ai].x, defs[ai].y], orig: defs[ai] }); return; }
      for (const { i, grips } of gripsOf) {
        const gi = grips.findIndex(g => nearPt(raw, g.p));
        if (gi >= 0) { setDrag({ kind: 'grip', shape: i, grip: gi, orig: shapes[i], preview: shapes[i] }); return; }
      }
    }
    if (req && (req.kind === 'point' || req.kind === 'value')) {
      if (req.kind === 'value' && req.base && req.fromPoint) {
        feed({ t: 'value', v: G.r4(req.fromPoint === 'angle' ? G.angleOf(req.base, p) : G.dist(req.base, p)) });
      } else feed({ t: 'point', p });
      return;
    }
    if (req?.kind === 'pick') {
      const h = hitTest(raw);
      if (h !== null) { log('  1 object picked'); feed({ t: 'pick', i: h, p: raw }); }
      return;
    }
    // Idle or SELECT request: pick adds (Shift removes), empty space starts a window/crossing box.
    const h = hitTest(raw);
    if (h !== null) {
      setAttrSel(null);
      setSel(e.shiftKey ? selRef.current.filter(i => i !== h) : [...selRef.current, h]);
      return;
    }
    setDrag({ kind: 'box', a: raw, b: raw });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const raw = toCad(e);
    if (drag?.kind === 'pan') {
      setView(v => ({ ...v, cx: drag.cx - (e.clientX - drag.sx) / v.scale, cy: drag.cy + (e.clientY - drag.sy) / v.scale }));
      return;
    }
    const { p, hit } = snapPoint(raw, e.shiftKey, drag?.kind === 'grip' ? drag.shape : undefined);
    setCursor(p);
    setSnap(genRef.current || drag?.kind === 'grip' || drag?.kind === 'attr' || drag?.kind === 'terminal' ? hit : null);
    if (!drag) { setHover(req?.kind === 'pick' || !genRef.current || req?.kind === 'select' ? hitTest(raw) : null); return; }
    if (drag.kind === 'box') setDrag({ ...drag, b: raw });
    else if (drag.kind === 'grip') {
      const g = G.shapeGrips(drag.orig)[drag.grip];
      setDrag({ ...drag, preview: g.apply(drag.orig, p) });
    } else if (drag.kind === 'attr') setDrag({ ...drag, from: p });
    else if (drag.kind === 'terminal') setDrag({ ...drag, p });
  };

  const onPointerUp = () => {
    if (!drag) return;
    if (drag.kind === 'box') {
      const moved = Math.abs(drag.a[0] - drag.b[0]) > 3 * px || Math.abs(drag.a[1] - drag.b[1]) > 3 * px;
      if (moved) {
        const box = { minX: Math.min(drag.a[0], drag.b[0]), maxX: Math.max(drag.a[0], drag.b[0]), minY: Math.min(drag.a[1], drag.b[1]), maxY: Math.max(drag.a[1], drag.b[1]) };
        const crossing = drag.b[0] < drag.a[0]; // right-to-left = crossing
        const hits = shapes.map((s, i) => (G.shapeInBox(s, box, crossing) ? i : -1)).filter(i => i >= 0);
        setSel([...selRef.current, ...hits]);
      } else if (!genRef.current) { setSel([]); setAttrSel(null); }
    } else if (drag.kind === 'grip') {
      const next = docShapes().slice(); next[drag.shape] = drag.preview; api.set(next);
    } else if (drag.kind === 'attr') {
      const { idx, from } = drag;
      editSym(s => ({ ...s, attributes: symbolAttributeDefs(s, cfg).map((a, i) => (i === idx ? { ...a, x: G.r4(from[0]), y: G.r4(from[1]) } : a)) }));
    } else if (drag.kind === 'terminal') {
      editSym(s => ({ ...s, [drag.which]: G.rv(drag.p) }));
    }
    setDrag(null);
  };

  const onWheel = (e: React.WheelEvent) => {
    const at = toCad(e);
    const k = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    setView(v => {
      const scale = Math.min(Math.max(v.scale * k, 5), 5000);
      // keep the point under the cursor fixed
      return { scale, cx: at[0] - (at[0] - v.cx) * (v.scale / scale), cy: at[1] - (at[1] - v.cy) * (v.scale / scale) };
    });
  };
  useEffect(() => { // stop the page scrolling while zooming
    const el = svgRef.current;
    if (!el) return;
    const stopScroll = (e: WheelEvent) => e.preventDefault();
    el.addEventListener('wheel', stopScroll, { passive: false });
    return () => el.removeEventListener('wheel', stopScroll);
  }, []);

  // ---- attributes / blocks / properties -------------------------------------------------------
  const setAttr = (idx: number, patch: Partial<SldAttributeDef>) =>
    editSym(s => ({ ...s, attributes: symbolAttributeDefs(s, cfg).map((a, i) => (i === idx ? { ...a, ...patch } : a)) }));
  function deleteAttr(idx: number) { editSym(s => ({ ...s, attributes: symbolAttributeDefs(s, cfg).filter((_, i) => i !== idx) })); setAttrSel(null); }
  const previewValues = useMemo(() => {
    const n = nodes.find(x => x.id === previewNode);
    return n ? sldTemplateValues(n, nodes, { evChargerName }) : null;
  }, [previewNode, nodes, evChargerName]);

  const setShapeProps = (patch: Record<string, unknown>) => {
    const ix = new Set(sel);
    api.set(docShapes().map((s, i) => {
      if (!ix.has(i)) return s;
      const next = { ...s } as Record<string, unknown>;
      Object.entries(patch).forEach(([k, v]) => {
        if (k === 'linetype' && s.type === 'text') return;
        if (k === 'fill' && !(s.type === 'circle' || (s.type === 'polyline' && s.closed))) return;
        if (v === undefined || v === '') delete next[k]; else next[k] = v;
      });
      return next as SldShape;
    }));
  };

  const allNames = () => [...KINDS.map(k => doc.symbols[k].blockName), ...Object.values(doc.customBlocks).map((b: SldSymbol) => b.blockName)];
  const nameError = !BLOCK_NAME_RE.test(sym.blockName) ? 'Use A-Z, 0-9 and _ only'
    : allNames().filter(n => n === sym.blockName).length > 1 ? 'Another block already uses this name' : null;
  const anyNameError = allNames().some((n, i, arr) => !BLOCK_NAME_RE.test(n) || arr.indexOf(n) !== i);
  const dirty = useMemo(() => JSON.stringify(doc) !== JSON.stringify(fromCfg(cfg)), [doc, cfg]); // eslint-disable-line react-hooks/exhaustive-deps

  const addCustomBlock = (from?: SldSymbol) => {
    const base = (newBlockName.trim() || (from ? `${from.blockName}_COPY` : 'SLD_BLOCK')).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    let name = base, n = 2;
    while (allNames().includes(name)) name = `${base}_${n++}`;
    const blk: SldSymbol = from ? { ...clone(from), blockName: name } : { blockName: name, width: 1, height: 1, shapes: [], attributes: [] };
    const d = docRef.current;
    setDoc({ ...d, customBlocks: { ...d.customBlocks, [name]: blk } });
    setCur({ group: 'custom', key: name });
    setNewBlockName('');
  };
  const deleteCustomBlock = (key: string) => {
    const d = docRef.current; const cb = { ...d.customBlocks }; delete cb[key];
    setDoc({ ...d, customBlocks: cb });
    setCur({ group: 'kind', key: 'transformer' });
  };
  const useForKind = (kind: SldEquipmentKind) => {
    const d = docRef.current;
    setDoc({ ...d, symbols: { ...d.symbols, [kind]: clone(sym) } });
    log(`${sym.blockName} is now used for ${SLD_KIND_LABELS[kind]}.`);
  };

  const save = async () => {
    setSaving(true); setSaveError(null);
    const ok = await onSave({ ...cfg, symbols: doc.symbols, customBlocks: doc.customBlocks });
    setSaving(false);
    if (!ok) setSaveError("Couldn't save — check the server is running.");
  };

  // ---- render helpers -------------------------------------------------------------------------
  const preview: SldShape[] = useMemo(() => {
    if (!req || !cursor) return [];
    return 'preview' in req && req.preview ? req.preview(cursor) : [];
  }, [req, cursor]);
  const grid = useMemo(() => {
    let g = cfg.editor.gridSize;
    while (g * view.scale < 8) g *= 10;
    const lines: React.ReactNode[] = [];
    for (let x = Math.ceil(vb.x / g) * g; x <= vb.x + vb.w; x += g) lines.push(<line key={`x${x.toFixed(4)}`} x1={x} y1={vb.y} x2={x} y2={vb.y + vb.h} />);
    for (let y = Math.ceil(vb.y / g) * g; y <= vb.y + vb.h; y += g) lines.push(<line key={`y${y.toFixed(4)}`} x1={vb.x} y1={y} x2={vb.x + vb.w} y2={y} />);
    return lines;
  }, [cfg.editor.gridSize, view.scale, vb.x, vb.y, vb.w, vb.h]);
  const shownShapes = drag?.kind === 'grip' ? shapes.map((s, i) => (i === drag.shape ? drag.preview : s)) : shapes;
  const shownDefs = drag?.kind === 'attr' ? defs.map((a, i) => (i === drag.idx ? { ...a, x: drag.from[0], y: drag.from[1] } : a)) : defs;
  const inPt = drag?.kind === 'terminal' && drag.which === 'input' ? drag.p : symbolInput(sym);
  const outPt = drag?.kind === 'terminal' && drag.which === 'output' ? drag.p : symbolOutput(sym);
  const promptText = (() => {
    if (!req) return 'Command';
    const opts = 'options' in req && req.options?.length ? ` [${req.options.join('/')}]` : '';
    const def = req.kind === 'value' && req.def !== undefined ? ` <${req.def}>` : req.kind === 'option' ? ` <${req.def}>` : req.kind === 'text' && req.def ? ` <${req.def}>` : '';
    const tail = req.kind === 'select' ? ' (Enter when done)' : '';
    return `${req.prompt}${opts}${def}${tail}`;
  })();
  const btn = (active: boolean) => `flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold border transition-all disabled:opacity-40 ${
    active ? 'bg-accent border-accent-bright text-white' : 'bg-surface-2 border-border text-ink hover:border-accent'}`;
  const field = 'w-full bg-surface-2 border border-border focus:border-accent px-1.5 py-1 rounded text-ink text-[11px] font-mono focus:outline-none';
  const one = sel.length === 1 ? shapes[sel[0]] : null;
  const commonVal = (k: string) => { const vals = new Set(sel.map(i => (shapes[i] as Record<string, unknown>)?.[k])); return vals.size === 1 ? [...vals][0] : ''; };
  const colorKeys = Object.keys(cfg.aciRgb);
  const ltKeys = Object.keys(cfg.linetypes || {});
  const blockList = (label: string, list: { cur: Cur; s: SldSymbol; title: string }[]) => (
    <div className="flex flex-col gap-1">
      <span className="text-[9px] font-bold uppercase tracking-wider text-ink-muted mt-1">{label}</span>
      {list.map(({ cur: c, s, title }) => {
        const on = c.group === cur.group && c.key === cur.key;
        return (
          <button key={`${c.group}:${c.key}`} type="button" onClick={() => setCur(c)}
            className={`flex items-center gap-2 p-1 rounded-lg border text-left transition-all ${on ? 'border-accent bg-accent/10' : 'border-border hover:border-accent'}`}>
            <svg viewBox="-1.2 -0.9 2.4 1.8" className="w-10 h-8 shrink-0 bg-white rounded" stroke="#1d4ed8" strokeWidth={0.04} color="#111827"><SymbolSvg symbol={s} /></svg>
            <span className="flex flex-col min-w-0">
              <span className="text-[10px] font-bold text-ink truncate">{title}</span>
              <span className="text-[9px] text-ink-muted truncate">{s.blockName}</span>
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div ref={rootRef} className="grid gap-3 lg:grid-cols-[170px_1fr_260px] font-mono"
      onPointerEnter={() => { activeRef.current = true; }} onPointerLeave={() => { activeRef.current = false; }}>
      {/* Blocks */}
      <div className="flex flex-col gap-1 max-h-[78vh] overflow-y-auto pr-1">
        {blockList('Equipment', KINDS.map(k => ({ cur: { group: 'kind', key: k } as Cur, s: doc.symbols[k], title: SLD_KIND_LABELS[k] })))}
        {blockList('Custom blocks', Object.keys(doc.customBlocks).map(k => ({ cur: { group: 'custom', key: k } as Cur, s: doc.customBlocks[k], title: k })))}
        <div className="flex gap-1 mt-1">
          <input value={newBlockName} onChange={e => setNewBlockName(e.target.value.toUpperCase())} placeholder="NEW_BLOCK" className={field} />
          <button type="button" onClick={() => addCustomBlock()} title="New empty block" className={btn(false)}><Plus className="w-3 h-3" /></button>
        </div>
        <button type="button" onClick={() => addCustomBlock(sym)} title="Copy the current block into a new custom block" className={btn(false)}><Copy className="w-3 h-3" />Duplicate current</button>
      </div>

      {/* Toolbar + canvas + command line */}
      <div className="flex flex-col gap-1.5 min-w-0">
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => { cancelCommand(); }} title="Select (Esc)" className={btn(!cmdName)}><MousePointer2 className="w-3 h-3" /></button>
          {TOOLBAR.map(g => (
            <React.Fragment key={g.group}>
              <span className="w-px h-5 bg-border mx-0.5" />
              {g.items.map(([name, label, Icon, tip]) => (
                <button key={name} type="button" onClick={() => startCommand(name)} title={tip} className={btn(cmdName === name)}><Icon className="w-3 h-3" />{label}</button>
              ))}
            </React.Fragment>
          ))}
          <span className="w-px h-5 bg-border mx-0.5" />
          <button type="button" onClick={zoomExtents} title="Zoom extents (Z, E)" className={btn(false)}><Expand className="w-3 h-3" /></button>
          <button type="button" onClick={() => setOsnap(o => !o)} title="Object snap (F3)" className={btn(osnap)}><Magnet className="w-3 h-3" />Snap</button>
          <button type="button" onClick={() => setOrtho(o => !o)} title="Ortho (F8; hold Shift to flip)" className={btn(ortho)}><Crosshair className="w-3 h-3" />Ortho</button>
          <button type="button" onClick={() => setGridSnap(o => !o)} title={`Grid snap ${cfg.editor.gridSnap}" (F9)`} className={btn(gridSnap)}><Hash className="w-3 h-3" />Grid</button>
          <button type="button" onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)" className={btn(false)}><Undo2 className="w-3 h-3" /></button>
          <button type="button" onClick={redo} disabled={!future.length} title="Redo (Ctrl+Y)" className={btn(false)}><Redo2 className="w-3 h-3" /></button>
        </div>

        <div ref={wrapRef} className="relative border border-border rounded-xl bg-white overflow-hidden h-[60vh] min-h-[360px]">
          <svg
            ref={svgRef}
            width={size.w} height={size.h}
            viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
            className={`block select-none ${drag?.kind === 'pan' || spaceDown ? 'cursor-grabbing' : 'cursor-crosshair'}`}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
            onPointerLeave={() => { setCursor(null); setSnap(null); setHover(null); }}
            onWheel={onWheel}
            onContextMenu={e => { e.preventDefault(); submitCommandLine(''); }}
            onAuxClick={e => e.preventDefault()}
          >
            <style>{'.nss, .nss * { vector-effect: non-scaling-stroke; }'}</style>
            <g className="nss" stroke="#eef2f7" strokeWidth={1}>{grid}</g>
            <g className="nss" stroke="#d6dde6" strokeWidth={1}>
              <line x1={vb.x} y1={0} x2={vb.x + vb.w} y2={0} /><line x1={0} y1={vb.y} x2={0} y2={vb.y + vb.h} />
            </g>
            <rect className="nss" x={-sym.width / 2} y={-sym.height / 2} width={sym.width} height={sym.height} fill="none" stroke="#94a3b8" strokeDasharray="4 3" />

            {/* Shapes */}
            {shownShapes.map((s, i) => {
              const selected = sel.includes(i);
              return (
                <g key={i} className="nss" color={aciCss(('color' in s ? s.color : undefined)) || '#111827'}
                  stroke="currentColor" strokeWidth={selected ? 2 : hover === i ? 2.2 : 1.3} strokeDasharray={selected ? '6 3' : undefined}
                  opacity={selected ? 0.85 : 1}>
                  <ShapeSvg s={s} />
                </g>
              );
            })}

            {/* Attributes: tag (or live value) + insertion grip */}
            {shownDefs.map((a, i) => {
              const text = previewValues ? fillSldTemplate(a.template, previewValues, cfg.placeholder) : a.tag;
              return (
                <g key={`a${i}`} pointerEvents="none">
                  <text {...svgTextProps(a.x, a.y, a.h, a.align, a.rotation)} fill={previewValues ? '#111827' : attrSel === i ? '#ea580c' : '#94a3b8'}>{text}</text>
                  <rect className="nss" x={a.x - 3 * px} y={-a.y - 3 * px} width={6 * px} height={6 * px} fill={attrSel === i ? '#ea580c' : '#fdba74'} stroke="#ea580c" strokeWidth={1} />
                </g>
              );
            })}

            {/* Terminals */}
            {[['IN', inPt], ['OUT', outPt]].map(([label, p]) => (
              <g key={label as string} pointerEvents="none">
                <circle cx={(p as V)[0]} cy={-(p as V)[1]} r={5 * px} fill="#16a34a" />
                <text x={(p as V)[0]} y={-(p as V)[1] - 8 * px} fontSize={10 * px} textAnchor="middle" fill="#16a34a">{label as string}</text>
              </g>
            ))}

            {/* Grips of selected shapes */}
            {!genRef.current && gripsOf.map(({ i, grips }) => grips.map((g, gi) => (
              <rect key={`g${i}-${gi}`} className="nss" x={g.p[0] - 4 * px} y={-g.p[1] - 4 * px} width={8 * px} height={8 * px}
                fill={drag?.kind === 'grip' && drag.shape === i && drag.grip === gi ? '#dc2626' : '#2563eb'} stroke="white" strokeWidth={1} pointerEvents="none" />
            )))}

            {/* Command preview */}
            {preview.length > 0 && <g className="nss" stroke="#2563eb" strokeWidth={1.5} strokeDasharray="5 3" color="#2563eb" pointerEvents="none">{preview.map((s, i) => <ShapeSvg key={i} s={s} />)}</g>}
            {req && baseOf(req) && cursor && <line className="nss" x1={baseOf(req)![0]} y1={-baseOf(req)![1]} x2={cursor[0]} y2={-cursor[1]} stroke="#94a3b8" strokeDasharray="2 3" pointerEvents="none" />}

            {/* Window (blue, left-to-right) / crossing (green dashed, right-to-left) box */}
            {drag?.kind === 'box' && (() => {
              const crossing = drag.b[0] < drag.a[0];
              const x = Math.min(drag.a[0], drag.b[0]), y = -Math.max(drag.a[1], drag.b[1]);
              return <rect className="nss" x={x} y={y} width={Math.abs(drag.a[0] - drag.b[0])} height={Math.abs(drag.a[1] - drag.b[1])}
                fill={crossing ? 'rgba(22,163,74,0.08)' : 'rgba(37,99,235,0.08)'} stroke={crossing ? '#16a34a' : '#2563eb'} strokeDasharray={crossing ? '5 3' : undefined} strokeWidth={1} />;
            })()}

            {/* Snap marker + cursor */}
            {snap && <rect className="nss" x={snap.point[0] - 6 * px} y={-snap.point[1] - 6 * px} width={12 * px} height={12 * px} fill="none" stroke="#16a34a" strokeWidth={2} pointerEvents="none"><title>{snap.kind}</title></rect>}
            {cursor && <g className="nss" stroke="#64748b" strokeWidth={1} pointerEvents="none">
              <line x1={cursor[0] - 12 * px} y1={-cursor[1]} x2={cursor[0] + 12 * px} y2={-cursor[1]} />
              <line x1={cursor[0]} y1={-cursor[1] - 12 * px} x2={cursor[0]} y2={-cursor[1] + 12 * px} />
            </g>}
          </svg>
          <div className="absolute bottom-1 right-2 text-[10px] text-slate-500 pointer-events-none">
            {cursor ? `${cursor[0].toFixed(3)}, ${cursor[1].toFixed(3)}` : ''}{snap ? ` · ${snap.kind}` : ''}
          </div>
        </div>

        {/* Command line */}
        <div className="border border-border rounded-lg bg-surface-2/60 px-2 py-1">
          <div className="text-[10px] text-ink-muted max-h-16 overflow-y-auto leading-snug">
            {history.slice(-4).map((h, i) => <div key={i}>{h}</div>)}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-ink whitespace-nowrap">{promptText}:</span>
            <input
              ref={inputRef}
              value={cmdText}
              onChange={e => setCmdText(e.target.value)}
              onFocus={() => { activeRef.current = true; }}
              className="flex-1 bg-transparent border-b border-border focus:border-accent text-ink text-[12px] font-mono focus:outline-none py-0.5"
            />
            {req && 'options' in req && req.options?.map(o => (
              <button key={o} type="button" onClick={() => feed({ t: 'option', o })} className={btn(false)}>{o}</button>
            ))}
          </div>
        </div>
      </div>

      {/* Properties */}
      <div className="flex flex-col gap-2 max-h-[78vh] overflow-y-auto pr-1">
        <div className="flex flex-wrap gap-1">
          <button type="button" onClick={save} disabled={!dirty || saving || anyNameError} title="Save every block (Diagram, DXF and BricsCAD use them)" className={btn(dirty)}>
            <Save className="w-3 h-3" />{saving ? 'Saving…' : 'Save'}{dirty && !saving && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
          </button>
          <button type="button" onClick={() => setDoc(fromCfg(cfg))} disabled={!dirty} title="Discard unsaved changes" className={btn(false)}><RotateCcw className="w-3 h-3" />Revert</button>
          {cur.group === 'kind' && (
            <button type="button" onClick={() => editSym(() => clone(defaultCfg.symbols[cur.key]))} title="Put this block back to the built-in version" className={btn(false)}><RefreshCw className="w-3 h-3" />Reset</button>
          )}
        </div>
        {saveError && <p className="text-[10px] text-danger">{saveError}</p>}

        {/* Block */}
        <section className="border border-border rounded-lg p-2 flex flex-col gap-1.5 bg-surface-2/40">
          <span className="text-[9px] font-bold uppercase tracking-wider text-ink-muted">{cur.group === 'kind' ? SLD_KIND_LABELS[cur.key] : 'Custom'} block</span>
          <label className="text-[10px] text-ink-muted">Block name
            <input value={sym.blockName} onChange={e => editSym(s => ({ ...s, blockName: e.target.value.toUpperCase() }), false)} className={field} />
          </label>
          {nameError && <span className="text-[10px] text-danger">{nameError}</span>}
          <div className="grid grid-cols-2 gap-1.5">
            {(['width', 'height'] as const).map(f => (
              <label key={f} className="text-[10px] text-ink-muted">{f === 'width' ? 'Width' : 'Height'} (in)
                <input type="number" step={0.05} min={0.05} value={sym[f]} onChange={e => { const v = Number(e.target.value); if (v > 0) editSym(s => ({ ...s, [f]: v })); }} className={field} />
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[10px] text-ink-muted">
            <span title="Drag the green IN/OUT points on the canvas">IN {inPt[0].toFixed(3)}, {inPt[1].toFixed(3)}</span>
            <span>OUT {outPt[0].toFixed(3)}, {outPt[1].toFixed(3)}</span>
          </div>
          {(sym.input || sym.output) && (
            <button type="button" onClick={() => editSym(s => { const n = { ...s }; delete n.input; delete n.output; return n; })} className={btn(false)}>Terminals back to ±width/2</button>
          )}
          {cur.group === 'custom' && (
            <div className="flex flex-wrap gap-1 items-center">
              <select value="" onChange={e => { if (e.target.value) useForKind(e.target.value as SldEquipmentKind); }} className={field}>
                <option value="">Use this block for…</option>
                {KINDS.map(k => <option key={k} value={k}>{SLD_KIND_LABELS[k]}</option>)}
              </select>
              <button type="button" onClick={() => deleteCustomBlock(cur.key)} title="Delete this custom block" className={btn(false) + ' hover:border-danger hover:text-danger'}><Trash2 className="w-3 h-3" />Delete</button>
            </div>
          )}
        </section>

        {/* Selection properties */}
        <section className="border border-border rounded-lg p-2 flex flex-col gap-1.5 bg-surface-2/40">
          <span className="text-[9px] font-bold uppercase tracking-wider text-ink-muted">{sel.length ? `${sel.length} selected${one ? ` · ${one.type}` : ''}` : `${shapes.length} shapes`}</span>
          {sel.length > 0 && (
            <>
              <label className="text-[10px] text-ink-muted">Color
                <select value={String(commonVal('color') ?? '')} onChange={e => setShapeProps({ color: e.target.value === '' ? undefined : Number(e.target.value) })} className={field}>
                  <option value="">ByBlock</option>
                  {colorKeys.map(k => <option key={k} value={k}>{k}</option>)}
                </select>
              </label>
              <label className="text-[10px] text-ink-muted">Linetype
                <select value={String(commonVal('linetype') ?? '')} onChange={e => setShapeProps({ linetype: e.target.value || undefined })} className={field}>
                  <option value="">Continuous</option>
                  {ltKeys.map(k => <option key={k} value={k}>{k}</option>)}
                </select>
              </label>
              <label className="text-[10px] text-ink-muted" title="Circles and closed polylines">Fill
                <select value={String(commonVal('fill') ?? '')} onChange={e => setShapeProps({ fill: e.target.value === '' ? undefined : Number(e.target.value) })} className={field}>
                  <option value="">None</option>
                  {colorKeys.map(k => <option key={k} value={k}>{k}</option>)}
                </select>
              </label>
              {one?.type === 'polyline' && (
                <label className="text-[10px] text-ink-muted flex items-center gap-1.5">
                  <input type="checkbox" checked={!!one.closed} onChange={e => setShapeProps({ closed: e.target.checked || undefined })} />Closed
                </label>
              )}
              {one?.type === 'text' && (
                <label className="text-[10px] text-ink-muted">Text
                  <input value={one.text} onChange={e => setShapeProps({ text: e.target.value.toUpperCase() })} className={field} />
                </label>
              )}
              {one && (
                <div className="grid grid-cols-2 gap-1.5">
                  {Object.entries(one).filter(([k, v]) => typeof v === 'number' && k !== 'color' && k !== 'fill').map(([k, v]) => (
                    <label key={k} className="text-[10px] text-ink-muted">{k}
                      <input type="number" step={k === 'start' || k === 'end' || k === 'rotation' ? 1 : 0.01} value={v as number}
                        onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n)) setShapeProps({ [k]: n }); }} className={field} />
                    </label>
                  ))}
                </div>
              )}
            </>
          )}
        </section>

        {/* Attributes */}
        <section className="border border-border rounded-lg p-2 flex flex-col gap-1.5 bg-surface-2/40">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-bold uppercase tracking-wider text-ink-muted">Attributes</span>
            <button type="button" onClick={() => startCommand('ATTDEF')} title="Add attribute (ATT)" className={btn(false)}><Plus className="w-3 h-3" /></button>
          </div>
          <label className="text-[10px] text-ink-muted" title="Show the attributes filled with this equipment's real values">Preview with
            <select value={previewNode} onChange={e => setPreviewNode(e.target.value)} className={field}>
              <option value="">Tags</option>
              {nodes.map(n => <option key={n.id} value={n.id}>{n.name || SLD_KIND_LABELS[n.kind]} ({SLD_KIND_LABELS[n.kind]})</option>)}
            </select>
          </label>
          {defs.map((a, i) => (
            <div key={i} onClick={() => setAttrSel(i)} className={`border rounded p-1.5 flex flex-col gap-1 cursor-pointer ${attrSel === i ? 'border-orange-500' : 'border-border'}`}>
              <div className="flex gap-1">
                <input value={a.tag} onChange={e => setAttr(i, { tag: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })} className={field} title="Tag" />
                <button type="button" onClick={e => { e.stopPropagation(); deleteAttr(i); }} title="Delete attribute" className="text-ink-muted hover:text-danger px-1"><Trash2 className="w-3 h-3" /></button>
              </div>
              <input value={a.template} onChange={e => setAttr(i, { template: e.target.value })} className={field}
                title="Value template — {status} {name} {label} {rating1} {rating2} {panelRatingAmps} {breakerRatingAmps} {voltage} {phaseWire} {chargerCount} {evChargerName} {tag}" />
              <div className="grid grid-cols-4 gap-1">
                <input type="number" step={0.01} value={a.h} onChange={e => setAttr(i, { h: Number(e.target.value) || a.h })} className={field} title="Height" />
                <select value={a.align || 'center'} onChange={e => setAttr(i, { align: e.target.value as 'center' | 'left' })} className={field} title="Justify">
                  <option value="center">C</option><option value="left">L</option>
                </select>
                <input type="number" step={15} value={a.rotation || 0} onChange={e => setAttr(i, { rotation: Number(e.target.value) || undefined })} className={field} title="Rotation" />
                <span className="text-[9px] text-ink-muted self-center" title="Drag the orange grip on the canvas">{a.x.toFixed(2)},{a.y.toFixed(2)}</span>
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
