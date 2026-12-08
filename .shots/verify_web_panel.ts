import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';

const nodes = [
  { id: 't', kind: 'transformer', tagName: 'E', status: 'Existing', x: 0, y: 0, ratingKVA: 75, systemVoltage: '480Y/277' },
  { id: 'p', kind: 'panel', tagName: '1', status: 'New', x: 0, y: 0, connectedToId: 't', name: 'EVCS DISTRIBUTION PANEL', systemVoltage: '208Y/120', panelRatingAmps: 400, breakerRatingAmps: 350 },
  { id: 's', kind: 'subPanel', tagName: '2', status: 'New', x: 0, y: 0, connectedToId: 'p', name: 'SUB PANEL A', systemVoltage: '208Y/120', panelRatingAmps: 200 },
  { id: 'c', kind: 'evCharger', tagName: '3', status: 'New', x: 0, y: 0, connectedToId: 's', chargerCount: 4 },
];
const layouts = (DEFAULT_LAYOUTS_CONFIG as any[]).map(l => (l.name === 'E-03' ? { ...l, sldEquipment: { nodes, connections: [] } } : l));
const code = generateAutoLispCode(layouts as any, { codeStandard: 'CEC', projectName: 'T', revisionHistory: [], evChargerName: 'Espen Apartment' } as any, true);

function balance(src: string): number {
  let depth = 0, inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === ';') { while (i < src.length && src[i] !== '\n') i++; }
    else if (c === '(') depth++; else if (c === ')') depth--;
  }
  return depth;
}
const defStart = code.indexOf('(defun DefineWebSldBlock');
console.log('DefineWebSldBlock defun balance:', balance(code.slice(defStart, code.indexOf('\n(defun ', defStart + 5))));
console.log('whole file balance:', balance(code));
const calls = code.split('\n').filter(l => l.includes('(DefineWebSldBlock "'));
console.log('block definitions emitted:', calls.length, calls.map(c => c.trim().slice(0, 60)).join(' | '));
code.split('\n').filter(l => l.includes('(InsertEquipmentSldNode "')).forEach(l => {
  const m = l.match(/InsertEquipmentSldNode "(\w+)" "(\w+)" "([^"]*)" "([^"]*)" "([^"]*)" .*? ([\d.]+) "/);
  const attrs = (l.match(/\(cons "[A-Z]+" "[^"]*"\)/g) || []).map(s => s.replace(/\(cons "([A-Z]+)" "([^"]*)"\)/, '$1=$2'));
  console.log(`${m?.[2]}: block="${m?.[3]}" lib="${m?.[5]}"${attrs.length ? `\n    ${attrs.join('\n    ')}` : ''}`);
});
