import { writeFileSync } from 'fs';
import { buildSldDrawing, sldDrawingToDxf } from '../src/utils/sldDrawing';

const nodes: any[] = [
  { id: 't', kind: 'transformer', tagName: 'E', status: 'Existing', x: 0, y: 0, ratingKVA: 75, systemVoltage: '480Y/277' },
  { id: 'm', kind: 'utilityMeter', tagName: '1', status: 'New', x: 0, y: 0, connectedToId: 't' },
  { id: 'p', kind: 'panel', tagName: '2', status: 'New', x: 0, y: 0, connectedToId: 'm', name: 'EVD PANEL', systemVoltage: '208Y/120', panelRatingAmps: 400 },
  { id: 's', kind: 'subPanel', tagName: '3', status: 'New', x: 0, y: 0, connectedToId: 'p', name: 'SUB PANEL A', systemVoltage: '208Y/120', panelRatingAmps: 200 },
  { id: 'c1', kind: 'evCharger', tagName: '4', status: 'New', x: 0, y: 0, connectedToId: 's', name: 'EVCS 01-02', chargerCurrentAmps: 48, chargerCount: 2 },
  { id: 'c2', kind: 'evCharger', tagName: '4', status: 'New', x: 0, y: 0, connectedToId: 's', name: 'EVCS 03', chargerCurrentAmps: 48 },
  { id: 'c3', kind: 'evCharger', tagName: '4', status: 'New', x: 0, y: 0, connectedToId: 'p', name: 'EVCS 04', chargerCurrentAmps: 80, chargerPoles: 3 },
];
const d = buildSldDrawing(nodes);
writeFileSync('c:/tmp/sld_sample.dxf', sldDrawingToDxf(d));
console.log(`blocks ${d.blocks.length}, wires ${d.wires.length}, tags ${d.tags.length}, bounds ${JSON.stringify(d.bounds)}`);
