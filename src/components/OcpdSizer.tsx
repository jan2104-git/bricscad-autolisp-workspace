import React, { useState, useEffect } from 'react';
import { LayoutConfig, ProjectInfo } from '../utils/lispGenerator';
import { OcpdCalculationInputs, OcpdInputMode, OcpdEquipmentType, SavedOcpdCalculation } from '../types/nec';
import { SldEquipmentNode } from '../types/sld';
import { calculateOcpd, STANDARD_OCPD_RATINGS } from '../utils/ocpdCalculator';
import { ShieldCheck, Copy, Check, Info, FileText, Eye, EyeOff, AlertTriangle } from 'lucide-react';
import RichMtextEditor from './RichMtextEditor';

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

interface OcpdResultPanelProps {
  equipmentType: OcpdEquipmentType;
  inputMode: OcpdInputMode;
  chargerCurrentAmps: number | '';
  maxChargerPowerVa: number | '';
  numChargers: number | '';
  voltage: number;
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
  projectInfo: ProjectInfo;
  updateProjectInfo: (info: ProjectInfo) => void;
  compact?: boolean;
  hidePreview?: boolean;
  // 'EV Distribution Panel' only — which specific Panel/Sub Panel node(s) this result is scoped
  // to. Multiple can be picked at once when they share the same rating (e.g. two identical Sub
  // Panels), producing one separate saved OCPD result per node instead of one shared
  // project-wide aggregate. Not used by the 'EV Charger' branch-circuit card.
  panelOptions?: { id: string; label: string }[];
  selectedPanelNodeIds?: string[];
  onTogglePanelNode?: (id: string) => void;
  // Set whenever the selected panel(s)' Charger Current/Power/Count couldn't auto-fill — explains
  // WHY (no chargers connected yet / mismatched specs across chargers / mismatched specs across
  // panels), covering the single-panel case too, not just when multiple are selected.
  syncDiagnostic?: string | null;
}

// Renders one equipment type's OCPD result — charger current/count come from the manual entry
// fields above (resolved once in OcpdSizer below), so this panel is pure output: NO. OF
// CHARGERS only matters for the Distribution Panel feeder (625.40), nothing extra for the
// single charger branch circuit (690.52).
function OcpdResultPanel({
  equipmentType, inputMode, chargerCurrentAmps, maxChargerPowerVa, numChargers, voltage,
  layout, layouts, selectedLayoutIndex, updateLayouts, saveLispToDisk, projectInfo, updateProjectInfo, compact, hidePreview,
  panelOptions, selectedPanelNodeIds, onTogglePanelNode, syncDiagnostic
}: OcpdResultPanelProps) {
  const isPanel = equipmentType === 'EV Distribution Panel';
  const selectedIds = selectedPanelNodeIds || [];
  const selectedLabels = (panelOptions || []).filter(p => selectedIds.includes(p.id)).map(p => p.label);
  // Live preview only (before Apply) — shows every selected panel's name together; Apply itself
  // writes one separate result per node below, each with its own real name.
  const previewTagLabel = selectedLabels.length > 0 ? selectedLabels.join(', ') : 'EV DISTRIBUTION PANEL';
  const savedCalc = (layout.ocpdCalculations || []).find(c =>
    c.inputs.equipmentType === equipmentType && (!isPanel || c.inputs.equipmentNodeId === selectedIds[0])
  );
  const [copiedPlain, setCopiedPlain] = useState(false);
  const [previewRevealed, setPreviewRevealed] = useState(false);
  const [previewMenu, setPreviewMenu] = useState<{ x: number; y: number } | null>(null);
  const showPreview = !hidePreview || previewRevealed;

  // Manual breaker upsize — blank uses the auto-calculated standard size (getNextStandardOcpdRating);
  // picking a larger standard size here overrides it via specifiedRatingAmps. Re-synced on sheet
  // switch since this component doesn't remount when `layout` changes to a different sheet.
  const [upsizeAmps, setUpsizeAmps] = useState<number | ''>(savedCalc?.inputs.specifiedRatingAmps || '');
  useEffect(() => {
    setUpsizeAmps(savedCalc?.inputs.specifiedRatingAmps || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout.name]);

  const isThreePhase = true;
  const continuousFactor = 1.25;

  const isFormIncomplete = (inputMode === 'Power'
    ? (maxChargerPowerVa === '' || (isPanel && numChargers === ''))
    : (chargerCurrentAmps === '' || (isPanel && numChargers === '')))
    || (isPanel && selectedIds.length === 0);

  const activeInputs: OcpdCalculationInputs = {
    tagId: isPanel ? previewTagLabel : 'EV CHARGER',
    equipmentNodeId: isPanel ? selectedIds[0] : undefined,
    equipmentType,
    inputMode,
    maxChargerPowerVa: maxChargerPowerVa !== '' ? Number(maxChargerPowerVa) : 0,
    chargerCurrentAmps: chargerCurrentAmps !== '' ? Number(chargerCurrentAmps) : 0,
    numChargers: numChargers !== '' ? Number(numChargers) : 1,
    voltage,
    isThreePhase,
    continuousFactor,
    specifiedRatingAmps: upsizeAmps !== '' ? upsizeAmps : undefined
  };

  const activeOutputs = calculateOcpd(activeInputs);

  const handleCopyPlain = () => {
    navigator.clipboard.writeText(activeOutputs.plainSummaryText);
    setCopiedPlain(true);
    setTimeout(() => setCopiedPlain(false), 2000);
  };

  const handleApply = () => {
    if (isFormIncomplete) return;

    const existing = layout.ocpdCalculations || [];
    let updatedCalcs: SavedOcpdCalculation[];

    if (isPanel) {
      // One saved result PER selected node — same spec, own name/id, so EVA and EVB (e.g.) each
      // get their own "OCPD FOR ..." block on the sheet instead of one shared aggregate.
      const nodeCalcs: SavedOcpdCalculation[] = selectedIds.map(nodeId => {
        const label = panelOptions?.find(p => p.id === nodeId)?.label || 'EV DISTRIBUTION PANEL';
        const inputsForNode: OcpdCalculationInputs = { ...activeInputs, tagId: label, equipmentNodeId: nodeId };
        const outputsForNode = calculateOcpd(inputsForNode);
        const existingForNode = existing.find(c => c.inputs.equipmentType === equipmentType && c.inputs.equipmentNodeId === nodeId);
        return {
          id: existingForNode?.id || `ocpd-${equipmentType}-${nodeId}`,
          inputs: inputsForNode,
          outputs: outputsForNode,
          createdAt: new Date().toISOString()
        };
      });
      // Keep every other equipment type's calc, and any OTHER panel node's calc untouched —
      // only the currently-selected nodes get replaced.
      const keepCalcs = existing.filter(c =>
        c.inputs.equipmentType !== equipmentType ||
        (!!c.inputs.equipmentNodeId && !selectedIds.includes(c.inputs.equipmentNodeId))
      );
      updatedCalcs = [...keepCalcs, ...nodeCalcs];
    } else {
      const newCalc: SavedOcpdCalculation = {
        id: savedCalc?.id || `ocpd-${equipmentType}`,
        inputs: { ...activeInputs },
        outputs: { ...activeOutputs },
        createdAt: new Date().toISOString()
      };
      const matchIndex = existing.findIndex(c => c.inputs.equipmentType === equipmentType);
      updatedCalcs = matchIndex >= 0
        ? existing.map((c, i) => i === matchIndex ? newCalc : c)
        : [...existing, newCalc];
    }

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
    <div className={`bg-surface-2/60 border border-border/80 rounded-xl flex flex-col ${compact ? "p-2.5 gap-2.5" : "p-4 gap-4"}`}>
      <div
        onContextMenu={(e) => {
          if (!hidePreview) return;
          e.preventDefault();
          setPreviewMenu({ x: e.clientX, y: e.clientY });
        }}
        title={hidePreview ? "Right-click to show/hide preview" : undefined}
        className={`flex items-center justify-between border-b border-border/50 ${compact ? "pb-1.5" : "pb-2"} ${hidePreview ? "cursor-context-menu" : ""}`}
      >
        <h4 className={`font-mono font-bold text-ok uppercase tracking-wider flex items-center gap-1.5 ${compact ? "text-[11px]" : "text-xs"}`}>
          <ShieldCheck className="w-3.5 h-3.5" />
          {equipmentType}
        </h4>
        <span className="text-[9px] font-mono text-ink-muted">{isPanel ? 'PER 625.40' : 'PER 690.52'}</span>
      </div>

      {isPanel && (
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Panel / Sub Panel (pick more than one only if they share the same rating)</label>
          {panelOptions && panelOptions.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {panelOptions.map(p => {
                const active = selectedIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onTogglePanelNode?.(p.id)}
                    className={`px-2.5 py-1 rounded-lg font-mono font-bold text-[10px] border transition-all ${
                      active ? 'bg-ok text-white border-ok' : 'text-ink-muted border-border hover:text-ink hover:border-border'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-[9px] font-mono text-gold">No Panel/Sub Panel added yet — add one in Equipment Details first.</p>
          )}
          {syncDiagnostic ? (
            <p className="text-[9px] font-mono text-gold mt-1.5 flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              {syncDiagnostic}
            </p>
          ) : (
            <p className="text-[9px] font-mono text-ink-muted mt-1">
              Each selected panel gets its own separate result, scoped to only the EV Chargers wired directly to it — not every panel on the sheet.
            </p>
          )}
        </div>
      )}

      {!compact && showPreview && (
        <div className="bg-surface-2 border border-border p-3 rounded-lg font-mono text-[11px] text-ink leading-relaxed select-all">
          <pre className="whitespace-pre-wrap">{activeOutputs.plainSummaryText}</pre>
        </div>
      )}

      {showPreview ? (
        <div className={`flex items-center justify-between text-xs font-mono bg-surface-2 rounded-lg border border-border ${compact ? "px-2.5 py-1.5" : "px-3 py-2"}`}>
          <span className="text-ink-muted">Required: <strong className="text-sky-600 dark:text-sky-300">{activeOutputs.totalMinRequiredAmps.toFixed(2)} A</strong></span>
          <span className="text-ink-muted flex items-center gap-1.5">
            Breaker: <strong className="text-ok">{activeOutputs.selectedAmpacity} A</strong>
            <select
              value={upsizeAmps}
              onChange={e => setUpsizeAmps(e.target.value === '' ? '' : Number(e.target.value))}
              title="Upsize to a larger standard breaker"
              className="bg-surface-2 border border-border focus:border-ok px-1.5 py-0.5 rounded text-ink text-[10px] font-mono focus:outline-none"
            >
              <option value="">Auto</option>
              {STANDARD_OCPD_RATINGS.filter(r => r >= activeOutputs.totalMinRequiredAmps).map(r => (
                <option key={r} value={r}>{r}A</option>
              ))}
            </select>
          </span>
        </div>
      ) : (
        <div
          onContextMenu={(e) => { e.preventDefault(); setPreviewMenu({ x: e.clientX, y: e.clientY }); }}
          title="Right-click to show preview"
          className="flex items-center justify-center gap-1.5 text-[10px] font-mono text-ink-muted bg-surface-2/60 border border-dashed border-border rounded-lg px-3 py-2 cursor-context-menu"
        >
          <Eye className="w-3 h-3" />
          Right-click to preview
        </div>
      )}

      {previewMenu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setPreviewMenu(null)} />
          <div
            className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl py-1 font-mono text-xs"
            style={{ top: previewMenu.y, left: previewMenu.x }}
          >
            <button
              type="button"
              onClick={() => { setPreviewRevealed(v => !v); setPreviewMenu(null); }}
              className="w-full text-left px-3 py-1.5 text-ink hover:bg-surface-2 flex items-center gap-2 whitespace-nowrap"
            >
              {previewRevealed ? <EyeOff className="w-3.5 h-3.5 text-ink-muted" /> : <Eye className="w-3.5 h-3.5 text-ok" />}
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
          className={`flex-1 bg-ok hover:bg-ok disabled:bg-surface-2 disabled:text-ink-muted text-white rounded-lg font-mono font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all shadow-md  ${compact ? "py-1.5 text-[11px]" : "py-2 text-xs"}`}
        >
          <FileText className="w-4 h-4" />
          Apply to CAD Sheet
        </button>
        <button
          type="button"
          onClick={handleCopyPlain}
          className={`bg-surface-2 hover:bg-surface-2 text-ink font-mono text-xs rounded-lg transition-all flex items-center gap-1 border border-border ${compact ? "px-2 py-1.5" : "px-2.5 py-2"}`}
        >
          {copiedPlain ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
}

export default function OcpdSizer({ layout, layouts, selectedLayoutIndex, updateLayouts, saveLispToDisk, projectInfo, updateProjectInfo, compact, hidePreview }: OcpdSizerProps) {
  const e03Nodes = layouts.find(l => l.name === 'E-03')?.sldEquipment?.nodes || [];
  const evChargerNodes = e03Nodes.filter((n: SldEquipmentNode) => n.kind === 'evCharger');
  // Only panels/sub panels an EV Charger is actually wired to belong in the EV Distribution Panel
  // picker — e.g. an upstream Main Distribution Panel that just feeds a sub panel (which is what
  // actually feeds the chargers) isn't itself an EV OCPD scope and would only confuse the picker.
  const panelNodesForOcpd = e03Nodes.filter((n: SldEquipmentNode) =>
    (n.kind === 'panel' || n.kind === 'subPanel') && evChargerNodes.some(c => c.connectedToId === n.id)
  );
  const VOLTAGE_MAP: Record<string, number> = { '120/240': 240, '208Y/120': 208, '480Y/277': 480 };
  const OCPD_KIND_LABEL: Record<string, string> = { panel: 'Panel', subPanel: 'Sub Panel' };
  // EV Chargers/Transformers/Meters have no dedicated name field — fall back to the tag ID so
  // multiple unnamed panels are still distinguishable in the picker below.
  const panelNodeLabel = (n: SldEquipmentNode) =>
    n.name || (n.tagName ? `${OCPD_KIND_LABEL[n.kind] || 'Panel'} ${n.tagName}` : (OCPD_KIND_LABEL[n.kind] || 'Panel'));
  const panelOptions = panelNodesForOcpd.map(n => ({ id: n.id, label: panelNodeLabel(n) }));

  // Which specific Panel/Sub Panel node(s) the "EV Distribution Panel" card is scoped to —
  // prefers whichever nodes already have a saved calc on this sheet, else just the first
  // available node.
  const pickPanelNodeIds = (): string[] => {
    const savedNodeIds = (layout.ocpdCalculations || [])
      .filter(c => c.inputs.equipmentType === 'EV Distribution Panel' && c.inputs.equipmentNodeId)
      .map(c => c.inputs.equipmentNodeId as string)
      .filter(id => panelNodesForOcpd.some(n => n.id === id));
    if (savedNodeIds.length > 0) return savedNodeIds;
    return panelNodesForOcpd[0] ? [panelNodesForOcpd[0].id] : [];
  };
  const [selectedPanelNodeIds, setSelectedPanelNodeIds] = useState<string[]>(pickPanelNodeIds);
  const togglePanelNode = (id: string) => {
    setSelectedPanelNodeIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  // Drops orphaned 'EV Distribution Panel' results whose equipmentNodeId no longer matches any
  // real Panel/Sub Panel in Equipment Details (the node was deleted, or renamed into a new node
  // entirely). Without this, an old result like "OCPD FOR EVA/EVB" would sit in the Combined
  // OCPD MText Output forever even after the picker itself stops offering EVA/EVB as an option —
  // the picker already filters by what still exists; the saved calculations/combined text need
  // the same cleanup.
  const panelNodeIdsKey = JSON.stringify(panelNodesForOcpd.map(n => n.id));
  useEffect(() => {
    const existing = layout.ocpdCalculations || [];
    const validIds = new Set(panelNodesForOcpd.map(n => n.id));
    const pruned = existing.filter(c => c.inputs.equipmentType !== 'EV Distribution Panel' || (c.inputs.equipmentNodeId && validIds.has(c.inputs.equipmentNodeId)));
    if (pruned.length === existing.length) return;
    const combinedText = pruned.map(c => c.outputs.formattedMText).join('\n\n');
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, ocpdCalculations: pruned, ocpdCalculationText: combinedText };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelNodeIdsKey]);

  // Charger current/power/count and panel voltage are plain manual entries here — previously
  // pre-filled from a shared E-03 Equipment Details editor, now typed directly per sheet.
  // Initialized from an existing saved calc when one exists so re-opening this tab doesn't
  // reset values already applied to the sheet. The Panel card's values are scoped to whichever
  // node(s) selectedPanelNodeIds points at, not one shared project-wide slot.
  const existingCharger = (layout.ocpdCalculations || []).find(c => c.inputs.equipmentType === 'EV Charger');
  const existingPanel = (layout.ocpdCalculations || []).find(c =>
    c.inputs.equipmentType === 'EV Distribution Panel' && c.inputs.equipmentNodeId === selectedPanelNodeIds[0]
  );
  const [inputMode, setInputMode] = useState<OcpdInputMode>(existingCharger?.inputs.inputMode || 'Current');
  const [chargerCurrentAmps, setChargerCurrentAmps] = useState<number | ''>(existingCharger?.inputs.chargerCurrentAmps || '');
  const [maxChargerPowerVa, setMaxChargerPowerVa] = useState<number | ''>(existingCharger?.inputs.maxChargerPowerVa || '');
  const [numChargers, setNumChargers] = useState<number | ''>(existingPanel?.inputs.numChargers || '');
  const [voltage, setVoltage] = useState<number>(existingPanel?.inputs.voltage || existingCharger?.inputs.voltage || 208);

  // useState's initial value only applies on first mount — switching the Sheet picker changes
  // `layout` to a different sheet's saved calc without remounting this component, so the fields
  // above would otherwise keep showing the PREVIOUS sheet's values. Re-sync whenever the
  // selected sheet actually changes.
  useEffect(() => {
    const nodeIds = pickPanelNodeIds();
    setSelectedPanelNodeIds(nodeIds);
    const panelCalc = (layout.ocpdCalculations || []).find(c =>
      c.inputs.equipmentType === 'EV Distribution Panel' && c.inputs.equipmentNodeId === nodeIds[0]
    );
    const chargerCalc = (layout.ocpdCalculations || []).find(c => c.inputs.equipmentType === 'EV Charger');
    setInputMode(chargerCalc?.inputs.inputMode || 'Current');
    setChargerCurrentAmps(chargerCalc?.inputs.chargerCurrentAmps || '');
    setMaxChargerPowerVa(chargerCalc?.inputs.maxChargerPowerVa || '');
    setNumChargers(panelCalc?.inputs.numChargers || '');
    setVoltage(panelCalc?.inputs.voltage || chargerCalc?.inputs.voltage || 208);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout.name]);

  // Auto-sync Charger Current/Power/Count and Panel Voltage from the SELECTED Panel/Sub Panel
  // node(s)' own directly-connected EV Chargers only — never rolled up across every panel on the
  // sheet. Each selected node's OWN charger spec is computed independently first; the shared
  // fields only auto-fill when every selected node's spec (and voltage) is identical, since
  // combining panels only makes sense when they're really the same rating — otherwise the fields
  // are left alone (a size-mismatch warning is shown instead) so nothing gets silently guessed.
  const perNodeSpecs = selectedPanelNodeIds.map(id => {
    const chargers = evChargerNodes.filter(n => n.connectedToId === id);
    if (chargers.length === 0) return null;
    const modes = new Set(chargers.map(n => n.chargerInputMode || 'Current'));
    const values = new Set(chargers.map(n => (n.chargerInputMode || 'Current') === 'Power' ? n.connectedVA : n.chargerCurrentAmps));
    if (modes.size !== 1 || values.size !== 1) return null;
    const count = chargers.reduce((sum, n) => sum + (n.chargerCount ?? 1), 0);
    return { mode: [...modes][0] as OcpdInputMode, value: [...values][0] ?? 0, count };
  });
  const validSpecs = perNodeSpecs.filter((s): s is { mode: OcpdInputMode; value: number; count: number } => s !== null);
  const allSpecsMatch = selectedPanelNodeIds.length > 0 && validSpecs.length === selectedPanelNodeIds.length &&
    new Set(validSpecs.map(s => `${s.mode}|${s.value}|${s.count}`)).size === 1;
  // Explains WHY Charger Current/Count didn't auto-fill — covers the single-panel case too (no
  // chargers connected yet, or that panel's own chargers disagree with each other), not just
  // when multiple selected panels disagree with each other. Previously this silently failed with
  // no visible warning whenever exactly one panel was selected, leaving Charger Current showing
  // whatever a totally unrelated single-charger (690.52) calc had last saved.
  const syncDiagnostic: string | null = (() => {
    if (selectedPanelNodeIds.length === 0 || allSpecsMatch) return null;
    if (selectedPanelNodeIds.length > 1) {
      return "Selected panels don't share the same charger spec — Charger Current/Count below won't auto-fill; enter them manually, or select only matching panels.";
    }
    const chargers = evChargerNodes.filter(n => n.connectedToId === selectedPanelNodeIds[0]);
    if (chargers.length === 0) {
      return "No EV Chargers are wired directly to this panel yet — enter Charger Current/Count manually, or connect a charger to it in Equipment Details.";
    }
    return "This panel's own EV Chargers don't share the same input mode/current/count — Charger Current/Count below won't auto-fill; enter them manually, or make the chargers' specs consistent.";
  })();

  useEffect(() => {
    if (allSpecsMatch) {
      const spec = validSpecs[0];
      setInputMode(spec.mode);
      if (spec.mode === 'Power') setMaxChargerPowerVa(spec.value);
      else setChargerCurrentAmps(spec.value);
      setNumChargers(spec.count);
    }
    const selectedVoltages = new Set(
      panelNodesForOcpd.filter(n => selectedPanelNodeIds.includes(n.id)).map(n => n.systemVoltage || '208Y/120')
    );
    if (selectedVoltages.size === 1) {
      setVoltage(VOLTAGE_MAP[[...selectedVoltages][0]] ?? 208);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(e03Nodes), JSON.stringify(selectedPanelNodeIds)]);

  const sharedPanelProps = {
    inputMode, chargerCurrentAmps, maxChargerPowerVa, numChargers, voltage,
    layout, layouts, selectedLayoutIndex, updateLayouts, saveLispToDisk, projectInfo, updateProjectInfo, compact, hidePreview
  };

  return (
    <div className={`bg-surface-2/90 border border-border rounded-2xl shadow-2xl flex flex-col ${compact ? "p-3 gap-3" : "p-5 gap-6"}`}>
      <div className={`flex items-center border-b border-border ${compact ? "gap-2 pb-2" : "gap-3 pb-4"}`}>
        <div className={`bg-ok/10 border border-ok/30 rounded-xl text-ok ${compact ? "p-1.5" : "p-2.5"}`}>
          <Info className={compact ? "w-4 h-4" : "w-5 h-5"} />
        </div>
        <div>
          <h3 className={`font-bold text-ink ${compact ? "text-sm" : "text-base"}`}>OCPD Load Calculations</h3>
          {!compact && (
            <p className="text-xs text-ink-muted font-mono">
              Both always apply to this sheet — the Distribution Panel feeder and one charger's own branch circuit. Charger spec and panel voltage are entered below.
            </p>
          )}
        </div>
      </div>

      <div className="bg-surface-2/60 border border-border/80 rounded-xl p-3 grid grid-cols-2 md:grid-cols-4 gap-2.5">
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Panel Voltage</label>
          <select
            value={voltage}
            onChange={e => setVoltage(Number(e.target.value))}
            className="w-full bg-surface-2 border border-border/80 px-2 py-1.5 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono font-bold"
          >
            <option value={240}>1Ø 120/240V</option>
            <option value={208}>1Ø 208Y/120V</option>
            <option value={480}>3Ø 480Y/277V</option>
          </select>
        </div>
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Charger Input Mode</label>
          <div className="grid grid-cols-2 gap-1 bg-surface-2 p-0.5 rounded-lg border border-border">
            {(['Current', 'Power'] as OcpdInputMode[]).map(mode => (
              <button
                key={mode}
                type="button"
                onClick={() => setInputMode(mode)}
                className={`px-2 py-1 rounded font-mono font-bold text-[10px] transition-all ${
                  inputMode === mode ? 'bg-ok text-white' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {mode === 'Current' ? 'Current (A)' : 'Power (VA)'}
              </button>
            ))}
          </div>
        </div>
        {inputMode === 'Power' ? (
          <div>
            <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Charger Power (VA)</label>
            <input
              type="number"
              value={maxChargerPowerVa}
              onChange={e => setMaxChargerPowerVa(e.target.value === '' ? '' : Number(e.target.value))}
              className="w-full bg-surface-2 border border-border/80 px-2 py-1.5 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono"
            />
          </div>
        ) : (
          <div>
            <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Charger Current (A)</label>
            <input
              type="number"
              value={chargerCurrentAmps}
              onChange={e => setChargerCurrentAmps(e.target.value === '' ? '' : Number(e.target.value))}
              className="w-full bg-surface-2 border border-border/80 px-2 py-1.5 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono"
            />
          </div>
        )}
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">No. of Chargers</label>
          <input
            type="number"
            value={numChargers}
            onChange={e => setNumChargers(e.target.value === '' ? '' : Number(e.target.value))}
            className="w-full bg-surface-2 border border-border/80 px-2 py-1.5 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono"
          />
        </div>
      </div>

      <div className={`grid grid-cols-1 lg:grid-cols-2 ${compact ? "gap-3" : "gap-6"}`}>
        <OcpdResultPanel
          equipmentType="EV Distribution Panel"
          {...sharedPanelProps}
          panelOptions={panelOptions}
          selectedPanelNodeIds={selectedPanelNodeIds}
          onTogglePanelNode={togglePanelNode}
          syncDiagnostic={syncDiagnostic}
        />
        <OcpdResultPanel equipmentType="EV Charger" {...sharedPanelProps} />
      </div>

      {!hidePreview && (layout.ocpdCalculationText ?? '') !== '' && (
        <div className={`bg-surface-2/60 border border-border rounded-xl flex flex-col gap-2 ${compact ? "p-2.5" : "p-4"}`}>
          <span className="text-xs font-bold font-mono text-ink uppercase flex items-center gap-1">
            Combined OCPD MText Output
          </span>
          <RichMtextEditor
            value={layout.ocpdCalculationText || ''}
            onChange={next => {
              const updated = [...layouts];
              updated[selectedLayoutIndex] = { ...layout, ocpdCalculationText: next };
              updateLayouts(updated, false);
              saveLispToDisk(updated);
            }}
            rows={compact ? 4 : 8}
            hideToolbar
          />
        </div>
      )}
    </div>
  );
}
