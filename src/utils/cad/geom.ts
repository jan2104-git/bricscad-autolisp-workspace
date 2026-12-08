// Geometry for the SLD Block Editor's CAD commands — pure functions on SldShape (inches, y up,
// angles in degrees counter-clockwise, like AutoCAD). Shapes are broken into primitives (straight
// segments and arcs) for hit-testing, intersections, trim/extend and offset.

import { SldShape, polylineSegments } from '../sldDrawing';

export type V = [number, number];
export type Prim =
  | { k: 'seg'; a: V; b: V }
  | { k: 'arc'; c: V; r: number; s: number; e: number; full?: boolean }; // CCW s -> e (degrees)

export const EPS = 1e-9;
const RAD = Math.PI / 180;
export const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
export const mul = (a: V, k: number): V => [a[0] * k, a[1] * k];
export const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1];
export const cross = (a: V, b: V) => a[0] * b[1] - a[1] * b[0];
export const len = (a: V) => Math.hypot(a[0], a[1]);
export const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const unit = (a: V): V => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
export const norm360 = (d: number) => ((d % 360) + 360) % 360;
export const angleOf = (c: V, p: V) => norm360(Math.atan2(p[1] - c[1], p[0] - c[0]) / RAD);
export const polar = (c: V, r: number, deg: number): V => [c[0] + r * Math.cos(deg * RAD), c[1] + r * Math.sin(deg * RAD)];
export const r4 = (v: number) => Math.round(v * 10000) / 10000;
export const rv = (p: V): V => [r4(p[0]), r4(p[1])];

/** Sweep of a CCW arc s -> e, (0, 360]. */
export const sweepOf = (s: number, e: number) => { const d = norm360(e - s); return d < EPS ? 360 : d; };
/** Is angle a on the CCW arc s -> e? */
export function onArc(a: number, s: number, e: number): boolean {
  return norm360(a - s) <= sweepOf(s, e) + 1e-7;
}

// ---- primitives ---------------------------------------------------------------------------------

export function shapePrims(s: SldShape): Prim[] {
  switch (s.type) {
    case 'line': return [{ k: 'seg', a: [s.x1, s.y1], b: [s.x2, s.y2] }];
    case 'rect': {
      const p: V[] = [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]];
      return p.map((a, i) => ({ k: 'seg', a, b: p[(i + 1) % 4] }));
    }
    case 'polyline': return polylineSegments(s).map(seg => (seg.kind === 'line'
      ? { k: 'seg', a: seg.a, b: seg.b }
      : { k: 'arc', c: [seg.cx, seg.cy], r: seg.r, s: seg.start, e: seg.end }));
    case 'circle': return [{ k: 'arc', c: [s.cx, s.cy], r: s.r, s: 0, e: 360, full: true }];
    case 'arc': return [{ k: 'arc', c: [s.cx, s.cy], r: s.r, s: s.start, e: s.end }];
    case 'text': {
      const b = textBox(s);
      const p: V[] = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]];
      return p.map((a, i) => ({ k: 'seg', a, b: p[(i + 1) % 4] }));
    }
  }
}

export function textBox(s: Extract<SldShape, { type: 'text' }>) {
  const w = Math.max(s.text.length, 1) * s.h * 0.62;
  const x0 = s.align === 'left' ? s.x : s.x - w / 2;
  if (s.rotation && Math.abs(norm360(s.rotation) - 90) < 1) return { minX: s.x - s.h * 1.1, maxX: s.x + s.h * 0.3, minY: s.align === 'left' ? s.y : s.y - w / 2, maxY: s.align === 'left' ? s.y + w : s.y + w / 2 };
  return { minX: x0, maxX: x0 + w, minY: s.y - s.h * 0.25, maxY: s.y + s.h * 1.05 };
}

export function distToPrim(p: V, pr: Prim): number {
  if (pr.k === 'seg') {
    const ab = sub(pr.b, pr.a), l2 = dot(ab, ab);
    const t = l2 < EPS ? 0 : Math.max(0, Math.min(1, dot(sub(p, pr.a), ab) / l2));
    return dist(p, add(pr.a, mul(ab, t)));
  }
  const a = angleOf(pr.c, p);
  if (pr.full || onArc(a, pr.s, pr.e)) return Math.abs(dist(p, pr.c) - pr.r);
  return Math.min(dist(p, polar(pr.c, pr.r, pr.s)), dist(p, polar(pr.c, pr.r, pr.e)));
}

export function distToShape(p: V, s: SldShape): number {
  if (s.type === 'text') { const b = textBox(s); return p[0] >= b.minX && p[0] <= b.maxX && p[1] >= b.minY && p[1] <= b.maxY ? 0 : Infinity; }
  if ((s.type === 'circle' || (s.type === 'polyline' && s.closed)) && 'fill' in s && s.fill !== undefined && insideShape(p, s)) return 0;
  return Math.min(...shapePrims(s).map(pr => distToPrim(p, pr)));
}

function insideShape(p: V, s: SldShape): boolean {
  if (s.type === 'circle') return dist(p, [s.cx, s.cy]) <= s.r;
  if (s.type === 'polyline') {
    let inside = false; const pts = s.points;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  return false;
}

export interface Box { minX: number; minY: number; maxX: number; maxY: number }
export function shapeBox(s: SldShape): Box {
  if (s.type === 'text') return textBox(s);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const g = (p: V) => { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); };
  shapePrims(s).forEach(pr => {
    if (pr.k === 'seg') { g(pr.a); g(pr.b); return; }
    g(polar(pr.c, pr.r, pr.s)); g(polar(pr.c, pr.r, pr.e));
    [0, 90, 180, 270].forEach(q => { if (pr.full || onArc(q, pr.s, pr.e)) g(polar(pr.c, pr.r, q)); });
  });
  return { minX, minY, maxX, maxY };
}
export const boxUnion = (boxes: Box[]): Box | null => boxes.length ? boxes.reduce((a, b) => ({
  minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY),
})) : null;

// ---- intersections ------------------------------------------------------------------------------

/** Intersections of two infinite lines a1->a2, b1->b2 with their parameters. */
export function lineLine(a1: V, a2: V, b1: V, b2: V): { p: V; t: number; u: number } | null {
  const r = sub(a2, a1), q = sub(b2, b1), d = cross(r, q);
  if (Math.abs(d) < EPS) return null;
  const w = sub(b1, a1);
  const t = cross(w, q) / d, u = cross(w, r) / d;
  return { p: add(a1, mul(r, t)), t, u };
}

/** Infinite line a->b with circle (c, r): points + line parameters. */
export function lineCircle(a: V, b: V, c: V, r: number): { p: V; t: number }[] {
  const d = sub(b, a), f = sub(a, c);
  const A = dot(d, d), B = 2 * dot(f, d), C = dot(f, f) - r * r;
  const disc = B * B - 4 * A * C;
  if (A < EPS || disc < -EPS) return [];
  const sq = Math.sqrt(Math.max(0, disc));
  return [(-B - sq) / (2 * A), (-B + sq) / (2 * A)].filter((t, i, arr) => i === 0 || Math.abs(t - arr[0]) > EPS).map(t => ({ p: add(a, mul(d, t)), t }));
}

export function circleCircle(c1: V, r1: number, c2: V, r2: number): V[] {
  const d = dist(c1, c2);
  if (d < EPS || d > r1 + r2 + EPS || d < Math.abs(r1 - r2) - EPS) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const m = add(c1, mul(sub(c2, c1), a / d));
  const off: V = [(-(c2[1] - c1[1]) * h) / d, ((c2[0] - c1[0]) * h) / d];
  return h < EPS ? [m] : [add(m, off), sub(m, off)];
}

/** Points where two primitives actually cross (within both). */
export function primIntersections(p: Prim, q: Prim): V[] {
  const inSeg = (t: number) => t >= -1e-7 && t <= 1 + 1e-7;
  const inArc = (pr: Prim & { k: 'arc' }, pt: V) => pr.full || onArc(angleOf(pr.c, pt), pr.s, pr.e);
  if (p.k === 'seg' && q.k === 'seg') {
    const x = lineLine(p.a, p.b, q.a, q.b);
    return x && inSeg(x.t) && inSeg(x.u) ? [x.p] : [];
  }
  if (p.k === 'seg' && q.k === 'arc') return lineCircle(p.a, p.b, q.c, q.r).filter(x => inSeg(x.t) && inArc(q, x.p)).map(x => x.p);
  if (p.k === 'arc' && q.k === 'seg') return primIntersections(q, p);
  const a = p as Prim & { k: 'arc' }, b = q as Prim & { k: 'arc' };
  return circleCircle(a.c, a.r, b.c, b.r).filter(pt => inArc(a, pt) && inArc(b, pt));
}

/** Every crossing point between all shapes (for the intersection snap). */
export function allIntersections(shapes: SldShape[]): V[] {
  const prims = shapes.map(shapePrims);
  const out: V[] = [];
  for (let i = 0; i < prims.length; i++) for (let j = i + 1; j < prims.length; j++)
    prims[i].forEach(a => prims[j].forEach(b => out.push(...primIntersections(a, b))));
  return out;
}

// ---- affine transforms (move / copy / rotate / scale / mirror / array) ---------------------------

/** x' = a x + c y + e, y' = b x + d y + f */
export type Mat = [number, number, number, number, number, number];
export const matApply = (m: Mat, p: V): V => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
export const matTranslate = (d: V): Mat => [1, 0, 0, 1, d[0], d[1]];
export function matRotate(c: V, deg: number): Mat {
  const co = Math.cos(deg * RAD), si = Math.sin(deg * RAD);
  return [co, si, -si, co, c[0] - co * c[0] + si * c[1], c[1] - si * c[0] - co * c[1]];
}
export const matScale = (c: V, k: number): Mat => [k, 0, 0, k, c[0] * (1 - k), c[1] * (1 - k)];
export function matMirror(p1: V, p2: V): Mat {
  const [ux, uy] = unit(sub(p2, p1));
  const a = 2 * ux * ux - 1, b = 2 * ux * uy, d = 2 * uy * uy - 1;
  // reflect about the line through p1: p' = R (p - p1) + p1
  return [a, b, b, d, p1[0] - a * p1[0] - b * p1[1], p1[1] - b * p1[0] - d * p1[1]];
}

export function transformShape(s: SldShape, m: Mat): SldShape {
  const det = m[0] * m[3] - m[1] * m[2];
  const k = Math.sqrt(Math.abs(det));
  const rot = Math.atan2(m[1], m[0]) / RAD;
  const P = (p: V) => rv(matApply(m, p));
  switch (s.type) {
    case 'line': { const a = P([s.x1, s.y1]), b = P([s.x2, s.y2]); return { ...s, x1: a[0], y1: a[1], x2: b[0], y2: b[1] }; }
    case 'rect': return transformShape(rectToPolyline(s), m);
    case 'polyline': return { ...s, points: s.points.map(P), ...(s.bulges ? { bulges: det < 0 ? s.bulges.map(b => -b) : s.bulges } : {}) };
    case 'circle': { const c = P([s.cx, s.cy]); return { ...s, cx: c[0], cy: c[1], r: r4(s.r * k) }; }
    case 'arc': {
      const c = matApply(m, [s.cx, s.cy]);
      const a1 = angleOf(c, matApply(m, polar([s.cx, s.cy], s.r, s.start)));
      const a2 = angleOf(c, matApply(m, polar([s.cx, s.cy], s.r, s.end)));
      return { ...s, cx: r4(c[0]), cy: r4(c[1]), r: r4(s.r * k), ...(det < 0 ? { start: r4(a2), end: r4(a1) } : { start: r4(a1), end: r4(a2) }) };
    }
    case 'text': {
      const p = P([s.x, s.y]);
      // Mirrored text stays readable (AutoCAD MIRRTEXT = 0): only its position moves.
      return { ...s, x: p[0], y: p[1], h: r4(s.h * k), rotation: det < 0 ? s.rotation : r4(norm360((s.rotation || 0) + rot)) || undefined };
    }
  }
}

export function rectToPolyline(s: Extract<SldShape, { type: 'rect' }>): Extract<SldShape, { type: 'polyline' }> {
  const { x, y, w, h, color, linetype } = s;
  return { type: 'polyline', points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true, ...(color !== undefined ? { color } : {}), ...(linetype ? { linetype } : {}) };
}

/** Polyline / rect -> individual lines and arcs (EXPLODE). */
export function explodeShape(s: SldShape): SldShape[] {
  if (s.type === 'rect') return explodeShape(rectToPolyline(s));
  if (s.type !== 'polyline') return [s];
  const props = { ...(s.color !== undefined ? { color: s.color } : {}), ...(s.linetype ? { linetype: s.linetype } : {}) };
  return polylineSegments(s).map(seg => seg.kind === 'line'
    ? { type: 'line', x1: seg.a[0], y1: seg.a[1], x2: seg.b[0], y2: seg.b[1], ...props }
    : { type: 'arc', cx: r4(seg.cx), cy: r4(seg.cy), r: r4(seg.r), start: r4(seg.start), end: r4(seg.end), ...props });
}

// ---- offset -------------------------------------------------------------------------------------

/** OFFSET by distance d toward the side containing `side`; null if impossible (e.g. radius <= 0). */
export function offsetShape(s: SldShape, d: number, side: V): SldShape | null {
  if (s.type === 'line') {
    const a: V = [s.x1, s.y1], b: V = [s.x2, s.y2];
    const n = unit([-(b[1] - a[1]), b[0] - a[0]]);
    const sg = Math.sign(dot(sub(side, a), n)) || 1;
    const o = mul(n, d * sg);
    return { ...s, x1: r4(a[0] + o[0]), y1: r4(a[1] + o[1]), x2: r4(b[0] + o[0]), y2: r4(b[1] + o[1]) };
  }
  if (s.type === 'circle' || s.type === 'arc') {
    const r = dist(side, [s.cx, s.cy]) < s.r ? s.r - d : s.r + d;
    return r > EPS ? { ...s, r: r4(r) } : null;
  }
  if (s.type === 'rect') return offsetShape(rectToPolyline(s), d, side);
  if (s.type === 'polyline') {
    const pts = s.points, n = pts.length;
    if (n < 2) return null;
    const segs = s.closed ? n : n - 1;
    // Which side: the nearest segment's left/right.
    let best = 0, bestD = Infinity;
    for (let i = 0; i < segs; i++) { const dd = distToPrim(side, { k: 'seg', a: pts[i], b: pts[(i + 1) % n] }); if (dd < bestD) { bestD = dd; best = i; } }
    const ba = pts[best], bb = pts[(best + 1) % n];
    const sg = Math.sign(cross(sub(bb, ba), sub(side, ba))) || 1; // + = left
    const lines = Array.from({ length: segs }, (_, i) => {
      const a = pts[i], b = pts[(i + 1) % n];
      const nn = mul(unit([-(b[1] - a[1]), b[0] - a[0]]), d * sg);
      return [add(a, nn), add(b, nn)] as [V, V];
    });
    const out: V[] = [];
    for (let i = 0; i < n; i++) {
      const prev = s.closed ? lines[(i - 1 + segs) % segs] : lines[i - 1];
      const next = lines[i] ?? undefined;
      if (prev && next) { const x = lineLine(prev[0], prev[1], next[0], next[1]); out.push(rv(x ? x.p : next[0])); }
      else if (next) out.push(rv(next[0]));
      else if (prev) out.push(rv(prev[1]));
    }
    return { ...s, points: out };
  }
  return null;
}

// ---- trim / extend ------------------------------------------------------------------------------

/** TRIM the piece of shapes[idx] under `pick`, using every other shape as a cutting edge. */
export function trimShape(shapes: SldShape[], idx: number, pick: V): SldShape[] | null {
  const target = shapes[idx];
  if (target.type === 'polyline' || target.type === 'rect') {
    // Trim works on one segment: explode, trim the picked piece, keep the rest.
    const parts = explodeShape(target);
    const others = shapes.filter((_, i) => i !== idx);
    const pi = parts.reduce((bi, p, i) => (distToShape(pick, p) < distToShape(pick, parts[bi]) ? i : bi), 0);
    const res = trimShape([...others, ...parts], others.length + pi, pick);
    return res;
  }
  const cutters = shapes.filter((_, i) => i !== idx).flatMap(shapePrims);
  if (target.type === 'line') {
    const a: V = [target.x1, target.y1], b: V = [target.x2, target.y2], ab = sub(b, a);
    const ts = cutters.flatMap(c => primIntersections({ k: 'seg', a, b }, c)).map(p => dot(sub(p, a), ab) / dot(ab, ab)).filter(t => t > 1e-6 && t < 1 - 1e-6);
    if (!ts.length) return null;
    const t0 = dot(sub(pick, a), ab) / dot(ab, ab);
    const lo = Math.max(...ts.filter(t => t < t0), -Infinity), hi = Math.min(...ts.filter(t => t > t0), Infinity);
    const pieces: SldShape[] = [];
    if (lo > -Infinity) { const p = rv(add(a, mul(ab, lo))); pieces.push({ ...target, x2: p[0], y2: p[1] }); }
    if (hi < Infinity) { const p = rv(add(a, mul(ab, hi))); pieces.push({ ...target, x1: p[0], y1: p[1] }); }
    return [...shapes.slice(0, idx), ...pieces, ...shapes.slice(idx + 1)];
  }
  if (target.type === 'circle' || target.type === 'arc') {
    const c: V = [target.cx, target.cy];
    const full = target.type === 'circle';
    const s0 = full ? 0 : target.start, sw = full ? 360 : sweepOf(target.start, target.end);
    const self: Prim = { k: 'arc', c, r: target.r, s: s0, e: full ? 360 : target.end, full };
    // A full circle has no endpoints, so a cut at 0 deg counts; an arc's own endpoints don't.
    const angs = cutters.flatMap(cu => primIntersections(self, cu)).map(p => norm360(angleOf(c, p) - s0))
      .filter(a => full || (a > 1e-6 && a < sw - 1e-6));
    const a0 = norm360(angleOf(c, pick) - s0);
    if (full) {
      if (angs.length < 2) return null;
      const before = angs.filter(a => a < a0), after = angs.filter(a => a > a0);
      const lo = before.length ? Math.max(...before) : Math.max(...angs) - 360;
      const hi = after.length ? Math.min(...after) : Math.min(...angs) + 360;
      // Keep the rest of the circle: arc from hi round to lo.
      const { cx, cy, r, color, linetype } = target;
      const arc: SldShape = { type: 'arc', cx, cy, r, start: r4(norm360(hi)), end: r4(norm360(lo)), ...(color !== undefined ? { color } : {}), ...(linetype ? { linetype } : {}) };
      return [...shapes.slice(0, idx), arc, ...shapes.slice(idx + 1)];
    }
    if (!angs.length) return null;
    const lo = Math.max(...angs.filter(a => a < a0), -Infinity), hi = Math.min(...angs.filter(a => a > a0), Infinity);
    const pieces: SldShape[] = [];
    if (lo > -Infinity) pieces.push({ ...target, end: r4(norm360(s0 + lo)) } as SldShape);
    if (hi < Infinity) pieces.push({ ...target, start: r4(norm360(s0 + hi)) } as SldShape);
    return [...shapes.slice(0, idx), ...pieces, ...shapes.slice(idx + 1)];
  }
  return null;
}

/** EXTEND the end of shapes[idx] nearest `pick` to the next boundary (any other shape). */
export function extendShape(shapes: SldShape[], idx: number, pick: V): SldShape[] | null {
  const target = shapes[idx];
  const cutters = shapes.filter((_, i) => i !== idx).flatMap(shapePrims);
  const replace = (s: SldShape) => [...shapes.slice(0, idx), s, ...shapes.slice(idx + 1)];
  if (target.type === 'line') {
    const a: V = [target.x1, target.y1], b: V = [target.x2, target.y2];
    const atEnd = dist(pick, b) <= dist(pick, a);
    const [from, to] = atEnd ? [a, b] : [b, a];
    const far: V = add(to, mul(unit(sub(to, from)), 1e4));
    const hits = cutters.flatMap(c => primIntersections({ k: 'seg', a: to, b: far }, c)).filter(p => dist(p, to) > 1e-6);
    if (!hits.length) return null;
    const p = rv(hits.reduce((m, h) => (dist(h, to) < dist(m, to) ? h : m)));
    return replace(atEnd ? { ...target, x2: p[0], y2: p[1] } : { ...target, x1: p[0], y1: p[1] });
  }
  if (target.type === 'arc') {
    const c: V = [target.cx, target.cy];
    const atEnd = dist(pick, polar(c, target.r, target.end)) <= dist(pick, polar(c, target.r, target.start));
    const gapS = atEnd ? target.end : target.start, gapE = atEnd ? target.start : target.end; // the missing part
    const gap: Prim = { k: 'arc', c, r: target.r, s: gapS, e: gapE };
    const angs = cutters.flatMap(cu => primIntersections(gap, cu)).map(p => angleOf(c, p));
    if (!angs.length) return null;
    const rel = (a: number) => norm360(atEnd ? a - gapS : gapE - a);
    const nearest = angs.reduce((m, a) => (rel(a) < rel(m) && rel(a) > 1e-6 ? a : m), angs[0]);
    return replace(atEnd ? { ...target, end: r4(nearest) } : { ...target, start: r4(nearest) });
  }
  if (target.type === 'polyline' && !target.closed && target.points.length >= 2) {
    const pts = target.points, last = pts.length - 1;
    const atEnd = dist(pick, pts[last]) <= dist(pick, pts[0]);
    const [from, to] = atEnd ? [pts[last - 1], pts[last]] : [pts[1], pts[0]];
    const far: V = add(to, mul(unit(sub(to, from)), 1e4));
    const hits = cutters.flatMap(c => primIntersections({ k: 'seg', a: to, b: far }, c)).filter(p => dist(p, to) > 1e-6);
    if (!hits.length) return null;
    const p = rv(hits.reduce((m, h) => (dist(h, to) < dist(m, to) ? h : m)));
    const next = pts.slice(); next[atEnd ? last : 0] = p;
    return replace({ ...target, points: next });
  }
  return null;
}

// ---- fillet -------------------------------------------------------------------------------------

/** FILLET two lines with radius r (0 = sharp corner). Picks say which side of each line to keep. */
export function filletLines(l1: Extract<SldShape, { type: 'line' }>, p1: V, l2: Extract<SldShape, { type: 'line' }>, p2: V, r: number)
  : { l1: SldShape; l2: SldShape; arc?: SldShape } | null {
  const a1: V = [l1.x1, l1.y1], b1: V = [l1.x2, l1.y2], a2: V = [l2.x1, l2.y1], b2: V = [l2.x2, l2.y2];
  const x = lineLine(a1, b1, a2, b2);
  if (!x) return null;
  const P = x.p;
  // Direction from the corner toward the picked (kept) part of each line.
  const u1 = unit(sub(p1, P)), u2 = unit(sub(p2, P));
  const keepFar = (a: V, b: V, u: V): V => (dot(sub(a, P), u) > dot(sub(b, P), u) ? a : b);
  const f1 = keepFar(a1, b1, u1), f2 = keepFar(a2, b2, u2);
  const v1 = unit(sub(f1, P)), v2 = unit(sub(f2, P));
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(v1, v2))));
  if (theta < 1e-6 || Math.PI - theta < 1e-6) return null;
  const t = r > 0 ? r / Math.tan(theta / 2) : 0;
  const T1 = rv(add(P, mul(v1, t))), T2 = rv(add(P, mul(v2, t)));
  const nl1: SldShape = { ...l1, x1: r4(f1[0]), y1: r4(f1[1]), x2: T1[0], y2: T1[1] };
  const nl2: SldShape = { ...l2, x1: r4(f2[0]), y1: r4(f2[1]), x2: T2[0], y2: T2[1] };
  if (r <= 0) return { l1: nl1, l2: nl2 };
  const bis = unit(add(v1, v2));
  const c = add(P, mul(bis, r / Math.sin(theta / 2)));
  let s = angleOf(c, T1), e = angleOf(c, T2);
  if (sweepOf(s, e) > 180) [s, e] = [e, s];
  return { l1: nl1, l2: nl2, arc: { type: 'arc', cx: r4(c[0]), cy: r4(c[1]), r: r4(r), start: r4(s), end: r4(e), ...(l1.color !== undefined ? { color: l1.color } : {}) } };
}

// ---- arcs from points ---------------------------------------------------------------------------

/** Arc through three points (start, any point on it, end); null if collinear. */
export function arc3(p1: V, p2: V, p3: V): { cx: number; cy: number; r: number; start: number; end: number } | null {
  const ax = p1[0], ay = p1[1], bx = p2[0], by = p2[1], cx = p3[0], cy = p3[1];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < EPS) return null;
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const c: V = [ux, uy];
  const a1 = angleOf(c, p1), a2 = angleOf(c, p2), a3 = angleOf(c, p3);
  // CCW from p1 to p3 if p2 lies on that way round, else the arc runs p3 -> p1.
  const ccw = onArc(a2, a1, a3);
  return { cx: r4(ux), cy: r4(uy), r: r4(dist(c, p1)), start: r4(ccw ? a1 : a3), end: r4(ccw ? a3 : a1) };
}

/** Bulge of a polyline arc segment from `a` to `b` that leaves `a` along tangent direction `t`. */
export function tangentBulge(a: V, b: V, t: V): number {
  const chord = Math.atan2(b[1] - a[1], b[0] - a[0]), tan = Math.atan2(t[1], t[0]);
  let phi = chord - tan;
  while (phi > Math.PI) phi -= 2 * Math.PI;
  while (phi < -Math.PI) phi += 2 * Math.PI;
  return Math.tan(phi / 2);
}

/** Tangent direction at the end of a polyline (for continuing with a tangent arc). */
export function polylineEndTangent(points: V[], bulges: number[]): V {
  const n = points.length;
  if (n < 2) return [1, 0];
  const a = points[n - 2], b = points[n - 1], bu = bulges[n - 2] || 0;
  const chord = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const ang = chord + 2 * Math.atan(bu); // tangent turns by half the sweep past the chord
  return [Math.cos(ang), Math.sin(ang)];
}

// ---- grips --------------------------------------------------------------------------------------

export interface Grip { p: V; apply: (s: SldShape, to: V) => SldShape }

/** Editable grip points of a shape and how dragging each one changes it. */
export function shapeGrips(s: SldShape): Grip[] {
  const move = (from: V): Grip => ({ p: from, apply: (sh, to) => transformShape(sh, matTranslate(sub(to, from))) });
  switch (s.type) {
    case 'line': return [
      { p: [s.x1, s.y1], apply: (sh, to) => ({ ...(sh as typeof s), x1: r4(to[0]), y1: r4(to[1]) }) },
      { p: [s.x2, s.y2], apply: (sh, to) => ({ ...(sh as typeof s), x2: r4(to[0]), y2: r4(to[1]) }) },
      move([(s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2]),
    ];
    case 'polyline': return s.points.map((p, i) => ({ p, apply: (sh, to) => {
      const pl = sh as typeof s; const pts = pl.points.slice(); pts[i] = rv(to); return { ...pl, points: pts };
    } }));
    case 'rect': {
      const corners: V[] = [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]];
      return [...corners.map((p, i) => ({ p, apply: (sh: SldShape, to: V) => {
        const r = sh as typeof s; const opp = corners[(i + 2) % 4];
        return { ...r, x: r4(Math.min(opp[0], to[0])), y: r4(Math.min(opp[1], to[1])), w: r4(Math.abs(opp[0] - to[0])), h: r4(Math.abs(opp[1] - to[1])) };
      } })), move([s.x + s.w / 2, s.y + s.h / 2])];
    }
    case 'circle': return [
      move([s.cx, s.cy]),
      ...[0, 90, 180, 270].map(q => ({ p: polar([s.cx, s.cy], s.r, q), apply: (sh: SldShape, to: V) => ({ ...(sh as typeof s), r: r4(Math.max(dist(to, [s.cx, s.cy]), 1e-3)) }) })),
    ];
    case 'arc': {
      const c: V = [s.cx, s.cy], mid = s.start + sweepOf(s.start, s.end) / 2;
      return [
        move(c),
        { p: polar(c, s.r, s.start), apply: (sh, to) => ({ ...(sh as typeof s), start: r4(angleOf(c, to)) }) },
        { p: polar(c, s.r, s.end), apply: (sh, to) => ({ ...(sh as typeof s), end: r4(angleOf(c, to)) }) },
        { p: polar(c, s.r, mid), apply: (sh, to) => ({ ...(sh as typeof s), r: r4(Math.max(dist(to, c), 1e-3)) }) },
      ];
    }
    case 'text': return [move([s.x, s.y])];
  }
}

/** Snap points of a shape: endpoints/vertices, midpoints, centers, quadrants, text insertion. */
export function shapeKeyPoints(s: SldShape): V[] {
  const out: V[] = [];
  shapePrims(s).forEach(pr => {
    if (pr.k === 'seg') { if (s.type !== 'text') out.push(pr.a, pr.b, mul(add(pr.a, pr.b), 0.5)); }
    else {
      out.push(pr.c);
      if (!pr.full) { out.push(polar(pr.c, pr.r, pr.s), polar(pr.c, pr.r, pr.e), polar(pr.c, pr.r, pr.s + sweepOf(pr.s, pr.e) / 2)); }
      [0, 90, 180, 270].forEach(q => { if (pr.full || onArc(q, pr.s, pr.e)) out.push(polar(pr.c, pr.r, q)); });
    }
  });
  if (s.type === 'text') out.push([s.x, s.y]);
  return out;
}

/** Does the shape touch the box (crossing selection) / sit fully inside it (window selection)? */
export function shapeInBox(s: SldShape, b: Box, crossing: boolean): boolean {
  const sb = shapeBox(s);
  const inside = sb.minX >= b.minX && sb.maxX <= b.maxX && sb.minY >= b.minY && sb.maxY <= b.maxY;
  if (inside || !crossing) return inside;
  if (sb.maxX < b.minX || sb.minX > b.maxX || sb.maxY < b.minY || sb.minY > b.maxY) return false;
  const edges: Prim[] = [[[b.minX, b.minY], [b.maxX, b.minY]], [[b.maxX, b.minY], [b.maxX, b.maxY]], [[b.maxX, b.maxY], [b.minX, b.maxY]], [[b.minX, b.maxY], [b.minX, b.minY]]]
    .map(([a, c]) => ({ k: 'seg', a: a as V, b: c as V }));
  const prims = shapePrims(s);
  if (prims.some(pr => edges.some(e => primIntersections(pr, e).length))) return true;
  // Entirely inside the box but box only partly covers its extents (e.g. a point of a long arc)
  return shapeKeyPoints(s).some(p => p[0] >= b.minX && p[0] <= b.maxX && p[1] >= b.minY && p[1] <= b.maxY);
}
