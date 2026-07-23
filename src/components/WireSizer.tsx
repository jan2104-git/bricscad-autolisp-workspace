import React, { useState, useEffect } from 'react';
import { LayoutConfig } from '../utils/lispGenerator';
import { CalculationInputs, SavedCalculation, CodeYear } from '../types/nec';
import { calculateConductorSizing, getDefaultGroundSize } from '../utils/necCalculator';
import { Zap, Plus, Trash2, Cpu, FileCode2, Copy, Check, Info } from 'lucide-react';

interface WireSizerProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
}

export default function WireSizer({
  layout,
  layouts,
  selectedLayoutIndex,
  updateLayouts,
  saveLispToDisk
}: WireSizerProps) {
  const calculations = layout.calculations || [];

  // Form states
  const [tagId, setTagId] = useState('');
  const [maxAcCurrent, setMaxAcCurrent] = useState<number | ''>('');
  const [ambientTemp, setAmbientTemp] = useState<number | ''>(30);
  const [numConductors, setNumConductors] = useState<number | ''>(3);
  const [material, setMaterial] = useState<'Copper' | 'Aluminum'>('Copper');
  const [parallelRuns, setParallelRuns] = useState<number | ''>(1);
  const [neutralOption, setNeutralOption] = useState<'NONE' | 'Same as conductor' | 'Custom'>('NONE');
  const [neutralSizeCustom, setNeutralSizeCustom] = useState('');
  const [groundSize, setGroundSize] = useState('');
  const [conduitSize, setConduitSize] = useState('1" EMT');
  const [fromRoute, setFromRoute] = useState('MSB-1');
  const [toRoute, setToRoute] = useState('EVSE-1');
  const [autoUpsize, setAutoUpsize] = useState(true);
  const [codeYear, setCodeYear] = useState<CodeYear>(2023);
  
  const [selectedCalcId, setSelectedCalcId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Compute live calculations
  const isFormIncomplete =
    tagId.trim() === '' ||
    maxAcCurrent === '' ||
    ambientTemp === '' ||
    numConductors === '' ||
    parallelRuns === '';

  const activeInputs: CalculationInputs = {
    tagId,
    maxAcCurrent: maxAcCurrent !== '' ? Number(maxAcCurrent) : 0,
    ambientTemp: ambientTemp !== '' ? Number(ambientTemp) : 30,
    numConductors: numConductors !== '' ? Number(numConductors) : 3,
    material,
    parallelRuns: parallelRuns !== '' ? Number(parallelRuns) : 1,
    parallelFeeders: parallelRuns !== '' ? Number(parallelRuns) : 1,
    neutralOption,
    neutralSizeCustom: neutralOption === 'Custom' ? neutralSizeCustom : undefined,
    groundSize: groundSize || undefined,
    conduitSize: conduitSize || undefined,
    autoUpsize,
    codeYear,
    isIncomplete: isFormIncomplete,
    from: fromRoute,
    to: toRoute
  };

  const activeOutputs = calculateConductorSizing(activeInputs);

  // Synchronize layout table data and wire calculation notes when calculations list changes
  const syncLayoutData = (newCalcs: SavedCalculation[]) => {
    // 1. Map first 6 calculations to Conduit Schedule table rows
    const grid: string[][] = Array(6).fill(null).map(() => Array(6).fill("-"));
    newCalcs.slice(0, 6).forEach((calc, idx) => {
      const { inputs, outputs } = calc;
      const runs = inputs.parallelFeeders || inputs.parallelRuns || 1;
      const conductorStr = `${runs}#${outputs.z} ${inputs.material === "Copper" ? "CU" : "AL"}`;
      const groundStr = inputs.groundSize ? `1#${inputs.groundSize} GND` : "NONE";

      grid[idx] = [
        inputs.tagId,
        inputs.conduitSize || "1\" EMT",
        inputs.from || "MSB-1",
        inputs.to || "EVSE-1",
        conductorStr,
        groundStr
      ];
    });

    // 2. Map calculations to wireCalculationText
    const notesText = newCalcs.map(c => c.outputs.rawOutputText).join("\n\n\\P\\P");

    const updated = [...layouts];
    updated[selectedLayoutIndex] = {
      ...layout,
      calculations: newCalcs,
      conduitTableData: grid,
      wireCalculationText: notesText
    };

    updateLayouts(updated, false);
    saveLispToDisk(updated);
  };

  const handleSaveCalculation = (e: React.FormEvent) => {
    e.preventDefault();
    if (isFormIncomplete) return;

    const newCalc: SavedCalculation = {
      id: selectedCalcId || `calc-${Date.now()}`,
      inputs: { ...activeInputs },
      outputs: { ...activeOutputs },
      createdAt: new Date().toISOString()
    };

    let updatedCalcs: SavedCalculation[] = [];
    if (selectedCalcId) {
      updatedCalcs = calculations.map(c => c.id === selectedCalcId ? newCalc : c);
      setSelectedCalcId(null);
    } else {
      updatedCalcs = [...calculations, newCalc];
    }

    // Reset inputs
    setTagId('');
    setMaxAcCurrent('');
    setParallelRuns(1);
    setNeutralOption('NONE');
    setNeutralSizeCustom('');
    setGroundSize('');

    syncLayoutData(updatedCalcs);
  };

  const handleDelete = (id: string) => {
    const updated = calculations.filter(c => c.id !== id);
    if (selectedCalcId === id) {
      setSelectedCalcId(null);
    }
    syncLayoutData(updated);
  };

  const handleSelect = (calc: SavedCalculation) => {
    setSelectedCalcId(calc.id);
    setTagId(calc.inputs.tagId);
    setMaxAcCurrent(calc.inputs.maxAcCurrent);
    setAmbientTemp(calc.inputs.ambientTemp);
    setNumConductors(calc.inputs.numConductors);
    setMaterial(calc.inputs.material);
    setParallelRuns(calc.inputs.parallelRuns);
    setNeutralOption(calc.inputs.neutralOption);
    setNeutralSizeCustom(calc.inputs.neutralSizeCustom || '');
    setGroundSize(calc.inputs.groundSize || '');
    setConduitSize(calc.inputs.conduitSize || '1" EMT');
    setFromRoute(calc.inputs.from || 'MSB-1');
    setToRoute(calc.inputs.to || 'EVSE-1');
    setAutoUpsize(calc.inputs.autoUpsize !== undefined ? calc.inputs.autoUpsize : true);
    setCodeYear(calc.inputs.codeYear || 2023);
  };

  const handleCopyReport = () => {
    navigator.clipboard.writeText(activeOutputs.rawOutputText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-0 flex-1">
      {/* Parameters Form & Sizing runs (Left 7 Columns) */}
      <div className="lg:col-span-7 flex flex-col gap-5 overflow-y-auto pr-1 scrollbar-thin scrollbar-thumb-slate-850">
        
        {/* Form panel */}
        <form onSubmit={handleSaveCalculation} className="bg-slate-900/60 border border-slate-800/80 p-5 rounded-xl flex flex-col gap-4 shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-800/50 pb-2">
            <h3 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" />
              {selectedCalcId ? 'Edit Wire Sizing Parameters' : 'New Conductor Sizing Run'}
            </h3>
            {selectedCalcId && (
              <button
                type="button"
                onClick={() => {
                  setSelectedCalcId(null);
                  setTagId('');
                  setMaxAcCurrent('');
                }}
                className="text-[10px] font-mono text-amber-500 hover:underline"
              >
                Clear Edit
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Conduit Tag</label>
              <input
                type="text"
                required
                value={tagId}
                onChange={e => setTagId(e.target.value)}
                placeholder="e.g. C-01"
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Max AC Current (A)</label>
              <input
                type="number"
                required
                value={maxAcCurrent}
                onChange={e => setMaxAcCurrent(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder="e.g. 80"
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Ambient Temp (°C)</label>
              <input
                type="number"
                required
                value={ambientTemp}
                onChange={e => setAmbientTemp(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder="30"
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Current Conductors</label>
              <input
                type="number"
                required
                value={numConductors}
                onChange={e => setNumConductors(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder="3"
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Conductor Material</label>
              <select
                value={material}
                onChange={e => setMaterial(e.target.value as any)}
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono"
              >
                <option value="Copper">Copper</option>
                <option value="Aluminum">Aluminum</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Parallel Feeders (P)</label>
              <input
                type="number"
                required
                value={parallelRuns}
                onChange={e => setParallelRuns(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder="1"
                min={1}
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Conduit Size / Type</label>
              <input
                type="text"
                value={conduitSize}
                onChange={e => setConduitSize(e.target.value)}
                placeholder='1" EMT'
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">From Origin</label>
              <input
                type="text"
                value={fromRoute}
                onChange={e => setFromRoute(e.target.value)}
                placeholder="MSB-1"
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">To Destination</label>
              <input
                type="text"
                value={toRoute}
                onChange={e => setToRoute(e.target.value)}
                placeholder="EVSE-1"
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Ground size (Custom)</label>
              <input
                type="text"
                value={groundSize}
                onChange={e => setGroundSize(e.target.value)}
                placeholder="Auto-calculated"
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono placeholder:italic placeholder:text-slate-600"
              />
            </div>
            <div className="flex items-center gap-2 pt-5">
              <input
                type="checkbox"
                id="autoUpsize"
                checked={autoUpsize}
                onChange={e => setAutoUpsize(e.target.checked)}
                className="rounded bg-slate-950 border-slate-800 text-sky-500 focus:ring-0 cursor-pointer"
              />
              <label htmlFor="autoUpsize" className="text-[10px] uppercase font-mono font-semibold text-slate-400 cursor-pointer select-none">Auto-upsize wire</label>
            </div>
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">NEC Code Edition</label>
              <select
                value={codeYear}
                onChange={e => setCodeYear(Number(e.target.value) as any)}
                className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-sky-500 text-xs font-mono"
              >
                <option value={2023}>2023 Edition</option>
                <option value={2020}>2020 Edition</option>
                <option value={2017}>2017 Edition</option>
                <option value={2014}>2014 Edition</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={isFormIncomplete}
            className="w-full py-2 bg-sky-600 hover:bg-sky-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded font-mono font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all mt-1"
          >
            <Plus className="w-4 h-4" />
            {selectedCalcId ? 'Update Calculation' : 'Add Sizing Run'}
          </button>
        </form>

        {/* Calculations log list */}
        <div className="flex flex-col gap-3">
          <h4 className="text-[10px] uppercase font-mono font-bold text-slate-500 tracking-wider">Saved Sizing Circuits ({calculations.length})</h4>
          
          {calculations.length === 0 ? (
            <div className="border border-dashed border-slate-800 rounded-lg p-5 text-center text-slate-500 text-xs font-mono italic">
              No saved calculations. Complete the form above to add sizing runs.
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {calculations.map((calc, idx) => {
                const isSelected = selectedCalcId === calc.id;
                return (
                  <div
                    key={calc.id}
                    onClick={() => handleSelect(calc)}
                    className={`p-3 rounded-lg border flex items-center justify-between cursor-pointer transition-all hover:bg-slate-900/40 select-none ${
                      isSelected
                        ? 'bg-sky-950/20 border-sky-500/45'
                        : 'bg-slate-900/35 border-slate-800/80'
                    }`}
                  >
                    <div className="flex items-center gap-4">
                      <div className="h-7 w-7 rounded-full bg-slate-950 border border-slate-800 flex items-center justify-center font-mono text-xs font-bold text-sky-400">
                        {idx + 1}
                      </div>
                      <div className="flex flex-col">
                        <span className="font-mono text-xs font-bold text-slate-200">{calc.inputs.tagId}</span>
                        <span className="text-[10px] font-sans text-slate-500">{calc.inputs.maxAcCurrent}A @ {calc.inputs.ambientTemp}°C &bull; {calc.inputs.numConductors} Conds</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="flex flex-col text-right">
                        <span className="font-mono text-xs font-semibold text-emerald-400">{calc.outputs.z}</span>
                        <span className="text-[9px] font-mono text-slate-500 uppercase tracking-wider">{calc.inputs.material} &bull; P={calc.inputs.parallelRuns}</span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(calc.id);
                        }}
                        className="text-slate-600 hover:text-rose-400 transition-all p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Sizing Report & Diagnostic Output (Right 5 Columns) */}
      <div className="lg:col-span-5 flex flex-col gap-4 min-h-0">
        <div className="bg-slate-950 border border-slate-850/80 rounded-xl p-4 flex-1 flex flex-col overflow-hidden shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-850 pb-2.5 shrink-0">
            <span className="text-[10px] uppercase font-mono font-bold text-sky-400 tracking-wider flex items-center gap-1">
              <FileCode2 className="w-3.5 h-3.5" /> Live Diagnostic Report
            </span>
            <button
              type="button"
              onClick={handleCopyReport}
              className="flex items-center gap-1 px-2 py-1 bg-slate-900 border border-slate-800 rounded hover:bg-slate-850 text-slate-400 hover:text-slate-200 text-[10px] font-mono transition-all"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto mt-3 font-mono text-[10px] text-slate-300 bg-slate-950/50 p-3 rounded-lg border border-slate-900/60 leading-relaxed max-h-[360px] lg:max-h-none">
            {isFormIncomplete ? (
              <div className="flex flex-col items-center justify-center h-full text-slate-500 italic select-none py-12">
                <Info className="w-5 h-5 opacity-30 mb-1" />
                Fill tag and current to show diagnostic report.
              </div>
            ) : (
              <pre className="whitespace-pre-wrap">{activeOutputs.rawOutputText}</pre>
            )}
          </div>
        </div>

        {/* CAD Sizing info notice */}
        <div className="bg-slate-900/30 border border-slate-850/50 rounded-xl p-4 shrink-0 flex gap-3 items-start leading-relaxed">
          <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-mono font-bold text-slate-350 uppercase tracking-wider">CAD Automation Notes</span>
            <p className="text-[10px] text-slate-500">
              The Conduit Schedule in BricsCAD holds up to <strong className="text-sky-400">6 circuits</strong>. Adding runs here automatically populates rows, conduits sizes, ground wire types, and updates the calculations reports list in CAD workspace LISP.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
