// SLD Block Editor commands, AutoCAD style. Each command is a generator: it yields a request
// (a point, a value, an option, some text, a selection or one picked object — each with a prompt
// and an optional live preview) and receives what the user clicked or typed. The editor
// (SldBlockEditor.tsx) runs them; the geometry is in geom.ts.

import { SldShape, SldAttributeDef } from '../sldDrawing';
import * as G from './geom';
import type { V } from './geom';

export type Req =
  | { kind: 'point'; prompt: string; base?: V; options?: string[]; optional?: boolean; preview?: (p: V) => SldShape[] }
  | { kind: 'value'; prompt: string; base?: V; def?: number; options?: string[]; fromPoint?: 'distance' | 'angle'; preview?: (p: V) => SldShape[] }
  | { kind: 'option'; prompt: string; options: string[]; def: string }
  | { kind: 'text'; prompt: string; def?: string }
  | { kind: 'select'; prompt: string }
  | { kind: 'pick'; prompt: string; options?: string[]; preview?: (p: V) => SldShape[] };

export type Inp =
  | { t: 'point'; p: V }
  | { t: 'value'; v: number }
  | { t: 'option'; o: string }
  | { t: 'text'; s: string }
  | { t: 'enter' }
  | { t: 'select'; ix: number[] }
  | { t: 'pick'; i: number; p: V };

export interface CadApi {
  get(): SldShape[];
  set(next: SldShape[]): void;            // commits (one undo step)
  sel(): number[];
  setSel(ix: number[]): void;
  log(msg: string): void;
  addAttribute(a: SldAttributeDef): void;
  zoomExtents(): void;
  zoomWindow(a: V, b: V): void;
  state: { offsetDist: number; filletRadius: number; textHeight: number; circleRadius: number };
}

export type CadGen = Generator<Req, void, Inp>;
type Cmd = (api: CadApi) => CadGen;

const ln = (a: V, b: V): SldShape => ({ type: 'line', x1: G.r4(a[0]), y1: G.r4(a[1]), x2: G.r4(b[0]), y2: G.r4(b[1]) });

function* getSelection(api: CadApi, prompt = 'Select objects'): Generator<Req, number[], Inp> {
  if (api.sel().length) return api.sel();
  const r = yield { kind: 'select', prompt };
  return r.t === 'select' ? r.ix : [];
}

/** Replace shapes at `ix` with `make(shape)` (undefined = keep) and/or append `extra`. */
function apply(api: CadApi, ix: number[], make: (s: SldShape) => SldShape, extra: SldShape[] = []) {
  const set = new Set(ix);
  api.set([...api.get().map((s, i) => (set.has(i) ? make(s) : s)), ...extra]);
}

const LINE: Cmd = function* (api) {
  const r0 = yield { kind: 'point', prompt: 'Specify first point' };
  if (r0.t !== 'point') return;
  const pts: V[] = [r0.p];
  for (;;) {
    const last = pts[pts.length - 1];
    const options = pts.length > 2 ? ['Close', 'Undo'] : ['Undo'];
    const r = yield { kind: 'point', prompt: 'Specify next point', base: last, options, optional: true, preview: q => [ln(last, q)] };
    if (r.t === 'point') { api.set([...api.get(), ln(last, r.p)]); pts.push(r.p); }
    else if (r.t === 'option' && r.o === 'Undo' && pts.length > 1) { api.set(api.get().slice(0, -1)); pts.pop(); }
    else if (r.t === 'option' && r.o === 'Close') { api.set([...api.get(), ln(last, pts[0])]); return; }
    else return;
  }
};

const PLINE: Cmd = function* (api) {
  const r0 = yield { kind: 'point', prompt: 'Specify start point' };
  if (r0.t !== 'point') return;
  const pts: V[] = [G.rv(r0.p)], bulges: number[] = [];
  let arc = false;
  const shape = (closed = false): SldShape => ({ type: 'polyline', points: pts.slice(), ...(bulges.some(b => b) ? { bulges: [...bulges, 0] } : {}), ...(closed ? { closed: true } : {}) });
  const segBulge = (to: V) => (arc ? G.tangentBulge(pts[pts.length - 1], to, G.polylineEndTangent(pts, bulges)) : 0);
  for (;;) {
    const last = pts[pts.length - 1];
    const options = [arc ? 'Line' : 'Arc', ...(pts.length > 2 ? ['Close'] : []), 'Undo'];
    const r = yield {
      kind: 'point', prompt: arc ? 'Specify end point of arc' : 'Specify next point', base: last, options, optional: true,
      preview: q => [{ type: 'polyline', points: [...pts, q], bulges: [...bulges, segBulge(q), 0] }],
    };
    if (r.t === 'point') { bulges.push(segBulge(r.p)); pts.push(G.rv(r.p)); }
    else if (r.t === 'option' && r.o === 'Arc') arc = true;
    else if (r.t === 'option' && r.o === 'Line') arc = false;
    else if (r.t === 'option' && r.o === 'Undo') { if (pts.length > 1) { pts.pop(); bulges.pop(); } }
    else if (r.t === 'option' && r.o === 'Close') { bulges.push(segBulge(pts[0])); api.set([...api.get(), shape(true)]); return; }
    else { if (pts.length > 1) api.set([...api.get(), shape()]); return; }
  }
};

const CIRCLE: Cmd = function* (api) {
  const r0 = yield { kind: 'point', prompt: 'Specify center point' };
  if (r0.t !== 'point') return;
  const c = r0.p;
  const r = yield { kind: 'value', prompt: 'Specify radius', base: c, def: api.state.circleRadius, fromPoint: 'distance', preview: q => [{ type: 'circle', cx: c[0], cy: c[1], r: G.dist(c, q) }] };
  const rad = r.t === 'value' ? r.v : r.t === 'enter' ? api.state.circleRadius : 0;
  if (rad > 0) { api.state.circleRadius = rad; api.set([...api.get(), { type: 'circle', cx: G.r4(c[0]), cy: G.r4(c[1]), r: G.r4(rad) }]); }
};

const ARC: Cmd = function* (api) {
  const r0 = yield { kind: 'point', prompt: 'Specify start point of arc', options: ['Center'] };
  if (r0.t === 'option') {
    const rc = yield { kind: 'point', prompt: 'Specify center point of arc' };
    if (rc.t !== 'point') return;
    const c = rc.p;
    const rs = yield { kind: 'point', prompt: 'Specify start point of arc', base: c, preview: q => [ln(c, q)] };
    if (rs.t !== 'point') return;
    const s = rs.p, rad = G.dist(c, s), a1 = G.angleOf(c, s);
    const mk = (q: V): SldShape => ({ type: 'arc', cx: G.r4(c[0]), cy: G.r4(c[1]), r: G.r4(rad), start: G.r4(a1), end: G.r4(G.angleOf(c, q)) });
    const re = yield { kind: 'point', prompt: 'Specify end point of arc (counter-clockwise)', base: c, preview: q => [mk(q)] };
    if (re.t === 'point') api.set([...api.get(), mk(re.p)]);
    return;
  }
  if (r0.t !== 'point') return;
  const p1 = r0.p;
  const r1 = yield { kind: 'point', prompt: 'Specify second point of arc', base: p1, preview: q => [ln(p1, q)] };
  if (r1.t !== 'point') return;
  const p2 = r1.p;
  const mk = (q: V): SldShape[] => { const a = G.arc3(p1, p2, q); return a ? [{ type: 'arc', ...a }] : [ln(p1, q)]; };
  const r2 = yield { kind: 'point', prompt: 'Specify end point of arc', base: p2, preview: mk };
  if (r2.t === 'point') { const a = G.arc3(p1, p2, r2.p); if (a) api.set([...api.get(), { type: 'arc', ...a }]); else api.log('Points are collinear — no arc.'); }
};

const RECTANG: Cmd = function* (api) {
  const r0 = yield { kind: 'point', prompt: 'Specify first corner point' };
  if (r0.t !== 'point') return;
  const a = r0.p;
  const mk = (b: V): SldShape => ({ type: 'polyline', closed: true, points: [G.rv(a), G.rv([b[0], a[1]]), G.rv(b), G.rv([a[0], b[1]])] });
  const r1 = yield { kind: 'point', prompt: 'Specify other corner point', preview: b => [mk(b)] };
  if (r1.t === 'point') api.set([...api.get(), mk(r1.p)]);
};

const TEXT: Cmd = function* (api) {
  const r0 = yield { kind: 'point', prompt: 'Specify start point of text' };
  if (r0.t !== 'point') return;
  const p = r0.p;
  const rh = yield { kind: 'value', prompt: 'Specify height', base: p, def: api.state.textHeight, fromPoint: 'distance' };
  const h = rh.t === 'value' ? rh.v : api.state.textHeight;
  api.state.textHeight = h;
  const rr = yield { kind: 'value', prompt: 'Specify rotation angle of text', base: p, def: 0, fromPoint: 'angle' };
  const rot = rr.t === 'value' ? rr.v : 0;
  const rt = yield { kind: 'text', prompt: 'Enter text' };
  if (rt.t === 'text' && rt.s.trim()) api.set([...api.get(), { type: 'text', x: G.r4(p[0]), y: G.r4(p[1]), h: G.r4(h), text: rt.s.toUpperCase(), align: 'left', ...(rot ? { rotation: G.r4(rot) } : {}) }]);
};

const MOVE: Cmd = function* (api) {
  const ix = yield* getSelection(api);
  if (!ix.length) return;
  const rb = yield { kind: 'point', prompt: 'Specify base point' };
  if (rb.t !== 'point') return;
  const b = rb.p, src = ix.map(i => api.get()[i]);
  const r = yield { kind: 'point', prompt: 'Specify second point', base: b, preview: q => src.map(s => G.transformShape(s, G.matTranslate(G.sub(q, b)))) };
  if (r.t === 'point') apply(api, ix, s => G.transformShape(s, G.matTranslate(G.sub(r.p, b))));
};

const COPY: Cmd = function* (api) {
  const ix = yield* getSelection(api);
  if (!ix.length) return;
  const rb = yield { kind: 'point', prompt: 'Specify base point' };
  if (rb.t !== 'point') return;
  const b = rb.p, src = ix.map(i => api.get()[i]);
  for (;;) {
    const r = yield { kind: 'point', prompt: 'Specify second point', base: b, optional: true, preview: q => src.map(s => G.transformShape(s, G.matTranslate(G.sub(q, b)))) };
    if (r.t !== 'point') return;
    api.set([...api.get(), ...src.map(s => G.transformShape(s, G.matTranslate(G.sub(r.p, b))))]);
  }
};

const ROTATE: Cmd = function* (api) {
  const ix = yield* getSelection(api);
  if (!ix.length) return;
  const rb = yield { kind: 'point', prompt: 'Specify base point' };
  if (rb.t !== 'point') return;
  const b = rb.p, src = ix.map(i => api.get()[i]);
  const r = yield { kind: 'value', prompt: 'Specify rotation angle', base: b, def: 0, fromPoint: 'angle', preview: q => src.map(s => G.transformShape(s, G.matRotate(b, G.angleOf(b, q)))) };
  const ang = r.t === 'value' ? r.v : 0;
  if (ang) apply(api, ix, s => G.transformShape(s, G.matRotate(b, ang)));
};

const SCALE: Cmd = function* (api) {
  const ix = yield* getSelection(api);
  if (!ix.length) return;
  const rb = yield { kind: 'point', prompt: 'Specify base point' };
  if (rb.t !== 'point') return;
  const b = rb.p, src = ix.map(i => api.get()[i]);
  const r = yield { kind: 'value', prompt: 'Specify scale factor', base: b, def: 1, fromPoint: 'distance', preview: q => src.map(s => G.transformShape(s, G.matScale(b, Math.max(G.dist(b, q), 1e-3)))) };
  const k = r.t === 'value' ? r.v : 1;
  if (k > 0 && k !== 1) apply(api, ix, s => G.transformShape(s, G.matScale(b, k)));
};

const MIRROR: Cmd = function* (api) {
  const ix = yield* getSelection(api);
  if (!ix.length) return;
  const r1 = yield { kind: 'point', prompt: 'Specify first point of mirror line' };
  if (r1.t !== 'point') return;
  const a = r1.p, src = ix.map(i => api.get()[i]);
  const r2 = yield { kind: 'point', prompt: 'Specify second point of mirror line', base: a, preview: q => (G.dist(a, q) > 1e-6 ? [...src.map(s => G.transformShape(s, G.matMirror(a, q))), ln(a, q)] : []) };
  if (r2.t !== 'point' || G.dist(a, r2.p) < 1e-6) return;
  const m = G.matMirror(a, r2.p);
  const r3 = yield { kind: 'option', prompt: 'Erase source objects?', options: ['Yes', 'No'], def: 'No' };
  const erase = r3.t === 'option' && r3.o === 'Yes';
  const mirrored = src.map(s => G.transformShape(s, m));
  if (erase) apply(api, ix, s => G.transformShape(s, m));
  else api.set([...api.get(), ...mirrored]);
};

const OFFSET: Cmd = function* (api) {
  const r0 = yield { kind: 'value', prompt: 'Specify offset distance', def: api.state.offsetDist, fromPoint: 'distance' };
  let d = api.state.offsetDist;
  if (r0.t === 'value') d = r0.v;
  else if (r0.t === 'point') {
    const r1 = yield { kind: 'point', prompt: 'Specify second point', base: r0.p, preview: q => [ln(r0.p, q)] };
    if (r1.t !== 'point') return;
    d = G.dist(r0.p, r1.p);
  }
  if (!(d > 0)) return;
  api.state.offsetDist = d;
  for (;;) {
    const rp = yield { kind: 'pick', prompt: 'Select object to offset' };
    if (rp.t !== 'pick') return;
    const s = api.get()[rp.i];
    const rs = yield { kind: 'point', prompt: 'Specify point on side to offset', preview: q => { const o = G.offsetShape(s, d, q); return o ? [o] : []; } };
    if (rs.t !== 'point') return;
    const o = G.offsetShape(s, d, rs.p);
    if (o) api.set([...api.get(), o]); else api.log('Cannot offset that object to that side.');
  }
};

const TRIM: Cmd = function* (api) {
  for (;;) {
    const r = yield { kind: 'pick', prompt: 'Select object to trim (all other objects are cutting edges)' };
    if (r.t !== 'pick') return;
    const res = G.trimShape(api.get(), r.i, r.p);
    if (res) api.set(res); else api.log('Nothing crosses that object there — nothing to trim.');
  }
};

const EXTEND: Cmd = function* (api) {
  for (;;) {
    const r = yield { kind: 'pick', prompt: 'Select object to extend (click near the end to extend)' };
    if (r.t !== 'pick') return;
    const res = G.extendShape(api.get(), r.i, r.p);
    if (res) api.set(res); else api.log('No boundary in that direction.');
  }
};

const FILLET: Cmd = function* (api) {
  for (;;) {
    const r1 = yield { kind: 'pick', prompt: `Select first line (radius ${api.state.filletRadius})`, options: ['Radius'] };
    if (r1.t === 'option') {
      const rr = yield { kind: 'value', prompt: 'Specify fillet radius', def: api.state.filletRadius };
      if (rr.t === 'value' && rr.v >= 0) api.state.filletRadius = rr.v;
      continue;
    }
    if (r1.t !== 'pick') return;
    const r2 = yield { kind: 'pick', prompt: 'Select second line' };
    if (r2.t !== 'pick') return;
    const shapes = api.get(), l1 = shapes[r1.i], l2 = shapes[r2.i];
    if (l1.type !== 'line' || l2.type !== 'line' || r1.i === r2.i) { api.log('FILLET works on two different lines (EXPLODE polylines first).'); return; }
    const f = G.filletLines(l1, r1.p, l2, r2.p, api.state.filletRadius);
    if (!f) { api.log('Lines are parallel — cannot fillet.'); return; }
    api.set([...shapes.map((s, i) => (i === r1.i ? f.l1 : i === r2.i ? f.l2 : s)), ...(f.arc ? [f.arc] : [])]);
    return;
  }
};

const ARRAY: Cmd = function* (api) {
  const ix = yield* getSelection(api);
  if (!ix.length) return;
  const src = ix.map(i => api.get()[i]);
  const rt = yield { kind: 'option', prompt: 'Enter array type', options: ['Rectangular', 'Polar'], def: 'Rectangular' };
  const polarType = rt.t === 'option' && rt.o === 'Polar';
  const num = (r: Inp, def: number) => (r.t === 'value' ? r.v : def);
  if (!polarType) {
    const rows = Math.max(1, Math.round(num(yield { kind: 'value', prompt: 'Enter the number of rows', def: 1 }, 1)));
    const cols = Math.max(1, Math.round(num(yield { kind: 'value', prompt: 'Enter the number of columns', def: 3 }, 3)));
    const dy = rows > 1 ? num(yield { kind: 'value', prompt: 'Specify the distance between rows', def: 1 }, 1) : 0;
    const dx = cols > 1 ? num(yield { kind: 'value', prompt: 'Specify the distance between columns', def: 1 }, 1) : 0;
    const out: SldShape[] = [];
    for (let rr = 0; rr < rows; rr++) for (let cc = 0; cc < cols; cc++) if (rr || cc) src.forEach(s => out.push(G.transformShape(s, G.matTranslate([cc * dx, rr * dy]))));
    api.set([...api.get(), ...out]);
    return;
  }
  const rc = yield { kind: 'point', prompt: 'Specify center point of array' };
  if (rc.t !== 'point') return;
  const count = Math.max(2, Math.round(num(yield { kind: 'value', prompt: 'Enter the number of items', def: 6 }, 6)));
  const fill = num(yield { kind: 'value', prompt: 'Specify the angle to fill (+ = counter-clockwise)', def: 360 }, 360);
  const step = Math.abs(fill) >= 360 ? fill / count : fill / (count - 1);
  const out: SldShape[] = [];
  for (let k = 1; k < count; k++) src.forEach(s => out.push(G.transformShape(s, G.matRotate(rc.p, step * k))));
  api.set([...api.get(), ...out]);
};

const ERASE: Cmd = function* (api) {
  const ix = yield* getSelection(api);
  const set = new Set(ix);
  if (ix.length) { api.set(api.get().filter((_, i) => !set.has(i))); api.setSel([]); }
};

const EXPLODE: Cmd = function* (api) {
  const ix = yield* getSelection(api);
  if (!ix.length) return;
  const set = new Set(ix);
  api.set(api.get().flatMap((s, i) => (set.has(i) ? G.explodeShape(s) : [s])));
  api.setSel([]);
};

const MATCHPROP: Cmd = function* (api) {
  const r = yield { kind: 'pick', prompt: 'Select source object' };
  if (r.t !== 'pick') return;
  const src = api.get()[r.i] as SldShape & { color?: number; linetype?: string; fill?: number };
  api.setSel([]);
  const rs = yield { kind: 'select', prompt: 'Select destination object(s)' };
  if (rs.t !== 'select' || !rs.ix.length) return;
  apply(api, rs.ix, s => {
    const next = { ...s } as SldShape & { color?: number; linetype?: string; fill?: number };
    if (src.color !== undefined) next.color = src.color; else delete next.color;
    if (s.type !== 'text') { if (src.linetype) next.linetype = src.linetype; else delete next.linetype; }
    if ((s.type === 'circle' || s.type === 'polyline') && src.fill !== undefined) next.fill = src.fill;
    return next;
  });
};

const ATTDEF: Cmd = function* (api) {
  const rt = yield { kind: 'text', prompt: 'Enter attribute tag', def: 'ATTR' };
  const tag = (rt.t === 'text' && rt.s.trim() ? rt.s : 'ATTR').toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  const rv = yield { kind: 'text', prompt: 'Enter value template, e.g. {name} or {panelRatingAmps}A', def: '{name}' };
  const template = rv.t === 'text' && rv.s ? rv.s : '{name}';
  const rh = yield { kind: 'value', prompt: 'Specify text height', def: api.state.textHeight };
  const h = rh.t === 'value' ? rh.v : api.state.textHeight;
  const rp = yield { kind: 'point', prompt: 'Specify start point' };
  if (rp.t === 'point') api.addAttribute({ tag, x: G.r4(rp.p[0]), y: G.r4(rp.p[1]), h: G.r4(h), template, align: 'left' });
};

const ZOOM: Cmd = function* (api) {
  const r = yield { kind: 'option', prompt: 'Zoom', options: ['Extents', 'Window'], def: 'Extents' };
  if (r.t === 'option' && r.o === 'Window') {
    const r1 = yield { kind: 'point', prompt: 'Specify first corner' };
    if (r1.t !== 'point') return;
    const r2 = yield { kind: 'point', prompt: 'Specify opposite corner', preview: q => [{ type: 'polyline', closed: true, points: [r1.p, [q[0], r1.p[1]], q, [r1.p[0], q[1]]] }] };
    if (r2.t === 'point') api.zoomWindow(r1.p, r2.p);
  } else api.zoomExtents();
};

export const COMMANDS: Record<string, Cmd> = { LINE, PLINE, CIRCLE, ARC, RECTANG, TEXT, MOVE, COPY, ROTATE, SCALE, MIRROR, OFFSET, TRIM, EXTEND, FILLET, ARRAY, ERASE, EXPLODE, MATCHPROP, ATTDEF, ZOOM };

/** AutoCAD-style aliases -> command names (U/REDO are handled by the editor itself). */
export const ALIASES: Record<string, string> = {
  L: 'LINE', PL: 'PLINE', C: 'CIRCLE', A: 'ARC', REC: 'RECTANG', RECTANGLE: 'RECTANG', T: 'TEXT', DT: 'TEXT', MT: 'TEXT',
  M: 'MOVE', CO: 'COPY', CP: 'COPY', RO: 'ROTATE', SC: 'SCALE', MI: 'MIRROR', O: 'OFFSET', TR: 'TRIM', EX: 'EXTEND',
  F: 'FILLET', AR: 'ARRAY', E: 'ERASE', DEL: 'ERASE', X: 'EXPLODE', MA: 'MATCHPROP', ATT: 'ATTDEF', Z: 'ZOOM',
};

export function resolveCommand(word: string): string | null {
  const w = word.trim().toUpperCase();
  if (COMMANDS[w]) return w;
  return ALIASES[w] || null;
}

/** Turn typed command-line text into an input for the current request (null = not understood). */
export function parseInput(text: string, req: Req, last: V | null, cursorDir: V | null): Inp | null {
  const s = text.trim();
  if (!s) return { t: 'enter' };
  if (req.kind === 'text') return { t: 'text', s: text };
  const opts = 'options' in req ? req.options || [] : [];
  const up = s.toUpperCase();
  const opt = opts.find(o => o.toUpperCase() === up) || opts.find(o => o.toUpperCase().startsWith(up));
  if (opt && !/^[-\d.@]/.test(s)) return { t: 'option', o: opt };
  const n = '(-?\\d*\\.?\\d+)';
  if (req.kind === 'value' && new RegExp(`^${n}$`).test(s)) return { t: 'value', v: Number(s) };
  if (req.kind === 'point' || req.kind === 'value') {
    const ref = req.kind === 'point' ? req.base ?? last : req.base ?? last;
    let m = s.match(new RegExp(`^(@?)${n}\\s*,\\s*${n}$`));
    if (m) {
      const p: V = [Number(m[2]), Number(m[3])];
      return { t: 'point', p: m[1] && ref ? G.add(ref, p) : p };
    }
    m = s.match(new RegExp(`^@${n}\\s*<\\s*${n}$`));
    if (m && ref) return { t: 'point', p: G.polar(ref, Number(m[1]), Number(m[2])) };
    // Direct distance entry: a plain number = that far from the base toward the cursor.
    m = s.match(new RegExp(`^${n}$`));
    if (m && req.kind === 'point' && ref && cursorDir) return { t: 'point', p: G.add(ref, G.mul(G.unit(cursorDir), Number(m[1]))) };
  }
  return null;
}
