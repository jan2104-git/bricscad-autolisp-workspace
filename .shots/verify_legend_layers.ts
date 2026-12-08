import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG, LEGEND_SYMBOLS, legendSymbolLayer } from '../src/utils/lispGenerator';

const code = generateAutoLispCode(DEFAULT_LAYOUTS_CONFIG as any, { codeStandard: 'CEC', projectName: 'T', revisionHistory: [], adaRequired: 'Yes' } as any, true);
const blocks = Object.keys(LEGEND_SYMBOLS);
const found = blocks.filter(b => code.includes(`"${legendSymbolLayer(b).name}" ${legendSymbolLayer(b).color})`));
console.log(`layers emitted: ${found.length}/${blocks.length}`);
console.log(found.map(b => legendSymbolLayer(b).name).join(', '));
console.log('missing (hidden by condition on this sample):', blocks.filter(b => !found.includes(b)).join(', ') || 'none');
