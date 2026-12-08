import { squareUpRectangle, rectangleAngleDeg, rotateShape } from "../src/utils/imageMarkup";
const W = 1280, H = 704;
// rough, ~20deg tilted quad clicked by hand (fractions)
const clicked: [number, number][] = [[0.30, 0.40], [0.52, 0.29], [0.60, 0.52], [0.37, 0.64]];
const r = squareUpRectangle(clicked, W, H);
const px = r.map(([x, y]) => [x * W, y * H]);
const dot = (i: number) => {
  const a = px[i], b = px[(i + 1) % 4], c = px[(i + 2) % 4];
  const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]];
  return (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v));
};
console.log("corner cosines (0 = right angle):", [0, 1, 2, 3].map(i => dot(i).toExponential(1)).join(" "));
console.log("angle:", rectangleAngleDeg(r, W, H));
const r2 = rotateShape(r, 15, W, H);
console.log("after +15deg:", rectangleAngleDeg(r2, W, H));
const r3 = rotateShape(r2, 30 - rectangleAngleDeg(r2, W, H), W, H);
console.log("set to 30deg:", rectangleAngleDeg(r3, W, H));
