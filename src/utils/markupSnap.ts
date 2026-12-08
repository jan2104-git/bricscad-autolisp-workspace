// Object snaps for the Aerial View markup canvas (ImageMarkupCanvas), modelled on BricsCAD's
// OSNAP modes. All geometry is in image pixels (fraction * natural width/height) so angles and
// distances are true on non-square images; callers convert back to 0-1 fractions.

export type Vec = [number, number];
export type SnapKind =
  | 'endpoint' | 'midpoint' | 'node' | 'intersection' | 'perpendicular' | 'nearest'
  | 'geometricCenter' | 'apparentIntersection' | 'extension' | 'parallel';

export interface SnapShape { points: Vec[]; closed: boolean; }

export interface SnapResult {
  kind: SnapKind;
  point: Vec;
  /** Dashed tracking line to draw for extension / parallel. */
  guide?: [Vec, Vec];
}

export interface SnapQuery {
  cursor: Vec;
  shapes: SnapShape[];
  nodes: Vec[];
  /** Last picked point of the shape being drawn — enables perpendicular / parallel. */
  base?: Vec;
  enabled: ReadonlySet<SnapKind>;
  aperture: number;
  parallelToleranceDeg: number;
}

// When several snaps are inside the aperture the higher-priority one wins (ties: closest).
const PRIORITY: SnapKind[] = [
  'endpoint', 'intersection', 'midpoint', 'geometricCenter', 'node',
  'apparentIntersection', 'perpendicular', 'extension', 'parallel', 'nearest',
];

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Vec, b: Vec) => a[0] * b[1] - a[1] * b[0];
const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);

type Seg = [Vec, Vec];

const segmentsOf = (s: SnapShape): Seg[] => {
  const out: Seg[] = [];
  for (let i = 0; i + 1 < s.points.length; i++) out.push([s.points[i], s.points[i + 1]]);
  if (s.closed && s.points.length > 2) out.push([s.points[s.points.length - 1], s.points[0]]);
  return out.filter(([a, b]) => dist(a, b) > 1e-9);
};

/** Parameter t of the foot of p on the infinite line a→b. */
const projT = (p: Vec, [a, b]: Seg) => dot(sub(p, a), sub(b, a)) / dot(sub(b, a), sub(b, a));
const at = ([a, b]: Seg, t: number): Vec => add(a, mul(sub(b, a), t));

/** Intersection of the infinite lines through s1 and s2, with each line's parameter. */
const lineX = (s1: Seg, s2: Seg): { p: Vec; t: number; u: number } | null => {
  const r = sub(s1[1], s1[0]), q = sub(s2[1], s2[0]);
  const d = cross(r, q);
  if (Math.abs(d) < 1e-9) return null;
  const w = sub(s2[0], s1[0]);
  const t = cross(w, q) / d, u = cross(w, r) / d;
  return { p: at(s1, t), t, u };
};

const EPS = 1e-6;
const inSeg = (t: number) => t >= -EPS && t <= 1 + EPS;

export function findSnap(q: SnapQuery): SnapResult | null {
  const { cursor, enabled, aperture } = q;
  if (enabled.size === 0) return null;
  const segs = q.shapes.flatMap(segmentsOf);
  const cands: (SnapResult & { d: number })[] = [];
  const push = (kind: SnapKind, point: Vec, guide?: [Vec, Vec]) => {
    if (!enabled.has(kind)) return;
    const d = dist(point, cursor);
    if (d <= aperture) cands.push({ kind, point, guide, d });
  };

  for (const s of q.shapes) {
    // Every vertex of a line or rectangle is an endpoint, as in BricsCAD.
    for (const p of s.points) push('endpoint', p);
    if (s.closed && s.points.length > 2) {
      push('geometricCenter', mul(s.points.reduce(add, [0, 0] as Vec), 1 / s.points.length));
    }
  }
  for (const n of q.nodes) push('node', n);

  for (const sg of segs) {
    push('midpoint', at(sg, 0.5));
    const t = projT(cursor, sg);
    if (inSeg(t)) push('nearest', at(sg, t));
    // Extension: cursor near the line beyond either end of the segment.
    else if (enabled.has('extension')) {
      const p = at(sg, t);
      push('extension', p, [t < 0 ? sg[0] : sg[1], p]);
    }
    if (q.base) {
      const tf = projT(q.base, sg);
      const foot = at(sg, tf);
      if (dist(foot, q.base) > EPS) push('perpendicular', foot);
    }
  }

  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const x = lineX(segs[i], segs[j]);
      if (!x) continue;
      // Skip shared vertices — endpoint already covers them.
      if (inSeg(x.t) && inSeg(x.u)) {
        const atVertex = [segs[i][0], segs[i][1]].some(v => dist(v, x.p) < EPS);
        if (!atVertex) push('intersection', x.p);
      } else push('apparentIntersection', x.p);
    }
  }

  // Parallel: rubber-band direction within tolerance of an existing segment's direction.
  if (q.base && enabled.has('parallel') && dist(cursor, q.base) > aperture) {
    const v = sub(cursor, q.base);
    const tol = Math.sin((q.parallelToleranceDeg * Math.PI) / 180);
    let best: { p: Vec; d: number } | null = null;
    for (const sg of segs) {
      const dir = sub(sg[1], sg[0]);
      const len = Math.hypot(dir[0], dir[1]);
      const unit = mul(dir, 1 / len);
      if (Math.abs(cross(unit, v)) / Math.hypot(v[0], v[1]) > tol) continue;
      const p = add(q.base, mul(unit, dot(v, unit)));
      const d = dist(p, cursor);
      if (!best || d < best.d) best = { p, d };
    }
    if (best) cands.push({ kind: 'parallel', point: best.p, guide: [q.base, best.p], d: best.d });
  }

  if (cands.length === 0) return null;
  cands.sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind) || a.d - b.d);
  const { d: _d, ...best } = cands[0];
  return best;
}
