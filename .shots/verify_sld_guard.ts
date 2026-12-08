import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';
const nodes = [{ id: 't', kind: 'transformer', tagName: 'E', status: 'Existing', x: 0, y: 0 }, { id: 'p', kind: 'panel', tagName: '1', status: 'New', x: 0, y: 0, connectedToId: 't' }];
const layouts = (DEFAULT_LAYOUTS_CONFIG as any[]).map(l => (l.name === 'E-03' ? { ...l, sldEquipment: { nodes, connections: [] } } : l));
const code = generateAutoLispCode(layouts as any, { projectName: 'T', revisionHistory: [] } as any, true);
const s = code.indexOf('(defun InsertEquipmentSldDiagram');
console.log(code.slice(s, code.indexOf('\n)', s) + 2).split('\n').map(l => l.slice(0, 120)).join('\n'));
const m = code.indexOf(';; 3b.');
console.log(code.slice(m, m + 420));
