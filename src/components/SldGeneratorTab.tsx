import React, { useEffect, useMemo, useState } from 'react';
import { Download, Zap } from 'lucide-react';
import { LayoutConfig, ProjectInfo } from '../utils/lispGenerator';
import { SldEquipmentKind } from '../types/sld';
import { SLD_KIND_LABELS } from '../utils/sldTopology';
import { buildSldDrawing, sldDrawingToDxf, symbolAttributeDefs, symbolExtents, DEFAULT_SLD_SYMBOLS_CONFIG, SldSymbolsConfig } from '../utils/sldDrawing';
import { SymbolSvg, svgFontSize, svgTextProps } from './SldSymbolSvg';
import SldBlockEditor from './SldBlockEditor';
import { generateSheetSetDxf } from '../utils/dxfSheetSet';

interface SldGeneratorTabProps {
  layouts: LayoutConfig[];
  projectInfo: ProjectInfo;
}

const SYMBOLS_FILE = 'sldSymbols.json';

export default function SldGeneratorTab({ layouts, projectInfo }: SldGeneratorTabProps) {
  const [view, setView] = useState<'diagram' | 'editor'>('diagram');
  // Blocks are read at runtime (server's saved copy, else the bundled one) so Block Editor saves
  // apply to the Diagram and the DXF right away, without a rebuild.
  const [cfg, setCfg] = useState<SldSymbolsConfig>(DEFAULT_SLD_SYMBOLS_CONFIG);
  useEffect(() => {
    fetch(`/api/config-file/${SYMBOLS_FILE}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => { if (data?.content) setCfg({ ...DEFAULT_SLD_SYMBOLS_CONFIG, ...JSON.parse(data.content) }); })
      .catch(() => { /* keep the bundled blocks */ });
  }, []);

  const saveCfg = async (next: SldSymbolsConfig): Promise<boolean> => {
    try {
      const res = await fetch(`/api/config-file/${SYMBOLS_FILE}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: JSON.stringify(next, null, 2) }),
      });
      if (!res.ok) return false;
      setCfg(next);
      return true;
    } catch {
      return false;
    }
  };

  const e03 = layouts.find(l => l.name === 'E-03');
  const nodes = useMemo(() => e03?.sldEquipment?.nodes || [], [e03]);
  const drawing = useMemo(() => buildSldDrawing(nodes, cfg, { evChargerName: projectInfo.evChargerName }), [nodes, cfg, projectInfo.evChargerName]);
  const { minX, minY, maxX, maxY } = drawing.bounds;
  const pad = 0.5;
  const tag = cfg.wireTag;

  const [exporting, setExporting] = useState(false);
  const download = (content: string, suffix: string) => {
    const blob = new Blob([content], { type: 'application/dxf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const base = (projectInfo.projectName || 'PROJECT').trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'PROJECT';
    a.href = url;
    a.download = `${base}_${suffix}.dxf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0); // revoking synchronously can cancel the download
  };
  // Whole template: every sheet (as the PDF draws it) + this SLD, one DXF.
  const exportAll = async () => {
    setExporting(true);
    try { download(await generateSheetSetDxf(layouts, projectInfo, layouts, cfg), 'SHEETS'); } finally { setExporting(false); }
  };
  const exportSldOnly = () => download(sldDrawingToDxf(drawing, cfg), 'SLD');

  const kinds = Object.keys(cfg.symbols) as SldEquipmentKind[];
  const usedCount = (k: SldEquipmentKind) => nodes.filter(n => n.kind === k).length;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5 font-mono flex flex-col gap-5">
      <div className="flex items-center gap-2">
        <Zap className="w-4 h-4 text-accent" />
        <h2 className="text-sm font-bold text-ink uppercase tracking-wider">Single Line Diagram</h2>
        <div className="flex gap-1.5 ml-4">
          {([['diagram', 'DIAGRAM'], ['editor', 'BLOCK EDITOR']] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setView(id)} className={`subtab-btn ${view === id ? 'subtab-active-electrical' : ''}`}>
              <span>{label}</span>
            </button>
          ))}
        </div>
        {view === 'diagram' && (
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={exportSldOnly}
              disabled={drawing.blocks.length === 0}
              title="Download only this SLD as a DXF"
              className="flex items-center gap-1.5 px-3 py-2 border border-border bg-surface-2 text-ink hover:border-accent rounded-lg text-xs font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" />
              SLD only
            </button>
            <button
              type="button"
              onClick={exportAll}
              disabled={exporting || layouts.length === 0}
              title="Download the whole template as one DXF: every sheet (as in the PDF) side by side, with the SLD below"
              className="flex items-center gap-1.5 px-3 py-2 bg-accent border border-accent-bright text-white hover:bg-accent-bright rounded-lg text-xs font-bold transition-all shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting ? 'Exporting…' : 'Export DXF'}
            </button>
          </div>
        )}
      </div>

      {view === 'editor' ? (
        <SldBlockEditor cfg={cfg} defaultCfg={DEFAULT_SLD_SYMBOLS_CONFIG} onSave={saveCfg} nodes={nodes} evChargerName={projectInfo.evChargerName} />
      ) : (
        <>
          {/* Equipment blocks — the exact geometry written into the DXF */}
          <div className="shrink-0">
            <h3 className="text-[10px] font-bold uppercase tracking-wider text-ink-muted mb-2">Equipment Blocks</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {kinds.map(k => {
                const s = cfg.symbols[k];
                const defs = symbolAttributeDefs(s, cfg);
                const e = symbolExtents(s, cfg);
                const top = e.maxY + 0.1, bottom = e.minY - 0.1;
                const half = Math.max(-e.minX, e.maxX, 1.2) + 0.2;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setView('editor')}
                    className="border border-border rounded-lg bg-white text-black p-2 flex flex-col items-center hover:border-accent"
                    title={`Block ${s.blockName} — click to edit`}
                  >
                    <svg viewBox={`${-half} ${-top} ${half * 2} ${top - bottom}`} className="w-full h-24" stroke="#1d4ed8" strokeWidth={0.03} color="#111827">
                      <SymbolSvg symbol={s} />
                      {defs.map(a => (
                        <text key={a.tag} {...svgTextProps(a.x, a.y, a.h, a.align, a.rotation)} fill="#9ca3af" stroke="none">{a.tag}</text>
                      ))}
                    </svg>
                    <span className="text-[10px] font-bold text-neutral-700">{SLD_KIND_LABELS[k]}</span>
                    <span className="text-[9px] text-neutral-500">{s.blockName}{usedCount(k) ? ` · ${usedCount(k)} used` : ''}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Diagram */}
          <div className="shrink-0 border border-border rounded-xl bg-white text-black p-3 min-h-[320px] flex items-center justify-center">
            {drawing.blocks.length === 0 ? (
              <span className="text-xs text-neutral-500">No equipment yet — add it in Electrical Inputs › Equipment Details (E-03).</span>
            ) : (
              <svg
                viewBox={`${minX - pad} ${-(maxY + pad)} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`}
                className="w-full max-h-[70vh]"
                stroke="currentColor"
                strokeWidth={0.03}
              >
                {drawing.wires.map((pts, i) => (
                  <polyline key={i} points={pts.map(([x, y]) => `${x},${-y}`).join(' ')} fill="none" stroke="#0891b2" />
                ))}
                {drawing.blocks.map(b => (
                  <g key={b.node.id}>
                    <g stroke="#1d4ed8"><SymbolSvg symbol={b.symbol} ox={b.x} oy={b.y} /></g>
                    {b.attributes.filter(a => a.value).map(a => (
                      <text key={a.tag} {...svgTextProps(a.x, a.y, a.h, a.align, a.rotation)} fill="currentColor" stroke="none">{a.value}</text>
                    ))}
                  </g>
                ))}
                {drawing.tags.map((t, i) => (
                  <g key={i}>
                    <circle cx={t.x} cy={-t.y} r={tag.radius} fill="white" stroke="#0891b2" />
                    <text x={t.x} y={-(t.y - tag.textHeight / 2)} fontSize={svgFontSize(tag.textHeight)} textAnchor="middle" fill="currentColor" stroke="none">{t.text}</text>
                  </g>
                ))}
              </svg>
            )}
          </div>
        </>
      )}
    </div>
  );
}
