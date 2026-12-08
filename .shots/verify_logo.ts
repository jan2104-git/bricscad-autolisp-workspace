import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';
const code = generateAutoLispCode(DEFAULT_LAYOUTS_CONFIG as any, { codeStandard: 'CEC', projectName: 'T', revisionHistory: [], clientLogoImage: 'data:image/png;base64,AAAA', clientLogoAspectRatio: 4.5, companyLogoImage: 'data:image/png;base64,AAAA', companyLogoAspectRatio: 4.5 } as any, true);
const lines = code.split('\n');
const s = lines.findIndex(l => l.includes('(defun InsertRightSideTitleBlockAt'));
lines.slice(s, s + 14).forEach(l => console.log(l));
console.log(lines.find(l => l.includes('(InsertRightSideTitleBlockAt layoutName'))!.trim().slice(0, 120));
