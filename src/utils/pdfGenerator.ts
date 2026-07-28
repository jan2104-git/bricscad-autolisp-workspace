import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { getActiveNotesLines } from '../components/NotesEditor';
import { LayoutConfig, ProjectInfo, buildLoadScheduleRows, buildVoltageDropTableRows, buildRightTitleBlockRows, DEFAULT_G02_COLUMNS } from './lispGenerator';
import { buildSldTree, layoutSldTree, SldPositionedNode } from './sldTopology';

// AutoCAD paper space is inches, Y-up, origin bottom-left — same convention as PDF points,
// so coordinates map directly: pt = inches * 72. Sheet is ARCH D (36" x 24") to match the
// existing BLOCK_COORDINATE_MAPS layout used for the AutoLISP output.
const IN_TO_PT = 72;
const SHEET_WIDTH_IN = 36;
const SHEET_HEIGHT_IN = 24;

// The shared title block is always inserted at the same spot/size on every sheet.
const TITLE_BLOCK_X = 32.125;
const TITLE_BLOCK_Y = 23.625;
const TITLE_BLOCK_W = 3.5;
const TITLE_BLOCK_H = 23.375;

// Same SLD placement convention as generateSldDiagramLisp in lispGenerator.ts — keeps the
// PDF preview's diagram position/scale consistent with what actually lands on the DWG sheet.
const SLD_ORIGIN_X = 1.25;
const SLD_ORIGIN_Y = 21.5;
const SLD_UNIT = 0.5; // in/layout-unit — compresses the 6.5/1.75 layout spacing to fit a legible box

const BORDER_COLOR = rgb(0.15, 0.15, 0.15);
const TEXT_COLOR = rgb(0.05, 0.05, 0.05);
const SLD_LINE_COLOR = rgb(0.1, 0.4, 0.5);

// G-01 table placement/labels — mirrors TABLE_METADATA_MAP in lispGenerator.ts so the PDF
// preview's box sizes match what's actually drawn on the DWG sheet.
const G01_TABLE_META: Record<string, { width: number; height: number }> = {
  'LOCATION MAP': { width: 19.1875, height: 11.0 },
  'GENERAL NOTES': { width: 9.59375, height: 9.75 },
  'ENGINEERING SCOPE OF WORK': { width: 9.59375, height: 9.75 },
  'LOCATION INFORMATION': { width: 7.0625, height: 4.5 },
  'APPLICABLE CODES AND COMPLIANCE': { width: 7.0625, height: 5.375 },
  'PROJECT SCOPE OF WORK': { width: 7.0625, height: 5.625 },
  'VICINITY MAP': { width: 7.0625, height: 6.3125 }
};

/** Strips AutoCAD MText formatting codes down to plain, readable lines. */
function stripMText(text: string): string {
  return text
    .replace(/\{\\f[^;]*;/g, '')
    .replace(/\\P/g, '\n\n')
    .replace(/\\L/g, '')
    .replace(/\\l/g, '\n')
    .replace(/\\b[01]/g, '')
    .replace(/[{}]/g, '')
    .replace(/\\/g, '')
    .split('\n')
    .map(l => l.trim())
    .join('\n')
    .trim();
}

function drawMultilineText(
  page: PDFPage,
  font: PDFFont,
  xIn: number,
  yTopIn: number,
  text: string,
  fontSize = 8,
  maxWidthIn?: number
) {
  const lineHeight = fontSize * 1.35;
  let cursorY = yTopIn * IN_TO_PT - lineHeight;
  const lines = text.split('\n');
  for (const line of lines) {
    if (line.trim() === '') {
      cursorY -= lineHeight * 0.6;
      continue;
    }
    page.drawText(line, {
      x: xIn * IN_TO_PT + 4,
      y: cursorY,
      size: fontSize,
      font,
      color: TEXT_COLOR,
      maxWidth: maxWidthIn ? maxWidthIn * IN_TO_PT - 8 : undefined
    });
    cursorY -= lineHeight;
  }
  return cursorY / IN_TO_PT;
}

function drawBox(page: PDFPage, xIn: number, yTopIn: number, wIn: number, hIn: number) {
  page.drawRectangle({
    x: xIn * IN_TO_PT,
    y: (yTopIn - hIn) * IN_TO_PT,
    width: wIn * IN_TO_PT,
    height: hIn * IN_TO_PT,
    borderColor: BORDER_COLOR,
    borderWidth: 1
  });
}

function drawSectionTitle(page: PDFPage, fontBold: PDFFont, xIn: number, yTopIn: number, title: string) {
  page.drawText(title, {
    x: xIn * IN_TO_PT + 4,
    y: (yTopIn - 0.22) * IN_TO_PT,
    size: 7.5,
    font: fontBold,
    color: TEXT_COLOR
  });
}

function drawTitleBlock(page: PDFPage, font: PDFFont, fontBold: PDFFont, projectInfo: ProjectInfo, layout: LayoutConfig) {
  drawBox(page, TITLE_BLOCK_X, TITLE_BLOCK_Y, TITLE_BLOCK_W, TITLE_BLOCK_H);
  drawSectionTitle(page, fontBold, TITLE_BLOCK_X, TITLE_BLOCK_Y, 'PROJECT & PLAN DETAILS');

  // Same rows the DWG's Right Side Title Block table gets, via buildRightTitleBlockRows —
  // single source of truth shared with the AutoLISP generator.
  const rows = buildRightTitleBlockRows(layout, projectInfo);
  let cursorY = TITLE_BLOCK_Y - 0.5;
  for (const line of rows) {
    cursorY = drawMultilineText(page, font, TITLE_BLOCK_X + 0.05, cursorY, line, 6.5, TITLE_BLOCK_W - 0.15);
    cursorY -= 0.1;
    if (cursorY < TITLE_BLOCK_Y - TITLE_BLOCK_H + 0.3) break;
  }
}

/** Draws a table with an optional bold header row followed by data rows. */
function drawTable(page: PDFPage, font: PDFFont, fontBold: PDFFont, xIn: number, yTopIn: number, headers: string[] | undefined, data: string[][]) {
  const rows = data.filter(row => row.some(cell => cell && cell !== '-'));
  if (rows.length === 0 && (!headers || headers.length === 0)) return;

  const colCount = Math.max(headers?.length || 0, ...rows.map(r => r.length), 1);
  const colWidthIn = 1.7;
  const rowHeightIn = 0.3;

  let rowIdx = 0;
  if (headers && headers.length > 0) {
    const rowTopIn = yTopIn;
    headers.forEach((h, cIdx) => {
      const cellXIn = xIn + cIdx * colWidthIn;
      drawBox(page, cellXIn, rowTopIn, colWidthIn, rowHeightIn);
      page.drawText(h, {
        x: cellXIn * IN_TO_PT + 3,
        y: (rowTopIn - rowHeightIn * 0.65) * IN_TO_PT,
        size: 5.5,
        font: fontBold,
        color: TEXT_COLOR,
        maxWidth: colWidthIn * IN_TO_PT - 6
      });
    });
    rowIdx = 1;
  }

  rows.forEach((row, rIdx) => {
    const rowTopIn = yTopIn - (rIdx + rowIdx) * rowHeightIn;
    for (let cIdx = 0; cIdx < colCount; cIdx++) {
      const cell = row[cIdx];
      const cellXIn = xIn + cIdx * colWidthIn;
      drawBox(page, cellXIn, rowTopIn, colWidthIn, rowHeightIn);
      if (cell && cell !== '-') {
        page.drawText(cell, {
          x: cellXIn * IN_TO_PT + 3,
          y: (rowTopIn - rowHeightIn * 0.65) * IN_TO_PT,
          size: 6,
          font,
          color: TEXT_COLOR,
          maxWidth: colWidthIn * IN_TO_PT - 6
        });
      }
    }
  });
}

function drawSheetCatalog(page: PDFPage, font: PDFFont, fontBold: PDFFont, xIn: number, yTopIn: number, allLayouts: LayoutConfig[]) {
  drawSectionTitle(page, fontBold, xIn, yTopIn, 'SHEET CATALOG');
  const rowHeightIn = 0.28;
  let cursorY = yTopIn - 0.3;
  allLayouts.forEach(l => {
    page.drawText(l.name, { x: xIn * IN_TO_PT + 4, y: cursorY * IN_TO_PT, size: 6.5, font: fontBold, color: TEXT_COLOR, maxWidth: 1.3 * IN_TO_PT });
    page.drawText(l.title, { x: (xIn + 1.4) * IN_TO_PT, y: cursorY * IN_TO_PT, size: 6.5, font, color: TEXT_COLOR, maxWidth: 4.0 * IN_TO_PT });
    cursorY -= rowHeightIn;
  });
}

const APPLICABLE_CODES_NEC = (info: ProjectInfo): string[] => [
  'NFPA 70E - STANDARD FOR ELECTRICAL SAFETY IN THE WORKFORCE',
  `${info.necYear || 2023} NATIONAL ELECTRICAL CODE (NEC)`,
  `${info.ibcYear || 2021} INTERNATIONAL BUILDING CODE (IBC)`,
  `${info.ifcYear || 2021} INTERNATIONAL FIRE CODE (IFC)`,
  'ADDITIONALLY, CONFORM TO ALL LOCAL ORDINANCES AND REQUIREMENTS'
];
const APPLICABLE_CODES_CEC = (info: ProjectInfo): string[] => [
  'NFPA 70E - STANDARD FOR ELECTRICAL SAFETY IN THE WORKFORCE',
  `${info.cecYear || 2025} CALIFORNIA ELECTRICAL CODE`,
  `${info.cbcYear || 2025} CALIFORNIA BUILDING CODE`,
  `${info.cfcYear || 2025} CALIFORNIA FIRE CODE`,
  'ADDITIONALLY, CONFORM TO ALL LOCAL ORDINANCES AND REQUIREMENTS'
];

function drawLocationInfoTable(page: PDFPage, font: PDFFont, fontBold: PDFFont, xIn: number, yTopIn: number, info: ProjectInfo) {
  drawSectionTitle(page, fontBold, xIn, yTopIn, 'LOCATION INFORMATION');
  const rows: [string, string][] = [
    ['SITE COORDINATES', info.siteCoordinates || '-'],
    ['ADDRESS', info.address || '-'],
    ['CITY', info.city || '-'],
    ['STATE', info.state || '-'],
    ['ZIP', info.zip || '-'],
    ['COUNTY', info.county || '-'],
    ['PERMITTING AUTHORITY', info.permittingAuthority || '-'],
    ['UTILITY', info.utility || '-']
  ];
  let cursorY = yTopIn - 0.3;
  rows.forEach(([label, value]) => {
    page.drawText(label, { x: xIn * IN_TO_PT + 4, y: cursorY * IN_TO_PT, size: 5.5, font: fontBold, color: TEXT_COLOR });
    cursorY -= 0.16;
    page.drawText(value, { x: xIn * IN_TO_PT + 4, y: cursorY * IN_TO_PT, size: 6.5, font, color: TEXT_COLOR, maxWidth: 6.8 * IN_TO_PT });
    cursorY -= 0.28;
  });
}

async function embedDataUriImage(pdfDoc: PDFDocument, dataUri: string) {
  const match = dataUri.match(/^data:image\/(png|jpe?g);base64,(.+)$/i);
  if (!match) return null;
  const kind = match[1].toLowerCase().startsWith('jp') ? 'jpg' : 'png';
  const b64 = match[2];
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  try {
    return kind === 'png' ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
  } catch {
    return null;
  }
}

/** Recursively draws the SLD tree — same node/edge shape SldDiagram.tsx renders in the browser. */
function drawSldNode(page: PDFPage, font: PDFFont, fontBold: PDFFont, node: SldPositionedNode) {
  const cx = SLD_ORIGIN_X + node.x * SLD_UNIT;
  const cy = SLD_ORIGIN_Y - node.y * SLD_UNIT;

  node.children.forEach(child => {
    const chx = SLD_ORIGIN_X + child.x * SLD_UNIT;
    const chy = SLD_ORIGIN_Y - child.y * SLD_UNIT;
    const midX = (cx + chx) / 2;
    page.drawLine({ start: { x: cx * IN_TO_PT, y: cy * IN_TO_PT }, end: { x: midX * IN_TO_PT, y: cy * IN_TO_PT }, thickness: 1, color: SLD_LINE_COLOR });
    page.drawLine({ start: { x: midX * IN_TO_PT, y: cy * IN_TO_PT }, end: { x: midX * IN_TO_PT, y: chy * IN_TO_PT }, thickness: 1, color: SLD_LINE_COLOR });
    page.drawLine({ start: { x: midX * IN_TO_PT, y: chy * IN_TO_PT }, end: { x: chx * IN_TO_PT, y: chy * IN_TO_PT }, thickness: 1, color: SLD_LINE_COLOR });
    drawSldNode(page, font, fontBold, child);
  });

  const symbolR = 0.12;
  if (node.kind === 'panel') {
    page.drawRectangle({ x: (cx - symbolR) * IN_TO_PT, y: (cy - symbolR) * IN_TO_PT, width: symbolR * 2 * IN_TO_PT, height: symbolR * 2 * IN_TO_PT, borderColor: SLD_LINE_COLOR, borderWidth: 1 });
  } else if (node.kind === 'upstreamRef') {
    page.drawRectangle({ x: (cx - symbolR * 1.6) * IN_TO_PT, y: (cy - symbolR) * IN_TO_PT, width: symbolR * 3.2 * IN_TO_PT, height: symbolR * 2 * IN_TO_PT, borderColor: rgb(0.6, 0.4, 0.05), borderWidth: 1 });
  } else {
    page.drawCircle({ x: cx * IN_TO_PT, y: cy * IN_TO_PT, size: symbolR * IN_TO_PT, borderColor: SLD_LINE_COLOR, borderWidth: 1 });
  }

  page.drawText(node.label, {
    x: (cx - 0.4) * IN_TO_PT,
    y: (cy + symbolR + 0.05) * IN_TO_PT,
    size: 4.5,
    font: fontBold,
    color: TEXT_COLOR,
    maxWidth: 0.8 * IN_TO_PT
  });
  if (node.sublabel) {
    page.drawText(node.sublabel, {
      x: (cx - 0.4) * IN_TO_PT,
      y: (cy - symbolR - 0.12) * IN_TO_PT,
      size: 4,
      font,
      color: TEXT_COLOR,
      maxWidth: 0.8 * IN_TO_PT
    });
  }
}

function drawSldDiagram(page: PDFPage, font: PDFFont, fontBold: PDFFont, layout: LayoutConfig, allLayouts: LayoutConfig[]) {
  const { root } = buildSldTree(layout, allLayouts);
  if (!root) return;
  const { root: positioned } = layoutSldTree(root);
  drawSldNode(page, font, fontBold, positioned);
}

/**
 * Draws one layout sheet's content onto an already-created PDF page — the shared routine
 * behind both single-sheet export (generateLayoutPdf) and combined multi-sheet export
 * (generateMultiSheetPdf), so a one-page export and a page inside a combined set always
 * render identically. Uses only data the user has actually entered — blocks with no real
 * content are skipped entirely rather than filled with placeholder/demo defaults.
 */
async function drawLayoutPage(pdfDoc: PDFDocument, page: PDFPage, font: PDFFont, fontBold: PDFFont, layout: LayoutConfig, projectInfo: ProjectInfo, allLayouts: LayoutConfig[]): Promise<void> {
  // Sheet border
  page.drawRectangle({
    x: 0.25 * IN_TO_PT,
    y: 0.25 * IN_TO_PT,
    width: (SHEET_WIDTH_IN - 0.5) * IN_TO_PT,
    height: (SHEET_HEIGHT_IN - 0.5) * IN_TO_PT,
    borderColor: BORDER_COLOR,
    borderWidth: 1.5
  });

  const blocks = layout.blocks || [];
  let titleBlockDrawn = false;
  const isCec = projectInfo.codeStandard === 'CEC';

  for (const b of blocks) {
    if (b.visible === false) continue;
    const name = b.name.toUpperCase();

    if (name.includes('RIGHT SIDE TITLE BLOCK') || name.includes('RIGHT TITLE BLOCK')) {
      drawTitleBlock(page, font, fontBold, projectInfo, layout);
      titleBlockDrawn = true;
      continue;
    }

    if (name === 'SHEET CATALOG') {
      drawSheetCatalog(page, font, fontBold, b.x, b.y, allLayouts);
      continue;
    }

    if (layout.name === 'G-01' && name === 'LOCATION INFORMATION') {
      drawLocationInfoTable(page, font, fontBold, b.x, b.y, projectInfo);
      continue;
    }

    if (layout.name === 'G-01' && name === 'APPLICABLE CODES AND COMPLIANCE') {
      drawSectionTitle(page, fontBold, b.x, b.y, 'APPLICABLE CODES AND COMPLIANCE');
      const lines = isCec ? APPLICABLE_CODES_CEC(projectInfo) : APPLICABLE_CODES_NEC(projectInfo);
      drawMultilineText(page, font, b.x, b.y - 0.35, lines.join('\n'), 6.5, G01_TABLE_META['APPLICABLE CODES AND COMPLIANCE'].width);
      continue;
    }

    if (layout.name === 'G-01' && name === 'PROJECT SCOPE OF WORK') {
      drawSectionTitle(page, fontBold, b.x, b.y, 'PROJECT SCOPE OF WORK');
      const items = projectInfo.projectScope || [];
      if (items.length > 0) {
        drawTable(page, font, fontBold, b.x, b.y - 0.32, ['SCOPE', 'DETAILS'], items.map(i => [i.scope, i.details]));
      }
      continue;
    }

    if (layout.name === 'G-01' && (name === 'LOCATION MAP' || name === 'VICINITY MAP')) {
      const meta = G01_TABLE_META[name] || { width: 9.5, height: 6 };
      drawBox(page, b.x, b.y, meta.width, meta.height);
      drawSectionTitle(page, fontBold, b.x, b.y, name);
      if (b.imageData) {
        const img = await embedDataUriImage(pdfDoc, b.imageData);
        if (img) {
          const availW = (meta.width - 0.3) * IN_TO_PT;
          const availH = (meta.height - 0.5) * IN_TO_PT;
          const scale = Math.min(availW / img.width, availH / img.height);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          page.drawImage(img, {
            x: b.x * IN_TO_PT + (meta.width * IN_TO_PT - drawW) / 2,
            y: (b.y - meta.height) * IN_TO_PT + (meta.height * IN_TO_PT - 0.3 * IN_TO_PT - drawH) / 2,
            width: drawW,
            height: drawH
          });
        }
      }
      if (b.leaderText) {
        page.drawText(b.leaderText.toUpperCase(), {
          x: b.x * IN_TO_PT + 4,
          y: (b.y - meta.height + 0.15) * IN_TO_PT,
          size: 6,
          font: fontBold,
          color: TEXT_COLOR,
          maxWidth: (meta.width - 0.2) * IN_TO_PT
        });
      }
      continue;
    }

    if (layout.name === 'G-02') {
      // Same resolution the AutoLISP generator uses: match this block to a generalNotesColumns
      // section by title, render the active (NEC/CEC) plain-MTEXT variant.
      const columns = layout.generalNotesColumns || DEFAULT_G02_COLUMNS;
      const allSections = columns.flatMap(col => col.sections);
      const bTitle = b.name.replace(/\s*\((MText|Table)\)/i, '').trim().toUpperCase();
      const section = allSections.find(s => s.title.toUpperCase() === bTitle);
      if (section) {
        if (section.condition === 'ada' && projectInfo.adaRequired !== 'Yes') continue;
        const text = (isCec ? section.textContentCec : section.textContentNec) || '';
        if (text.trim() !== '') {
          drawSectionTitle(page, fontBold, b.x, b.y, bTitle);
          drawMultilineText(page, font, b.x, b.y - 0.3, text.toUpperCase(), 6.5, 9.2);
        }
      }
      continue;
    }

    if (b.isCustomTable && b.customTableProps) {
      const p = b.customTableProps;
      let rows: string[][] | undefined;
      if (name.includes('CONDUIT') && layout.conduitTableData) {
        rows = layout.conduitTableData;
      } else if (name.includes('LOAD') && name.includes('SCHEDULE') && layout.loadSchedulePanel) {
        const allPanels = allLayouts.filter(l => l.loadSchedulePanel).map(l => l.loadSchedulePanel!);
        rows = buildLoadScheduleRows(layout.loadSchedulePanel, allPanels);
      } else if (name.includes('VOLTAGE DROP') && layout.voltageDropRows) {
        rows = buildVoltageDropTableRows(layout.voltageDropRows);
      } else if (p.rowsData) {
        rows = p.rowsData;
      }
      drawSectionTitle(page, fontBold, b.x, b.y, b.name.replace(/\s*\((MText|Table)\)/i, ''));
      drawTable(page, font, fontBold, b.x, b.y - 0.32, p.headers, rows || []);
      continue;
    }

    if (name.includes('WIRE') && layout.wireCalculationText && layout.wireCalculationText.trim() !== '') {
      drawMultilineText(page, font, b.x, b.y, stripMText(layout.wireCalculationText), 7, 9);
      continue;
    }

    if (name.includes('OCPD') && layout.ocpdCalculationText && layout.ocpdCalculationText.trim() !== '') {
      drawMultilineText(page, font, b.x, b.y, stripMText(layout.ocpdCalculationText), 7, 9);
      continue;
    }

    if (name.includes('CONDUIT') && layout.conduitTableData) {
      drawTable(page, font, fontBold, b.x, b.y, undefined, layout.conduitTableData);
      continue;
    }

    if (name.includes('NOTE')) {
      const lines = getActiveNotesLines(b.textContent || '');
      if (lines.length > 0) {
        drawMultilineText(page, font, b.x, b.y, lines.join('\n'), 7, 9);
      }
      continue;
    }

    if (b.textContent && b.textContent.trim() !== '') {
      drawMultilineText(page, font, b.x, b.y, stripMText(b.textContent), 7, 9);
      continue;
    }
    // No user-entered content for this block — leave it blank, no placeholder text.
  }

  // Single Line Diagram — same tree the SldDiagram preview and AutoLISP generator both use.
  if (/^E-03\.\d+$/.test(layout.name) && layout.loadSchedulePanel) {
    drawSldDiagram(page, font, fontBold, layout, allLayouts);
  }

  if (!titleBlockDrawn) {
    drawTitleBlock(page, font, fontBold, projectInfo, layout);
  }
}

/**
 * Renders one layout sheet to a standalone single-page PDF. Mirrors the same content the
 * AutoLISP generator would put on the actual DWG sheet, so this can be reviewed without
 * opening BricsCAD.
 */
export async function generateLayoutPdf(layout: LayoutConfig, projectInfo: ProjectInfo, allLayouts: LayoutConfig[] = [layout]): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([SHEET_WIDTH_IN * IN_TO_PT, SHEET_HEIGHT_IN * IN_TO_PT]);
  const font = await pdfDoc.embedFont(StandardFonts.Courier);
  const fontBold = await pdfDoc.embedFont(StandardFonts.CourierBold);
  await drawLayoutPage(pdfDoc, page, font, fontBold, layout, projectInfo, allLayouts);
  return pdfDoc.save();
}

/**
 * Renders the given sheets (in order) as one combined multi-page PDF — what "Export PDF" now
 * publishes when more than one sheet is selected, instead of exporting one page at a time.
 */
export async function generateMultiSheetPdf(selectedLayouts: LayoutConfig[], projectInfo: ProjectInfo, allLayouts: LayoutConfig[]): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Courier);
  const fontBold = await pdfDoc.embedFont(StandardFonts.CourierBold);
  for (const layout of selectedLayouts) {
    const page = pdfDoc.addPage([SHEET_WIDTH_IN * IN_TO_PT, SHEET_HEIGHT_IN * IN_TO_PT]);
    await drawLayoutPage(pdfDoc, page, font, fontBold, layout, projectInfo, allLayouts);
  }
  return pdfDoc.save();
}

export function downloadPdf(bytes: Uint8Array, filename: string) {
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
