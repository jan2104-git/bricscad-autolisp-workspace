import React, { useState, useEffect } from 'react';
import { LayoutConfig, ProjectInfo } from '../utils/lispGenerator';
import { OcpdCalculationInputs, OcpdInputMode, OcpdEquipmentType, SavedOcpdCalculation } from '../types/nec';
import { SldEquipmentNode } from '../types/sld';
import { calculateOcpd, STANDARD_OCPD_RATINGS } from '../utils/ocpdCalculator';
import { ShieldCheck, Copy, Check, Info, FileText, Eye, EyeOff, AlertTriangle } from 'lucide-react';
import RichMtextEditor from './RichMtextEditor';
import Card from './ui/Card';
import Button from './ui/Button';
import { clampPopupX, clampPopupY } from '../utils/popupPosition';

// 'EV Distribution Panel' equipmentNodeId scoping — holds either one SldEquipmentNode.id, or
// (when multiple panels are selected together) a sorted comma-joined list of ids, so panels
// Applied together produce ONE combined "OCPD FOR X, Y:" result instead of duplicate per-node
// blocks. Duplicates were guaranteed anyway: every selected node shares the same Charger
// Current/Count/Voltage input fields, so per-node results were always numerically identical,
// differing only by tag label.
const encodeNodeIds = (ids: string[]): string => [...ids].sort().join(',');
const decodeNodeIds = (key?: string): string[] => key ? key.split(',').filter(Boolean) : [];
const nodeIdsMatch = (key: string | undefined, ids: string[]): boolean =>
  encodeNodeIds(decodeNodeIds(key)) === encodeNodeIds(ids);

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
  hideCombinedPreview?: boolean; // Hides just the bottom "Combined OCPD Preview" + raw MText blocks — for when that same combined output is already shown elsewhere (e.g. the Electric Calculations tab's sticky preview sidebar), so it isn't duplicated here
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
  // to. Multiple can be picked at once (e.g. two identical Sub Panels) — they share the same
  // Charger Current/Count/Voltage fields, so Applying produces one combined saved OCPD result
  // covering the whole selection, not a separate block per node. Not used by the 'EV Charger'
  // branch-circuit card.
  panelOptions?: { id: string; label: string }[];
  selectedPanelNodeIds?: string[];
  onTogglePanelNode?: (id: string) => void;
  // Set whenever the selected panel(s)' Charger Current/Power/Count couldn't auto-fill — explains
  // WHY (no chargers connected yet / mismatched specs across chargers / mismatched specs across
  // panels), covering the single-panel case too, not just when multiple are selected.
  syncDiagnostic?: string | null;
  // Collapses this card down to just its header — a separate on/off switch per card (Panel vs
  // Charger) so a project that only needs one of the two OCPD calcs can declutter the other
  // without losing whatever's already been entered/applied there.
  hidden?: boolean;
  onToggleHidden?: () => void;
}

// Renders one equipment type's OCPD result — charger current/count come from the manual entry
// fields above (resolved once in OcpdSizer below), so this panel is pure output: NO. OF
// CHARGERS only matters for the Distribution Panel feeder, nothing extra for the single
// charger branch circuit. Both are sized per NEC 625.41.
function OcpdResultPanel({
  equipmentType, inputMode, chargerCurrentAmps, maxChargerPowerVa, numChargers, voltage,
  layout, layouts, selectedLayoutIndex, updateLayouts, saveLispToDisk, projectInfo, updateProjectInfo, compact, hidePreview,
  panelOptions, selectedPanelNodeIds, onTogglePanelNode, syncDiagnostic, hidden, onToggleHidden
}: OcpdResultPanelProps) {
  const isPanel = equipmentType === 'EV Distribution Panel';
  const selectedIds = selectedPanelNodeIds || [];
  const selectedLabels = (panelOptions || []).filter(p => selectedIds.includes(p.id)).map(p => p.label);
  // Live preview only (before Apply) — shows every selected panel's name together; Apply itself
  // writes one separate result per node below, each with its own real name.
  const previewTagLabel = selectedLabels.length > 0 ? selectedLabels.join(', ') : 'EV DISTRIBUTION PANEL';
  const savedCalc = (layout.ocpdCalculations || []).find(c =>
    c.inputs.equipmentType === equipmentType && (!isPanel || nodeIdsMatch(c.inputs.equipmentNodeId, selectedIds))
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
    equipmentNodeId: isPanel ? encodeNodeIds(selectedIds) : undefined,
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
      // One saved result for the WHOLE selection — every selected node shares the same Charger
      // Current/Count/Voltage fields, so a combined "OCPD FOR X, Y:" block (matching the live
      // preview above) is correct here, not a duplicate block per node. Any other panel calc that
      // overlaps with the newly-selected nodes — whether its own single entry or part of a
      // different combination — is replaced.
      const nodeIdsKey = encodeNodeIds(selectedIds);
      const existingForSelection = existing.find(c =>
        c.inputs.equipmentType === equipmentType && nodeIdsMatch(c.inputs.equipmentNodeId, selectedIds)
      );
      const inputsForSelection: OcpdCalculationInputs = { ...activeInputs, tagId: previewTagLabel, equipmentNodeId: nodeIdsKey };
      const outputsForSelection = calculateOcpd(inputsForSelection);
      const combinedCalc: SavedOcpdCalculation = {
        id: existingForSelection?.id || `ocpd-${equipmentType}-${nodeIdsKey}`,
        inputs: inputsForSelection,
        outputs: outputsForSelection,
        createdAt: new Date().toISOString()
      };
      const keepCalcs = existing.filter(c =>
        c.inputs.equipmentType !== equipmentType ||
        !decodeNodeIds(c.inputs.equipmentNodeId).some(id => selectedIds.includes(id))
      );
      updatedCalcs = [...keepCalcs, combinedCalc];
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
    <Card className={`flex flex-col ${compact ? "gap-2.5 !p-2.5" : "gap-4"}`}>
      <div
        onContextMenu={(e) => {
          if (!hidePreview) return;
          e.preventDefault();
          setPreviewMenu({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY) });
        }}
        title={hidePreview ? "Right-click to show/hide preview" : undefined}
        className={`flex items-center justify-between border-b border-border/50 ${compact ? "pb-1.5" : "pb-2"} ${hidePreview ? "cursor-context-menu" : ""}`}
      >
        <h4 className={`font-display font-semibold text-ok flex items-center gap-1.5 ${compact ? "text-[13px]" : "text-[15px]"}`}>
          <ShieldCheck className="w-3.5 h-3.5" />
          {equipmentType}
        </h4>
        <div className="flex items-center gap-3">
          {!hidden && showPreview ? (
            <>
              <span className="text-[10px] font-mono text-ink-muted whitespace-nowrap">
                Req <strong className="text-sky-600 dark:text-sky-300">{activeOutputs.totalMinRequiredAmps.toFixed(2)}A</strong>
              </span>
              <span className="text-[10px] font-mono text-ink-muted flex items-center gap-1 whitespace-nowrap">
                Brk <strong className="text-ok">{activeOutputs.selectedAmpacity}A</strong>
                <select
                  value={upsizeAmps}
                  onClick={e => e.stopPropagation()}
                  onChange={e => setUpsizeAmps(e.target.value === '' ? '' : Number(e.target.value))}
                  title="Upsize to a larger standard breaker"
                  className="bg-surface-2 border border-border focus:border-accent px-1 py-0.5 rounded text-ink text-[9px] font-mono focus:outline-none"
                >
                  <option value="">Auto</option>
                  {STANDARD_OCPD_RATINGS.filter(r => r >= activeOutputs.totalMinRequiredAmps).map(r => (
                    <option key={r} value={r}>{r}A</option>
                  ))}
                </select>
              </span>
            </>
          ) : (
            <span className="text-[9px] font-mono text-ink-muted">PER NEC 625.41</span>
          )}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onToggleHidden?.(); }}
            title={hidden ? "Show this OCPD calculation" : "Hide this OCPD calculation"}
            className="text-ink-muted hover:text-ok transition-all"
          >
            {hidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {hidden ? (
        <p className="text-[10px] font-mono text-ink-muted italic text-center py-1.5">
          Hidden — click the eye icon above to show this calculation again.
        </p>
      ) : (
      <>
      {isPanel && (
        <div>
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
          ) : null}
          {syncDiagnostic && (
            <p className="text-[9px] font-mono text-gold mt-1.5 flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              {syncDiagnostic}
            </p>
          )}
        </div>
      )}

      {showPreview && (
        // Capped + its own scroll in compact mode so a long preview grows the CARD's internal
        // scroll instead of pushing the whole OCPD step taller than the screen.
        <div className={`bg-surface-2 border border-border rounded-lg font-mono text-[11px] text-ink leading-relaxed select-all ${compact ? "p-2 max-h-[110px] overflow-y-auto" : "p-3"}`}>
          <pre className="whitespace-pre-wrap">{activeOutputs.plainSummaryText}</pre>
        </div>
      )}

      {/* Required/Breaker now live in the header (top-right, next to the hide toggle) — this
          placeholder only shows in hidePreview mode before the user reveals the preview, since
          Required/Breaker are hidden along with everything else until then. */}
      {!showPreview && (
        <div
          onContextMenu={(e) => { e.preventDefault(); setPreviewMenu({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY) }); }}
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

      <div className={`flex items-center ${compact ? "gap-1.5" : "gap-2"}`}>
        <Button
          variant="ok"
          onClick={handleApply}
          disabled={isFormIncomplete}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 disabled:bg-surface-2 disabled:text-ink-muted ${compact ? "!px-2.5 !py-1 !text-[10px]" : ""}`}
        >
          <FileText className={compact ? "w-3 h-3" : "w-4 h-4"} />
          Apply to CAD Sheet
        </Button>
        <Button
          variant="ghost"
          onClick={handleCopyPlain}
          className={`inline-flex items-center gap-1 ${compact ? "!px-1.5 !py-1" : ""}`}
        >
          {copiedPlain ? <Check className={compact ? "w-3 h-3 text-ok" : "w-3.5 h-3.5 text-ok"} /> : <Copy className={compact ? "w-3 h-3" : "w-3.5 h-3.5"} />}
        </Button>
      </div>
      </>
      )}
    </Card>
  );
}

export default function OcpdSizer({ layout, layouts, selectedLayoutIndex, updateLayouts, saveLispToDisk, projectInfo, updateProjectInfo, compact, hidePreview, hideCombinedPreview }: OcpdSizerProps) {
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
  // EV Chargers/Transformers have no dedicated name field — fall back to the tag ID so multiple
  // unnamed panels are still distinguishable in the picker below.
  const panelNodeLabel = (n: SldEquipmentNode) =>
    n.name || (n.tagName ? `${OCPD_KIND_LABEL[n.kind] || 'Panel'} ${n.tagName}` : (OCPD_KIND_LABEL[n.kind] || 'Panel'));
  const panelOptions = panelNodesForOcpd.map(n => ({ id: n.id, label: panelNodeLabel(n) }));

  // Which specific Panel/Sub Panel node(s) the "EV Distribution Panel" card is scoped to —
  // prefers whichever nodes already have a saved calc on this sheet, else just the first
  // available node.
  const pickPanelNodeIds = (): string[] => {
    const savedNodeIds = (layout.ocpdCalculations || [])
      .filter(c => c.inputs.equipmentType === 'EV Distribution Panel' && c.inputs.equipmentNodeId)
      .flatMap(c => decodeNodeIds(c.inputs.equipmentNodeId))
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
    const pruned = existing.filter(c => {
      if (c.inputs.equipmentType !== 'EV Distribution Panel') return true;
      const ids = decodeNodeIds(c.inputs.equipmentNodeId);
      // A combined block names every one of its panels — if ANY of them was deleted/renamed away,
      // the whole block is stale (it would go on printing a panel that no longer exists).
      return ids.length > 0 && ids.every(id => validIds.has(id));
    });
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
    c.inputs.equipmentType === 'EV Distribution Panel' && nodeIdsMatch(c.inputs.equipmentNodeId, selectedPanelNodeIds)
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
      c.inputs.equipmentType === 'EV Distribution Panel' && nodeIdsMatch(c.inputs.equipmentNodeId, nodeIds)
    );
    const chargerCalc = (layout.ocpdCalculations || []).find(c => c.inputs.equipmentType === 'EV Charger');
    setInputMode(chargerCalc?.inputs.inputMode || 'Current');
    setChargerCurrentAmps(chargerCalc?.inputs.chargerCurrentAmps || '');
    setMaxChargerPowerVa(chargerCalc?.inputs.maxChargerPowerVa || '');
    setNumChargers(panelCalc?.inputs.numChargers || '');
    // Voltage is NOT restored from the saved calc here — it's derived live below (liveVoltage)
    // from the selected node's own current systemVoltage on every render, so it can never go
    // stale behind whatever was true the last time OCPD was Applied.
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
  // whatever a totally unrelated single-charger branch-circuit calc had last saved.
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(e03Nodes), JSON.stringify(selectedPanelNodeIds)]);

  // Panel Voltage tracks the selected node's own live systemVoltage on every render (not via a
  // delayed effect) so it can never lag behind an edit made in Equipment Details, regardless of
  // effect ordering/timing — computed fresh, falls back to manual entry (voltage state) only when
  // nothing's selected yet or multiple selected panels disagree on voltage.
  const selectedVoltages = new Set(
    panelNodesForOcpd.filter(n => selectedPanelNodeIds.includes(n.id)).map(n => n.systemVoltage || '208Y/120')
  );
  const liveVoltage = selectedVoltages.size === 1 ? VOLTAGE_MAP[[...selectedVoltages][0]] ?? 208 : undefined;
  const effectiveVoltage = liveVoltage ?? voltage;

  const sharedPanelProps = {
    inputMode, chargerCurrentAmps, maxChargerPowerVa, numChargers, voltage: effectiveVoltage,
    layout, layouts, selectedLayoutIndex, updateLayouts, saveLispToDisk, projectInfo, updateProjectInfo, compact, hidePreview
  };

  // Per-card hide/show — plain UI state (not persisted to the layout), since it's purely a
  // web-side declutter toggle and doesn't affect what's Applied to the CAD sheet.
  const [hidePanelCard, setHidePanelCard] = useState(false);
  const [hideChargerCard, setHideChargerCard] = useState(false);
  // Raw MTEXT (with \f.../\L.../\l control codes) is what actually gets embedded in the LISP
  // file — not what you want to look at day-to-day, since each card's own plain-text preview
  // above already shows the readable version. Tucked behind a toggle, collapsed by default.
  const [showRawMText, setShowRawMText] = useState(false);

  return (
    <div className={`bg-surface-2/90 border border-border rounded-2xl shadow-2xl flex flex-col ${compact ? "p-3 gap-3" : "p-5 gap-6"}`}>
      <div className={`flex items-center border-b border-border ${compact ? "gap-2 pb-2" : "gap-3 pb-4"}`}>
        <div className={`bg-ok/10 border border-ok/30 rounded-xl text-ok ${compact ? "p-1.5" : "p-2.5"}`}>
          <Info className={compact ? "w-4 h-4" : "w-5 h-5"} />
        </div>
        <div>
          <h3 className={`font-bold text-ink ${compact ? "text-sm" : "text-base"}`}>OCPD Load Calculations</h3>
        </div>
      </div>

      {/* Inputs run down a narrow left column instead of a full-width row — frees the row's
          height back to the two result cards beside it, which is what actually needs the room,
          so the whole OCPD step fits on screen without scrolling. */}
      <div className={`flex flex-col lg:flex-row items-start ${compact ? "gap-3" : "gap-6"}`}>
      <div className="bg-surface-2/60 border border-border/80 rounded-xl p-2 flex flex-col gap-2 w-full lg:w-56 shrink-0">
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-0.5">
            Panel Voltage{liveVoltage !== undefined ? ' (Auto)' : ''}
          </label>
          <select
            value={effectiveVoltage}
            onChange={e => setVoltage(Number(e.target.value))}
            disabled={liveVoltage !== undefined}
            title={liveVoltage !== undefined ? "Tracks the selected panel's own System Voltage in Equipment Details — change it there" : undefined}
            className={`w-full border border-border/80 px-2 py-1 rounded focus:outline-none focus:border-accent text-xs font-mono font-bold ${
              liveVoltage !== undefined ? 'bg-ok-tint/60 text-ok cursor-not-allowed' : 'bg-surface-2 text-ink'
            }`}
          >
            <option value={240}>1Ø 120/240V</option>
            <option value={208}>3Ø 208Y/120V</option>
            <option value={480}>3Ø 480Y/277V</option>
          </select>
        </div>
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-0.5">Charger Input Mode</label>
          <div className="grid grid-cols-2 gap-1 bg-surface-2 p-0.5 rounded-lg border border-border">
            {(['Current', 'Power'] as OcpdInputMode[]).map(mode => (
              <button
                key={mode}
                type="button"
                onClick={() => setInputMode(mode)}
                title={mode === 'Current' ? 'Current (A)' : 'Power (VA)'}
                className={`px-1 py-1 rounded font-mono font-bold text-[9px] leading-tight whitespace-nowrap overflow-hidden text-ellipsis transition-all cursor-pointer ${
                  inputMode === mode
                    ? 'option-block-opened'
                    : 'bg-surface-2/60 text-ink-muted option-block-hovered border border-transparent'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
        {inputMode === 'Power' ? (
          <div>
            <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-0.5">Charger Power (kVA)</label>
            <input
              type="number"
              step="any"
              required
              value={maxChargerPowerVa === '' ? '' : maxChargerPowerVa / 1000}
              onChange={e => setMaxChargerPowerVa(e.target.value === '' ? '' : Number(e.target.value) * 1000)}
              title="Entered in kVA — stored/used everywhere downstream in VA"
              className="w-full bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono"
            />
          </div>
        ) : (
          <div>
            <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-0.5">Charger Current (A)</label>
            <input
              type="number"
              required
              value={chargerCurrentAmps}
              onChange={e => setChargerCurrentAmps(e.target.value === '' ? '' : Number(e.target.value))}
              className="w-full bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono"
            />
          </div>
        )}
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-0.5">No. of Chargers</label>
          <input
            type="number"
            required
            value={numChargers}
            onChange={e => setNumChargers(e.target.value === '' ? '' : Number(e.target.value))}
            className="w-full bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono"
          />
        </div>
      </div>

      {/* Stacked, not side-by-side — EV Charger reads more naturally directly below the Panel
          calculation it feeds into than as a separate column next to it. */}
      <div className={`flex flex-col flex-1 min-w-0 w-full ${compact ? "gap-3" : "gap-6"}`}>
        <OcpdResultPanel
          equipmentType="EV Distribution Panel"
          {...sharedPanelProps}
          panelOptions={panelOptions}
          selectedPanelNodeIds={selectedPanelNodeIds}
          onTogglePanelNode={togglePanelNode}
          syncDiagnostic={syncDiagnostic}
          hidden={hidePanelCard}
          onToggleHidden={() => setHidePanelCard(v => !v)}
        />
        <OcpdResultPanel
          equipmentType="EV Charger"
          {...sharedPanelProps}
          hidden={hideChargerCard}
          onToggleHidden={() => setHideChargerCard(v => !v)}
        />
      </div>
      </div>
      {!hidePreview && !hideCombinedPreview && (layout.ocpdCalculations || []).length > 0 && (
        // Combined plain-text preview — both Applied cards' readable output stacked together,
        // same "All Tags combined" idea Wire Calculations uses, not the raw MTEXT control codes.
        <div className={`preview-card border rounded-xl flex flex-col gap-2 ${compact ? "p-2.5" : "p-4"}`}>
          <span className="text-xs font-bold font-mono text-ink uppercase">Combined OCPD Preview</span>
          <div className="bg-surface-2 border border-border p-3 rounded-lg font-mono text-[11px] text-ink leading-relaxed select-all">
            <pre className="whitespace-pre-wrap">
              {(layout.ocpdCalculations || []).map(c => c.outputs.plainSummaryText).join('\n\n')}
            </pre>
          </div>
        </div>
      )}
      {!hidePreview && !hideCombinedPreview && (
        <div className={`preview-card border rounded-xl flex flex-col gap-2 ${compact ? "p-2.5" : "p-4"}`}>
          <button
            type="button"
            onClick={() => setShowRawMText(v => !v)}
            className="text-xs font-bold font-mono text-ink-muted hover:text-ink uppercase flex items-center justify-between transition-all"
          >
            <span>{showRawMText ? "Hide" : "Show"} Raw LISP MText (advanced — not the CAD preview)</span>
          </button>
          {showRawMText && (
            <RichMtextEditor
              hideToolbar
              value={
                (layout.ocpdCalculationText ?? '').trim() !== ''
                  ? (layout.ocpdCalculationText || '')
                  : 'NO OCPD CALCULATION APPLIED YET\n\nEnter Charger Current / Panel details above and click "Apply to CAD Sheet" to generate the OCPD MText output preview here.'
              }
              onChange={next => {
                const updated = [...layouts];
                updated[selectedLayoutIndex] = { ...layout, ocpdCalculationText: next };
                updateLayouts(updated, false);
                saveLispToDisk(updated);
              }}
              rows={compact ? 4 : 8}
            />
          )}
        </div>
      )}
    </div>
  );
}
