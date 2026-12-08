import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';
const code = generateAutoLispCode(DEFAULT_LAYOUTS_CONFIG as any, { codeStandard: 'CEC', projectName: 'TEST', revisionHistory: [] } as any, true);
const lines = code.split('\n');
lines.forEach((l, i) => {
  if (/AddTextToLayout layoutName .*(SITE PLAN|ELECTRICAL DIAGRAM)/.test(l)) {
    const ctx = lines.slice(Math.max(0, i - 400), i).reverse().find(x => /layoutName\s+"[A-Z]-\d/.test(x));
    console.log('SHEET:', (ctx || '').trim().slice(0, 60));
    console.log(lines.slice(i, i + 6).join('\n'));
  }
});
