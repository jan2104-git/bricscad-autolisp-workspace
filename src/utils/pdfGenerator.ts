import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb, degrees, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } from 'pdf-lib';
import { getActiveNotesLines } from '../components/NotesEditor';
import { LayoutConfig, ProjectInfo, BlockConfig, SITE_PLAN_MAP_BLOCK, sitePlanScaleOf, LEGEND_SYMBOLS, LegendSymbolDef, buildLoadScheduleRows, buildVoltageDropTableRows, DEFAULT_G02_COLUMNS, DEFAULT_CONDUCTOR_KEY, ABBREV_SECTION_ID, LEGEND_SECTION_ID, CONDUCTOR_KEY_SECTION_ID, abbreviationsForStandard, g02SectionHeading, g02ColumnTopSectionIds, getLoadSchedulePanels, getAllLoadSchedulePanels, loadScheduleBlockName, effectiveImageFade, legendHiddenBlocks, formatSiteCoordinates, companyInfoCellLayout } from './lispGenerator';
import { buildConduitTableGrid } from './necCalculator';
import labelsConfig from '../config/labels.json';
import fontConfig from '../config/font.json';
import conductorKeyConfig from '../config/conductorKey.json';
import coordinatesConfig from '../config/coordinates.json';
import generalNotesConfig from '../config/generalNotes.json';
import legendConfig from '../config/legend.json';
import legendSymbolsConfig from '../config/legendSymbols.json';
import aerialViewConfig from '../config/aerialView.json';
import { buildSldDrawing, polylineSegments, DEFAULT_SLD_SYMBOLS_CONFIG } from './sldDrawing';
import { svgFontSize, dashArray } from '../components/SldSymbolSvg';

// AutoCAD paper space is inches, Y-up, origin bottom-left — same convention as PDF points,
// so coordinates map directly: pt = inches * 72. Sheet is ARCH D (36" x 24") to match the
// existing BLOCK_COORDINATE_MAPS layout used for the AutoLISP output.
export const IN_TO_PT = 72;
export const SHEET_WIDTH_IN = 36;
export const SHEET_HEIGHT_IN = 24;

// The right-side title block is always inserted at the same spot/size on every sheet — mirrors
// InsertRightSideTitleBlockAt (lispGenerator.ts).
const TITLE_BLOCK_X = 32.125;
const TITLE_BLOCK_Y = 23.625;
const TITLE_BLOCK_W = 3.5;
const LOGO_BOX_H = 3.5;

const BORDER_COLOR = rgb(0.15, 0.15, 0.15);
const TEXT_COLOR = rgb(0.05, 0.05, 0.05);
// MLeader text height (font.json exception, inches) in PDF points.
const PDF_MLEADER_TEXT_PT = Number(fontConfig.exceptions.find(e => e.location.includes("MLeader"))?.textHeight ?? fontConfig.tableTextHeight) * IN_TO_PT;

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

/**
 * Word-wraps one paragraph to fit maxWidthIn. drawText's own `maxWidth` option silently wraps
 * internally too, but gives no way to know how many visual lines it produced, so any caller
 * advancing a cursor by a fixed lineHeight per logical line ends up with uneven spacing (short
 * lines under-advance, wrapped long lines overlap the next one). Wrapping manually here means
 * every advance is for one real visual line.
 */
function wrapLineToWidth(font: PDFFont, text: string, size: number, maxWidthIn: number): string[] {
  const maxWidthPt = maxWidthIn * IN_TO_PT;
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (current && font.widthOfTextAtSize(test, size) > maxWidthPt) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawMultilineText(
  page: PDFPage,
  font: PDFFont,
  xIn: number,
  yTopIn: number,
  text: string,
  fontSize = 16,
  maxWidthIn?: number
) {
  const lineHeight = fontSize * 1.35;
  let cursorY = yTopIn * IN_TO_PT - lineHeight;
  const paragraphs = text.split('\n');
  for (const paragraph of paragraphs) {
    const visualLines = paragraph.trim() === ''
      ? ['']
      : (maxWidthIn ? wrapLineToWidth(font, paragraph, fontSize, maxWidthIn - 8 / IN_TO_PT) : [paragraph]);
    for (const line of visualLines) {
      if (line !== '') {
        page.drawText(line, { x: xIn * IN_TO_PT + 4, y: cursorY, size: fontSize, font, color: TEXT_COLOR });
      }
      cursorY -= lineHeight;
    }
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
    y: (yTopIn - 0.4) * IN_TO_PT,
    size: 20,
    font: fontBold,
    color: TEXT_COLOR
  });
}

const TB_PAD_X = 0.06;

/** One bordered row of the right-side title block table — `\n` starts a new paragraph (each word-wrapped independently), returns the new cursorY (bottom edge of the row just drawn). */
function tbDrawRow(
  page: PDFPage, font: PDFFont, fontBold: PDFFont,
  xIn: number, yTopIn: number, wIn: number,
  text: string,
  opts: { bold?: boolean; center?: boolean; size?: number; minHIn?: number } = {}
): number {
  const size = opts.size ?? 15;
  const f = opts.bold ? fontBold : font;
  const lineHeightIn = (size * 1.28) / IN_TO_PT;
  const wrapped = text.split('\n').flatMap(line => line === '' ? [''] : wrapLineToWidth(f, line, size, wIn - TB_PAD_X * 2));
  const hIn = Math.max(opts.minHIn ?? 0.42, wrapped.length * lineHeightIn + 0.08);
  drawBox(page, xIn, yTopIn, wIn, hIn);
  let cursorY = yTopIn - lineHeightIn - 0.05;
  for (const line of wrapped) {
    const textWidthIn = f.widthOfTextAtSize(line, size) / IN_TO_PT;
    const xPos = opts.center ? xIn + (wIn - textWidthIn) / 2 : xIn + TB_PAD_X;
    page.drawText(line, { x: xPos * IN_TO_PT, y: cursorY * IN_TO_PT, size, font: f, color: TEXT_COLOR });
    cursorY -= lineHeightIn;
  }
  return yTopIn - hIn;
}

/** Two-column split row — the last row of the right-side info table, kept as two separate cells instead of merged into one. */
function tbDrawSplitRow(page: PDFPage, font: PDFFont, xIn: number, yTopIn: number, wIn: number, left: string, right: string, size = 12, hIn = 0.35): number {
  const halfW = wIn / 2;
  drawBox(page, xIn, yTopIn, halfW, hIn);
  drawBox(page, xIn + halfW, yTopIn, halfW, hIn);
  const ty = yTopIn - hIn * 0.68;
  if (left) page.drawText(left, { x: (xIn + TB_PAD_X) * IN_TO_PT, y: ty * IN_TO_PT, size, font, color: TEXT_COLOR, maxWidth: (halfW - TB_PAD_X * 2) * IN_TO_PT });
  if (right) page.drawText(right, { x: (xIn + halfW + TB_PAD_X) * IN_TO_PT, y: ty * IN_TO_PT, size, font, color: TEXT_COLOR, maxWidth: (halfW - TB_PAD_X * 2) * IN_TO_PT });
  return yTopIn - hIn;
}

/**
 * Draws the right-side title block exactly as InsertRightSideTitleBlockAt (lispGenerator.ts)
 * builds it on the real DWG sheet — a blank square logo box (Client Logo, when uploaded) on top,
 * followed by the 7-row info table below it, so the PDF ("publish to see the output" when
 * BricsCAD isn't available) always matches what BricsCAD will draw.
 */
async function drawTitleBlock(pdfDoc: PDFDocument, page: PDFPage, font: PDFFont, fontBold: PDFFont, projectInfo: ProjectInfo, layout: LayoutConfig) {
  const xIn = TITLE_BLOCK_X;
  const wIn = TITLE_BLOCK_W;

  // Logo box
  drawBox(page, xIn, TITLE_BLOCK_Y, wIn, LOGO_BOX_H);
  if (projectInfo.clientLogoImage) {
    const img = await embedDataUriImage(pdfDoc, projectInfo.clientLogoImage);
    if (img) {
      const marginIn = 0.15;
      const availWIn = wIn - marginIn * 2;
      const availHIn = LOGO_BOX_H - marginIn * 2;
      const scale = Math.min(availWIn * IN_TO_PT / img.width, availHIn * IN_TO_PT / img.height, 1);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      page.drawImage(img, {
        x: xIn * IN_TO_PT + (wIn * IN_TO_PT - drawW) / 2,
        y: (TITLE_BLOCK_Y - LOGO_BOX_H) * IN_TO_PT + (LOGO_BOX_H * IN_TO_PT - drawH) / 2,
        width: drawW,
        height: drawH
      });
    }
  }

  // Info table: 7 rows below the logo box — every row is one full-width cell except the last,
  // which stays split into two columns. Row 1: "SYSTEM INFORMATION". Row 2: EV charger count/
  // name, then "EV CHARGING STATIONS" on its own line. Rows 3-6 and the last row's two columns
  // are still blank, pending further rows.
  let cursorY = TITLE_BLOCK_Y - LOGO_BOX_H;
  cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, 'SYSTEM INFORMATION', { bold: true, center: true, size: 13, minHIn: 0.4375 });
  const evcsCount = (projectInfo.numEvcs || '-').toString();
  const evcsChargerName = (projectInfo.evChargerName || '-').toUpperCase();
  cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, `${evcsCount} ${evcsChargerName}\nEV CHARGING STATIONS`, { center: true, size: 11, minHIn: 0.35 });
  for (let i = 0; i < 4; i++) {
    cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, '', { minHIn: 0.35 });
  }
  tbDrawSplitRow(page, font, xIn, cursorY, wIn, '', '', 11, 0.35);

  // A second 7-row info table, anchored to the sheet's bottom margin (0.375", matching
  // DrawSheetBorderRect in lispGenerator.ts) instead of stacked below the top one — same shape,
  // but the LAST TWO rows stay split into two columns (only rows 1-5 merge into one full-width
  // cell). Row 1 is 6x a normal row height to hold both the Company Logo (drawn in its top
  // portion, object-contain fit against the image's real dimensions) and the Company Information
  // text (bottom-aligned within that same row so it sits below the logo instead of behind it).
  // Row 2 is 4x a normal row, a free-text Note. Row 3: "PAPER SIZE: 24" X 36"" (labels.json,
  // every sheet is the same ARCH D size). Row 4 is 2x a normal row — this sheet's own name/title.
  // Row 5 and the last row's two columns are still blank.
  const companyCell = companyInfoCellLayout(projectInfo, wIn); // same content-sized row as the LISP
  const BOTTOM_ROW1_H = companyCell.rowH;
  const BOTTOM_ROW2_H = coordinatesConfig.titleBlockNoteRowHeight;
  const BOTTOM_ROW4_H = 0.35 * 2;
  let bottomCursorY = 0.375 + BOTTOM_ROW1_H + BOTTOM_ROW2_H + 0.35 + BOTTOM_ROW4_H + 3 * 0.35;
  drawBox(page, xIn, bottomCursorY, wIn, BOTTOM_ROW1_H);
  if (projectInfo.companyLogoImage) {
    const img = await embedDataUriImage(pdfDoc, projectInfo.companyLogoImage);
    if (img) {
      // Top of the cell, in the logo's own height band (companyInfoCellLayout), centered across.
      const marginIn = companyCell.margin;
      const availWIn = wIn - marginIn * 2;
      const availHIn = companyCell.logoH;
      const availBottomIn = bottomCursorY - marginIn - availHIn;
      const scale = Math.min(availWIn * IN_TO_PT / img.width, availHIn * IN_TO_PT / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      page.drawImage(img, {
        x: xIn * IN_TO_PT + (wIn * IN_TO_PT - drawW) / 2,
        y: availBottomIn * IN_TO_PT + (availHIn * IN_TO_PT - drawH) / 2,
        width: drawW,
        height: drawH
      });
    }
  }
  if (projectInfo.companyInfoText) {
    const size = 10;
    const wrapped = projectInfo.companyInfoText.split('\n').flatMap(line => line === '' ? [''] : wrapLineToWidth(font, line, size, wIn - TB_PAD_X * 2));
    const lineHeightIn = coordinatesConfig.companyLogo.textLineHeight;
    let ty = (bottomCursorY - BOTTOM_ROW1_H) + companyCell.margin + (wrapped.length - 1) * lineHeightIn + 0.03;
    for (const line of wrapped) {
      const textWidthIn = font.widthOfTextAtSize(line, size) / IN_TO_PT;
      page.drawText(line, { x: (xIn + (wIn - textWidthIn) / 2) * IN_TO_PT, y: ty * IN_TO_PT, size, font, color: TEXT_COLOR });
      ty -= lineHeightIn;
    }
  }
  bottomCursorY -= BOTTOM_ROW1_H;
  bottomCursorY = tbDrawRow(page, font, fontBold, xIn, bottomCursorY, wIn, projectInfo.titleBlockNoteText || '', { bold: fontConfig.titleBlockNoteBold, size: fontConfig.titleBlockNoteTextHeight * IN_TO_PT, minHIn: BOTTOM_ROW2_H });
  bottomCursorY = tbDrawRow(page, font, fontBold, xIn, bottomCursorY, wIn, labelsConfig.rightTitleBlockPaperSize, { center: true, size: 11, minHIn: 0.35 });
  bottomCursorY = tbDrawRow(page, font, fontBold, xIn, bottomCursorY, wIn, `${layout.name} - ${layout.title}`, { bold: true, center: true, size: 12, minHIn: BOTTOM_ROW4_H });
  bottomCursorY = tbDrawRow(page, font, fontBold, xIn, bottomCursorY, wIn, '', { minHIn: 0.35 });
  bottomCursorY = tbDrawSplitRow(page, font, xIn, bottomCursorY, wIn, '', '', 11, 0.35);
  tbDrawSplitRow(page, font, xIn, bottomCursorY, wIn, '', '', 11, 0.35);
}

/** Draws a table with an optional bold header row followed by data rows. */
function drawTable(page: PDFPage, font: PDFFont, fontBold: PDFFont, xIn: number, yTopIn: number, headers: string[] | undefined, data: string[][]) {
  const rows = data.filter(row => row.some(cell => cell && cell !== '-'));
  if (rows.length === 0 && (!headers || headers.length === 0)) return;

  const colCount = Math.max(headers?.length || 0, ...rows.map(r => r.length), 1);
  const colWidthIn = 2.8;
  const rowHeightIn = 0.5;

  let rowIdx = 0;
  if (headers && headers.length > 0) {
    const rowTopIn = yTopIn;
    headers.forEach((h, cIdx) => {
      const cellXIn = xIn + cIdx * colWidthIn;
      drawBox(page, cellXIn, rowTopIn, colWidthIn, rowHeightIn);
      page.drawText(h, {
        x: cellXIn * IN_TO_PT + 3,
        y: (rowTopIn - rowHeightIn * 0.65) * IN_TO_PT,
        size: 15,
        font: fontBold,
        color: TEXT_COLOR,
        maxWidth: colWidthIn * IN_TO_PT - 6
      });
    });
    rowIdx = 1;
  }

  rows.forEach((row, rIdx) => {
    const rowTopIn = yTopIn - (rIdx + rowIdx) * rowHeightIn;
    let cIdx = 0;
    while (cIdx < colCount) {
      const cell = row[cIdx];
      // A trailing run of '' (empty string, distinct from '-'s "genuinely blank") marks cells
      // merged into this one — e.g. the Conduit Schedule's "installed by others" note spanning
      // what would otherwise be separate Neutral/Ground cells. Drawn as one wide box instead of
      // one box per column, matching the web editor's colSpan for the same row.
      let span = 1;
      while (cIdx + span < colCount && row[cIdx + span] === '') span++;
      const cellXIn = xIn + cIdx * colWidthIn;
      const cellWIn = colWidthIn * span;
      drawBox(page, cellXIn, rowTopIn, cellWIn, rowHeightIn);
      if (cell && cell !== '-') {
        page.drawText(cell, {
          x: cellXIn * IN_TO_PT + 3,
          y: (rowTopIn - rowHeightIn * 0.65) * IN_TO_PT,
          size: 14.5,
          font,
          color: TEXT_COLOR,
          maxWidth: cellWIn * IN_TO_PT - 6
        });
      }
      cIdx += span;
    }
  });
}

// Real bordered table — title row spanning both columns, a SHEET #/DESCRIPTION header row, then
// one bordered row per sheet — matching the reference exactly (previously this was plain
// unbordered text, which is what made the columns look unaligned).
function drawSheetCatalog(page: PDFPage, font: PDFFont, fontBold: PDFFont, xIn: number, yTopIn: number, allLayouts: LayoutConfig[]) {
  const wIn = 5.5; // matches this block's registered width in coordinates.json / BLOCK_COORDINATE_MAPS
  const col1W = 1.1; // SHEET #
  const col2W = wIn - col1W; // DESCRIPTION
  const titleHIn = 0.55;
  const rowHIn = 0.5;
  const size = 15;

  let cursorY = yTopIn;
  drawBox(page, xIn, cursorY, wIn, titleHIn);
  const titleText = 'SHEET CATALOG';
  const titleW = fontBold.widthOfTextAtSize(titleText, 20) / IN_TO_PT;
  page.drawText(titleText, { x: (xIn + (wIn - titleW) / 2) * IN_TO_PT, y: (cursorY - titleHIn * 0.7) * IN_TO_PT, size: 20, font: fontBold, color: TEXT_COLOR });
  cursorY -= titleHIn;

  const drawRow = (col1: string, col2: string, bold: boolean) => {
    drawBox(page, xIn, cursorY, col1W, rowHIn);
    drawBox(page, xIn + col1W, cursorY, col2W, rowHIn);
    const ty = cursorY - rowHIn * 0.7;
    page.drawText(col1, { x: (xIn + TB_PAD_X) * IN_TO_PT, y: ty * IN_TO_PT, size, font: bold ? fontBold : font, color: TEXT_COLOR, maxWidth: (col1W - TB_PAD_X * 2) * IN_TO_PT });
    page.drawText(col2, { x: (xIn + col1W + TB_PAD_X) * IN_TO_PT, y: ty * IN_TO_PT, size, font: bold ? fontBold : font, color: TEXT_COLOR, maxWidth: (col2W - TB_PAD_X * 2) * IN_TO_PT });
    cursorY -= rowHIn;
  };

  drawRow('SHEET #', 'DESCRIPTION', true);
  allLayouts.forEach(l => drawRow(l.name, l.title, false));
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
  const meta = G01_TABLE_META['LOCATION INFORMATION'] || { width: 7.0625, height: 4.5 };
  drawBox(page, xIn, yTopIn, meta.width, meta.height);
  drawSectionTitle(page, fontBold, xIn, yTopIn, 'LOCATION INFORMATION');
  const rows: [string, string][] = [
    ['SITE COORDINATES', formatSiteCoordinates(info.siteCoordinates) || '-'],
    ['ADDRESS', info.address || '-'],
    ['CITY', info.city || '-'],
    ['STATE', info.state || '-'],
    ['ZIP', info.zip || '-'],
    ['COUNTY', info.county || '-'],
    ['PERMITTING AUTHORITY', info.permittingAuthority || '-'],
    ['UTILITY', info.utility || '-']
  ];
  let cursorY = yTopIn - 0.55;
  rows.forEach(([label, value]) => {
    page.drawText(`${label}: ${value}`, { x: xIn * IN_TO_PT + 4, y: cursorY * IN_TO_PT, size: 15, font, color: TEXT_COLOR, maxWidth: (meta.width - 0.2) * IN_TO_PT });
    cursorY -= 0.42;
  });
}

/** G-02 conductor insulation key — mirrors InsertKeyTableAt (lispGenerator.ts), same conductorKey.json content. */
function drawConductorKeyTable(page: PDFPage, font: PDFFont, fontBold: PDFFont, xIn: number, yTopIn: number, info: ProjectInfo) {
  const ck = { ...conductorKeyConfig, ...(info.conductorKey || DEFAULT_CONDUCTOR_KEY) };
  const size = ck.textHeight * IN_TO_PT;
  // fitColumns mirrors InsertKeyTableAt: each column to its longest text, widened for headings.
  const textW = (strs: string[], f: PDFFont) => Math.max(0, ...strs.map(s => f.widthOfTextAtSize(s, size) / IN_TO_PT));
  const pad = 2 * ck.cellMarginH + 0.02;
  let [c0, c1] = ck.colWidths;
  if (ck.fitColumns) {
    const dataRows = ck.sections.flatMap(s => s.rows);
    c0 = textW(dataRows.map(r => r[0]), font) + pad;
    c1 = textW(dataRows.map(r => r[1]), font) + pad;
    const headW = textW([ck.title, ...ck.sections.map(s => s.heading)], fontBold) + pad;
    if (c0 + c1 < headW) c1 = headW - c0;
  }
  const w = c0 + c1;
  const centerText = (text: string, f: PDFFont, yTop: number, h: number) => {
    const tw = f.widthOfTextAtSize(text, size) / IN_TO_PT;
    page.drawText(text, { x: (xIn + (w - tw) / 2) * IN_TO_PT, y: (yTop - h / 2 - 0.05) * IN_TO_PT, size, font: f, color: TEXT_COLOR });
  };
  const leftText = (text: string, x: number, yTop: number, h: number) => {
    page.drawText(text, { x: (x + 0.06) * IN_TO_PT, y: (yTop - h / 2 - 0.05) * IN_TO_PT, size, font, color: TEXT_COLOR });
  };
  let y = yTopIn;
  drawBox(page, xIn, y, w, ck.titleRowHeight);
  centerText(ck.title, fontBold, y, ck.titleRowHeight);
  y -= ck.titleRowHeight;
  ck.sections.forEach(sec => {
    drawBox(page, xIn, y, w, ck.rowHeight);
    centerText(sec.heading, fontBold, y, ck.rowHeight);
    y -= ck.rowHeight;
    sec.rows.forEach(([label, color]) => {
      drawBox(page, xIn, y, c0, ck.rowHeight);
      drawBox(page, xIn + c0, y, c1, ck.rowHeight);
      leftText(label, xIn, y, ck.rowHeight);
      leftText(color, xIn + c0, y, ck.rowHeight);
      y -= ck.rowHeight;
    });
  });
  const labelW = fontBold.widthOfTextAtSize(`${ck.note.label} `, size) / IN_TO_PT;
  const noteLines = wrapLineToWidth(font, ck.note.text, size, w - labelW - 0.12);
  // Note row grows to fit its wrapped lines, like the BricsCAD table row.
  const noteLineH = ck.textHeight * 1.5;
  drawBox(page, xIn, y, w, Math.max(ck.noteRowHeight, noteLines.length * noteLineH + 2 * ck.cellMarginV));
  noteLines.forEach((line, i) => {
    const ly = (y - ck.cellMarginV - ck.textHeight - i * noteLineH) * IN_TO_PT;
    if (i === 0) page.drawText(ck.note.label, { x: (xIn + 0.06) * IN_TO_PT, y: ly, size, font: fontBold, color: TEXT_COLOR });
    page.drawText(line, { x: (xIn + 0.06 + labelW) * IN_TO_PT, y: ly, size, font, color: TEXT_COLOR });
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

/**
 * Draws one layout sheet's content onto an already-created PDF page — the shared routine
 * behind both single-sheet export (generateLayoutPdf) and combined multi-sheet export
 * (generateMultiSheetPdf), so a one-page export and a page inside a combined set always
 * render identically. Uses only data the user has actually entered — blocks with no real
 * content are skipped entirely rather than filled with placeholder/demo defaults.
 */
/**
 * Map View image (with its markups and MLeader pin) covering the area (inches; x/y = bottom-left),
 * centered and clipped to it — same as the LISP's FillLayoutImagesByFile + ImageFractionToPoint.
 * Returns false when the block has no usable image.
 */
async function drawAerialImage(pdfDoc: PDFDocument, page: PDFPage, font: PDFFont, b: BlockConfig, xIn: number, yIn: number, wIn: number, hIn: number): Promise<boolean> {
  if (!b.imageData) return false;
  const img = await embedDataUriImage(pdfDoc, b.imageData);
  if (!img) return false;
  const areaX = xIn * IN_TO_PT;
  const areaY = yIn * IN_TO_PT;
  const areaW = wIn * IN_TO_PT;
  const areaH = hIn * IN_TO_PT;
  const scale = Math.max(areaW / img.width, areaH / img.height);
  const drawW = img.width * scale;
  const drawH = img.height * scale;
  page.pushOperators(pushGraphicsState(), rectangle(areaX, areaY, areaW, areaH), clip(), endPath());
  page.drawImage(img, {
    x: areaX + (areaW - drawW) / 2,
    y: areaY + (areaH - drawH) / 2,
    width: drawW,
    height: drawH,
    opacity: 1 - effectiveImageFade(b) / 100 // BricsCAD raster Fade, on white paper
  });
  const imgX = areaX + (areaW - drawW) / 2;
  const imgY = areaY + (areaH - drawH) / 2;
  const at = ([fx, fy]: [number, number]) => ({ x: imgX + fx * drawW, y: imgY + (1 - fy) * drawH });
  const mk = aerialViewConfig.markup;
  for (const m of b.imageMarkups || []) {
    const pts = m.points.map(at);
    const segs = m.kind === 'rect' ? pts.length : pts.length - 1;
    for (let i = 0; i < segs; i++) {
      page.drawLine({
        start: pts[i], end: pts[(i + 1) % pts.length],
        thickness: mk.pdfThicknessPt, color: rgb(mk.pdfRgb[0], mk.pdfRgb[1], mk.pdfRgb[2]), dashArray: mk.pdfDash
      });
    }
  }
  page.pushOperators(popGraphicsState());
  const arrow = at(b.leaderPin || [0.5, 0.5]);
  const textPt = { x: arrow.x + mk.leaderOffset.dx * IN_TO_PT, y: arrow.y + mk.leaderOffset.dy * IN_TO_PT };
  page.drawLine({ start: arrow, end: textPt, thickness: 0.75, color: TEXT_COLOR });
  page.drawCircle({ x: arrow.x, y: arrow.y, size: 1.5, color: TEXT_COLOR });
  page.drawText((b.leaderText || labelsConfig.mapLeaderDefaultText).toUpperCase(), {
    x: textPt.x + 2, y: textPt.y - 3, size: PDF_MLEADER_TEXT_PT, font, color: TEXT_COLOR
  });
  return true;
}

/**
 * G-02 legend symbol as vector shapes, scaled uniformly from its w x h design box to fit the box
 * (inches; x/y = lower-left), centered — mirrors DrawLegendSymbol in the LISP.
 */
function drawLegendSymbol(page: PDFPage, font: PDFFont, sym: LegendSymbolDef, xIn: number, yIn: number, wIn: number, hIn: number) {
  const s = Math.min(wIn / sym.w, hIn / sym.h);
  const cx = (xIn + wIn / 2) * IN_TO_PT, cy = (yIn + hIn / 2) * IN_TO_PT;
  const P = (x: number, y: number) => ({ x: cx + x * s * IN_TO_PT, y: cy + y * s * IN_TO_PT });
  const aci = legendSymbolsConfig.pdfAciRgb as Record<string, number[]>;
  const col = (c?: number) => { const v = c !== undefined ? aci[String(c)] : undefined; return v ? rgb(v[0], v[1], v[2]) : TEXT_COLOR; };
  const thickness = 0.6;
  // SVG path (y down) relative to the symbol center, for fills and arcs.
  const pathOf = (pts: { x: number; y: number }[], close: boolean) =>
    pts.map((p, i) => `${i ? 'L' : 'M'} ${p.x - cx} ${cy - p.y}`).join(' ') + (close ? ' Z' : '');
  for (const sh of sym.shapes) {
    if (sh.type === 'line') {
      page.drawLine({ start: P(sh.x1, sh.y1), end: P(sh.x2, sh.y2), thickness, color: col(sh.color) });
    } else if (sh.type === 'polyline') {
      const pts = sh.points.map(([x, y]) => P(x, y));
      page.drawSvgPath(pathOf(pts, !!sh.closed), {
        x: cx, y: cy, borderColor: col(sh.color), borderWidth: thickness,
        ...(sh.fill !== undefined ? { color: col(sh.fill) } : {}),
      });
    } else if (sh.type === 'circle') {
      page.drawCircle({
        ...P(sh.cx, sh.cy), size: sh.r * s * IN_TO_PT, borderColor: col(sh.color), borderWidth: thickness,
        ...(sh.fill !== undefined ? { color: col(sh.fill) } : {}),
      });
    } else if (sh.type === 'arc') {
      const sweep = ((sh.end - sh.start) % 360 + 360) % 360 || 360;
      const steps = Math.max(8, Math.ceil(sweep / 10));
      const pts = Array.from({ length: steps + 1 }, (_, i) => {
        const a = ((sh.start + (sweep * i) / steps) * Math.PI) / 180;
        return P(sh.cx + sh.r * Math.cos(a), sh.cy + sh.r * Math.sin(a));
      });
      page.drawSvgPath(pathOf(pts, false), { x: cx, y: cy, borderColor: col(sh.color), borderWidth: thickness });
    } else {
      const size = sh.h * s * IN_TO_PT / 0.72;
      const at = P(sh.x, sh.y);
      page.drawText(sh.text, { x: at.x - font.widthOfTextAtSize(sh.text, size) / 2, y: at.y - size * 0.35, size, font, color: col(sh.color) });
    }
  }
}

/**
 * Equipment Details SLD on its sheet (coordinates.json e03Sld) — the SLD tab's drawing
 * (buildSldDrawing), scaled uniformly into the box and centered; mirrors InsertSheetSld in the LISP.
 */
function drawSheetSld(page: PDFPage, font: PDFFont, allLayouts: LayoutConfig[], projectInfo: ProjectInfo) {
  const box = coordinatesConfig.e03Sld;
  const nodes = allLayouts.find(l => l.name === box.sheet)?.sldEquipment?.nodes || [];
  if (!nodes.length) return;
  const cfg = DEFAULT_SLD_SYMBOLS_CONFIG;
  const drawing = buildSldDrawing(nodes, cfg, { evChargerName: projectInfo.evChargerName });
  if (!drawing.blocks.length) return;
  const { minX, minY, maxX, maxY } = drawing.bounds;
  const s = Math.min(box.w / (maxX - minX), box.h / (maxY - minY), box.maxScale);
  const ox = box.x + (box.w - (maxX - minX) * s) / 2;
  const oy = box.y - (box.h - (maxY - minY) * s) / 2;
  // Drawing inches -> page points.
  const P = (x: number, y: number) => ({ x: (ox + (x - minX) * s) * IN_TO_PT, y: (oy - (maxY - y) * s) * IN_TO_PT });
  const aci = legendSymbolsConfig.pdfAciRgb as Record<string, number[]>;
  const col = (c?: number) => { const v = c !== undefined ? aci[String(c)] : undefined; return v ? rgb(v[0], v[1], v[2]) : TEXT_COLOR; };
  const { symbols: symW, wires: wireW } = box.pdfLineWidthPt;
  const dash = (lt?: string) => dashArray(lt, cfg.linetypes)?.split(' ').map(d => Number(d) * s * IN_TO_PT);
  // Page-point polyline as an SVG path (y down, origin at the page corner).
  const pathOf = (pts: { x: number; y: number }[], close: boolean) =>
    pts.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${-p.y}`).join(' ') + (close ? ' Z' : '');
  const arcPts = (cx: number, cy: number, r: number, start: number, end: number) => {
    const sweep = ((end - start) % 360 + 360) % 360 || 360;
    const steps = Math.max(8, Math.ceil(sweep / 10));
    return Array.from({ length: steps + 1 }, (_, i) => {
      const a = ((start + (sweep * i) / steps) * Math.PI) / 180;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as [number, number];
    });
  };
  // CAD text: (x, y) is the baseline point — left end, or middle for centered text.
  const text = (str: string, x: number, y: number, h: number, align?: string, rotation?: number, color?: number) => {
    if (!str) return;
    const size = svgFontSize(h * s * IN_TO_PT);
    const at = P(x, y);
    const back = align === 'left' ? 0 : font.widthOfTextAtSize(str, size) / 2;
    const r = ((rotation || 0) * Math.PI) / 180;
    page.drawText(str, { x: at.x - back * Math.cos(r), y: at.y - back * Math.sin(r), size, font, color: col(color), ...(rotation ? { rotate: degrees(rotation) } : {}) });
  };

  for (const b of drawing.blocks) {
    for (const sh of b.symbol.shapes) {
      const lt = 'linetype' in sh ? sh.linetype : undefined;
      const stroke = { borderColor: col(sh.color), borderWidth: symW, borderDashArray: dash(lt) };
      if (sh.type === 'line') {
        page.drawLine({ start: P(b.x + sh.x1, b.y + sh.y1), end: P(b.x + sh.x2, b.y + sh.y2), thickness: symW, color: col(sh.color), dashArray: dash(lt) });
      } else if (sh.type === 'polyline') {
        const pts: [number, number][] = [];
        polylineSegments(sh).forEach(seg => {
          const run = seg.kind === 'line' ? [seg.a, seg.b] : seg.bulge > 0
            ? arcPts(seg.cx, seg.cy, seg.r, seg.start, seg.end)
            : arcPts(seg.cx, seg.cy, seg.r, seg.start, seg.end).reverse();
          run.forEach((p, i) => { if (i || !pts.length) pts.push(p); });
        });
        page.drawSvgPath(pathOf(pts.map(([x, y]) => P(b.x + x, b.y + y)), !!sh.closed), {
          ...stroke, ...(sh.closed && sh.fill !== undefined ? { color: col(sh.fill) } : {}),
        });
      } else if (sh.type === 'rect') {
        const lo = P(b.x + sh.x, b.y + sh.y);
        page.drawRectangle({ ...lo, width: sh.w * s * IN_TO_PT, height: sh.h * s * IN_TO_PT, ...stroke });
      } else if (sh.type === 'circle') {
        page.drawCircle({ ...P(b.x + sh.cx, b.y + sh.cy), size: sh.r * s * IN_TO_PT, ...stroke, ...(sh.fill !== undefined ? { color: col(sh.fill) } : {}) });
      } else if (sh.type === 'arc') {
        page.drawSvgPath(pathOf(arcPts(sh.cx, sh.cy, sh.r, sh.start, sh.end).map(([x, y]) => P(b.x + x, b.y + y)), false), stroke);
      } else {
        text(sh.text, b.x + sh.x, b.y + sh.y, sh.h, sh.align, sh.rotation, sh.color);
      }
    }
    b.attributes.forEach(a => text(a.value, a.x, a.y, a.h, a.align, a.rotation));
  }

  for (const pts of drawing.wires) {
    page.drawSvgPath(pathOf(pts.map(([x, y]) => P(x, y)), false), { borderColor: TEXT_COLOR, borderWidth: wireW });
  }
  const T = cfg.wireTag;
  for (const t of drawing.tags) {
    page.drawCircle({ ...P(t.x, t.y), size: T.radius * s * IN_TO_PT, borderColor: TEXT_COLOR, borderWidth: wireW });
    text(t.text, t.x, t.y - T.textHeight / 2, T.textHeight);
  }
}

export async function drawLayoutPage(pdfDoc: PDFDocument, page: PDFPage, font: PDFFont, fontBold: PDFFont, layout: LayoutConfig, projectInfo: ProjectInfo, allLayouts: LayoutConfig[]): Promise<void> {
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
  const isCec = projectInfo.codeStandard === 'CEC';

  if (coordinatesConfig.e03Sld.enabled && layout.name === coordinatesConfig.e03Sld.sheet) drawSheetSld(page, font, allLayouts, projectInfo);

  let g02StackDrawn = false; // G-02 stacked column is drawn once, at its first block
  // G-02 table stack tops (mirrors emitG02TableStack/StackAfterLastTable in lispGenerator):
  // each table starts the configured gap below the previous one's height.
  const g02TableTops: Record<string, number> = {};
  if (layout.name === 'G-02') {
    const ts = coordinatesConfig.g02TableStack;
    const secs = (layout.generalNotesColumns || DEFAULT_G02_COLUMNS).flatMap(c => c.sections);
    const titleOf = (n: string) => n.replace(/\s*\((MText|Table)\)/i, '').trim().toUpperCase();
    let y: number | null = null;
    for (const id of ts.order) {
      const sec = secs.find(s2 => s2.id === id);
      const blk = sec && blocks.find(bb => titleOf(bb.name) === sec.title.toUpperCase());
      if (!sec || !blk || blk.visible === false) continue;
      let h = 0;
      let top = y ?? coordinatesConfig.g02TopY;
      if (id === ABBREV_SECTION_ID) {
        const at = generalNotesConfig.abbreviationTable;
        const n = abbreviationsForStandard((isCec ? sec.textContentCec : sec.textContentNec) || '', isCec).split('\n').filter(l2 => l2.trim() !== '').length;
        if (y === null) top = coordinatesConfig.g02TopY + (at.titleRowHeight - at.textHeight) / 2;
        h = at.titleRowHeight + n * at.rowHeight;
      } else if (id === LEGEND_SECTION_ID) {
        const hidden = legendHiddenBlocks(allLayouts, projectInfo);
        const cols = legendConfig.columns.map(col => col.filter(it => !hidden.has(it.block))).filter(col => col.length > 0);
        if (cols.length === 0) continue;
        h = legendConfig.tableHeight ?? (1 + Math.max(...cols.map(c => c.length))) * legendConfig.rowHeight;
      } else if (id === CONDUCTOR_KEY_SECTION_ID) {
        h = conductorKeyConfig.tableHeight ?? 7;
      }
      g02TableTops[id] = top;
      y = top - h - ts.gap;
    }
  }
  // Fixed per-sheet lines (coordinates.json sheetLines), same as the LISP.
  for (const ln of (coordinatesConfig.sheetLines as Record<string, { x1: number; y1: number; x2: number; y2: number }[]>)[layout.name] || []) {
    page.drawLine({ start: { x: ln.x1 * IN_TO_PT, y: ln.y1 * IN_TO_PT }, end: { x: ln.x2 * IN_TO_PT, y: ln.y2 * IN_TO_PT }, thickness: 0.75, color: TEXT_COLOR });
  }
  // A-01: site plan rectangle with the Map View "Site Plan" image fitted inside (mirrors the LISP).
  if (layout.name === 'A-01') {
    const sp = coordinatesConfig.sitePlanMap;
    drawBox(page, sp.x, sp.y, sp.w, sp.h);
    const spBlock = blocks.find(b => b.name.toUpperCase() === SITE_PLAN_MAP_BLOCK && b.visible !== false);
    if (spBlock) await drawAerialImage(pdfDoc, page, font, spBlock, sp.x, sp.y - sp.h, sp.w, sp.h);
    const spScale = sitePlanScaleOf(layout);
    if (spScale) {
      // "SCALE: ..." label, top-left at sitePlanScaleLabel x/y, on a white mask (as in the LISP).
      const sl = coordinatesConfig.sitePlanScaleLabel;
      const text = `${labelsConfig.sitePlanScalePrefix}${spScale}`.toUpperCase();
      const size = fontConfig.sheetTitle.textHeight * IN_TO_PT;
      const f = sl.bold ? fontBold : font;
      const w = f.widthOfTextAtSize(text, size);
      const x = sl.x * IN_TO_PT, yTop = sl.y * IN_TO_PT;
      if (sl.backgroundMask) page.drawRectangle({ x: x - 2, y: yTop - size - 2, width: w + 4, height: size + 4, color: rgb(1, 1, 1) });
      page.drawText(text, { x, y: yTop - size * 0.8, size, font: f, color: TEXT_COLOR });
    }
  }
  for (const b of blocks) {
    if (b.visible === false) continue;
    const name = b.name.toUpperCase();
    if (name === SITE_PLAN_MAP_BLOCK) continue; // drawn with A-01's frame above

    // G-01's own headline block (left side) — project name / fixed subtitle / address, the
    // biggest text on the sheet.
    if (name.includes('TITLE BLOCK') && !name.includes('RIGHT SIDE') && !name.includes('RIGHT TITLE')) {
      const wBlock = 19.1875, hBlock = 2.5;
      drawBox(page, b.x, b.y, wBlock, hBlock);
      const [l1, l2, l3] = (b.textContent || '').split('\n');
      let ty = b.y - 0.55;
      if (l1) { page.drawText(l1, { x: b.x * IN_TO_PT + 8, y: ty * IN_TO_PT, size: 26, font: fontBold, color: TEXT_COLOR, maxWidth: (wBlock - 0.3) * IN_TO_PT }); ty -= 0.55; }
      if (l2) { page.drawText(l2, { x: b.x * IN_TO_PT + 8, y: ty * IN_TO_PT, size: 34, font: fontBold, color: TEXT_COLOR, maxWidth: (wBlock - 0.3) * IN_TO_PT }); ty -= 0.6; }
      if (l3) { page.drawText(l3, { x: b.x * IN_TO_PT + 8, y: ty * IN_TO_PT, size: 16, font, color: TEXT_COLOR, maxWidth: (wBlock - 0.3) * IN_TO_PT }); }
      continue;
    }

    // G-01's own summary General Notes / Engineering Scope of Work boxes (distinct from G-02's
    // full notes) — registered in G01_TABLE_META but previously had no border/title drawn at all.
    if (layout.name === 'G-01' && (name === 'GENERAL NOTES' || name === 'ENGINEERING SCOPE OF WORK')) {
      const meta = G01_TABLE_META[name];
      drawBox(page, b.x, b.y, meta.width, meta.height);
      drawSectionTitle(page, fontBold, b.x, b.y, name);
      if (b.textContent && b.textContent.trim() !== '') {
        drawMultilineText(page, font, b.x, b.y - 0.55, stripMText(b.textContent), 15, meta.width);
      }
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
      const meta = G01_TABLE_META['APPLICABLE CODES AND COMPLIANCE'];
      drawBox(page, b.x, b.y, meta.width, meta.height);
      drawSectionTitle(page, fontBold, b.x, b.y, 'APPLICABLE CODES AND COMPLIANCE');
      const lines = isCec ? APPLICABLE_CODES_CEC(projectInfo) : APPLICABLE_CODES_NEC(projectInfo);
      drawMultilineText(page, font, b.x, b.y - 0.45, lines.join('\n'), 10.9, meta.width);
      continue;
    }

    if (layout.name === 'G-01' && name === 'PROJECT SCOPE OF WORK') {
      const meta = G01_TABLE_META['PROJECT SCOPE OF WORK'] || { width: 7.0625, height: 5.625 };
      drawBox(page, b.x, b.y, meta.width, meta.height);
      drawSectionTitle(page, fontBold, b.x, b.y, 'PROJECT SCOPE OF WORK');
      const items = projectInfo.projectScope || [];
      if (items.length > 0) {
        drawTable(page, font, fontBold, b.x, b.y - 0.42, ['SCOPE', 'DETAILS'], items.map(i => [i.scope, i.details]));
      }
      continue;
    }

    if (layout.name === 'G-01' && (name === 'LOCATION MAP' || name === 'VICINITY MAP')) {
      const meta = G01_TABLE_META[name] || { width: 9.5, height: 6 };
      drawBox(page, b.x, b.y, meta.width, meta.height);
      drawSectionTitle(page, fontBold, b.x, b.y, name);
      // Image area = the box below the 0.4375" title band.
      if (await drawAerialImage(pdfDoc, page, font, b, b.x, b.y - meta.height, meta.width, meta.height - 0.4375)) continue;
      if (b.leaderText) {
        page.drawText(b.leaderText.toUpperCase(), {
          x: b.x * IN_TO_PT + 4,
          y: (b.y - meta.height + 0.25) * IN_TO_PT,
          size: 15,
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
      if (bTitle === 'GENERAL CONDUCTOR TABLE') {
        drawConductorKeyTable(page, font, fontBold, b.x, g02TableTops[CONDUCTOR_KEY_SECTION_ID] ?? b.y, projectInfo);
        continue;
      }
      const section = allSections.find(s => s.title.toUpperCase() === bTitle);
      const stackCfg = coordinatesConfig.g02StackedColumn;
      const stackSections = columns[stackCfg.columnIndex]?.sections || [];
      // First visible section of each column starts at the shared g02TopY (mirrors lispGenerator).
      const isColumnTop = !!section && g02ColumnTopSectionIds(columns, blocks, projectInfo.adaRequired === 'Yes').has(section.id);
      if (section && stackSections.some(s => s.id === section.id)) {
        // Mirrors AddStackedTextToLayout: column sections one below another, gap apart.
        if (!g02StackDrawn) {
          g02StackDrawn = true;
          let y = coordinatesConfig.g02TopY;
          for (const s of stackSections) {
            if (s.condition === 'ada' && projectInfo.adaRequired !== 'Yes') continue;
            const blk = blocks.find(bb => bb.name.replace(/\s*\((MText|Table)\)/i, '').trim().toUpperCase() === s.title.toUpperCase());
            if (blk && blk.visible === false) continue;
            const text = ((isCec ? s.textContentCec : s.textContentNec) || '').toUpperCase();
            drawSectionTitle(page, fontBold, stackCfg.x, y, (g02SectionHeading(s, isCec) || s.title).toUpperCase());
            y = text.trim() !== '' ? drawMultilineText(page, font, stackCfg.x, y - 0.45, text, 10.9, stackCfg.width) : y - 0.45;
            y -= stackCfg.gap;
          }
        }
        continue;
      }
      if (section?.id === LEGEND_SECTION_ID) {
        const legendTop = g02TableTops[LEGEND_SECTION_ID] ?? b.y;
        // Mirrors InsertLegendTableAt's grid — labels, plus uploaded symbol images (CAD symbol
        // blocks themselves can't be drawn here).
        const lg = legendConfig;
        const size = lg.textHeight * IN_TO_PT;
        const hidden = legendHiddenBlocks(allLayouts, projectInfo);
        const cols = lg.columns.map(col => col.filter(it => !hidden.has(it.block))).filter(col => col.length > 0);
        if (cols.length > 0) {
          const ty = (top: number) => (top - lg.rowHeight / 2 - lg.textHeight / 3) * IN_TO_PT;
          page.drawText(lg.title, { x: (b.x + lg.cellMarginH) * IN_TO_PT, y: ty(legendTop), size, font: fontBold, color: TEXT_COLOR });
          let x = b.x;
          for (const [ci, col] of cols.entries()) {
            const lblW = Math.max(0, ...col.map(it => font.widthOfTextAtSize(it.label.toUpperCase(), size) / IN_TO_PT)) + 2 * lg.cellMarginH + 0.02;
            for (const [r, it] of col.entries()) {
              const rowTop = legendTop - (r + 1) * lg.rowHeight;
              page.drawText(it.label.toUpperCase(), { x: (x + lg.symbolColumnWidth + lg.cellMarginH) * IN_TO_PT, y: ty(rowTop), size, font, color: TEXT_COLOR });
              const boxW = lg.symbolColumnWidth - 2 * lg.cellMarginH;
              const boxH = lg.rowHeight - 2 * lg.cellMarginV;
              // Drawn symbol (legendSymbols.json) wins over an uploaded image, as in the LISP.
              if (LEGEND_SYMBOLS[it.block]) {
                drawLegendSymbol(page, font, LEGEND_SYMBOLS[it.block], x + lg.cellMarginH, rowTop - lg.cellMarginV - boxH, boxW, boxH);
                continue;
              }
              const dataUri = projectInfo.legendImages?.[it.block];
              const img = dataUri ? await embedDataUriImage(pdfDoc, dataUri) : null;
              if (img) {
                const s = Math.min(boxW / img.width, boxH / img.height);
                const w = img.width * s, h = img.height * s;
                page.drawImage(img, {
                  x: (x + lg.cellMarginH + (boxW - w) / 2) * IN_TO_PT,
                  y: (rowTop - lg.cellMarginV - boxH + (boxH - h) / 2) * IN_TO_PT,
                  width: w * IN_TO_PT,
                  height: h * IN_TO_PT,
                });
              }
            }
            x += lg.symbolColumnWidth + lblW + (ci < cols.length - 1 ? lg.columnGap : 0);
          }
        }
        continue;
      }
      if (section?.id === ABBREV_SECTION_ID) {
        // Mirrors InsertBorderlessListTableAt: title, then code | meaning columns, no borders.
        const at = generalNotesConfig.abbreviationTable;
        const size = at.textHeight * IN_TO_PT;
        const text = abbreviationsForStandard((isCec ? section.textContentCec : section.textContentNec) || '', isCec);
        const tableY = g02TableTops[ABBREV_SECTION_ID] ?? (isColumnTop ? coordinatesConfig.g02TopY + (at.titleRowHeight - at.textHeight) / 2 : b.y);
        page.drawText(at.title, { x: (b.x + at.cellMarginH) * IN_TO_PT, y: (tableY - at.titleRowHeight / 2 - at.textHeight / 3) * IN_TO_PT, size, font: fontBold, color: TEXT_COLOR });
        let y = tableY - at.titleRowHeight;
        const pairs = text.split('\n').filter(l => l.trim() !== '').map(line => {
          const i = line.indexOf('\t');
          return i === -1 ? [line, ''] : [line.slice(0, i), line.slice(i + 1)];
        });
        const col0W = at.fitColumns
          ? Math.max(0, ...pairs.map(([code]) => font.widthOfTextAtSize(code.trim(), size) / IN_TO_PT)) + 2 * at.cellMarginH + 0.02
          : at.colWidths[0];
        for (const [code, meaning] of pairs) {
          const ty = (y - at.rowHeight / 2 - at.textHeight / 3) * IN_TO_PT;
          page.drawText(code.trim(), { x: (b.x + at.cellMarginH) * IN_TO_PT, y: ty, size, font, color: TEXT_COLOR });
          page.drawText(meaning.trim().toUpperCase(), { x: (b.x + col0W + at.cellMarginH) * IN_TO_PT, y: ty, size, font, color: TEXT_COLOR });
          y -= at.rowHeight;
        }
        continue;
      }
      if (section) {
        if (section.condition === 'ada' && projectInfo.adaRequired !== 'Yes') continue;
        let text = (isCec ? section.textContentCec : section.textContentNec) || '';
        if (section.id === ABBREV_SECTION_ID) text = abbreviationsForStandard(text, isCec);
        const heading = g02SectionHeading(section, isCec);
        const topY = isColumnTop ? coordinatesConfig.g02TopY : b.y;
        if (text.trim() !== '' || heading) {
          drawSectionTitle(page, fontBold, b.x, topY, (heading || bTitle).toUpperCase());
          if (text.trim() !== '') drawMultilineText(page, font, b.x, topY - 0.45, text.toUpperCase(), 10.9, 9.2);
        }
      }
      continue;
    }

    if (b.isCustomTable && b.customTableProps) {
      const p = b.customTableProps;
      let rows: string[][] | undefined;
      if (name.includes('CONDUIT') && (layout.calculations?.length || layout.conduitTableData)) {
        // Built fresh from the live calculations rather than trusting the persisted
        // conduitTableData snapshot — that field is only re-synced while the Conduit Schedule tab
        // itself is mounted (see ConduitSchedule.tsx), so a preview rendered without that tab
        // ever being opened this session would otherwise show a stale grid.
        rows = layout.calculations && layout.calculations.length > 0
          ? buildConduitTableGrid(layout.calculations)
          : layout.conduitTableData;
      } else if (name.includes('LOAD') && name.includes('SCHEDULE')) {
        // A sheet can stack more than one Load Schedule table — resolve THIS block back to
        // which panel in the array it is by its indexed name (see loadScheduleBlockName).
        const sheetPanels = getLoadSchedulePanels(layout);
        const panelIndex = sheetPanels.findIndex((_, i) => loadScheduleBlockName(i).toUpperCase() === b.name.toUpperCase());
        if (panelIndex >= 0) {
          rows = buildLoadScheduleRows(sheetPanels[panelIndex], getAllLoadSchedulePanels(allLayouts));
        }
      } else if (name.includes('VOLTAGE DROP') && layout.voltageDropRows) {
        rows = buildVoltageDropTableRows(layout.voltageDropRows, layout.voltageDropSplitByCharger, layout.voltageDropSplitBySubPanel);
      } else if (p.rowsData) {
        rows = p.rowsData;
      }
      // Voltage Drop's printed title is "AC VOLTAGE DROP CALCULATION" — distinct from the block's
      // own registry name ("VOLTAGE DROP CALCULATIONS (Table)"), same override lispGenerator.ts
      // applies for the real CAD table, so the PDF preview matches what actually prints.
      const sectionTitle = name.includes('VOLTAGE DROP')
        ? 'AC VOLTAGE DROP CALCULATION'
        : b.name.replace(/\s*\((MText|Table)\)/i, '');
      drawSectionTitle(page, fontBold, b.x, b.y, sectionTitle);
      drawTable(page, font, fontBold, b.x, b.y - 0.32, p.headers, rows || []);
      continue;
    }

    if (name.includes('WIRE') && layout.wireCalculationText && layout.wireCalculationText.trim() !== '') {
      drawMultilineText(page, font, b.x, b.y, stripMText(layout.wireCalculationText), 10.9, 9);
      continue;
    }

    if (name.includes('OCPD') && layout.ocpdCalculationText && layout.ocpdCalculationText.trim() !== '') {
      drawMultilineText(page, font, b.x, b.y, stripMText(layout.ocpdCalculationText), 10.9, 9);
      continue;
    }

    if (name.includes('CONDUIT') && (layout.calculations?.length || layout.conduitTableData)) {
      const conduitRows = layout.calculations && layout.calculations.length > 0
        ? buildConduitTableGrid(layout.calculations)
        : layout.conduitTableData;
      drawTable(page, font, fontBold, b.x, b.y, undefined, conduitRows || []);
      continue;
    }

    if (name.includes('NOTE')) {
      const lines = getActiveNotesLines(b.textContent || '');
      if (lines.length > 0) {
        const nbw = coordinatesConfig.notesBoxWidth as Record<string, number>;
        drawMultilineText(page, font, b.x, b.y, lines.join('\n'), 10.9, nbw[layout.name] ?? nbw.default);
      }
      continue;
    }

    if (b.textContent && b.textContent.trim() !== '') {
      drawMultilineText(page, font, b.x, b.y, stripMText(b.textContent), 10.9, 9);
      continue;
    }
    // No user-entered content for this block — leave it blank, no placeholder text.
  }

  await drawTitleBlock(pdfDoc, page, font, fontBold, projectInfo, layout);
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
