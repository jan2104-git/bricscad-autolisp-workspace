// Geometry for the Aerial View markup tools. Points are 0-1 image fractions (x right, y down);
// every calculation happens in real pixel proportions (x * imgW, y * imgH) so "right angle" means
// a right angle on the actual image — and therefore in BricsCAD, which keeps the image's aspect.

type Pt = [number, number];

const toPx = (p: Pt, w: number, h: number): Pt => [p[0] * w, p[1] * h];
const toFrac = (p: Pt, w: number, h: number): Pt => [p[0] / w, p[1] / h];
const rotate = ([x, y]: Pt, [cx, cy]: Pt, a: number): Pt => {
  const c = Math.cos(a), s = Math.sin(a);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
};
const centroid = (pts: Pt[]): Pt => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

// Squares up a hand-clicked 4-corner outline into a perfect rectangle, keeping its tilt. The tilt
// is the average direction of all 4 edges taken modulo 90 degrees (angles x4, averaged on the
// unit circle, /4), so a slightly crooked edge anywhere evens out instead of one edge deciding.
// Size/position: in the tilt-aligned frame, each side sits at the mean of the two corners nearest it.
export function squareUpRectangle(corners: Pt[], imgW: number, imgH: number): Pt[] {
  const px = corners.map(p => toPx(p, imgW, imgH));
  let sx = 0, sy = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = px[i];
    const [bx, by] = px[(i + 1) % 4];
    const a = Math.atan2(by - ay, bx - ax) * 4;
    sx += Math.cos(a);
    sy += Math.sin(a);
  }
  const theta = Math.atan2(sy, sx) / 4;
  const c = centroid(px);
  const local = px.map(p => rotate(p, c, -theta));
  const xs = local.map(p => p[0]).sort((a, b) => a - b);
  const ys = local.map(p => p[1]).sort((a, b) => a - b);
  const left = (xs[0] + xs[1]) / 2, right = (xs[2] + xs[3]) / 2;
  const top = (ys[0] + ys[1]) / 2, bottom = (ys[2] + ys[3]) / 2;
  const rect: Pt[] = [[left, top], [right, top], [right, bottom], [left, bottom]];
  return rect.map(p => toFrac(rotate(p, c, theta), imgW, imgH));
}

// Tilt of a rectangle in degrees as BricsCAD reads it (counter-clockwise positive, 0 = level),
// taken from its first edge and normalized to (-90, 90].
export function rectangleAngleDeg(points: Pt[], imgW: number, imgH: number): number {
  const [a, b] = points.map(p => toPx(p, imgW, imgH));
  let deg = (Math.atan2(-(b[1] - a[1]), b[0] - a[0]) * 180) / Math.PI;
  while (deg > 90) deg -= 180;
  while (deg <= -90) deg += 180;
  return Math.round(deg * 100) / 100;
}

// Rotates a shape about its own center by deltaDeg (counter-clockwise positive, as in BricsCAD —
// screen y points down, hence the sign flip).
export function rotateShape(points: Pt[], deltaDeg: number, imgW: number, imgH: number): Pt[] {
  const px = points.map(p => toPx(p, imgW, imgH));
  const c = centroid(px);
  const a = (-deltaDeg * Math.PI) / 180;
  return px.map(p => toFrac(rotate(p, c, a), imgW, imgH));
}
