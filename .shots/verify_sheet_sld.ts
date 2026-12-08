import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';

const nodes = [
  { id: 't', kind: 'transformer', tagName: 'E', status: 'Existing', x: 0, y: 0, ratingKVA: 75, systemVoltage: '480Y/277' },
  { id: 'p', kind: 'panel', tagName: '1', status: 'New', x: 0, y: 0, connectedToId: 't', name: 'EVD PANEL', systemVoltage: '208Y/120', panelRatingAmps: 400, breakerRatingAmps: 350 },
  { id: 'c', kind: 'evCharger', tagName: '2', status: 'New', x: 0, y: 0, connectedToId: 'p', chargerCurrentAmps: 48, chargerCount: 2 },
];
const layouts = (DEFAULT_LAYOUTS_CONFIG as any[]).map(l => (l.name === 'E-03' ? { ...l, sldEquipment: { nodes, connections: [] } } : l));
const code = generateAutoLispCode(layouts as any, { projectName: 'T', revisionHistory: [], evChargerName: 'XCHARGE' } as any, true);

function balance(src: string): number {
  let d = 0, inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === ';') { while (i < src.length && src[i] !== '\n') i++; }
    else if (c === '(') d++; else if (c === ')') d--;
  }
  return d;
}
console.log('whole file balance:', balance(code));
const s = code.indexOf('(defun InsertSheetSld ');
const body = code.slice(s, code.indexOf('\n)', s) + 2);
console.log('InsertSheetSld balance:', balance(body));
body.split('\n').forEach(l => console.log(l.length > 150 ? l.slice(0, 150) + '…' : l));
const m = code.indexOf(';; 3b.');
console.log(code.slice(m, m + 260));
