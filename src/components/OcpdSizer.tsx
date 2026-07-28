import React, { useState } from 'react';
import { LayoutConfig, ProjectInfo } from '../utils/lispGenerator';
import { OcpdCalculationInputs, OcpdInputMode, OcpdEquipmentType, SavedOcpdCalculation } from '../types/nec';
import { calculateOcpd } from '../utils/ocpdCalculator';
import { ShieldCheck, Copy, Check, Info, FileText, Zap, Cpu, Eye, EyeOff } from 'lucide-react';

interface OcpdSizerProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
  projectInfo: ProjectInfo;
  updateProjectInfo: (info: ProjectInfo) => void;
  compact?: boolean;
  hidePreview?: boolean; // Input Tab mode — inputs only; right-click the panel header to reveal the calculation preview
}

interface OcpdPanelProps {
  equipmentType: OcpdEquipmentType;
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
  projectInfo: ProjectInfo;
  updateProjectInfo: (info: ProjectInfo) => void;
  compact?: boolean;
  hidePreview?: boolean;
}

// Inputs are sourced from ProjectInfo (edited on the Input Tab's Electrical Inputs list) rather
// than local component state, so the Input Tab is the single source of truth and this panel
// just reads/writes the same fields.
function OcpdPanel({ equipmentType, layout, layouts, selectedLayoutIndex, updateLayouts, saveLispToDisk, projectInfo, updateProjectInfo, compact, hidePreview }: OcpdPanelProps) {
  const isPanel = equipmentType === 'EV Distribution Panel';
  const savedCalc = (layout.ocpdCalculations || []).find(c => c.inputs.equipmentType === equipmentType);
  const [copiedPlain, setCopiedPlain] = useState(false);
  const [previewRevealed, setPreviewRevealed] = useState(false);
  const [previewMenu, setPreviewMenu] = useState<{ x: number; y: number } | null>(null);
  const showPreview = !hidePreview || previewRevealed;

  const inputMode: OcpdInputMode = (isPanel ? projectInfo.ocpdDistPanelInputMode : projectInfo.ocpdChargerInputMode) || 'Current';
  const maxChargerPowerVa: number | '' = (isPanel ? projectInfo.ocpdDistPanelPowerVa : projectInfo.ocpdChargerPowerVa) ?? '';
  const chargerCurrentAmps: number | '' = (isPanel ? projectInfo.ocpdDistPanelCurrentA : projectInfo.ocpdChargerCurrentA) ?? '';
  const numChargers: number | '' = (isPanel ? projectInfo.ocpdDistPanelNumChargers : undefined) ?? '';
  const voltage: number = (isPanel ? projectInfo.ocpdDistPanelVoltage : projectInfo.ocpdChargerVoltage) || 480;

  const setInputMode = (mode: OcpdInputMode) => {
    updateProjectInfo(isPanel ? { ...projectInfo, ocpdDistPanelInputMode: mode } : { ...projectInfo, ocpdChargerInputMode: mode });
  };
  const setMaxChargerPowerVa = (v: number | '') => {
    updateProjectInfo(isPanel ? { ...projectInfo, ocpdDistPanelPowerVa: v === '' ? undefined : v } : { ...projectInfo, ocpdChargerPowerVa: v === '' ? undefined : v });
  };
  const setChargerCurrentAmps = (v: number | '') => {
    updateProjectInfo(isPanel ? { ...projectInfo, ocpdDistPanelCurrentA: v === '' ? undefined : v } : { ...projectInfo, ocpdChargerCurrentA: v === '' ? undefined : v });
  };
  const setNumChargers = (v: number | '') => {
    updateProjectInfo({ ...projectInfo, ocpdDistPanelNumChargers: v === '' ? undefined : v });
  };
  const setVoltage = (v: number) => {
    updateProjectInfo(isPanel ? { ...projectInfo, ocpdDistPanelVoltage: v } : { ...projectInfo, ocpdChargerVoltage: v });
  };

  const isThreePhase = true;
  const continuousFactor = 1.25;

  const isFormIncomplete = inputMode === 'Power'
    ? (maxChargerPowerVa === '' || (isPanel && numChargers === ''))
    : (chargerCurrentAmps === '' || (isPanel && numChargers === ''));

  const activeInputs: OcpdCalculationInputs = {
    tagId: isPanel ? 'EV DISTRIBUTION PANEL' : 'EV CHARGER',
    equipmentType,
    inputMode,
    maxChargerPowerVa: maxChargerPowerVa !== '' ? Number(maxChargerPowerVa) : 0,
    chargerCurrentAmps: chargerCurrentAmps !== '' ? Number(chargerCurrentAmps) : 0,
    numChargers: numChargers !== '' ? Number(numChargers) : 1,
    voltage,
    isThreePhase,
    continuousFactor
  };

  const activeOutputs = calculateOcpd(activeInputs);

  const handleCopyPlain = () => {
    navigator.clipboard.writeText(activeOutputs.plainSummaryText);
    setCopiedPlain(true);
    setTimeout(() => setCopiedPlain(false), 2000);
  };

  const handleApply = () => {
    if (isFormIncomplete) return;

    const newCalc: SavedOcpdCalculation = {
      id: savedCalc?.id || `ocpd-${equipmentType}`,
      inputs: { ...activeInputs },
      outputs: { ...activeOutputs },
      createdAt: new Date().toISOString()
    };

    const existing = layout.ocpdCalculations || [];
    const updatedCalcs = existing.some(c => c.inputs.equipmentType === equipmentType)
      ? existing.map(c => c.inputs.equipmentType === equipmentType ? newCalc : c)
      : [...existing, newCalc];

    const combinedText = updatedCalcs.map(c => c.outputs.formattedMText).join('\n\n');
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = {
      ...layout,
      ocpdCalculations: updatedCalcs,
      ocpdCalculationText: combinedText
    };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  return (
    <div className={`bg-slate-900/60 border border-slate-800/80 rounded-xl flex flex-col ${compact ? "p-2.5 gap-2.5" : "p-4 gap-4"}`}>
      <div
        onContextMenu={(e) => {
          if (!hidePreview) return;
          e.preventDefault();
          setPreviewMenu({ x: e.clientX, y: e.clientY });
        }}
        title={hidePreview ? "Right-click to show/hide preview" : undefined}
        className={`flex items-center justify-between border-b border-slate-800/50 ${compact ? "pb-1.5" : "pb-2"} ${hidePreview ? "cursor-context-menu" : ""}`}
      >
        <h4 className={`font-mono font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5 ${compact ? "text-[11px]" : "text-xs"}`}>
          <ShieldCheck className="w-3.5 h-3.5" />
          {equipmentType}
        </h4>
        <span className="text-[9px] font-mono text-slate-500">{isPanel ? 'PER 625.40' : 'PER 690.52'}</span>
      </div>

      {/* Mode select buttons */}
      <div className="grid grid-cols-2 gap-2 bg-slate-950 p-1 rounded-xl border border-slate-800">
        <button
          type="button"
          onClick={() => setInputMode('Power')}
          className={`font-mono font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 ${compact ? "py-1.5 px-2 text-[11px]" : "py-2 px-3 text-xs"} ${
            inputMode === 'Power' ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          Power (VA)
        </button>
        <button
          type="button"
          onClick={() => setInputMode('Current')}
          className={`font-mono font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 ${compact ? "py-1.5 px-2 text-[11px]" : "py-2 px-3 text-xs"} ${
            inputMode === 'Current' ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" />
          Current (A)
        </button>
      </div>

      <div className={`grid gap-3 ${isPanel ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {inputMode === 'Power' ? (
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">MAX CHARGER POWER (VA)</label>
            <input
              type="number"
              value={maxChargerPowerVa}
              onChange={e => setMaxChargerPowerVa(e.target.value === '' ? '' : Number(e.target.value))}
              placeholder="e.g. 19200"
              className={`w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-lg text-slate-100 text-xs font-mono ${compact ? "px-2.5 py-1.5" : "px-3 py-2"}`}
            />
          </div>
        ) : (
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">CHARGER RATED CURRENT (A)</label>
            <input
              type="number"
              value={chargerCurrentAmps}
              onChange={e => setChargerCurrentAmps(e.target.value === '' ? '' : Number(e.target.value))}
              placeholder="e.g. 40"
              className={`w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-lg text-slate-100 text-xs font-mono ${compact ? "px-2.5 py-1.5" : "px-3 py-2"}`}
            />
          </div>
        )}
        {isPanel && (
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">NO. OF CHARGERS</label>
            <input
              type="number"
              value={numChargers}
              onChange={e => setNumChargers(e.target.value === '' ? '' : Number(e.target.value))}
              placeholder="e.g. 2"
              className={`w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-lg text-slate-100 text-xs font-mono ${compact ? "px-2.5 py-1.5" : "px-3 py-2"}`}
            />
          </div>
        )}
      </div>

      {inputMode === 'Power' && (
        <div>
          <label className="block text-[11px] font-mono text-slate-400 mb-1">VOLTAGE</label>
          <select
            value={voltage}
            onChange={e => setVoltage(Number(e.target.value))}
            className={`w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-lg text-slate-100 text-xs font-mono ${compact ? "px-2.5 py-1.5" : "px-3 py-2"}`}
          >
            <option value={480}>480V</option>
            <option value={208}>208V</option>
            <option value={240}>240V</option>
            <option value={120}>120V</option>
            <option value={600}>600V</option>
          </select>
        </div>
      )}

      {!compact && showPreview && (
        <div className="bg-slate-950 border border-slate-800 p-3 rounded-lg font-mono text-[11px] text-slate-100 leading-relaxed select-all">
          <pre className="whitespace-pre-wrap">{activeOutputs.plainSummaryText}</pre>
        </div>
      )}

      {showPreview ? (
        <div className={`flex items-center justify-between text-xs font-mono bg-slate-950 rounded-lg border border-slate-800 ${compact ? "px-2.5 py-1.5" : "px-3 py-2"}`}>
          <span className="text-slate-400">Required: <strong className="text-sky-300">{activeOutputs.totalMinRequiredAmps.toFixed(2)} A</strong></span>
          <span className="text-slate-400">Breaker: <strong className="text-emerald-400">{activeOutputs.selectedAmpacity} A</strong></span>
        </div>
      ) : (
        <div
          onContextMenu={(e) => { e.preventDefault(); setPreviewMenu({ x: e.clientX, y: e.clientY }); }}
          title="Right-click to show preview"
          className="flex items-center justify-center gap-1.5 text-[10px] font-mono text-slate-500 bg-slate-950/60 border border-dashed border-slate-800 rounded-lg px-3 py-2 cursor-context-menu"
        >
          <Eye className="w-3 h-3" />
          Right-click to preview
        </div>
      )}

      {previewMenu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setPreviewMenu(null)} />
          <div
            className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl py-1 font-mono text-xs"
            style={{ top: previewMenu.y, left: previewMenu.x }}
          >
            <button
              type="button"
              onClick={() => { setPreviewRevealed(v => !v); setPreviewMenu(null); }}
              className="w-full text-left px-3 py-1.5 text-slate-200 hover:bg-slate-800 flex items-center gap-2 whitespace-nowrap"
            >
              {previewRevealed ? <EyeOff className="w-3.5 h-3.5 text-slate-400" /> : <Eye className="w-3.5 h-3.5 text-emerald-400" />}
              {previewRevealed ? "Hide Preview" : "Show Preview"}
            </button>
          </div>
        </>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleApply}
          disabled={isFormIncomplete}
          className={`flex-1 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded-lg font-mono font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all shadow-md shadow-emerald-600/20 ${compact ? "py-1.5 text-[11px]" : "py-2 text-xs"}`}
        >
          <FileText className="w-4 h-4" />
          Apply to CAD Sheet
        </button>
        <button
          type="button"
          onClick={handleCopyPlain}
          className={`bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono text-xs rounded-lg transition-all flex items-center gap-1 border border-slate-700 ${compact ? "px-2 py-1.5" : "px-2.5 py-2"}`}
        >
          {copiedPlain ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
}

export default function OcpdSizer({ layout, layouts, selectedLayoutIndex, updateLayouts, saveLispToDisk, projectInfo, updateProjectInfo, compact, hidePreview }: OcpdSizerProps) {
  return (
    <div className={`bg-slate-950/90 border border-slate-800 rounded-2xl shadow-2xl flex flex-col ${compact ? "p-3 gap-3" : "p-5 gap-6"}`}>
      <div className={`flex items-center border-b border-slate-800 ${compact ? "gap-2 pb-2" : "gap-3 pb-4"}`}>
        <div className={`bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-400 ${compact ? "p-1.5" : "p-2.5"}`}>
          <Info className={compact ? "w-4 h-4" : "w-5 h-5"} />
        </div>
        <div>
          <h3 className={`font-bold text-slate-100 ${compact ? "text-sm" : "text-base"}`}>OCPD Load Calculations</h3>
          {!compact && (
            <p className="text-xs text-slate-400 font-mono">
              Both always apply to this sheet — the Distribution Panel feeder and one charger's own branch circuit.
              Inputs are also editable from Input Tab &gt; Electrical Inputs.
            </p>
          )}
        </div>
      </div>

      <div className={`grid grid-cols-1 lg:grid-cols-2 ${compact ? "gap-3" : "gap-6"}`}>
        <OcpdPanel
          equipmentType="EV Distribution Panel"
          layout={layout}
          layouts={layouts}
          selectedLayoutIndex={selectedLayoutIndex}
          updateLayouts={updateLayouts}
          saveLispToDisk={saveLispToDisk}
          projectInfo={projectInfo}
          updateProjectInfo={updateProjectInfo}
          compact={compact}
          hidePreview={hidePreview}
        />
        <OcpdPanel
          equipmentType="EV Charger"
          layout={layout}
          layouts={layouts}
          selectedLayoutIndex={selectedLayoutIndex}
          updateLayouts={updateLayouts}
          saveLispToDisk={saveLispToDisk}
          projectInfo={projectInfo}
          updateProjectInfo={updateProjectInfo}
          compact={compact}
          hidePreview={hidePreview}
        />
      </div>
    </div>
  );
}
