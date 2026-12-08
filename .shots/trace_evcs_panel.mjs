// Traces the EVCS distribution panel (screenshot pixels, y down) into the sldSymbols.json
// panel/subPanel symbols (inches, y up, origin = insertion point on the red feeder level).
import { readFileSync, writeFileSync } from "fs";

const S = 0.008, OX = 301, OY = 565;              // px -> in; origin in px
const X = px => +((px - OX) * S).toFixed(4);
const Y = py => +((OY - py) * S).toFixed(4);
const P = (...pts) => pts.map(([x, y]) => [X(x), Y(y)]);
const H = px => +(px * S).toFixed(4);
const TH = H(13), TS = H(9);                        // main / small text heights
const BUS = [416, 440, 464];                        // phase A/B/C bus x

const shapes = [];
const poly = (pts, extra = {}) => shapes.push({ type: "polyline", points: P(...pts), ...extra });
const arc = (cx, cy, r, start, end, extra = {}) => shapes.push({ type: "arc", cx: X(cx), cy: Y(cy), r: H(r), start, end, ...extra });
const dot = (cx, cy, r = 3) => shapes.push({ type: "circle", cx: X(cx), cy: Y(cy), r: H(r), fill: 7 });
const rect = (x1, y1, x2, y2) => poly([[x1, y1], [x2, y1], [x2, y2], [x1, y2]], { closed: true });
const text = (x, baseline, h, t, extra = {}) => shapes.push({ type: "text", x: X(x), y: Y(baseline), h, text: t, ...extra });

// Enclosure + header divider
rect(310, 131, 548, 645);
poly([[310, 184], [548, 184]]);
text(429, 181, TH, "DISTRIBUTION PANEL");
// A/B/C terminals, bus bars, breakers, bus-end dots
["A", "B", "C"].forEach((l, i) => {
  const x = BUS[i];
  rect(x - 6, 185, x + 6, 197);
  text(x, 195, TS, l);
  poly([[x, 197], [x, 615]]);
  arc(x, 282, 20, 90, 270);                         // breaker "(" on the bus
  dot(x, 262, 2.5); dot(x, 302, 2.5);
  dot(x, 615);
});
// Incoming feeders (black A, red B with hop over A, blue C with hops over A and B), into the top
poly([[32, 541], [185, 541], [185, 41], [416, 41], [416, 131]], { color: 250 });
poly([[32, 565], [207, 565], [207, 64], [410, 64]], { color: 1 });
arc(416, 64, 6, 0, 180, { color: 1 });
poly([[422, 64], [440, 64], [440, 131]], { color: 1 });
poly([[32, 590], [232, 590], [232, 89], [410, 89]], { color: 5 });
arc(416, 89, 6, 0, 180, { color: 5 });
poly([[422, 89], [434, 89]], { color: 5 });
arc(440, 89, 6, 0, 180, { color: 5 });
poly([[446, 89], [464, 89], [464, 131]], { color: 5 });
// Neutral + N/G terminals, green ground to the riser, ground electrode
poly([[32, 615], [312, 615]], { color: 9 });
rect(312, 608, 326, 622); text(319, 619, TS, "N");
rect(312, 625, 326, 639); text(319, 636, TS, "G");
poly([[326, 632], [570, 632]], { color: 3 });
poly([[570, 632], [570, 400]], { color: 8 });
poly([[319, 639], [319, 672]]);
poly([[314, 672], [324, 672], [322, 686], [316, 686]], { closed: true });
text(245, 676, TS, "ELECTRODE", { align: "left" });
text(340, 715, TH, "SERIES EV CHARGING STATION", { align: "left" });
text(372, 285, TH, "BREAKER", { rotation: 90 });

// Grey placeholders in the screenshot -> attributes filled from Equipment Details.
const attr = (tag, x, baseline, h, template, extra = {}) => ({ tag, x: X(x), y: Y(baseline), h, template, ...extra });
const attributes = [
  attr("HEADER", 429, 161, TH, "({status}){panelRatingAmps}A EVCS"),
  attr("NAME", 635, 74, TH, "({status}){name}"),
  attr("RATING", 635, 94, TH, "{panelRatingAmps}A,{voltage}, {phaseWire},NEMA 1"),
  attr("LOCATION", 635, 113, TH, "( EXTERIOR )"),
  attr("BREAKER", 350, 285, TH, "(1) {breakerRatingAmps}A/3P", { rotation: 90 }),
  attr("GROUND", 245, 664, TS, "({status}) GROUND", { align: "left" }),
  attr("INSTALL", 340, 675, TH, "INSTALL ({chargerCount}) {chargerBreakerAmps}A/2P BREAKERS", { align: "left" }),
  attr("NOTE", 340, 695, TH, "NOTE:FOR {evChargerName}", { align: "left" }),
  attr("MAINBREAKER", 340, 735, TH, "(1){breakerRatingAmps}A/3P MAIN BREAKER", { align: "left" }),
];

// Everything not explicitly colored is white/black (ACI 7) like the original block.
shapes.forEach(s => { if (s.color === undefined) s.color = 7; });

const symbol = name => ({ blockName: name, width: +((570 - 32) * S).toFixed(4), height: +(514 * S).toFixed(4), shapes, attributes });

// Compact JSON: one shape/attribute per line.
const fmt = (s, indent) => {
  const pad = " ".repeat(indent);
  return `{\n${pad}  "blockName": "${s.blockName}", "width": ${s.width}, "height": ${s.height},\n${pad}  "shapes": [\n${s.shapes.map(x => `${pad}    ${JSON.stringify(x)}`).join(",\n")}\n${pad}  ],\n${pad}  "attributes": [\n${s.attributes.map(x => `${pad}    ${JSON.stringify(x)}`).join(",\n")}\n${pad}  ]\n${pad}}`;
};

const path = "src/config/sldSymbols.json";
let json = readFileSync(path, "utf8");
const replaceSymbol = (key, name, nextKey) => {
  const start = json.indexOf(`"${key}": {`);
  const end = json.indexOf(`"${nextKey}": {`, start);
  if (start < 0 || end < 0) throw new Error(`can't find ${key}`);
  json = json.slice(0, start) + `"${key}": ${fmt(symbol(name), 4)},\n    ` + json.slice(end);
};
replaceSymbol("panel", "SLD_PANEL", "subPanel");
replaceSymbol("subPanel", "SLD_SUB_PANEL", "evCharger");
JSON.parse(json); // must stay valid
writeFileSync(path, json);
console.log(`panel: ${shapes.length} shapes, ${attributes.length} attributes, width ${symbol("x").width}in`);
