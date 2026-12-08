import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';

// The user's E-03 equipment, reconstructed from their 12:21 generate_sheets.lsp.
const nodes = [
  { id: 'sld-1788773548049', kind: 'transformer', tagName: 'E', status: 'Existing', x: 0, y: 0, paramValue: '3Ø 208Y/120V SECONDARY', systemVoltage: '208Y/120' },
  { id: 'sld-1788773550289', kind: 'panel', tagName: '1', status: 'New', x: 0, y: 0, connectedToId: 'sld-1788773548049', paramValue: 'EVCS 3Ø 208Y/120V PANEL', name: 'EV DISTRIBUTION PANEL', nameAuto: true, panelRatingAmps: 200, breakerRatingAmps: 200, systemVoltage: '208Y/120' },
  { id: 'sld-1788773550745', kind: 'evCharger', tagName: '2', status: 'New', x: 0, y: 0, connectedToId: 'sld-1788773550289', name: 'EV Charger 01-05', chargerCount: 5, chargerCurrentAmps: 32 },
];
const layouts = (DEFAULT_LAYOUTS_CONFIG as any[]).map(l => (l.name === 'E-03' ? { ...l, sldEquipment: { nodes, connections: [] } } : l));
for (const dev of [true, false]) {
  try {
    const code = generateAutoLispCode(layouts as any, { projectName: 'CKE BRAIN', revisionHistory: [], evChargerName: 'XCHARGE' } as any, dev);
    console.log(`devMode=${dev}: OK, InsertSheetSld present: ${code.includes('(defun InsertSheetSld')}, called: ${code.includes("'InsertSheetSld")}`);
    console.log(code.split('\n').filter(l => l.includes('[SLD] Drew')).map(l => l.trim()).join('\n'));
  } catch (e: any) {
    console.log(`devMode=${dev}: THROWS ->`, e?.stack?.split('\n').slice(0, 6).join('\n'));
  }
}
