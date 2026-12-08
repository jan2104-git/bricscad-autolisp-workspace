import { writeFileSync } from 'fs';
import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';
import { generateLayoutPdf } from '../src/utils/pdfGenerator';

const info = { codeStandard: 'CEC', projectName: 'T', revisionHistory: [], adaRequired: 'Yes' } as any;
// Show the EV charger legend rows too (they're conditional on an E-03 charger's Level).
const layouts = (DEFAULT_LAYOUTS_CONFIG as any[]).map(l => l.name !== 'E-03' ? l : {
  ...l, sldEquipment: { connections: [], nodes: [
    { id: 'a', kind: 'evCharger', tagName: '1', status: 'New', x: 0, y: 0, chargerLevel: 'Level 2' },
    { id: 'b', kind: 'evCharger', tagName: '1', status: 'New', x: 0, y: 0, chargerLevel: 'Level 3' },
  ] },
});
const code = generateAutoLispCode(layouts as any, info, true);

// Paren balance per top-level form, skipping strings and ; comments.
function balance(src: string): number {
  let depth = 0, inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === ';') { while (i < src.length && src[i] !== '\n') i++; }
    else if (c === '(') depth++;
    else if (c === ')') depth--;
  }
  return depth;
}
for (const fn of ['DrawLegendSymbol', 'LegendSolidFill', 'TagLegendSymbol', 'DeleteLegendSymbols', 'InsertLegendTableAt']) {
  const start = code.indexOf(`(defun ${fn} `);
  const next = code.indexOf('\n(defun ', start + 10);
  const body = code.slice(start, next === -1 ? undefined : next).replace(/\n;;[^\n]*/g, '');
  console.log(`${fn}: paren balance ${balance(body)}`);
}
console.log('whole file paren balance:', balance(code));
const call = code.slice(code.indexOf('(InsertLegendTableAt layoutName'));
console.log('legend call:', call.slice(0, call.indexOf('\n     (StackAfterLastTable')).split('\n').slice(0, 4).map(l => l.trim().slice(0, 170)).join('\n'));

const g02 = layouts.find(l => l.name === 'G-02');
const bytes = await generateLayoutPdf(g02, info, layouts as any);
writeFileSync('c:/tmp/g02.pdf', bytes);
console.log('pdf bytes', bytes.length);
