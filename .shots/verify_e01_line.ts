import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';
const layouts = (DEFAULT_LAYOUTS_CONFIG as any[]).map(l => l.name !== 'E-01' ? l : { ...l, blocks: [...l.blocks, { name: 'NOTES (MText)', x: 0.625, y: 22.5, scale: 1, visible: true, textContent: '[x] SCOPE OF WORK SHALL COMPLY WITH THE 2025 CEC ART. 625.\n[x] EXISTING PARKING SPACES NEED TO BE RESTRIPED.' }] });
const lines = generateAutoLispCode(layouts, { codeStandard: 'CEC', projectName: 'T', revisionHistory: [] } as any, true).split('\n');
const s = lines.findIndex(l => l.includes('((= name "E-01")'));
lines.slice(s, s + 14).filter(l => /DrawLine|ENLARGED|InsertNotesMTextAt layoutName/.test(l)).forEach(l => console.log(l.trim().replace(/\(list ".*"\)/, '(list ...)').slice(0, 140)));
