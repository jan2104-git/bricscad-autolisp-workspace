import { COMMANDS, CadApi, Inp, parseInput, resolveCommand, Req } from '../src/utils/cad/commands';
import type { SldShape, SldAttributeDef } from '../src/utils/sldDrawing';

let fails = 0;
const check = (name: string, ok: boolean, d?: unknown) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(d)}`); };

function run(name: string, shapes: SldShape[], sel: number[], inputs: (Inp | string)[]) {
  let cur = shapes, selection = sel; const attrs: SldAttributeDef[] = []; const logs: string[] = [];
  const api: CadApi = {
    get: () => cur, set: n => { cur = n; }, sel: () => selection, setSel: ix => { selection = ix; }, log: m => logs.push(m),
    addAttribute: a => attrs.push(a), zoomExtents: () => {}, zoomWindow: () => {},
    state: { offsetDist: 1, filletRadius: 0, textHeight: 0.12, circleRadius: 0.5 },
  };
  const gen = COMMANDS[resolveCommand(name)!](api);
  let r = gen.next(undefined as unknown as Inp);
  let last: [number, number] | null = null;
  for (const raw of inputs) {
    if (r.done) break;
    const req = r.value as Req;
    const inp = typeof raw === 'string' ? parseInput(raw, req, last, [1, 0]) : raw;
    if (!inp) throw new Error(`could not parse "${raw}" for ${req.prompt}`);
    if (inp.t === 'point') last = inp.p;
    r = gen.next(inp);
  }
  return { shapes: cur, attrs, logs, done: !!r.done };
}

// LINE typed: 0,0 -> @2,0 -> @0,1 -> Close
{
  const r = run('L', [], [], ['0,0', '@2,0', '@0,1', 'C']);
  check('LINE with relative coords + Close', r.shapes.length === 3 && (r.shapes[2] as any).x2 === 0 && (r.shapes[2] as any).y2 === 0 && r.done, r.shapes);
}
// PLINE with an arc segment: 0,0 -> 2,0 -> A -> 4,2 -> enter
{
  const r = run('PL', [], [], ['0,0', '2,0', 'A', '4,2', '']);
  const pl = r.shapes[0] as any;
  check('PLINE line + tangent arc', pl?.type === 'polyline' && pl.points.length === 3 && Math.abs(pl.bulges[1] - Math.tan(Math.PI / 8)) < 1e-6, pl);
}
// Direct distance entry: LINE from 0,0, type 3 with cursor direction +x
{
  const r = run('LINE', [], [], ['0,0', '3', '']);
  check('direct distance entry', (r.shapes[0] as any).x2 === 3, r.shapes);
}
// MOVE selected line by @1,1
{
  const r = run('M', [{ type: 'line', x1: 0, y1: 0, x2: 1, y2: 0 }], [0], ['0,0', '@1,1']);
  check('MOVE', (r.shapes[0] as any).x1 === 1 && (r.shapes[0] as any).y1 === 1, r.shapes);
}
// ROTATE 90 about origin (typed angle)
{
  const r = run('RO', [{ type: 'line', x1: 1, y1: 0, x2: 2, y2: 0 }], [0], ['0,0', '90']);
  check('ROTATE typed angle', Math.abs((r.shapes[0] as any).y2 - 2) < 1e-6, r.shapes);
}
// MIRROR keep source
{
  const r = run('MI', [{ type: 'line', x1: 1, y1: 0, x2: 2, y2: 1 }], [0], ['0,0', '0,1', 'N']);
  check('MIRROR keeps source', r.shapes.length === 2 && (r.shapes[1] as any).x1 === -1, r.shapes);
}
// OFFSET distance 0.5 a line upward
{
  const r = run('O', [{ type: 'line', x1: 0, y1: 0, x2: 2, y2: 0 }], [], ['0.5', { t: 'pick', i: 0, p: [1, 0] }, '1,1', '']);
  check('OFFSET line', r.shapes.length === 2 && (r.shapes[1] as any).y1 === 0.5, r.shapes);
}
// ARRAY rectangular 1 row x 3 cols spacing 2
{
  const r = run('AR', [{ type: 'circle', cx: 0, cy: 0, r: 0.2 }], [0], ['R', '1', '3', '2']);
  check('ARRAY rectangular', r.shapes.length === 3 && (r.shapes[2] as any).cx === 4, r.shapes);
}
// FILLET radius 0.5 between two lines
{
  const r = run('F', [{ type: 'line', x1: 0, y1: 0, x2: 3, y2: 0 }, { type: 'line', x1: 0, y1: 0, x2: 0, y2: 3 }], [], ['R', '0.5', { t: 'pick', i: 0, p: [2, 0] }, { t: 'pick', i: 1, p: [0, 2] }]);
  check('FILLET with radius option', r.shapes.length === 3 && r.shapes[2].type === 'arc', r.shapes);
}
// ATTDEF
{
  const r = run('ATT', [], [], ['RATING', '{panelRatingAmps}A', '0.1', '1,1']);
  check('ATTDEF', r.attrs.length === 1 && r.attrs[0].tag === 'RATING' && r.attrs[0].template === '{panelRatingAmps}A', r.attrs);
}
console.log(fails ? `${fails} FAILED` : 'all command tests passed');
