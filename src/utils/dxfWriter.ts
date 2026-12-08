// Minimal R12 (AC1009) ASCII DXF writer shared by the SLD export (sldDrawing.ts) and the whole
// sheet-set export (dxfSheetSet.ts). R12 opens directly in BricsCAD/AutoCAD and needs no handles.

export const dxfNum = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v).toFixed(4);
export const dxfClean = (s: string) => s.replace(/[\r\n]+/g, ' ');

export interface DxfLayer { name: string; color: number }

export class DxfWriter {
  private out: string[] = [];
  pair(code: number, value: string | number) {
    this.out.push(String(code), typeof value === 'number' ? dxfNum(value) : value);
  }
  text() { return this.out.join('\r\n') + '\r\n'; }

  /** HEADER + TABLES (LTYPE CONTINUOUS + the given dash linetypes, the given layers, STYLE STANDARD). */
  begin(bounds: { minX: number; minY: number; maxX: number; maxY: number }, layers: DxfLayer[],
        linetypes: Record<string, { description: string; dashes: number[] }> = {}) {
    const p = this.pair.bind(this);
    p(0, 'SECTION'); p(2, 'HEADER');
    p(9, '$ACADVER'); p(1, 'AC1009');
    p(9, '$INSBASE'); p(10, 0); p(20, 0); p(30, 0);
    p(9, '$EXTMIN'); p(10, bounds.minX); p(20, bounds.minY); p(30, 0);
    p(9, '$EXTMAX'); p(10, bounds.maxX); p(20, bounds.maxY); p(30, 0);
    p(0, 'ENDSEC');
    p(0, 'SECTION'); p(2, 'TABLES');
    const lts = Object.entries(linetypes);
    p(0, 'TABLE'); p(2, 'LTYPE'); p(70, String(1 + lts.length));
    p(0, 'LTYPE'); p(2, 'CONTINUOUS'); p(70, '0'); p(3, 'Solid line'); p(72, '65'); p(73, '0'); p(40, 0);
    lts.forEach(([name, lt]) => {
      p(0, 'LTYPE'); p(2, name); p(70, '0'); p(3, lt.description); p(72, '65');
      p(73, String(lt.dashes.length)); p(40, lt.dashes.reduce((s, d) => s + Math.abs(d), 0));
      lt.dashes.forEach(d => p(49, d));
    });
    p(0, 'ENDTAB');
    const all = [{ name: '0', color: 7 }, ...layers.filter(l => l.name !== '0')];
    const unique = all.filter((l, i) => all.findIndex(o => o.name === l.name) === i);
    p(0, 'TABLE'); p(2, 'LAYER'); p(70, String(unique.length));
    unique.forEach(l => { p(0, 'LAYER'); p(2, l.name); p(70, '0'); p(62, String(l.color)); p(6, 'CONTINUOUS'); });
    p(0, 'ENDTAB');
    p(0, 'TABLE'); p(2, 'STYLE'); p(70, '1');
    p(0, 'STYLE'); p(2, 'STANDARD'); p(70, '0'); p(40, 0); p(41, 1); p(50, 0); p(71, '0'); p(42, 0.2); p(3, 'txt'); p(4, '');
    p(0, 'ENDTAB');
    p(0, 'ENDSEC');
  }

  /** Entity header: type, layer, optional linetype (6) and color (62). */
  head(type: string, layer: string, color?: number, linetype?: string) {
    this.pair(0, type); this.pair(8, layer);
    if (linetype) this.pair(6, linetype);
    if (color !== undefined) this.pair(62, String(color));
  }
  line(layer: string, x1: number, y1: number, x2: number, y2: number, color?: number, linetype?: string) {
    this.head('LINE', layer, color, linetype);
    this.pair(10, x1); this.pair(20, y1); this.pair(30, 0); this.pair(11, x2); this.pair(21, y2); this.pair(31, 0);
  }
  circle(layer: string, cx: number, cy: number, r: number, color?: number, linetype?: string) {
    this.head('CIRCLE', layer, color, linetype);
    this.pair(10, cx); this.pair(20, cy); this.pair(30, 0); this.pair(40, r);
  }
  arc(layer: string, cx: number, cy: number, r: number, start: number, end: number, color?: number, linetype?: string) {
    this.head('ARC', layer, color, linetype);
    this.pair(10, cx); this.pair(20, cy); this.pair(30, 0); this.pair(40, r); this.pair(50, start); this.pair(51, end);
  }
  /** Filled triangle/quad (R12 SOLID — vertices in "Z" order: 1, 2, 4, 3). */
  solid(layer: string, pts: [number, number][], color?: number) {
    const [a, b, c, d] = [pts[0], pts[1], pts[2], pts[3] || pts[2]];
    this.pair(0, 'SOLID'); this.pair(8, layer); if (color !== undefined) this.pair(62, String(color));
    this.pair(10, a[0]); this.pair(20, a[1]); this.pair(30, 0);
    this.pair(11, b[0]); this.pair(21, b[1]); this.pair(31, 0);
    this.pair(12, d[0]); this.pair(22, d[1]); this.pair(32, 0);
    this.pair(13, c[0]); this.pair(23, c[1]); this.pair(33, 0);
  }
  /** TEXT left-aligned at its baseline, or centered (alignment point 11/21). */
  textEntity(layer: string, x: number, y: number, h: number, text: string, opts: { center?: boolean; rotation?: number; color?: number } = {}) {
    this.pair(0, 'TEXT'); this.pair(8, layer); if (opts.color !== undefined) this.pair(62, String(opts.color));
    this.pair(10, x); this.pair(20, y); this.pair(30, 0); this.pair(40, h); this.pair(1, dxfClean(text));
    if (opts.rotation) this.pair(50, opts.rotation);
    if (opts.center) { this.pair(72, '1'); this.pair(11, x); this.pair(21, y); this.pair(31, 0); }
  }
}

/** Nearest AutoCAD color index for an RGB (0-1) color; black and white both map to 7. */
export function rgbToAci(r: number, g: number, b: number): number {
  const palette: [number, number, number, number][] = [
    [1, 1, 0, 0], [2, 1, 1, 0], [3, 0, 1, 0], [4, 0, 1, 1], [5, 0, 0, 1], [6, 1, 0, 1],
    [7, 0, 0, 0], [7, 1, 1, 1], [8, 0.5, 0.5, 0.5], [9, 0.75, 0.75, 0.75], [30, 1, 0.5, 0], [250, 0.2, 0.2, 0.2],
  ];
  let best = 7, bestD = Infinity;
  palette.forEach(([aci, pr, pg, pb]) => {
    const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (d < bestD) { bestD = d; best = aci; }
  });
  return best;
}
