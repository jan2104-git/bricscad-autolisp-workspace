import * as G from '../src/utils/cad/geom';
import type { SldShape } from '../src/utils/sldDrawing';

let fails = 0;
const near = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) <= tol;
function check(name: string, ok: boolean, detail?: unknown) {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(detail)}`);
}

// TRIM: horizontal line (0,0)-(10,0) crossed by verticals at x=3 and x=7; pick at x=5 -> two pieces 0..3 and 7..10
{
  const shapes: SldShape[] = [
    { type: 'line', x1: 0, y1: 0, x2: 10, y2: 0 },
    { type: 'line', x1: 3, y1: -1, x2: 3, y2: 1 },
    { type: 'line', x1: 7, y1: -1, x2: 7, y2: 1 },
  ];
  const r = G.trimShape(shapes, 0, [5, 0])!;
  const pieces = r.filter(s => s.type === 'line' && s.y1 === 0 && s.y2 === 0) as any[];
  check('trim line middle', pieces.length === 2 && near(pieces[0].x2, 3) && near(pieces[1].x1, 7), pieces);
}
// TRIM circle r=1 at origin with line through it y=0 from -2..2: pick top (0,1) -> keeps bottom half (arc 180..360)
{
  const shapes: SldShape[] = [{ type: 'circle', cx: 0, cy: 0, r: 1 }, { type: 'line', x1: -2, y1: 0, x2: 2, y2: 0 }];
  const r = G.trimShape(shapes, 0, [0, 1])!;
  const arc = r.find(s => s.type === 'arc') as any;
  check('trim circle top half', !!arc && near(arc.start, 180) && near(arc.end, 0), arc);
}
// EXTEND: line (0,0)-(2,0) toward vertical boundary x=5
{
  const shapes: SldShape[] = [{ type: 'line', x1: 0, y1: 0, x2: 2, y2: 0 }, { type: 'line', x1: 5, y1: -1, x2: 5, y2: 1 }];
  const r = G.extendShape(shapes, 0, [1.9, 0])!;
  check('extend line to boundary', near((r[0] as any).x2, 5), r[0]);
}
// FILLET: L-corner (0,0)-(5,0) & (0,0)-(0,5) radius 1 -> tangent pts (1,0),(0,1), arc center (1,1) r 1 180..270
{
  const r = G.filletLines({ type: 'line', x1: 0, y1: 0, x2: 5, y2: 0 }, [4, 0], { type: 'line', x1: 0, y1: 0, x2: 0, y2: 5 }, [0, 4], 1)!;
  const a = r.arc as any;
  check('fillet radius 1', near(a.cx, 1) && near(a.cy, 1) && near(a.r, 1) && near(a.start, 180) && near(a.end, 270), a);
  check('fillet trims lines', near((r.l1 as any).x2, 1) && near((r.l2 as any).y2, 1), [r.l1, r.l2]);
}
// OFFSET rect outward by 0.5
{
  const o = G.offsetShape({ type: 'rect', x: 0, y: 0, w: 2, h: 2 }, 0.5, [3, 3]) as any;
  check('offset rect outward', o.points.some((p: number[]) => near(p[0], -0.5) && near(p[1], -0.5)) && o.points.some((p: number[]) => near(p[0], 2.5) && near(p[1], 2.5)), o.points);
}
// ARC3: (1,0),(0,1),(-1,0) -> center 0,0 r1 CCW 0..180
{
  const a = G.arc3([1, 0], [0, 1], [-1, 0])!;
  check('arc 3 points', near(a.cx, 0) && near(a.cy, 0) && near(a.r, 1) && near(a.start, 0) && near(a.end, 180), a);
}
// MIRROR arc 0..90 about y axis -> 90..180
{
  const m = G.transformShape({ type: 'arc', cx: 0, cy: 0, r: 1, start: 0, end: 90 }, G.matMirror([0, 0], [0, 1])) as any;
  check('mirror arc', near(m.start, 90) && near(m.end, 180), m);
}
// ROTATE line 90 deg about origin
{
  const m = G.transformShape({ type: 'line', x1: 1, y1: 0, x2: 2, y2: 0 }, G.matRotate([0, 0], 90)) as any;
  check('rotate line', near(m.x1, 0) && near(m.y1, 1) && near(m.x2, 0) && near(m.y2, 2), m);
}
// Tangent arc: from (0,0) heading +x, to (2,2): quarter arc CCW -> bulge tan(22.5)
{
  const b = G.tangentBulge([0, 0], [2, 2], [1, 0]);
  check('tangent bulge', near(b, Math.tan(Math.PI / 8)), b);
}
// Window vs crossing selection
{
  const l: SldShape = { type: 'line', x1: 0, y1: 0, x2: 4, y2: 0 };
  const box = { minX: 1, minY: -1, maxX: 2, maxY: 1 };
  check('window excludes partial', !G.shapeInBox(l, box, false));
  check('crossing includes partial', G.shapeInBox(l, box, true));
}
console.log(fails ? `${fails} FAILED` : 'all geometry tests passed');
