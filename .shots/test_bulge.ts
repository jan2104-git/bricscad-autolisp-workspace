import { bulgeArc } from '../src/utils/sldDrawing';

// Expected: a=(0,0) b=(2,0)
//  bulge +1 (CCW semicircle): center (1,0) r 1, runs a->b counter-clockwise => passes BELOW? CCW from angle 180 (a) to 0 (b)
//   going CCW from 180 -> 360 passes 270 (below). start=180 end=0 (i.e. 360).
//  bulge -1 (CW semicircle): passes above; as CCW arc b->a: start 0 end 180.
//  bulge tan(22.5deg) (90deg CCW): center (1,-1) r sqrt2, start 135 end 45? a angle = atan2(1,-1)=135, b = 45 -> CCW 135->45 goes the long way. Hmm.
const cases: [number, string][] = [[1, 'CCW half'], [-1, 'CW half'], [Math.tan(Math.PI / 8), 'CCW quarter'], [-Math.tan(Math.PI / 8), 'CW quarter'], [Math.tan(3 * Math.PI / 8), 'CCW 270']];
for (const [b, label] of cases) {
  const r = bulgeArc([0, 0], [2, 0], b);
  // sample the arc's CCW midpoint
  let sweep = ((r.end - r.start) % 360 + 360) % 360; if (sweep === 0) sweep = 360;
  const mid = ((r.start + sweep / 2) * Math.PI) / 180;
  console.log(label.padEnd(12), `center (${r.cx.toFixed(3)}, ${r.cy.toFixed(3)}) r ${r.r.toFixed(3)} start ${r.start.toFixed(1)} end ${r.end.toFixed(1)} sweep ${sweep.toFixed(1)} mid-y ${(r.cy + r.r * Math.sin(mid)).toFixed(3)}`);
}
