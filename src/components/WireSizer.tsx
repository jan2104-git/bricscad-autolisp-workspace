import React, { useState, useEffect } from 'react';
import { LayoutConfig } from '../utils/lispGenerator';
import { CalculationInputs, SavedCalculation, EquipmentType, CodeYear } from '../types/nec';
import { calculateConductorSizing, buildConduitTableGrid, sortByTagId, getNextTagId } from '../utils/necCalculator';
import { Zap, Plus, Trash2, FileText, Copy, Check, Info, ShieldCheck, Pencil } from 'lucide-react';

const EQUIPMENT_TYPES: EquipmentType[] = ['Panel', 'EVSE Charger', 'Custom'];

interface WireSizerProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
  codeStandard: string;   // "NEC" | "CEC" — set centrally in Template Details
  necYear: CodeYear;      // Only applied when codeStandard === "NEC"
  maxAmbientTemp?: number; // Site design ambient temp — set centrally in Input Tab > Electrical Inputs
  compact?: boolean;
  hidePreview?: boolean; // Input Tab mode — hides the computed output/MText cards, keeps the tag form + tag selector tabs (still needed to add/edit/delete tags)
}

export default function WireSizer({
  layout,
  layouts,
  selectedLayoutIndex,
  updateLayouts,
  saveLispToDisk,
  codeStandard,
  necYear,
  maxAmbientTemp,
  compact,
  hidePreview
}: WireSizerProps) {
  const calculations = layout.calculations || [];
  const sortedCalculations = sortByTagId(calculations);

  // Form states
  const [equipmentType, setEquipmentType] = useState<EquipmentType>('Panel');
  const [equipmentName, setEquipmentName] = useState('');
  const [customCurrent, setCustomCurrent] = useState<number | ''>('');
  const [circuitConfig, setCircuitConfig] = useState<'Single Circuit' | 'Dual Circuit'>('Single Circuit');
  const [material, setMaterial] = useState<'Copper' | 'Aluminum'>('Copper');
  const [neutralOption, setNeutralOption] = useState<'NONE' | 'Same as conductor' | 'Custom'>('NONE');
  const [neutralSizeCustom, setNeutralSizeCustom] = useState('');
  const [groundType, setGroundType] = useState<'GEC' | 'EGC'>('EGC');
  const [groundSize, setGroundSize] = useState('');
  const [groundSizeOverride, setGroundSizeOverride] = useState(false);
  const [autoUpsize, setAutoUpsize] = useState(true);
  const [selectedCalcId, setSelectedCalcId] = useState<string | null>(null);
  const [copiedPlain, setCopiedPlain] = useState(false);
  const [copiedMText, setCopiedMText] = useState(false);

  // Which output the preview panel shows: the live in-progress form, one saved tag, or all combined
  const [previewMode, setPreviewMode] = useState<'live' | 'all' | string>('live');

  // Tag ID inline rename state — right-click a saved tag's label to edit it directly
  const [editingTagCalcId, setEditingTagCalcId] = useState<string | null>(null);
  const [editingTagValue, setEditingTagValue] = useState('');

  // Tag ID is assigned automatically, not typed — next plain number when adding a new tag,
  // or the existing tag's own ID while editing it (rename that via right-click instead).
  const selectedCalc = calculations.find(c => c.id === selectedCalcId);
  const nextTagId = getNextTagId(calculations.map(c => c.inputs.tagId));
  const tagId = selectedCalc ? selectedCalc.inputs.tagId : nextTagId;

  // Equipment-specific fields, packaged for the saved tag's record
  const equipmentFields: Partial<CalculationInputs> = {
    equipmentType,
    equipmentName: equipmentName || undefined,
    customCurrent: equipmentType === 'Custom' && customCurrent !== '' ? Number(customCurrent) : undefined
  };

  // Panel and EVSE Charger source current from their matching OCPD panel, never re-entered here:
  // Panel -> the 'EV Distribution Panel' OCPD (the feeder breaker rating), EVSE Charger -> the
  // 'EV Charger' OCPD (that single charger's own branch-circuit breaker). Custom is manually typed.
  const ocpdEquipmentType = equipmentType === 'Panel' ? 'EV Distribution Panel' : 'EV Charger';
  const matchingOcpdCalcs = (layout.ocpdCalculations || []).filter(c => c.inputs.equipmentType === ocpdEquipmentType);
  const latestMatchingOcpd = matchingOcpdCalcs[matchingOcpdCalcs.length - 1];
  const computedCurrent = equipmentType === 'Custom'
    ? (customCurrent !== '' ? Number(customCurrent) : null)
    : (latestMatchingOcpd?.outputs.selectedAmpacity ?? null);

  // Current-carrying conductor count is derived, not entered: a 3-phase circuit is always 3.
  // Only an EVSE Charger tag can exceed that, when two circuits share one conduit run.
  const derivedNumConductors = equipmentType === 'EVSE Charger' && circuitConfig === 'Dual Circuit' ? 6 : 3;

  // Compute live calculations
  const isFormIncomplete =
    computedCurrent === null ||
    maxAmbientTemp === undefined;

  // Parallel Feeders is fully automatic: always start from a single run and let
  // calculateConductorSizing raise it as needed to keep each run ≤ 500 kcmil.
  // Ambient temp is sourced from the project-wide Maximum Temperature (Input Tab > General Inputs),
  // not entered per tag.
  const activeInputs: CalculationInputs = {
    tagId: tagId || '1',
    maxAcCurrent: computedCurrent || 0,
    ambientTemp: maxAmbientTemp !== undefined ? maxAmbientTemp : 30,
    numConductors: derivedNumConductors,
    circuitConfig: equipmentType === 'EVSE Charger' ? circuitConfig : undefined,
    material,
    parallelRuns: 1,
    parallelFeeders: 1,
    neutralOption,
    neutralSizeCustom: neutralOption === 'Custom' ? neutralSizeCustom : undefined,
    groundType,
    groundSize: groundSizeOverride && groundSize ? groundSize : undefined,
    autoUpsize,
    codeYear: codeStandard === "NEC" ? necYear : undefined,
    isIncomplete: isFormIncomplete,
    ...equipmentFields
  };

  const activeOutputs = calculateConductorSizing(activeInputs);

  // What the preview panel actually displays — the live in-progress form, one saved tag
  // (read from storage, not recomputed), or every saved tag concatenated in tag-ID order —
  // exactly what gets written into the sheet's wire calculation text.
  const previewCalc = previewMode !== 'live' && previewMode !== 'all'
    ? sortedCalculations.find(c => c.id === previewMode)
    : undefined;
  const previewRawText = previewMode === 'live'
    ? activeOutputs.rawOutputText
    : previewMode === 'all'
      ? sortedCalculations.map(c => c.outputs.rawOutputText).join('\n\n')
      : (previewCalc?.outputs.rawOutputText || activeOutputs.rawOutputText);
  const previewMTextValue = previewMode === 'live'
    ? (activeOutputs.formattedMText || activeOutputs.rawOutputText)
    : previewMode === 'all'
      ? sortedCalculations.map(c => c.outputs.formattedMText || c.outputs.rawOutputText).join('\n\n')
      : (previewCalc?.outputs.formattedMText || previewCalc?.outputs.rawOutputText || activeOutputs.formattedMText || activeOutputs.rawOutputText);

  // Synchronize layout table data and wire calculation notes when calculations list changes
  const syncLayoutData = (newCalcs: SavedCalculation[]) => {
    const grid = buildConduitTableGrid(newCalcs);

    // Combined text always follows tag ID order (1, 1A, 1B, 2...), not save order
    const notesText = sortByTagId(newCalcs).map(c => c.outputs.formattedMText || c.outputs.rawOutputText).join("\n\n");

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

  // Auto-create the two canonical tags (Panel feeder, EVSE Charger branch) from OCPD/SLD data
  // the moment they're available, so the common case needs zero manual "+ Add Tag" clicks.
  // Only fires when the tag list is empty — once tags exist (auto- or hand-created), it never
  // re-seeds, so intentionally deleting a tag doesn't bring it back.
  useEffect(() => {
    if (calculations.length > 0) return;
    if (maxAmbientTemp === undefined) return;

    const ocpdCalcs = layout.ocpdCalculations || [];
    const distPanelCalc = ocpdCalcs.find(c => c.inputs.equipmentType === 'EV Distribution Panel');
    const chargerCalc = ocpdCalcs.find(c => c.inputs.equipmentType === 'EV Charger');
    if (!distPanelCalc && !chargerCalc) return;

    const seeded: SavedCalculation[] = [];
    let usedTagIds: string[] = [];

    const seedTag = (equipmentType: EquipmentType, ocpd: typeof distPanelCalc) => {
      if (!ocpd) return;
      const newTagId = getNextTagId(usedTagIds);
      usedTagIds = [...usedTagIds, newTagId];
      const inputs: CalculationInputs = {
        tagId: newTagId,
        maxAcCurrent: ocpd.outputs.selectedAmpacity,
        ambientTemp: maxAmbientTemp,
        numConductors: 3,
        circuitConfig: equipmentType === 'EVSE Charger' ? 'Single Circuit' : undefined,
        material: 'Copper',
        parallelRuns: 1,
        parallelFeeders: 1,
        neutralOption: 'NONE',
        groundType: 'EGC',
        autoUpsize: true,
        codeYear: codeStandard === "NEC" ? necYear : undefined,
        equipmentType
      };
      const outputs = calculateConductorSizing(inputs);
      seeded.push({
        id: `calc-${Date.now()}-${equipmentType.replace(/\s+/g, '')}`,
        inputs: { ...inputs, parallelFeeders: outputs.effectiveParallelFeeders, parallelRuns: outputs.effectiveParallelFeeders },
        outputs,
        createdAt: new Date().toISOString()
      });
    };

    seedTag('Panel', distPanelCalc);
    seedTag('EVSE Charger', chargerCalc);

    if (seeded.length > 0) syncLayoutData(seeded);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout.ocpdCalculations, maxAmbientTemp, calculations.length]);

  const handleSaveCalculation = (e: React.FormEvent) => {
    e.preventDefault();
    if (isFormIncomplete) return;

    // Persist the effective parallel-feeder count (may have been auto-increased to keep runs ≤ 500 kcmil)
    // so the conduit table's run count always matches the sized conductor.
    const newCalc: SavedCalculation = {
      id: selectedCalcId || `calc-${Date.now()}`,
      inputs: {
        ...activeInputs,
        parallelFeeders: activeOutputs.effectiveParallelFeeders,
        parallelRuns: activeOutputs.effectiveParallelFeeders
      },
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

    setEquipmentType('Panel');
    setEquipmentName('');
    setCustomCurrent('');
    setCircuitConfig('Single Circuit');
    setNeutralOption('NONE');
    setNeutralSizeCustom('');
    setGroundType('EGC');
    setGroundSize('');
    setGroundSizeOverride(false);
    setPreviewMode('all');

    syncLayoutData(updatedCalcs);
  };

  const handleNewTag = () => {
    setSelectedCalcId(null);
    setEquipmentType('Panel');
    setEquipmentName('');
    setCustomCurrent('');
    setCircuitConfig('Single Circuit');
    setNeutralOption('NONE');
    setNeutralSizeCustom('');
    setGroundType('EGC');
    setGroundSize('');
    setGroundSizeOverride(false);
    setPreviewMode('live');
  };

  const handleRenameTag = (calcId: string, newTagId: string) => {
    const trimmed = newTagId.trim();
    if (!trimmed) return;
    const updated = calculations.map(c => c.id === calcId ? { ...c, inputs: { ...c.inputs, tagId: trimmed } } : c);
    syncLayoutData(updated);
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
    setPreviewMode('live');
    setEquipmentType(calc.inputs.equipmentType || 'Panel');
    setEquipmentName(calc.inputs.equipmentName || '');
    setCustomCurrent(calc.inputs.customCurrent !== undefined ? calc.inputs.customCurrent : '');
    setCircuitConfig(calc.inputs.circuitConfig || 'Single Circuit');
    setMaterial(calc.inputs.material);
    setNeutralOption(calc.inputs.neutralOption);
    setNeutralSizeCustom(calc.inputs.neutralSizeCustom || '');
    setGroundType(calc.inputs.groundType || 'EGC');
    setGroundSizeOverride(!!calc.inputs.groundSize);
    setGroundSize(calc.inputs.groundSize || '');
    setAutoUpsize(calc.inputs.autoUpsize !== undefined ? calc.inputs.autoUpsize : true);
  };

  const handleCopyPlain = () => {
    navigator.clipboard.writeText(previewRawText);
    setCopiedPlain(true);
    setTimeout(() => setCopiedPlain(false), 2000);
  };

  const handleCopyMText = () => {
    navigator.clipboard.writeText(previewMTextValue);
    setCopiedMText(true);
    setTimeout(() => setCopiedMText(false), 2000);
  };

  const handleApplyToLayout = () => {
    const updatedLayouts = [...layouts];
    const currentLayout = updatedLayouts[selectedLayoutIndex];
    const existingBlocks = currentLayout.blocks ? [...currentLayout.blocks] : [];

    const wireBlockIdx = existingBlocks.findIndex(
      b => b.name.toUpperCase().includes("WIRE") || b.name.toUpperCase().includes("CONDUCTOR")
    );

    const blockName = "ELECTRICAL WIRE CALCULATIONS (MText)";
    const newBlockText = activeOutputs.formattedMText || activeOutputs.rawOutputText;

    if (wireBlockIdx >= 0) {
      existingBlocks[wireBlockIdx] = {
        ...existingBlocks[wireBlockIdx],
        textContent: newBlockText
      };
    } else {
      existingBlocks.push({
        name: blockName,
        textContent: newBlockText,
        x: 0.625,
        y: 7.5,
        scale: 1.0,
        visible: true
      });
    }

    updatedLayouts[selectedLayoutIndex] = {
      ...currentLayout,
      blocks: existingBlocks,
      wireCalculationText: newBlockText
    };

    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  return (
    <div className={`bg-slate-950/90 border border-slate-800 rounded-2xl shadow-2xl flex flex-col ${compact ? "p-3 gap-3" : "p-5 gap-6"}`}>
      {/* Top Header */}
      <div className={`flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 gap-3 ${compact ? "pb-2" : "pb-4"}`}>
        <div className="flex items-center gap-3">
          <div className={`bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-400 ${compact ? "p-1.5" : "p-2.5"}`}>
            <ShieldCheck className={compact ? "w-4 h-4" : "w-5 h-5"} />
          </div>
          <div>
            <h3 className={`font-bold text-slate-100 flex items-center gap-2 ${compact ? "text-sm" : "text-base"}`}>
              Wire Sizing & Conductor Load Calculations
            </h3>
            {!compact && (
              <p className="text-xs text-slate-400 font-mono">
                Deterministic NEC 310 Wire Sizing Engine & MText Generator
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={handleApplyToLayout}
          className={`bg-emerald-600 hover:bg-emerald-500 text-white font-mono font-bold text-xs rounded-xl transition-all shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-2 shrink-0 ${compact ? "px-3 py-1.5" : "px-4 py-2"}`}
        >
          <FileText className="w-4 h-4" />
          Insert / Apply to Sheet E-03
        </button>
      </div>

      <div className={`grid grid-cols-1 lg:grid-cols-12 min-h-0 flex-1 ${compact ? "gap-3" : "gap-6"}`}>
        {/* Parameters Form & Sizing runs (Left 6 Columns) */}
        <div className={`lg:col-span-6 flex flex-col overflow-y-auto pr-1 scrollbar-thin scrollbar-thumb-slate-850 ${compact ? "gap-2.5" : "gap-5"}`}>

          {/* Form panel */}
          <form onSubmit={handleSaveCalculation} className={`bg-slate-900/60 border border-slate-800/80 rounded-xl flex flex-col shadow-xl ${compact ? "p-3 gap-2.5" : "p-5 gap-4"}`}>
            <div className="flex items-center justify-between border-b border-slate-800/50 pb-2">
              <h3 className="text-xs font-mono font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5" />
                {selectedCalcId ? 'Edit Tag' : 'New Tag'}
              </h3>
              {selectedCalcId && (
                <button
                  type="button"
                  onClick={handleNewTag}
                  className="text-[10px] font-mono text-amber-500 hover:underline"
                >
                  Clear Edit
                </button>
              )}
            </div>

            {/* ───────────────────────── INPUTS — fields you fill in ───────────────────────── */}
            <p className="text-[10px] uppercase font-mono font-bold text-slate-500 tracking-widest">Inputs</p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">
                  Tag ID <span className="text-emerald-500 normal-case">{selectedCalc ? '(editing)' : '(auto)'}</span>
                </label>
                <input
                  type="text"
                  readOnly
                  value={tagId}
                  title="Right-click a saved tag below to rename it"
                  className="w-full bg-slate-900 border border-slate-800/50 px-2.5 py-1.5 rounded text-emerald-400 text-xs font-mono focus:outline-none cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Equipment</label>
                <select
                  value={equipmentType}
                  onChange={e => setEquipmentType(e.target.value as EquipmentType)}
                  className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono font-bold"
                >
                  {EQUIPMENT_TYPES.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Equipment-specific fields — vary by selected equipment type */}
            {equipmentType === 'EVSE Charger' && (
              <div className="bg-slate-950/40 border border-slate-800/60 rounded-lg p-3">
                <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Circuit Config</label>
                <select
                  value={circuitConfig}
                  onChange={e => setCircuitConfig(e.target.value as 'Single Circuit' | 'Dual Circuit')}
                  className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono font-bold"
                >
                  <option value="Single Circuit">Single Circuit</option>
                  <option value="Dual Circuit">Dual Circuit</option>
                </select>
              </div>
            )}
            {equipmentType === 'Custom' && (
              <div className="bg-slate-950/40 border border-slate-800/60 rounded-lg p-3">
                <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Current (A)</label>
                <input
                  type="number"
                  required
                  value={customCurrent}
                  onChange={e => setCustomCurrent(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="e.g. 100"
                  className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono"
                />
              </div>
            )}
            {equipmentType !== 'Custom' && latestMatchingOcpd === undefined && (
              <p className="text-[9px] font-mono text-amber-500">
                No "{ocpdEquipmentType}" OCPD panel applied yet — go to the OCPD tab, fill it in and click "Apply to CAD Sheet"; current will be sourced from it.
              </p>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Conductor Material</label>
                <select
                  value={material}
                  onChange={e => setMaterial(e.target.value as any)}
                  className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono font-bold"
                >
                  <option value="Aluminum">Aluminum (Al)</option>
                  <option value="Copper">Copper (Cu)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Ground Type</label>
                <select
                  value={groundType}
                  onChange={e => {
                    setGroundType(e.target.value as 'GEC' | 'EGC' | 'NONE');
                    setGroundSizeOverride(false);
                  }}
                  className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono font-bold"
                >
                  <option value="EGC">EGC — Equipment Ground</option>
                  <option value="GEC">GEC — Grounding Electrode</option>
                  <option value="NONE">NONE</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Neutral Type</label>
                <select
                  value={neutralOption}
                  onChange={e => setNeutralOption(e.target.value as 'NONE' | 'Same as conductor' | 'Custom')}
                  className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono font-bold"
                >
                  <option value="NONE">NONE</option>
                  <option value="Same as conductor">Same as Phase</option>
                  <option value="Custom">Custom Size</option>
                </select>
              </div>
            </div>

            {neutralOption === 'Custom' && (
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Custom Neutral Size</label>
                <input
                  type="text"
                  value={neutralSizeCustom}
                  onChange={e => setNeutralSizeCustom(e.target.value)}
                  placeholder="500 KCMIL"
                  className="w-full bg-slate-950 border border-slate-800/80 px-2.5 py-1.5 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono"
                />
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="autoUpsize"
                checked={autoUpsize}
                onChange={e => setAutoUpsize(e.target.checked)}
                className="rounded bg-slate-950 border-slate-800 text-emerald-500 focus:ring-0 cursor-pointer"
              />
              <label htmlFor="autoUpsize" className="text-[10px] uppercase font-mono font-semibold text-slate-400 cursor-pointer select-none">Auto-upsize wire</label>
            </div>

            {/* ───────────────────────── AUTO-CALCULATED — derived, read-only ───────────────────────── */}
            <div className="border-t border-slate-800/50 pt-3 flex flex-col gap-3">
              <p className="text-[10px] uppercase font-mono font-bold text-emerald-500 tracking-widest">Auto-Calculated</p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">
                    Max AC Current (A) {equipmentType === 'Custom'
                      ? <span className="text-amber-400 normal-case">(custom)</span>
                      : <span className="text-sky-400 normal-case">(from OCPD)</span>}
                  </label>
                  <input
                    type="number"
                    readOnly
                    value={computedCurrent ?? ''}
                    placeholder="—"
                    className="w-full bg-slate-900 border border-slate-800/50 px-2.5 py-1.5 rounded text-emerald-400 text-xs font-mono focus:outline-none cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Ambient Temp (°C)</label>
                  <input
                    type="text"
                    readOnly
                    value={maxAmbientTemp !== undefined ? maxAmbientTemp : ''}
                    placeholder="Set in Input Tab"
                    className="w-full bg-slate-900 border border-slate-800/50 px-2.5 py-1.5 rounded text-emerald-400 text-xs font-mono focus:outline-none cursor-not-allowed"
                  />
                  {maxAmbientTemp === undefined && (
                    <p className="text-[9px] font-mono text-amber-500 mt-1">Set in Input Tab → Electrical Inputs</p>
                  )}
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Parallel Feeders (P)</label>
                  <input
                    type="text"
                    readOnly
                    value={activeOutputs.effectiveParallelFeeders}
                    className="w-full bg-slate-900 border border-slate-800/50 px-2.5 py-1.5 rounded text-emerald-400 text-xs font-mono font-bold focus:outline-none cursor-not-allowed"
                  />
                  {activeOutputs.effectiveParallelFeeders > 1 && (
                    <p className="text-[9px] font-mono text-amber-500 mt-1">Split — single run &gt; 500 KCMIL</p>
                  )}
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">No. of Conductors</label>
                  <input
                    type="text"
                    readOnly
                    value={derivedNumConductors}
                    className="w-full bg-slate-900 border border-slate-800/50 px-2.5 py-1.5 rounded text-emerald-400 text-xs font-mono font-bold focus:outline-none cursor-not-allowed"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center justify-between text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">
                    <span>Ground Size</span>
                    {groundType !== 'NONE' && (groundSizeOverride ? (
                      <button
                        type="button"
                        onClick={() => { setGroundSizeOverride(false); setGroundSize(''); }}
                        className="text-amber-500 normal-case hover:underline"
                      >
                        Reset to Auto
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => { setGroundSize(activeOutputs.groundSize); setGroundSizeOverride(true); }}
                        className="text-slate-500 hover:text-emerald-400 normal-case flex items-center gap-1"
                        title="Edit ground size"
                      >
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                    ))}
                  </label>
                  <input
                    type="text"
                    readOnly={groundType === 'NONE' || !groundSizeOverride}
                    value={groundType === 'NONE' ? 'NONE' : (groundSizeOverride ? groundSize : activeOutputs.groundSize)}
                    onChange={e => setGroundSize(e.target.value)}
                    placeholder="500 KCMIL"
                    className={`w-full border px-2.5 py-1.5 rounded text-xs font-mono focus:outline-none ${
                      groundType !== 'NONE' && groundSizeOverride
                        ? 'bg-slate-950 border-slate-800/80 text-slate-200 focus:border-emerald-500'
                        : 'bg-slate-900 border-slate-800/50 text-emerald-400 cursor-not-allowed'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5">Neutral Size</label>
                  <input
                    type="text"
                    readOnly
                    value={neutralOption === 'NONE' ? 'NONE' : neutralOption === 'Same as conductor' ? activeOutputs.z : (neutralSizeCustom || '—')}
                    className="w-full bg-slate-900 border border-slate-800/50 px-2.5 py-1.5 rounded text-emerald-400 text-xs font-mono focus:outline-none cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={isFormIncomplete}
              className="w-full py-2 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded-lg font-mono font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all shadow-md shadow-emerald-600/20 mt-1"
            >
              <Plus className="w-4 h-4" />
              {selectedCalcId ? 'Update Tag' : 'Add Tag'}
            </button>
          </form>

        </div>

        {/* Live Output & Visual LISP Preview (Right 6 Columns) */}
        <div className={`lg:col-span-6 flex flex-col ${compact ? "gap-2.5" : "gap-4"}`}>
          {/* Tag tabs — one per saved tag, plus Live (current form) and All Tags (combined) */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setPreviewMode('live')}
              className={`px-2.5 py-1.5 text-[10px] font-mono font-bold rounded-lg border whitespace-nowrap transition-all ${
                previewMode === 'live'
                  ? 'bg-emerald-600 text-white border-emerald-500'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              Live
            </button>
            {sortedCalculations.length > 0 && (
              <button
                type="button"
                onClick={() => setPreviewMode('all')}
                className={`px-2.5 py-1.5 text-[10px] font-mono font-bold rounded-lg border whitespace-nowrap transition-all ${
                  previewMode === 'all'
                    ? 'bg-emerald-600 text-white border-emerald-500'
                    : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                All Tags ({sortedCalculations.length})
              </button>
            )}
            {sortedCalculations.map(calc => {
              const isActiveTab = previewMode === calc.id || selectedCalcId === calc.id;
              return (
              <div
                key={calc.id}
                role="button"
                tabIndex={0}
                onClick={() => handleSelect(calc)}
                title="Click to edit this tag"
                className={`px-2.5 py-1.5 rounded-lg border whitespace-nowrap transition-all flex items-start gap-2 cursor-pointer ${
                  isActiveTab
                    ? 'bg-emerald-950/30 border-emerald-500/60'
                    : 'bg-slate-900 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex flex-col items-start gap-0.5">
                  {editingTagCalcId === calc.id ? (
                    <input
                      type="text"
                      autoFocus
                      value={editingTagValue}
                      onClick={e => e.stopPropagation()}
                      onChange={e => setEditingTagValue(e.target.value)}
                      onBlur={() => { handleRenameTag(calc.id, editingTagValue); setEditingTagCalcId(null); }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { handleRenameTag(calc.id, editingTagValue); setEditingTagCalcId(null); }
                        if (e.key === 'Escape') setEditingTagCalcId(null);
                      }}
                      className="bg-slate-950 border border-emerald-500/60 rounded px-1.5 py-0.5 text-[10px] font-mono font-bold text-slate-100 w-16 focus:outline-none"
                    />
                  ) : (
                    <span
                      className={`text-[10px] font-mono font-bold ${isActiveTab ? 'text-white' : 'text-slate-300'}`}
                      onContextMenu={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        setEditingTagValue(calc.inputs.tagId);
                        setEditingTagCalcId(calc.id);
                      }}
                      title="Right-click to rename"
                    >
                      TAG {calc.inputs.tagId} <span className="font-normal text-slate-500">&bull; {calc.inputs.equipmentType || 'Panel'}</span>
                    </span>
                  )}
                  <span className="text-[9px] font-mono flex items-center gap-2">
                    <span className="text-emerald-400 font-bold">{calc.outputs.z}</span>
                    <span className="text-slate-500 uppercase">{calc.inputs.material}</span>
                    <span className="text-slate-300 font-bold">{calc.outputs.groundSize || '—'}</span>
                    <span className="text-slate-500 uppercase">GND ({calc.outputs.groundType || 'EGC'})</span>
                  </span>
                </div>
                <button
                  type="button"
                  title="Delete Tag"
                  onClick={(e) => { e.stopPropagation(); handleDelete(calc.id); }}
                  className="text-slate-600 hover:text-rose-400 transition-all shrink-0 mt-0.5"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
              );
            })}
            <button
              type="button"
              onClick={handleNewTag}
              title="Start a new tag"
              className="px-3 py-1.5 text-[10px] font-mono font-bold rounded-lg border border-dashed border-slate-700 text-slate-400 hover:text-emerald-400 hover:border-emerald-500/50 whitespace-nowrap transition-all flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3 h-3" />
              Add Tag
            </button>
          </div>

          {!hidePreview && (
            <>
              {/* Main Output Preview Card */}
              <div className={`bg-slate-900/90 border border-emerald-500/40 rounded-xl flex flex-col gap-3 shadow-xl ${compact ? "p-2.5" : "p-4"}`}>
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="text-xs font-bold font-mono text-emerald-400 uppercase flex items-center gap-1.5">
                    <Info className="w-4 h-4 text-emerald-400" />
                    {previewMode === 'live' ? 'Live Electrical Calculation Output' : previewMode === 'all' ? 'All Tags — Combined Output' : 'Saved Tag Output'}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyPlain}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono text-xs rounded transition-all flex items-center gap-1 border border-slate-700"
                  >
                    {copiedPlain ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedPlain ? "Copied!" : "Copy Text"}
                  </button>
                </div>

                {/* Rendered Text Box */}
                <div className={`bg-slate-950 border border-slate-800 rounded-xl font-mono text-xs text-slate-100 leading-relaxed tracking-wide select-all overflow-y-auto ${compact ? "p-2.5 max-h-[180px]" : "p-4 max-h-[300px]"}`}>
                  <pre className="whitespace-pre-wrap">{previewRawText}</pre>
                </div>
              </div>

              {/* Formatted AutoLISP MText Code Box */}
              <div className={`bg-slate-900/60 border border-slate-800 rounded-xl flex flex-col gap-2 ${compact ? "p-2.5" : "p-4"}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold font-mono text-slate-300 uppercase flex items-center gap-1">
                    Visual LISP MText Output (AutoCAD / BricsCAD Format)
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyMText}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono text-xs rounded transition-all flex items-center gap-1 border border-slate-700"
                  >
                    {copiedMText ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedMText ? "Copied!" : "Copy LISP MText"}
                  </button>
                </div>
                <textarea
                  readOnly
                  rows={compact ? 3 : 6}
                  value={previewMTextValue}
                  className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-lg text-emerald-400/90 font-mono text-xs focus:outline-none resize-none leading-relaxed"
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
