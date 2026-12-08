// Whole sheet-set DXF: every sheet drawn by the PDF export's own drawLayoutPage (so the DXF can't
// drift from the PDF), recorded through a stand-in "page" that turns each pdf-lib draw call into
// DXF entities instead of PDF operators. Sheets sit left to right in model space, the SLD below
// them. Layout/layers: src/config/sheetDxf.json.

import { PDFDocument, PDFFont, StandardFonts } from 'pdf-lib';
import { LayoutConfig, ProjectInfo } from './lispGenerator';
import { drawLayoutPage, IN_TO_PT, SHEET_WIDTH_IN, SHEET_HEIGHT_IN } from './pdfGenerator';
import { DxfWriter, rgbToAci } from './dxfWriter';
import { buildSldDrawing, writeSldBlocks, writeSldEntities, sldDxfLayers, DEFAULT_SLD_SYMBOLS_CONFIG, SldSymbolsConfig } from './sldDrawing';
import sheetDxfConfig from '../config/sheetDxf.json';

type PdfColor = { type?: string; red?: number; green?: number; blue?: number } | undefined;
type Pt = { x: number; y: number };

const C = sheetDxfConfig;
const L = C.layers;
const aci = (c: PdfColor) => (c && c.red !== undefined ? rgbToAci(c.red, c.green ?? 0, c.blue ?? 0) : undefined);
const isWhite = (c: PdfColor) => !!c && (c.red ?? 0) > 0.95 && (c.green ?? 0) > 0.95 && (c.blue ?? 0) > 0.95;

/** Records the pdf-lib PDFPage calls drawLayoutPage makes as DXF entities (points -> inches, offset). */
class DxfRecordingPage {
  constructor(private w: DxfWriter, private ox: number, private oy: number) {}
  private X = (pt: number) => this.ox + pt / IN_TO_PT;
  private Y = (pt: number) => this.oy + pt / IN_TO_PT;

  drawLine(o: { start: Pt; end: Pt; color?: PdfColor }) {
    this.w.line(L.lines.name, this.X(o.start.x), this.Y(o.start.y), this.X(o.end.x), this.Y(o.end.y), aci(o.color));
  }

  drawRectangle(o: { x: number; y: number; width: number; height: number; color?: PdfColor; borderColor?: PdfColor; borderWidth?: number }) {
    const [x1, y1, x2, y2] = [this.X(o.x), this.Y(o.y), this.X(o.x + o.width), this.Y(o.y + o.height)];
    if (o.color && !isWhite(o.color)) this.w.solid(L.fills.name, [[x1, y1], [x2, y1], [x2, y2], [x1, y2]], aci(o.color));
    if (o.borderColor || (!o.color && o.borderWidth !== 0)) {
      const c = aci(o.borderColor);
      this.w.line(L.lines.name, x1, y1, x2, y1, c); this.w.line(L.lines.name, x2, y1, x2, y2, c);
      this.w.line(L.lines.name, x2, y2, x1, y2, c); this.w.line(L.lines.name, x1, y2, x1, y1, c);
    }
  }

  drawCircle(o: { x: number; y: number; size?: number; color?: PdfColor; borderColor?: PdfColor }) {
    this.w.circle(L.lines.name, this.X(o.x), this.Y(o.y), (o.size ?? 1) / IN_TO_PT, aci(o.borderColor ?? o.color));
  }

  drawText(text: string, o: { x: number; y: number; size?: number; font?: PDFFont; color?: PdfColor; maxWidth?: number; lineHeight?: number }) {
    const size = o.size ?? 12;
    const lines = o.maxWidth && o.font ? this.wrap(text, o.font, size, o.maxWidth) : text.split(/\r?\n/);
    const lh = o.lineHeight ?? size * C.textLineSpacing;
    lines.forEach((line, i) => {
      if (line.trim()) this.w.textEntity(L.text.name, this.X(o.x), this.Y(o.y - i * lh), (size * C.textHeightFactor) / IN_TO_PT, line, { color: aci(o.color) });
    });
  }

  // Same word-wrap pdf-lib applies for maxWidth (break at spaces).
  private wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
    const out: string[] = [];
    text.split(/\r?\n/).forEach(par => {
      let cur = '';
      par.split(' ').forEach(word => {
        const test = cur ? `${cur} ${word}` : word;
        if (cur && font.widthOfTextAtSize(test, size) > maxWidth) { out.push(cur); cur = word; } else cur = test;
      });
      out.push(cur);
    });
    return out;
  }

  // Only M / L / Z paths are drawn by pdfGenerator (legend symbols); y in the path runs down.
  drawSvgPath(path: string, o: { x?: number; y?: number; scale?: number; color?: PdfColor; borderColor?: PdfColor }) {
    const s = o.scale ?? 1, bx = o.x ?? 0, by = o.y ?? 0;
    const pts: [number, number][] = [];
    let closed = false;
    const re = /([MLZ])\s*(-?[\d.]+)?\s*(-?[\d.]+)?/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(path))) {
      if (m[1].toUpperCase() === 'Z') closed = true;
      else pts.push([this.X(bx + Number(m[2]) * s), this.Y(by - Number(m[3]) * s)]);
    }
    if (closed && o.color && !isWhite(o.color) && pts.length >= 3 && pts.length <= 4) this.w.solid(L.fills.name, pts, aci(o.color));
    const c = aci(o.borderColor ?? o.color);
    for (let i = 0; i + 1 < pts.length; i++) this.w.line(L.lines.name, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], c);
    if (closed && pts.length > 2) this.w.line(L.lines.name, pts[pts.length - 1][0], pts[pts.length - 1][1], pts[0][0], pts[0][1], c);
  }

  // R12 can't hold raster images: a labeled frame marks where each one goes.
  drawImage(_img: unknown, o: { x: number; y: number; width: number; height: number }) {
    const [x1, y1, x2, y2] = [this.X(o.x), this.Y(o.y), this.X(o.x + o.width), this.Y(o.y + o.height)];
    this.w.line(L.images.name, x1, y1, x2, y1); this.w.line(L.images.name, x2, y1, x2, y2);
    this.w.line(L.images.name, x2, y2, x1, y2); this.w.line(L.images.name, x1, y2, x1, y1);
    this.w.line(L.images.name, x1, y1, x2, y2); this.w.line(L.images.name, x1, y2, x2, y1);
    this.w.textEntity(L.images.name, (x1 + x2) / 2, (y1 + y2) / 2, Math.min(0.2, (y2 - y1) / 6), 'IMAGE', { center: true });
  }

  pushOperators() { /* clipping etc. — no DXF equivalent needed */ }
}

export async function generateSheetSetDxf(
  sheets: LayoutConfig[], projectInfo: ProjectInfo, allLayouts: LayoutConfig[],
  sldCfg: SldSymbolsConfig = DEFAULT_SLD_SYMBOLS_CONFIG,
): Promise<string> {
  // pdf-lib still supplies the fonts (text widths for wrapping) and embeds images it measures.
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Courier);
  const fontBold = await pdfDoc.embedFont(StandardFonts.CourierBold);

  const nodes = allLayouts.find(l => l.name === 'E-03')?.sldEquipment?.nodes || [];
  const sld = C.includeSld && nodes.length ? buildSldDrawing(nodes, sldCfg, { evChargerName: projectInfo.evChargerName }) : null;
  const pitch = SHEET_WIDTH_IN + C.sheetGap;
  const sldOx = sld ? -sld.bounds.minX : 0;
  const sldOy = sld ? -C.sheetGap - C.labelHeight * 2 - sld.bounds.maxY : 0;

  const bounds = {
    minX: 0, maxX: Math.max(sheets.length * pitch - C.sheetGap, sld ? sld.bounds.maxX + sldOx : 0),
    minY: sld ? sld.bounds.minY + sldOy : 0, maxY: SHEET_HEIGHT_IN + C.labelHeight * 2,
  };

  const w = new DxfWriter();
  w.begin(bounds, [L.lines, L.text, L.fills, L.images, L.labels, ...(sld ? sldDxfLayers(sldCfg) : [])], sldCfg.linetypes || {});
  w.pair(0, 'SECTION'); w.pair(2, 'BLOCKS');
  if (sld) writeSldBlocks(w, sld, sldCfg);
  w.pair(0, 'ENDSEC');
  w.pair(0, 'SECTION'); w.pair(2, 'ENTITIES');
  for (const [i, layout] of sheets.entries()) {
    const ox = i * pitch;
    w.textEntity(L.labels.name, ox, SHEET_HEIGHT_IN + C.labelHeight * 0.5, C.labelHeight, `${layout.name}${layout.title ? ` - ${layout.title}` : ''}`.toUpperCase());
    const page = new DxfRecordingPage(w, ox, 0);
    await drawLayoutPage(pdfDoc, page as unknown as Parameters<typeof drawLayoutPage>[1], font, fontBold, layout, projectInfo, allLayouts);
  }
  if (sld) {
    w.textEntity(L.labels.name, 0, sldOy + sld.bounds.maxY + C.labelHeight * 0.8, C.labelHeight, C.sldLabel);
    writeSldEntities(w, sld, sldCfg, sldOx, sldOy);
  }
  w.pair(0, 'ENDSEC');
  w.pair(0, 'EOF');
  return w.text();
}
