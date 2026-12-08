import { generateAutoLispCode, DEFAULT_LAYOUTS_CONFIG } from '../src/utils/lispGenerator';

const info = { codeStandard: 'CEC', projectName: 'TEST', revisionHistory: [] } as any;
const show = (label: string, layouts: any[]) => {
  const lines = generateAutoLispCode(layouts, info, true).split('\n');
  console.log(`=== ${label}`);
  lines.filter(l => /DrawRectIfMissing layoutName|site-plan-map|Site Plan's Pin/i.test(l)).forEach(l => console.log(l.trim().slice(0, 150)));
};

show('A-01 without image', DEFAULT_LAYOUTS_CONFIG as any);
const withImg = (DEFAULT_LAYOUTS_CONFIG as any[]).map(l => l.name !== 'A-01' ? l : {
  ...l,
  blocks: [...l.blocks, { name: 'SITE PLAN MAP', x: 0, y: 0, scale: 1, visible: true, imageData: 'data:image/png;base64,AAAA', imageFade: 50, imageMarkups: [{ id: 'm1', kind: 'rect', points: [[0.1, 0.1], [0.3, 0.1], [0.3, 0.3], [0.1, 0.3]] }], leaderPin: [0.5, 0.5] }],
});
show('A-01 with image', withImg);
