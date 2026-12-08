import { writeFileSync } from 'fs';
import { buildSldDrawing, writeSldBlocks, writeSldEntities, sldDxfLayers, DEFAULT_SLD_SYMBOLS_CONFIG } from '../src/utils/sldDrawing';
import { DxfWriter } from '../src/utils/dxfWriter';
import coordinates from '../src/config/coordinates.json';

const nodes: any[] = [
  { id: 't', kind: 'transformer', tagName: 'E', status: 'Existing', x: 0, y: 0, systemVoltage: '208Y/120' },
  { id: 'p', kind: 'panel', tagName: '1', status: 'New', x: 0, y: 0, connectedToId: 't', name: 'EV DISTRIBUTION PANEL', panelRatingAmps: 200, breakerRatingAmps: 200, systemVoltage: '208Y/120' },
  { id: 'c', kind: 'evCharger', tagName: '2', status: 'New', x: 0, y: 0, connectedToId: 'p', name: 'EV Charger 01-05', chargerCount: 5, chargerCurrentAmps: 32 },
];
const box = coordinates.e03Sld;
const d = buildSldDrawing(nodes, DEFAULT_SLD_SYMBOLS_CONFIG, { evChargerName: 'XCHARGE' });
const { minX, minY, maxX, maxY } = d.bounds;
const s = Math.min(box.w / (maxX - minX), box.h / (maxY - minY), box.maxScale);
const usedW = (maxX - minX) * s, usedH = (maxY - minY) * s;
console.log(`drawing ${(maxX - minX).toFixed(2)} x ${(maxY - minY).toFixed(2)} in -> scale ${s.toFixed(3)} -> ${usedW.toFixed(1)} x ${usedH.toFixed(1)} in of the ${box.w} x ${box.h} box`);

// Preview: sheet border + box + scaled SLD (scaled by re-building with scaled shapes is overkill —
// draw the SLD at 1:1 and the frame scaled down by 1/s around it instead).
const w = new DxfWriter();
w.begin({ minX: -40, minY: -40, maxX: 40, maxY: 40 }, sldDxfLayers());
w.pair(0, 'SECTION'); w.pair(2, 'BLOCKS'); writeSldBlocks(w, d); w.pair(0, 'ENDSEC');
w.pair(0, 'SECTION'); w.pair(2, 'ENTITIES');
const ox = minX - (box.w - usedW) / 2 / s, oyTop = maxY + (box.h - usedH) / 2 / s; // box top-left in drawing units
const fx = (sx: number) => ox + (sx - box.x) / s, fy = (sy: number) => oyTop - (box.y - sy) / s;
const rect = (x1: number, y1: number, x2: number, y2: number, c: number) => { w.line('0', fx(x1), fy(y1), fx(x2), fy(y1), c); w.line('0', fx(x2), fy(y1), fx(x2), fy(y2), c); w.line('0', fx(x2), fy(y2), fx(x1), fy(y2), c); w.line('0', fx(x1), fy(y2), fx(x1), fy(y1), c); };
rect(0.375, 0.375, 35.625, 23.625, 7);            // sheet border
rect(box.x, box.y - box.h, box.x + box.w, box.y, 1); // SLD box (red)
rect(32.125, 0.375, 35.625, 23.625, 8);           // title block strip
writeSldEntities(w, d);
w.pair(0, 'ENDSEC'); w.pair(0, 'EOF');
writeFileSync('c:/tmp/sld_sample.dxf', w.text());
