import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';

const code = generateAutoLispCode(DEFAULT_LAYOUTS_CONFIG as any, { codeStandard: 'CEC', projectName: 'T', revisionHistory: [], numEvcs: 2, evChargerName: 'XCharge' } as any, true);
const lines = code.split('\n');
console.log((lines.find(x => x.includes('CHARGING STATIONS')) || 'no header line').trim().slice(0, 240));
lines.filter(x => /SetTextHeight \(list tableObj [124] /.test(x)).forEach(x => console.log(x.trim()));
