import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { getActiveNotesLines } from '../components/NotesEditor';
import { LayoutConfig, ProjectInfo, buildLoadScheduleRows, buildVoltageDropTableRows, DEFAULT_G02_COLUMNS, getLoadSchedulePanels, getAllLoadSchedulePanels, loadScheduleBlockName } from './lispGenerator';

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

const BORDER_COLOR = rgb(0.15, 0.15, 0.15);
const TEXT_COLOR = rgb(0.05, 0.05, 0.05);

// Shared reserved height for BOTH logo slots in the Template Block (Client Logo up top, Company
// Logo inside Company Information) — same size either way, matching TemplateBlockPreview.tsx.
const TB_LOGO_HEIGHT_IN = 1.5;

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
 * Word-wraps one paragraph to fit maxWidthIn — same manual-wrap approach tbWrapLines uses for the
 * Template Block. drawText's own `maxWidth` option silently wraps internally too, but gives no way
 * to know how many visual lines it produced, so any caller advancing a cursor by a fixed lineHeight
 * per logical line ends up with uneven spacing (short lines under-advance, wrapped long lines
 * overlap the next one). Wrapping manually here means every advance is for one real visual line.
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

// Same 6-category order the web Template Block preview uses (TemplateBlockPreview.tsx /
// App.tsx's TEMPLATE_BLOCK_CATEGORIES) — kept as a local literal here since that catalog itself
// lives in App.tsx, not something pdfGenerator.ts otherwise depends on.
const TEMPLATE_CATEGORY_KEYS = ['logo', 'system', 'projectinfo', 'revhistory', 'companyinfo', 'sheetinfo'] as const;
function resolveTemplateBlockOrder(info: ProjectInfo): string[] {
  const stored = info.templateBlockOrder || [];
  return [
    ...stored.filter(k => (TEMPLATE_CATEGORY_KEYS as readonly string[]).includes(k)),
    ...TEMPLATE_CATEGORY_KEYS.filter(k => !stored.includes(k))
  ];
}

const TB_PAD_X = 0.06;

/** Word-wraps text to fit maxWidthIn at the given font/size — pdf-lib doesn't auto-wrap. */
function tbWrapLines(font: PDFFont, text: string, size: number, maxWidthIn: number): string[] {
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

/** One bordered row of the Template Block — each string in `content` is its own paragraph, word-wrapped independently. Returns the new cursorY (bottom edge of the row just drawn). */
function tbDrawRow(
  page: PDFPage, font: PDFFont, fontBold: PDFFont,
  xIn: number, yTopIn: number, wIn: number,
  content: string[],
  opts: { bold?: boolean; center?: boolean; size?: number; minHIn?: number } = {}
): number {
  const size = opts.size ?? 15;
  const f = opts.bold ? fontBold : font;
  const lineHeightIn = (size * 1.28) / IN_TO_PT;
  const wrapped = content.flatMap(line => line === '' ? [''] : tbWrapLines(f, line, size, wIn - TB_PAD_X * 2));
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

/** Same height math as tbDrawRow, without drawing — used to pre-measure a bottom-anchored section. */
function tbMeasureRowHeight(f: PDFFont, wIn: number, content: string[], size: number, minHIn: number): number {
  const lineHeightIn = (size * 1.28) / IN_TO_PT;
  const wrapped = content.flatMap(line => line === '' ? [''] : tbWrapLines(f, line, size, wIn - TB_PAD_X * 2));
  return Math.max(minHIn, wrapped.length * lineHeightIn + 0.08);
}

/** Two-column split row, e.g. "SCALE: AS NOTED" | "REV:A". */
function tbDrawSplitRow(page: PDFPage, font: PDFFont, xIn: number, yTopIn: number, wIn: number, left: string, right: string, size = 15): number {
  const hIn = 0.42;
  const halfW = wIn / 2;
  drawBox(page, xIn, yTopIn, halfW, hIn);
  drawBox(page, xIn + halfW, yTopIn, halfW, hIn);
  const ty = yTopIn - hIn * 0.68;
  page.drawText(left, { x: (xIn + TB_PAD_X) * IN_TO_PT, y: ty * IN_TO_PT, size, font, color: TEXT_COLOR, maxWidth: (halfW - TB_PAD_X * 2) * IN_TO_PT });
  page.drawText(right, { x: (xIn + halfW + TB_PAD_X) * IN_TO_PT, y: ty * IN_TO_PT, size, font, color: TEXT_COLOR, maxWidth: (halfW - TB_PAD_X * 2) * IN_TO_PT });
  return yTopIn - hIn;
}

/** One REV | DATE | DESCRIPTION row of the Revision History table. */
function tbDrawRevRow(page: PDFPage, font: PDFFont, fontBold: PDFFont, xIn: number, yTopIn: number, wIn: number, rev: string, date: string, description: string, header = false): number {
  const hIn = 0.42;
  const revW = 0.55;
  const dateW = 1.0;
  const descW = wIn - revW - dateW;
  const f = header ? fontBold : font;
  const size = header ? 14 : 13;
  drawBox(page, xIn, yTopIn, revW, hIn);
  drawBox(page, xIn + revW, yTopIn, dateW, hIn);
  drawBox(page, xIn + revW + dateW, yTopIn, descW, hIn);
  const ty = yTopIn - hIn * 0.68;
  const centerText = (text: string, colX: number, colW: number) => {
    const tw = f.widthOfTextAtSize(text, size) / IN_TO_PT;
    page.drawText(text, { x: (colX + (colW - tw) / 2) * IN_TO_PT, y: ty * IN_TO_PT, size, font: f, color: TEXT_COLOR });
  };
  centerText(rev, xIn, revW);
  centerText(date, xIn + revW, dateW);
  if (header) {
    centerText(description, xIn + revW + dateW, descW);
  } else {
    page.drawText(description, { x: (xIn + revW + dateW + TB_PAD_X) * IN_TO_PT, y: ty * IN_TO_PT, size, font, color: TEXT_COLOR, maxWidth: (descW - TB_PAD_X * 2) * IN_TO_PT });
  }
  return yTopIn - hIn;
}

const REV_HISTORY_MIN_ROWS = 7;

/**
 * Draws the Template Block exactly as the web preview (TemplateBlockPreview.tsx) shows it — one
 * bordered section per category, stacked in projectInfo.templateBlockOrder, so the PDF ("publish
 * to see the output" when BricsCAD isn't available) always matches what's on screen. Logo/Company
 * Logo only draw when an actual image was uploaded — never a placeholder.
 */
async function drawTitleBlock(pdfDoc: PDFDocument, page: PDFPage, font: PDFFont, fontBold: PDFFont, projectInfo: ProjectInfo, layout: LayoutConfig) {
  const xIn = TITLE_BLOCK_X;
  const wIn = TITLE_BLOCK_W;
  drawBox(page, xIn, TITLE_BLOCK_Y, wIn, TITLE_BLOCK_H);

  let cursorY = TITLE_BLOCK_Y;
  for (const key of resolveTemplateBlockOrder(projectInfo)) {
    if (cursorY < TITLE_BLOCK_Y - TITLE_BLOCK_H + 0.2) break;

    if (key === 'logo') {
      const hIn = TB_LOGO_HEIGHT_IN;
      drawBox(page, xIn, cursorY, wIn, hIn);
      if (projectInfo.clientLogoImage) {
        const img = await embedDataUriImage(pdfDoc, projectInfo.clientLogoImage);
        if (img) {
          const scale = Math.min((wIn - 0.2) * IN_TO_PT / img.width, (hIn - 0.2) * IN_TO_PT / img.height, 1);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          page.drawImage(img, {
            x: xIn * IN_TO_PT + (wIn * IN_TO_PT - drawW) / 2,
            y: (cursorY - hIn) * IN_TO_PT + (hIn * IN_TO_PT - drawH) / 2,
            width: drawW,
            height: drawH
          });
        }
      }
      cursorY -= hIn;
    } else if (key === 'system') {
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, ['SYSTEM INFORMATION'], { bold: true, center: true, size: 17 });
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, [(projectInfo.evcsMfgModel || '-').toUpperCase()], { bold: true });
      // "EV CHARGING STATIONS" is its own plain (non-bold) line below the charger model, not part
      // of the same bold paragraph.
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, ['EV CHARGING STATIONS']);
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, [
        `WIND SPEED: ${projectInfo.windSpeed || '-'}`,
        `SNOW LOAD: ${projectInfo.snowLoad || '-'}`,
        `EXPOSURE CAT: ${projectInfo.windExposureCat || '-'}`
      ]);
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, [`AHJ:${projectInfo.permittingAuthority || '-'}`]);
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, [`UTILITY:${projectInfo.utility || '-'}`]);
      cursorY = tbDrawSplitRow(page, font, xIn, cursorY, wIn, `MIN. TEMP.: ${projectInfo.minAmbientTemp ?? '-'}°C`, `MAX. TEMP.: ${projectInfo.maxAmbientTemp ?? '-'}°C`);
      // Reserved blank gap between System Information and Project Info — no title, no content.
      drawBox(page, xIn, cursorY, wIn, 0.4);
      cursorY -= 0.4;
    } else if (key === 'projectinfo') {
      const cityStateZip = [projectInfo.city, [projectInfo.state, projectInfo.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      const fullAddress = [projectInfo.address, cityStateZip].filter(Boolean).join(', ');
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, [`EVCS PROJECT:${projectInfo.projectNum || '-'}`]);
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, [(projectInfo.projectName || '-').toUpperCase()], { bold: true, size: 17 });
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, [(fullAddress || '-').toUpperCase()], { bold: true });
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, [projectInfo.siteCoordinates || '-'], { bold: true });
    } else if (key === 'revhistory') {
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, ['REVISION HISTORY'], { bold: true, center: true });
      cursorY = tbDrawRevRow(page, font, fontBold, xIn, cursorY, wIn, 'REV', 'DATE', 'DESCRIPTION', true);
      const revRows = projectInfo.revisionHistory || [];
      for (const r of revRows) {
        cursorY = tbDrawRevRow(page, font, fontBold, xIn, cursorY, wIn, r.rev || '', r.date || '', r.description || '');
      }
      for (let i = 0; i < Math.max(0, REV_HISTORY_MIN_ROWS - revRows.length); i++) {
        cursorY = tbDrawRevRow(page, font, fontBold, xIn, cursorY, wIn, '', '', '');
      }
    } else if (key === 'companyinfo') {
      if (projectInfo.companyLogoImage) {
        const hIn = TB_LOGO_HEIGHT_IN;
        drawBox(page, xIn, cursorY, wIn, hIn);
        const img = await embedDataUriImage(pdfDoc, projectInfo.companyLogoImage);
        if (img) {
          const scale = Math.min((wIn - 0.2) * IN_TO_PT / img.width, (hIn - 0.2) * IN_TO_PT / img.height, 1);
          const drawW = img.width * scale;
          const drawH = img.height * scale;
          page.drawImage(img, {
            x: xIn * IN_TO_PT + (wIn * IN_TO_PT - drawW) / 2,
            y: (cursorY - hIn) * IN_TO_PT + (hIn * IN_TO_PT - drawH) / 2,
            width: drawW,
            height: drawH
          });
        }
        cursorY -= hIn;
      }
      cursorY = tbDrawRow(page, font, fontBold, xIn, cursorY, wIn, (projectInfo.companyInfoText || '').split('\n'), { bold: true, center: true, size: 17 });
    }
    // 'sheetinfo' is drawn separately below, anchored to the true bottom of the block — it
    // belongs flush against the sheet's bottom edge regardless of how much (or little) content
    // the sections above it take up, not just wherever the top-down stack happens to end.
  }

  // Sheet Info, bottom-anchored — measure its total height first, then draw downward from that
  // computed top edge so its last row's bottom exactly touches the block's real bottom edge.
  const latestRev = projectInfo.revisionHistory && projectInfo.revisionHistory.length > 0 ? projectInfo.revisionHistory[projectInfo.revisionHistory.length - 1] : undefined;
  const revLabel = projectInfo.revType || latestRev?.rev || '-';
  const names = [projectInfo.designerName, projectInfo.reviewerName].filter(Boolean).join('/') || '-';
  const titleH = tbMeasureRowHeight(fontBold, wIn, [layout.title || 'SHEET TITLE'], 11.9, 0.32);
  const designedByH = tbMeasureRowHeight(font, wIn, ['DESIGNED BY/CHECKED BY:', names], 10.9, 0.32);
  const sheetInfoTotalH = titleH + designedByH + 0.32 + 0.32;
  let sheetInfoY = (TITLE_BLOCK_Y - TITLE_BLOCK_H) + sheetInfoTotalH;
  sheetInfoY = tbDrawRow(page, font, fontBold, xIn, sheetInfoY, wIn, [layout.title || 'SHEET TITLE'], { bold: true, center: true, size: 16 });
  sheetInfoY = tbDrawRow(page, font, fontBold, xIn, sheetInfoY, wIn, ['DESIGNED BY/CHECKED BY:', names]);
  sheetInfoY = tbDrawSplitRow(page, font, xIn, sheetInfoY, wIn, `SCALE: ${layout.scale || '-'}`, `REV:${revLabel}`);
  tbDrawSplitRow(page, font, xIn, sheetInfoY, wIn, `DATE: ${new Date().toLocaleDateString()}`, layout.name || '-');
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
    for (let cIdx = 0; cIdx < colCount; cIdx++) {
      const cell = row[cIdx];
      const cellXIn = xIn + cIdx * colWidthIn;
      drawBox(page, cellXIn, rowTopIn, colWidthIn, rowHeightIn);
      if (cell && cell !== '-') {
        page.drawText(cell, {
          x: cellXIn * IN_TO_PT + 3,
          y: (rowTopIn - rowHeightIn * 0.65) * IN_TO_PT,
          size: 14.5,
          font,
          color: TEXT_COLOR,
          maxWidth: colWidthIn * IN_TO_PT - 6
        });
      }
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
    ['SITE COORDINATES', info.siteCoordinates || '-'],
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

    if (name.includes('TEMPLATE BLOCK') || name.includes('RIGHT TITLE BLOCK')) {
      await drawTitleBlock(pdfDoc, page, font, fontBold, projectInfo, layout);
      titleBlockDrawn = true;
      continue;
    }

    // G-01's own headline block (left side) — project name / fixed subtitle / address, the
    // biggest text on the sheet. Distinct from the TEMPLATE BLOCK handled above.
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
      const section = allSections.find(s => s.title.toUpperCase() === bTitle);
      if (section) {
        if (section.condition === 'ada' && projectInfo.adaRequired !== 'Yes') continue;
        const text = (isCec ? section.textContentCec : section.textContentNec) || '';
        if (text.trim() !== '') {
          drawSectionTitle(page, fontBold, b.x, b.y, bTitle);
          drawMultilineText(page, font, b.x, b.y - 0.45, text.toUpperCase(), 10.9, 9.2);
        }
      }
      continue;
    }

    if (b.isCustomTable && b.customTableProps) {
      const p = b.customTableProps;
      let rows: string[][] | undefined;
      if (name.includes('CONDUIT') && layout.conduitTableData) {
        rows = layout.conduitTableData;
      } else if (name.includes('LOAD') && name.includes('SCHEDULE')) {
        // A sheet can stack more than one Load Schedule table — resolve THIS block back to
        // which panel in the array it is by its indexed name (see loadScheduleBlockName).
        const sheetPanels = getLoadSchedulePanels(layout);
        const panelIndex = sheetPanels.findIndex((_, i) => loadScheduleBlockName(i).toUpperCase() === b.name.toUpperCase());
        if (panelIndex >= 0) {
          rows = buildLoadScheduleRows(sheetPanels[panelIndex], getAllLoadSchedulePanels(allLayouts));
        }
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
      drawMultilineText(page, font, b.x, b.y, stripMText(layout.wireCalculationText), 10.9, 9);
      continue;
    }

    if (name.includes('OCPD') && layout.ocpdCalculationText && layout.ocpdCalculationText.trim() !== '') {
      drawMultilineText(page, font, b.x, b.y, stripMText(layout.ocpdCalculationText), 10.9, 9);
      continue;
    }

    if (name.includes('CONDUIT') && layout.conduitTableData) {
      drawTable(page, font, fontBold, b.x, b.y, undefined, layout.conduitTableData);
      continue;
    }

    if (name.includes('NOTE')) {
      const lines = getActiveNotesLines(b.textContent || '');
      if (lines.length > 0) {
        drawMultilineText(page, font, b.x, b.y, lines.join('\n'), 10.9, 9);
      }
      continue;
    }

    if (b.textContent && b.textContent.trim() !== '') {
      drawMultilineText(page, font, b.x, b.y, stripMText(b.textContent), 10.9, 9);
      continue;
    }
    // No user-entered content for this block — leave it blank, no placeholder text.
  }

  if (!titleBlockDrawn) {
    await drawTitleBlock(pdfDoc, page, font, fontBold, projectInfo, layout);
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
