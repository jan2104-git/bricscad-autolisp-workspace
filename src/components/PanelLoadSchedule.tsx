import React from 'react';
import { LayoutConfig } from '../utils/lispGenerator';
import { SavedPanel, PanelCircuit, PanelHeaderInfo, PanelPhaseConfig, PanelPhase, CircuitFeedType } from '../types/nec';
import { computePanelTotals } from '../utils/necCalculator';
import { Plus, Trash2, ShieldCheck } from 'lucide-react';

interface PanelLoadScheduleProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
}

const PHASE_CONFIGS: PanelPhaseConfig[] = ['1PH 2W', '1PH 3W', '3PH 3W', '3PH 4W'];
const PHASES: PanelPhase[] = ['A', 'B', 'C'];

const inputCls = "bg-slate-950 border border-slate-800/80 px-2 py-1 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono";
const cellInputCls = "w-full bg-slate-950 border border-slate-800/80 px-1.5 py-1 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono";

function formatVA(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

export default function PanelLoadSchedule({
  layout,
  layouts,
  selectedLayoutIndex,
  updateLayouts,
  saveLispToDisk
}: PanelLoadScheduleProps) {
  const panel = layout.loadSchedulePanel;

  // Every panel across every sheet, for the Downstream Panel picker (excluding this panel itself)
  const allPanels: SavedPanel[] = layouts
    .filter(l => l.loadSchedulePanel)
    .map(l => l.loadSchedulePanel!);
  const otherPanels = layouts
    .filter(l => l.loadSchedulePanel && l.loadSchedulePanel.id !== panel?.id)
    .map(l => ({ sheetName: l.name, panel: l.loadSchedulePanel! }));

  const persist = (updatedPanel: SavedPanel) => {
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, loadSchedulePanel: updatedPanel };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  const patchHeader = (patch: Partial<PanelHeaderInfo>) => {
    if (!panel) return;
    persist({ ...panel, header: { ...panel.header, ...patch } });
  };

  const patchCircuit = (id: string, patch: Partial<PanelCircuit>) => {
    if (!panel) return;
    persist({ ...panel, circuits: panel.circuits.map(c => c.id === id ? { ...c, ...patch } : c) });
  };

  const handleCreatePanel = () => {
    const newPanel: SavedPanel = {
      id: `panel-${Date.now()}`,
      header: {
        panelName: `${layout.name} PANEL`,
        isNew: true,
        ratingAmps: 400,
        voltageLL: 208,
        voltageLN: 120,
        phaseConfig: '3PH 4W',
        enclosureType: 'NEMA 3R',
        continuousFactor: 1.25
      },
      circuits: [],
      createdAt: new Date().toISOString()
    };
    persist(newPanel);
  };

  const handleAddCircuit = () => {
    if (!panel) return;
    const nextCircuitNum = panel.circuits.length > 0
      ? Math.max(...panel.circuits.flatMap(c => c.circuitNumbers.split(',').map(n => parseInt(n.trim(), 10)).filter(n => !isNaN(n)))) + 1
      : 1;
    const phaseIdx = panel.circuits.length % 3;
    const newCircuit: PanelCircuit = {
      id: `ckt-${Date.now()}`,
      circuitNumbers: String(nextCircuitNum),
      name: '',
      feedType: 'Direct Load',
      poles: 1,
      phase: PHASES[phaseIdx],
      connectedVA: undefined
    };
    persist({ ...panel, circuits: [...panel.circuits, newCircuit] });
  };

  const handleDeleteCircuit = (id: string) => {
    if (!panel) return;
    persist({ ...panel, circuits: panel.circuits.filter(c => c.id !== id) });
  };

  if (!panel) {
    return (
      <div className="flex flex-col items-center justify-center text-slate-500 py-12 text-center bg-slate-950/20 border border-slate-850 rounded-lg gap-3">
        <ShieldCheck className="w-8 h-8 opacity-20 text-sky-400" />
        <p className="italic text-xs font-mono text-slate-400">No panel schedule created on sheet {layout.name} yet.</p>
        <button
          type="button"
          onClick={handleCreatePanel}
          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-mono font-bold text-xs uppercase tracking-wider flex items-center gap-2 transition-all"
        >
          <Plus className="w-4 h-4" />
          Create Panel Schedule
        </button>
      </div>
    );
  }

  const totals = computePanelTotals(panel, allPanels);

  return (
    <div className="flex flex-col gap-3">
      <h4 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider">Load Schedule ({layout.name})</h4>

      {/* Panel header */}
      <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-3 grid grid-cols-3 md:grid-cols-6 gap-2.5">
        <div className="col-span-2">
          <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Panel Name</label>
          <div className="flex items-center gap-1.5">
            <label className="flex items-center gap-1 text-[9px] font-mono text-amber-400 shrink-0">
              <input type="checkbox" checked={!!panel.header.isNew} onChange={e => patchHeader({ isNew: e.target.checked })} className="rounded bg-slate-950 border-slate-800" />
              (N)
            </label>
            <input type="text" value={panel.header.panelName} onChange={e => patchHeader({ panelName: e.target.value })} className={inputCls + " w-full"} />
          </div>
        </div>
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Rating (A)</label>
          <input type="number" value={panel.header.ratingAmps ?? ''} onChange={e => patchHeader({ ratingAmps: e.target.value === '' ? undefined : Number(e.target.value) })} className={inputCls + " w-full"} />
        </div>
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Voltage LL / LN</label>
          <div className="flex items-center gap-1">
            <input type="number" value={panel.header.voltageLL ?? ''} onChange={e => patchHeader({ voltageLL: e.target.value === '' ? undefined : Number(e.target.value) })} className={inputCls + " w-full"} />
            <span className="text-slate-600">/</span>
            <input type="number" value={panel.header.voltageLN ?? ''} onChange={e => patchHeader({ voltageLN: e.target.value === '' ? undefined : Number(e.target.value) })} className={inputCls + " w-full"} />
          </div>
        </div>
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Phase / Wire</label>
          <select value={panel.header.phaseConfig || '3PH 4W'} onChange={e => patchHeader({ phaseConfig: e.target.value as PanelPhaseConfig })} className={inputCls + " w-full font-bold"}>
            {PHASE_CONFIGS.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Enclosure</label>
          <input type="text" value={panel.header.enclosureType || ''} onChange={e => patchHeader({ enclosureType: e.target.value })} placeholder="NEMA 3R" className={inputCls + " w-full"} />
        </div>
      </div>

      {/* Circuits table */}
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase font-mono font-bold text-slate-400 tracking-wider">Circuits ({panel.circuits.length})</span>
        <button
          type="button"
          onClick={handleAddCircuit}
          className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded font-mono font-bold text-[10px] uppercase tracking-wider flex items-center gap-1 transition-all"
        >
          <Plus className="w-3 h-3" />
          Add Circuit
        </button>
      </div>

      {panel.circuits.length === 0 ? (
        <div className="border border-dashed border-slate-800 rounded-xl p-4 text-center text-slate-500 text-xs font-mono italic bg-slate-950/30">
          No circuits yet. Click "Add Circuit" to start listing loads (individual chargers) or downstream panels.
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono border-collapse">
            <thead>
              <tr className="bg-slate-900 text-slate-400 uppercase text-[9px]">
                <th className="px-2 py-2 border border-slate-800 text-left">Ckt #</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Name</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Feed Type</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Load Source</th>
                <th className="px-2 py-2 border border-slate-800 text-left">OCPD</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Poles</th>
                <th className="px-2 py-2 border border-slate-800 text-left">Phase</th>
                <th className="px-2 py-2 border border-slate-800 text-right">VA</th>
                <th className="px-2 py-2 border border-slate-800 w-8"></th>
              </tr>
            </thead>
            <tbody>
              {panel.circuits.map(c => {
                const downstreamPanel = c.feedType === 'Downstream Panel'
                  ? otherPanels.find(p => p.panel.id === c.downstreamPanelId)?.panel
                  : undefined;
                const va = c.isSpace ? 0 : (downstreamPanel
                  ? computePanelTotals(downstreamPanel, allPanels).totalDemandVA
                  : (c.feedType === 'Downstream Panel' ? 0 : (c.connectedVA || 0)));
                return (
                  <tr key={c.id} className="bg-slate-950/40 hover:bg-slate-900/40 transition-all">
                    <td className="px-2 py-1 border border-slate-800 w-16">
                      <input type="text" value={c.circuitNumbers} onChange={e => patchCircuit(c.id, { circuitNumbers: e.target.value })} className={cellInputCls} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 min-w-[140px]">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={c.isSpace ? 'SPACE' : c.name}
                          disabled={c.isSpace}
                          onChange={e => patchCircuit(c.id, { name: e.target.value })}
                          placeholder="EV-CHARGER 05"
                          className={cellInputCls + (c.isSpace ? " opacity-50" : "")}
                        />
                        <label className="flex items-center gap-0.5 text-[8px] text-slate-500 shrink-0" title="No load — spare space">
                          <input type="checkbox" checked={!!c.isSpace} onChange={e => patchCircuit(c.id, { isSpace: e.target.checked })} className="rounded bg-slate-950 border-slate-800" />
                          SP
                        </label>
                      </div>
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-28">
                      <select
                        value={c.feedType}
                        disabled={c.isSpace}
                        onChange={e => patchCircuit(c.id, { feedType: e.target.value as CircuitFeedType })}
                        className={cellInputCls + " font-bold"}
                      >
                        <option value="Direct Load">Direct Load</option>
                        <option value="Downstream Panel">Downstream Panel</option>
                      </select>
                    </td>
                    <td className="px-2 py-1 border border-slate-800 min-w-[130px]">
                      {c.isSpace ? (
                        <span className="text-slate-600">—</span>
                      ) : c.feedType === 'Downstream Panel' ? (
                        <select
                          value={c.downstreamPanelId || ''}
                          onChange={e => patchCircuit(c.id, { downstreamPanelId: e.target.value })}
                          className={cellInputCls}
                        >
                          <option value="">Select panel…</option>
                          {otherPanels.map(({ sheetName, panel: p }) => (
                            <option key={p.id} value={p.id}>{p.header.panelName} ({sheetName})</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="number"
                          value={c.connectedVA ?? ''}
                          onChange={e => patchCircuit(c.id, { connectedVA: e.target.value === '' ? undefined : Number(e.target.value) })}
                          placeholder="VA"
                          className={cellInputCls}
                        />
                      )}
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-16">
                      <input type="number" value={c.ocpdRatingAmps ?? ''} disabled={c.isSpace} onChange={e => patchCircuit(c.id, { ocpdRatingAmps: e.target.value === '' ? undefined : Number(e.target.value) })} className={cellInputCls + (c.isSpace ? " opacity-50" : "")} />
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-16">
                      <select value={c.poles ?? 1} disabled={c.isSpace} onChange={e => patchCircuit(c.id, { poles: Number(e.target.value) as 1 | 2 | 3 })} className={cellInputCls + " font-bold" + (c.isSpace ? " opacity-50" : "")}>
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                        <option value={3}>3</option>
                      </select>
                    </td>
                    <td className="px-2 py-1 border border-slate-800 w-14">
                      <select value={c.phase} onChange={e => patchCircuit(c.id, { phase: e.target.value as PanelPhase })} className={cellInputCls + " font-bold"}>
                        {PHASES.map(p => <option key={p} value={p}>{p}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1 border border-slate-800 text-right text-emerald-400 font-bold whitespace-nowrap">
                      {c.isSpace ? '—' : formatVA(va)}
                    </td>
                    <td className="px-2 py-1 border border-slate-800 text-center">
                      <button type="button" title="Delete Circuit" onClick={() => handleDeleteCircuit(c.id)} className="text-slate-600 hover:text-rose-400 transition-all">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Totals footer */}
      <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-3 overflow-x-auto">
        <table className="w-full text-xs font-mono border-collapse">
          <thead>
            <tr className="text-slate-400 uppercase text-[9px]">
              <th className="px-2 py-1 text-left"></th>
              <th className="px-2 py-1 text-right">Phase A</th>
              <th className="px-2 py-1 text-right">Phase B</th>
              <th className="px-2 py-1 text-right">Phase C</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="px-2 py-1 text-slate-400 uppercase text-[9px] font-bold">Connected Load (VA)</td>
              <td className="px-2 py-1 text-right text-slate-200">{formatVA(totals.phaseA.connectedVA)}</td>
              <td className="px-2 py-1 text-right text-slate-200">{formatVA(totals.phaseB.connectedVA)}</td>
              <td className="px-2 py-1 text-right text-slate-200">{formatVA(totals.phaseC.connectedVA)}</td>
            </tr>
            <tr>
              <td className="px-2 py-1 text-slate-400 uppercase text-[9px] font-bold">Demand Load (VA)</td>
              <td className="px-2 py-1 text-right text-slate-200">{formatVA(totals.phaseA.demandVA)}</td>
              <td className="px-2 py-1 text-right text-slate-200">{formatVA(totals.phaseB.demandVA)}</td>
              <td className="px-2 py-1 text-right text-slate-200">{formatVA(totals.phaseC.demandVA)}</td>
            </tr>
            <tr>
              <td className="px-2 py-1 text-slate-400 uppercase text-[9px] font-bold">Line Current (A)</td>
              <td className="px-2 py-1 text-right text-emerald-400 font-bold">{totals.phaseA.lineCurrentA.toFixed(2)}</td>
              <td className="px-2 py-1 text-right text-emerald-400 font-bold">{totals.phaseB.lineCurrentA.toFixed(2)}</td>
              <td className="px-2 py-1 text-right text-emerald-400 font-bold">{totals.phaseC.lineCurrentA.toFixed(2)}</td>
            </tr>
          </tbody>
        </table>
        <div className="flex items-center gap-6 mt-2 pt-2 border-t border-slate-800 text-xs font-mono">
          <span className="text-slate-400">Total Demand: <strong className="text-slate-200">{formatVA(totals.totalDemandVA)} VA</strong></span>
          <span className="text-slate-400">Total Demand: <strong className="text-slate-200">{totals.totalDemandA.toFixed(2)} A</strong></span>
          <span className="text-slate-400">Max Line Current: <strong className="text-emerald-400">{totals.maxLineCurrentA.toFixed(2)} A</strong></span>
        </div>
      </div>
    </div>
  );
}
