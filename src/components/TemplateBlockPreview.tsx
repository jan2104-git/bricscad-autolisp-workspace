import React from 'react';
import { ProjectInfo } from '../utils/lispGenerator';
import type { LayoutConfig } from '../utils/lispGenerator';

interface TemplateBlockPreviewProps {
  projectInfo: ProjectInfo;
  layout?: LayoutConfig;
  orderedKeys: string[]; // same order as the category nav (projectInfo.templateBlockOrder)
}

// Shared height for BOTH logo slots (Client Logo up top, Company Logo inside Company
// Information) — same reserved size either way, so a logo isn't shown smaller just because of
// which slot it's in.
const LOGO_HEIGHT_PX = 110;

function TitleRow({ children }: { children: React.ReactNode }) {
  return <div className="border-t border-black px-2 py-1.5 text-black text-[11px] font-bold text-center uppercase">{children}</div>;
}
function Row({ children }: { children: React.ReactNode }) {
  return <div className="border-t border-black px-2 py-1.5 text-black text-[10px] leading-snug whitespace-pre-wrap">{children}</div>;
}
function SplitRow({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return (
    <div className="border-t border-black flex text-black text-[10px]">
      <div className="flex-1 px-2 py-1.5 border-r border-black">{left}</div>
      <div className="flex-1 px-2 py-1.5">{right}</div>
    </div>
  );
}
// REV | DATE | DESCRIPTION row for the Revision History table — header=true bolds/centers it for
// the column-header row.
function RevRow({ rev, date, description, header }: { rev: React.ReactNode; date: React.ReactNode; description: React.ReactNode; header?: boolean }) {
  return (
    <div className={`border-t border-black flex text-black text-[9px] ${header ? 'font-bold text-center uppercase' : ''}`}>
      <div className="w-7 shrink-0 px-1 py-1 border-r border-black text-center">{rev}</div>
      <div className="w-14 shrink-0 px-1 py-1 border-r border-black text-center">{date}</div>
      <div className="flex-1 px-1 py-1">{description}</div>
    </div>
  );
}

// Matches the exact reference layout given for System Information: title bar, the EV charger
// description as its own wrapped paragraph, Wind/Snow/Exposure grouped into one row, AHJ and
// Utility each on their own row, Min/Max Temp split into two columns.
function SystemInfoSection({ info }: { info: ProjectInfo }) {
  return (
    <>
      <TitleRow>System Information</TitleRow>
      <Row><span className="font-bold">{(info.evcsMfgModel || '-').toUpperCase()}</span></Row>
      <Row>
        {`WIND SPEED: ${info.windSpeed || '-'}\nSNOW LOAD: ${info.snowLoad || '-'}\nEXPOSURE CAT: ${info.windExposureCat || '-'}`}
      </Row>
      <Row>{`AHJ:${info.permittingAuthority || '-'}`}</Row>
      <Row>{`UTILITY:${info.utility || '-'}`}</Row>
      <SplitRow left={`MIN. TEMP.: ${info.minAmbientTemp ?? '-'}°C`} right={`MAX. TEMP.: ${info.maxAmbientTemp ?? '-'}°C`} />
      <BlankSpaceRow />
    </>
  );
}

// Reserved empty gap between System Information and Project Info — no title, no content, just a
// bordered blank row, per the real reference. Fixed to that specific spot (not a reorderable
// category of its own — there's nothing to configure for it).
function BlankSpaceRow() {
  return <div className="border-t border-black min-h-[36px]" />;
}

// Matches the exact reference layout given for the bottom of the block: sheet title, Designed
// By/Checked By (combined names), Scale | Rev split, Date | Sheet Number split.
function SheetInfoSection({ info, layout }: { info: ProjectInfo; layout?: LayoutConfig }) {
  const latestRev = info.revisionHistory && info.revisionHistory.length > 0 ? info.revisionHistory[info.revisionHistory.length - 1] : undefined;
  const revLabel = info.revType || latestRev?.rev || '-';
  const names = [info.designerName, info.reviewerName].filter(Boolean).join('/') || '-';
  return (
    <>
      <TitleRow>{layout?.title || 'Sheet Title'}</TitleRow>
      <Row>{`DESIGNED BY/CHECKED BY:\n${names}`}</Row>
      <SplitRow left={`SCALE: ${layout?.scale || '-'}`} right={`REV:${revLabel}`} />
      <SplitRow left={`DATE: ${new Date().toLocaleDateString()}`} right={layout?.name || '-'} />
    </>
  );
}

// Reserved blank space above System Information — no title bar, no border subdivisions, per the
// real reference: just the uploaded logo image centered in it, or empty when none is set. Never
// falls back to any hardcoded company text — that's real client info, not something this tool
// invents a placeholder for.
function LogoSection({ info }: { info: ProjectInfo }) {
  return (
    <div className="border-t border-black flex items-center justify-center px-2 py-2" style={{ minHeight: LOGO_HEIGHT_PX }}>
      {info.clientLogoImage && (
        <img src={info.clientLogoImage} alt="Client Logo" className="max-w-full object-contain" style={{ maxHeight: LOGO_HEIGHT_PX }} />
      )}
    </div>
  );
}

// Matches the exact reference layout given for Project Info: EVCS project code, project name
// (bold), full street/city/state/zip as one wrapped line (bold), site coordinates (bold) — no
// separate City/State/Zip/APN rows, those fold into the one address line.
function ProjectInfoSection({ info }: { info: ProjectInfo }) {
  const cityStateZip = [info.city, [info.state, info.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const fullAddress = [info.address, cityStateZip].filter(Boolean).join(', ');
  return (
    <>
      <Row>{`EVCS PROJECT:${info.projectNum || '-'}`}</Row>
      <Row><span className="font-bold text-[11px]">{(info.projectName || '-').toUpperCase()}</span></Row>
      <Row><span className="font-bold">{(fullAddress || '-').toUpperCase()}</span></Row>
      <Row><span className="font-bold">{info.siteCoordinates || '-'}</span></Row>
    </>
  );
}

// Matches the exact reference layout given for Revision History: title bar, REV/DATE/DESCRIPTION
// header row, then real rows padded out to a fixed minimum so the table always reserves the same
// block height regardless of how many revisions exist yet.
const REV_HISTORY_MIN_ROWS = 7;
function RevisionHistorySection({ info }: { info: ProjectInfo }) {
  const rows = info.revisionHistory || [];
  const blankCount = Math.max(0, REV_HISTORY_MIN_ROWS - rows.length);
  return (
    <>
      <TitleRow>Revision History</TitleRow>
      <RevRow header rev="Rev" date="Date" description="Description" />
      {rows.map(r => <React.Fragment key={r.id}><RevRow rev={r.rev} date={r.date} description={r.description} /></React.Fragment>)}
      {Array.from({ length: blankCount }).map((_, i) => <React.Fragment key={`blank-${i}`}><RevRow rev="" date="" description="" /></React.Fragment>)}
    </>
  );
}

// This design firm's own logo (distinct from the client logo at the top of the block), then a
// two-line reserved text space below it for the company details — no title bar, same treatment
// as the top Logo space.
function CompanyInfoSection({ info }: { info: ProjectInfo }) {
  return (
    <>
      {info.companyLogoImage && (
        <div className="border-t border-black flex items-center justify-center px-2 py-1.5" style={{ minHeight: LOGO_HEIGHT_PX }}>
          <img src={info.companyLogoImage} alt="Company Logo" className="max-w-full object-contain" style={{ maxHeight: LOGO_HEIGHT_PX }} />
        </div>
      )}
      <div className="border-t border-black px-2 py-1.5 text-black text-[9px] leading-snug whitespace-pre-wrap min-h-[30px]">
        {info.companyInfoText || ''}
      </div>
    </>
  );
}

const SECTION_RENDERERS: Record<string, (info: ProjectInfo, layout?: LayoutConfig) => React.ReactNode> = {
  logo: (info) => <LogoSection info={info} />,
  system: (info) => <SystemInfoSection info={info} />,
  projectinfo: (info) => <ProjectInfoSection info={info} />,
  revhistory: (info) => <RevisionHistorySection info={info} />,
  companyinfo: (info) => <CompanyInfoSection info={info} />,
  sheetinfo: (info, layout) => <SheetInfoSection info={info} layout={layout} />,
};

/**
 * Live preview of the Template Block (the right-side title block strip) as it'll actually be
 * drawn — one bordered section per category, stacked top to bottom in the same order as the
 * category nav (projectInfo.templateBlockOrder), fed by the exact same projectInfo fields those
 * category tabs edit. System Information and Sheet Info (bottom) match a confirmed real-world
 * reference exactly; the rest are plain label:value placeholders until a reference comes in for
 * them too. Rendered black-on-white like a real drawing, not the app's dark theme.
 */
// Real block proportions — 3.5" wide x 23.375" tall on every sheet.
const BLOCK_WIDTH_IN = 3.5;
const BLOCK_HEIGHT_IN = 23.375;

export default function TemplateBlockPreview({ projectInfo, layout, orderedKeys }: TemplateBlockPreviewProps) {
  return (
    <div className="w-64 shrink-0 flex flex-col gap-2">
      <p className="text-[9px] uppercase font-mono font-semibold text-ink-muted tracking-wider">Template Block Preview (true 1:{(BLOCK_HEIGHT_IN / BLOCK_WIDTH_IN).toFixed(1)} ratio)</p>
      <div
        className="bg-white border-2 border-black rounded-sm overflow-y-auto font-sans shadow-lg mx-auto"
        style={{ width: '100%', aspectRatio: `${BLOCK_WIDTH_IN} / ${BLOCK_HEIGHT_IN}` }}
      >
        {orderedKeys.map(key => {
          const renderer = SECTION_RENDERERS[key];
          if (!renderer) return null;
          return <React.Fragment key={key}>{renderer(projectInfo, layout)}</React.Fragment>;
        })}
      </div>
      <p className="text-[9px] font-mono text-ink-muted leading-relaxed">
        Box is locked to the real {BLOCK_WIDTH_IN}" × {BLOCK_HEIGHT_IN}" proportions — if content overflows it (scrollbar appears), it won't all fit on the real block either.
      </p>
    </div>
  );
}
