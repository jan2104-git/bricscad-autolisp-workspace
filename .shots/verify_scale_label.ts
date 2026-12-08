import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';

const info = { codeStandard: 'CEC', projectName: 'T', revisionHistory: [] } as any;
for (const [label, block] of [
  ['scale only, no image', { name: 'SITE PLAN MAP', x: 0, y: 0, scale: 1, visible: true, aerialScale: '1" = 20\'' }],
  ['scale + image', { name: 'SITE PLAN MAP', x: 0, y: 0, scale: 1, visible: true, imageData: 'data:image/png;base64,AAAA', aerialScale: '1/32" = 1\'-0"' }],
  ['no block', null],
] as const) {
  const layouts = (DEFAULT_LAYOUTS_CONFIG as any[]).map(l => l.name !== 'A-01' || !block ? l : { ...l, blocks: [...l.blocks, block] });
  const lines = generateAutoLispCode(layouts, info, true).split('\n');
  const hit = lines.find(l => l.includes('SCALE: 1'));
  console.log(`${label}: ${hit ? hit.trim().slice(0, 110) : 'no scale label'}`);
}
