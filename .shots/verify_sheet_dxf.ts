import { writeFileSync } from 'fs';
import { DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';
import { generateSheetSetDxf } from '../src/utils/dxfSheetSet';

const nodes = [
  { id: 't', kind: 'transformer', tagName: 'E', status: 'Existing', x: 0, y: 0, ratingKVA: 75, systemVoltage: '480Y/277' },
  { id: 'p', kind: 'panel', tagName: '1', status: 'New', x: 0, y: 0, connectedToId: 't', name: 'EVD PANEL', systemVoltage: '208Y/120', panelRatingAmps: 400 },
  { id: 'c', kind: 'evCharger', tagName: '2', status: 'New', x: 0, y: 0, connectedToId: 'p', chargerCurrentAmps: 48, chargerCount: 2 },
];
const layouts = (DEFAULT_LAYOUTS_CONFIG as any[]).map(l => (l.name === 'E-03' ? { ...l, sldEquipment: { nodes, connections: [] } } : l));
const info = { codeStandard: 'CEC', projectName: 'TEST', address: '3900 MOORPARK AVE', city: 'SAN JOSE', state: 'CA', zip: '95117', revisionHistory: [], evChargerName: 'XCHARGE' } as any;
const dxf = await generateSheetSetDxf(layouts as any, info, layouts as any);
writeFileSync('c:/tmp/sheets.dxf', dxf);
console.log(`sheets: ${layouts.length}, dxf ${(dxf.length / 1024).toFixed(0)} KB`);
