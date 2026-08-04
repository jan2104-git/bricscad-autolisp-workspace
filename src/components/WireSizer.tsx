import React, { useState, useEffect } from 'react';
import { LayoutConfig } from '../utils/lispGenerator';
import { CalculationInputs, SavedCalculation, EquipmentType, CodeYear } from '../types/nec';
import { SldEquipmentKind, SldEquipmentNode } from '../types/sld';
import { calculateConductorSizing, buildConduitTableGrid, sortByTagId, getNextTagId, buildWireCalcHeaderPlain, buildWireCalcHeaderMText } from '../utils/necCalculator';
import { computeEvChargerUnitRanges, formatChargerRange } from '../utils/sldTopology';
import { Zap, Plus, Trash2, FileText, Copy, Check, Info, ShieldCheck, Pencil } from 'lucide-react';
import RichMtextEditor from './RichMtextEditor';

const EQUIPMENT_TYPES: EquipmentType[] = ['Panel', 'EVSE Charger', 'Cabinet', 'Custom'];

const KIND_LABELS: Record<SldEquipmentKind, string> = {
  transformer: 'Transformer',
  meter: 'Utility Meter',
  panel: 'Panel',
  subPanel: 'Sub Panel',
  evCharger: 'EV Charger'
};

// Grounding-default category a real Equipment Details node maps to — panels/sub panels behave
// like "Panel" (neutral, no separate ground), EV Chargers like "EVSE Charger" (ground, no
// neutral); Transformer/Meter don't fit either pattern so they fall back to "Custom".
function equipmentTypeForKind(kind: SldEquipmentKind): EquipmentType {
  if (kind === 'panel' || kind === 'subPanel') return 'Panel';
  if (kind === 'evCharger') return 'EVSE Charger';
  return 'Custom';
}

// Ground and neutral follow the SLD segment, not just the equipment type: the ONLY segment with
// no ground conductor is Transformer -> (main) Panel (bonded elsewhere) — every segment
// downstream of that Panel carries one, including Panel -> Sub Panel. Neutral is the opposite
// start point (present from the Transformer, so the Panel feeder carries one — and so does a Sub
// Panel feeder, sitting in the middle of that same run), but on an EV Charger branch circuit only
// a Level 3 (3-pole) charger gets a neutral — a Level 2 (2-pole) charger doesn't. Cabinet/Custom
// keep the prior generic default. equipmentTypeForKind collapses 'panel'/'subPanel' into the same
// EquipmentType 'Panel', so nodeKind is what actually distinguishes the two here.
function defaultGroundNeutral(type: EquipmentType, chargerPoles?: 2 | 3, nodeKind?: SldEquipmentKind): { groundType: 'GEC' | 'EGC' | 'NONE'; neutralOption: 'NONE' | 'Same as conductor' | 'Custom' } {
  if (type === 'Panel') {
    return nodeKind === 'subPanel'
      ? { groundType: 'EGC', neutralOption: 'Same as conductor' }
      : { groundType: 'NONE', neutralOption: 'Same as conductor' };
  }
  if (type === 'EVSE Charger') return { groundType: 'EGC', neutralOption: chargerPoles === 3 ? 'Same as conductor' : 'NONE' };
  return { groundType: 'EGC', neutralOption: 'NONE' };
}

interface WireSizerProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
  codeStandard: string;   // "NEC" | "CEC" — set centrally in Template Details
  necYear: CodeYear;      // Only applied when codeStandard === "NEC"
  maxAmbientTemp?: number; // Site design ambient temp — set centrally in Input Tab > General Inputs > Site Conditions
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

  // Real, named New-status equipment from Equipment Details (E-03) — when any exist, the
  // Equipment picker below lists these by name instead of the generic Panel/EVSE Charger/
  // Cabinet/Custom categories, so a wire-sizing tag is tied to an actual piece of equipment.
  const e03AllNodes = layouts.find(l => l.name === 'E-03')?.sldEquipment?.nodes || [];
  const newEquipmentNodes = e03AllNodes.filter(n => n.status === 'New');

  // Global physical-unit numbering for un-named EV Charger nodes — same "01, 02, 03…" counter
  // SldMiniPreview uses for the diagram (continues across every charger node/panel project-wide,
  // never resets), so a node's label here matches what the diagram calls those same physical
  // chargers. A node with Charger Count > 1 gets a range (e.g. "05-08"); the raw Tag ID digit
  // (1-5, picked for Conduit/Voltage Drop tags) isn't equipment identity and isn't shown here.
  const evChargerNumberRanges = computeEvChargerUnitRanges(e03AllNodes);
  const equipmentNodeLabel = (n: (typeof newEquipmentNodes)[number]) =>
    n.name || (n.kind === 'evCharger'
      ? `${KIND_LABELS[n.kind]} ${evChargerNumberRanges.has(n.id) ? formatChargerRange(evChargerNumberRanges.get(n.id)!) : '01'}`
      : (n.tagName ? `${KIND_LABELS[n.kind]} ${n.tagName}` : KIND_LABELS[n.kind]));

  // Two Panels/Sub Panels (or two EV Chargers) with the identical rating don't need their own
  // separate dropdown row — sizing wire twice for electrically-identical equipment is redundant.
  // Grouped by rating signature (Panel/Sub Panel: Breaker Rating; EV Charger: mode + current or
  // power) into one option per group, using the first member as the representative node — every
  // member shares the same current either way, so it doesn't matter which one gets selected.
  // Equipment with no rating entered yet (or Transformer/Meter, which don't have one comparable
  // rating field) is never grouped, so it's never silently hidden behind another node's option.
  const equipmentRatingKey = (n: (typeof newEquipmentNodes)[number]): string | null => {
    if (n.kind === 'panel' || n.kind === 'subPanel') {
      return n.breakerRatingAmps !== undefined ? `panel:${n.breakerRatingAmps}` : null;
    }
    if (n.kind === 'evCharger') {
      const mode = n.chargerInputMode || 'Current';
      const value = mode === 'Power' ? n.connectedVA : n.chargerCurrentAmps;
      return value !== undefined ? `charger:${mode}:${value}` : null;
    }
    return null;
  };
  const equipmentOptionGroups = (() => {
    // Map preserves insertion order, so groups naturally come out in first-occurrence order —
    // a node with no comparable rating yet gets its own id-keyed (never-shared) group.
    const groups = new Map<string, (typeof newEquipmentNodes)[number][]>();
    newEquipmentNodes.forEach(n => {
      const key = equipmentRatingKey(n) ?? `single:${n.id}`;
      const list = groups.get(key) || [];
      list.push(n);
      groups.set(key, list);
    });
    return [...groups.values()].map(members => ({ representative: members[0], members }));
  })();

  // The label shown/stored for a group — a single member just uses its own label; a group of
  // several identically-rated EV Chargers merges their number ranges into one combined range
  // (e.g. EVA's 01-04 + EVB's 05-08 -> "01-08") instead of hiding the second member behind a
  // vague "+1 more" note, since the wire size tag really does represent every one of them.
  // Named equipment (Panels almost always have a name) just joins the real names.
  const combinedGroupLabel = (members: (typeof newEquipmentNodes)[number][]): string => {
    if (members.length === 1) return equipmentNodeLabel(members[0]);
    if (members.every(m => m.name)) return members.map(m => m.name).join(', ');
    if (members[0].kind === 'evCharger') {
      const pairs = members
        .map(m => evChargerNumberRanges.get(m.id))
        .filter((r): r is { start: number; end: number } => !!r)
        .sort((a, b) => a.start - b.start);
      if (pairs.length > 0) {
        const merged: { start: number; end: number }[] = [];
        pairs.forEach(p => {
          const last = merged[merged.length - 1];
          if (last && p.start === last.end + 1) last.end = p.end;
          else merged.push({ ...p });
        });
        return `${KIND_LABELS.evCharger} ${merged.map(formatChargerRange).join(', ')}`;
      }
    }
    return members.map(m => equipmentNodeLabel(m)).join(', ');
  };

  // Form states
  const [equipmentType, setEquipmentType] = useState<EquipmentType>('EVSE Charger');
  const [equipmentName, setEquipmentName] = useState('');
  const [customCurrent, setCustomCurrent] = useState<number | ''>('');
  const [circuitConfig, setCircuitConfig] = useState<'Single Circuit' | 'Dual Circuit'>('Single Circuit');
  const [material, setMaterial] = useState<'Copper' | 'Aluminum'>('Copper');
  const [neutralOption, setNeutralOption] = useState<'NONE' | 'Same as conductor' | 'Custom'>(defaultGroundNeutral('EVSE Charger').neutralOption);
  const [neutralSizeCustom, setNeutralSizeCustom] = useState('');
  const [groundType, setGroundType] = useState<'GEC' | 'EGC' | 'NONE'>(defaultGroundNeutral('EVSE Charger').groundType);
  const [groundSize, setGroundSize] = useState('');
  const [groundSizeOverride, setGroundSizeOverride] = useState(false);
  const [autoUpsize, setAutoUpsize] = useState(true);
  const [selectedCalcId, setSelectedCalcId] = useState<string | null>(null);
  const [copiedPlain, setCopiedPlain] = useState(false);
  const [copiedMText, setCopiedMText] = useState(false);
  const [showLispCode, setShowLispCode] = useState(false);

  // Manual rich-text edits to the MText output (bold/italic/underline/color/size applied via
  // RichMtextEditor's selection toolbar) — once set, this overrides the auto-computed
  // previewMTextValue so hand-formatting survives; it resets whenever the underlying calculations
  // change (add/edit/delete a tag), since a stale manual edit could silently hide new tag data.
  const [manualMText, setManualMText] = useState<string | null>(null);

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

  // The currently-selected real Equipment Details node (if any) — used to size ITS OWN feeder
  // current from ITS OWN load, so MDP/EVA/EVB each get their own real current instead of all
  // Panels sharing one global OCPD number. equipmentName holds the GROUP's combined label (e.g.
  // "01-08" for two merged EV Charger nodes), so it's matched back to a group first; any member
  // works as the representative since every member in a group shares the same rating/current.
  const selectedEquipmentNode = equipmentOptionGroups.find(g => combinedGroupLabel(g.members) === equipmentName)?.representative;
  // Dual Circuit (two circuits sharing one conduit run) only applies to a Level 2 (2-pole)
  // charger — a Level 3/DC Fast charger is always its own dedicated single circuit.
  const selectedChargerIsLevel3 = selectedEquipmentNode?.kind === 'evCharger' && selectedEquipmentNode.chargerPoles === 3;
  const panelOwnLoadCurrent = (() => {
    if (!selectedEquipmentNode || (selectedEquipmentNode.kind !== 'panel' && selectedEquipmentNode.kind !== 'subPanel')) return null;
    // Breaker Rating (Equipment Details) is now auto-sized from whatever actually feeds THIS
    // node — a Sub Panel's own chargers, or a Panel's sum of its Sub Panels' breakers — so once
    // it's set, it's the authoritative, already-NEC-240.6(A)-rounded current for this equipment's
    // own feeder, and takes priority over re-deriving current here. Falls back to summing direct
    // chargers only when Breaker Rating hasn't been entered/computed yet.
    if (selectedEquipmentNode.breakerRatingAmps !== undefined) return selectedEquipmentNode.breakerRatingAmps;
    const e03Nodes = layouts.find(l => l.name === 'E-03')?.sldEquipment?.nodes || [];
    const directChargers = e03Nodes.filter(n => n.kind === 'evCharger' && n.connectedToId === selectedEquipmentNode.id);
    if (directChargers.length === 0) return null;
    // Only Current-mode chargers are summed here — Power-mode chargers need the panel's own
    // voltage/phase to convert VA to amps correctly, not yet wired in.
    const currentModeChargers = directChargers.filter(n => (n.chargerInputMode || 'Current') === 'Current');
    if (currentModeChargers.length === 0) return null;
    return currentModeChargers.reduce((sum, n) => sum + (n.chargerCurrentAmps ?? 0) * (n.chargerCount ?? 1), 0);
  })();

  // Panel and EVSE Charger default their current from a matching OCPD panel (Panel -> the 'EV
  // Distribution Panel' OCPD, EVSE Charger -> the 'EV Charger' OCPD) when one exists. Cabinet and
  // Custom have no OCPD equivalent, so their current is always typed manually. Either way, Current
  // is always a plain editable field — typing a value overrides the default, and adding a tag
  // never requires an OCPD calc to exist first.
  const ocpdEquipmentType = equipmentType === 'Panel' ? 'EV Distribution Panel'
    : equipmentType === 'EVSE Charger' ? 'EV Charger'
    : undefined;
  const matchingOcpdCalcs = ocpdEquipmentType
    ? (layout.ocpdCalculations || []).filter(c => c.inputs.equipmentType === ocpdEquipmentType)
    : [];
  const latestMatchingOcpd = matchingOcpdCalcs[matchingOcpdCalcs.length - 1];

  // Same priority as panelOwnLoadCurrent/latestMatchingOcpd above, but for an ARBITRARY
  // node/type — reused by the saved-tag resync effect below to keep an already-saved tag's
  // current in step with equipment/OCPD data that changes after the tag was first created (e.g.
  // a Sub Panel's Breaker Rating gets upsized later), not just the live form.
  const resolveAutoCurrentForEquipment = (node: SldEquipmentNode | undefined, type: EquipmentType | undefined): number | null => {
    if (node && (node.kind === 'panel' || node.kind === 'subPanel')) {
      if (node.breakerRatingAmps !== undefined) return node.breakerRatingAmps;
      const directChargers = e03AllNodes.filter(n => n.kind === 'evCharger' && n.connectedToId === node.id);
      const currentModeChargers = directChargers.filter(n => (n.chargerInputMode || 'Current') === 'Current');
      if (currentModeChargers.length === 0) return null;
      return currentModeChargers.reduce((sum, n) => sum + (n.chargerCurrentAmps ?? 0) * (n.chargerCount ?? 1), 0);
    }
    const ocpdType = type === 'Panel' ? 'EV Distribution Panel' : type === 'EVSE Charger' ? 'EV Charger' : undefined;
    if (!ocpdType) return null;
    const matches = (layout.ocpdCalculations || []).filter(c => c.inputs.equipmentType === ocpdType);
    return matches.length > 0 ? matches[matches.length - 1].outputs.selectedAmpacity : null;
  };
  const currentFieldValue: number | '' = customCurrent !== ''
    ? customCurrent
    : (panelOwnLoadCurrent ?? latestMatchingOcpd?.outputs.selectedAmpacity ?? '');
  const computedCurrent = currentFieldValue === '' ? null : Number(currentFieldValue);

  // Equipment-specific fields, packaged for the saved tag's record. currentIsAuto tracks whether
  // customCurrent came from the live Custom Current field (manual) or was auto-derived — only an
  // auto value gets resynced later when the linked equipment's own current changes (see the
  // saved-tag resync effect below).
  const equipmentFields: Partial<CalculationInputs> = {
    equipmentType,
    equipmentName: equipmentName || undefined,
    customCurrent: computedCurrent !== null ? computedCurrent : undefined,
    currentIsAuto: customCurrent === ''
  };

  // Current-carrying conductor count is derived, not entered — total = hot (line) conductors +
  // the neutral, when this tag actually has one. Hots alone: 2 for a single-phase circuit
  // (120/240 and 208Y/120 are both single-phase in this project — same convention used in the
  // Single-Line Preview), 3 for a three-phase one (480Y/277, or a 3-pole/Level 3 EV Charger).
  // Falls back to the previous 3-phase-only assumption when no real equipment is selected
  // (generic Panel/EVSE Charger/Cabinet/Custom with no systemVoltage/chargerPoles to go on).
  // Neutral is added on top only when neutralOption isn't 'NONE' (e.g. present on a Panel/Sub
  // Panel feeder, or a Level 3 charger branch; absent on a Level 2 charger branch — see
  // defaultGroundNeutral above). Dual Circuit still doubles the whole hots+neutral total.
  const baseHotConductorCount = !selectedEquipmentNode ? 3
    : selectedEquipmentNode.kind === 'evCharger' ? ((selectedEquipmentNode.chargerPoles ?? 2) >= 3 ? 3 : 2)
    : selectedEquipmentNode.systemVoltage === '480Y/277' ? 3 : 2;
  const baseConductorCount = baseHotConductorCount + (neutralOption !== 'NONE' ? 1 : 0);
  // Dual Circuit only ever applies to a Level 2 charger (see selectedChargerIsLevel3) — gated
  // here too so a stale Dual Circuit selection left over from a previously-picked Level 2
  // charger can't silently double the conductor count once the equipment picker switches to a
  // Level 3 charger (whose Circuit Config field is hidden, but circuitConfig state persists).
  const derivedNumConductors = equipmentType === 'EVSE Charger' && circuitConfig === 'Dual Circuit' && !selectedChargerIsLevel3
    ? baseConductorCount * 2
    : baseConductorCount;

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
    circuitConfig: equipmentType === 'EVSE Charger' && !selectedChargerIsLevel3 ? circuitConfig : undefined,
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
    ? buildWireCalcHeaderPlain() + activeOutputs.rawOutputText
    : previewMode === 'all'
      ? buildWireCalcHeaderPlain() + sortedCalculations.map(c => c.outputs.rawOutputText).join('\n\n')
      : buildWireCalcHeaderPlain() + (previewCalc?.outputs.rawOutputText || activeOutputs.rawOutputText);
  const previewMTextValue = previewMode === 'live'
    ? buildWireCalcHeaderMText() + (activeOutputs.formattedMText || activeOutputs.rawOutputText)
    : previewMode === 'all'
      ? buildWireCalcHeaderMText() + sortedCalculations.map(c => c.outputs.formattedMText || c.outputs.rawOutputText).join('\n\n')
      : buildWireCalcHeaderMText() + (previewCalc?.outputs.formattedMText || previewCalc?.outputs.rawOutputText || activeOutputs.formattedMText || activeOutputs.rawOutputText);

  // Manually-edited text (if any) wins over the auto-computed value, so hand-applied bold/italic/
  // underline/color/size formatting from RichMtextEditor's toolbar sticks.
  const editableMText = manualMText ?? previewMTextValue;

  const handleMTextEdit = (next: string) => {
    setManualMText(next);
    const updated = [...layouts];
    updated[selectedLayoutIndex] = { ...layout, wireCalculationText: next };
    updateLayouts(updated, false);
    saveLispToDisk(updated);
  };

  // Synchronize layout table data and wire calculation notes when calculations list changes
  const syncLayoutData = (newCalcs: SavedCalculation[]) => {
    const grid = buildConduitTableGrid(newCalcs);

    // Combined text always follows tag ID order (1, 1A, 1B, 2...), not save order — header printed once, not per tag
    const notesText = newCalcs.length === 0
      ? ""
      : buildWireCalcHeaderMText() + sortByTagId(newCalcs).map(c => c.outputs.formattedMText || c.outputs.rawOutputText).join("\n\n");

    const updated = [...layouts];
    updated[selectedLayoutIndex] = {
      ...layout,
      calculations: newCalcs,
      conduitTableData: grid,
      wireCalculationText: notesText
    };

    updateLayouts(updated, false);
    saveLispToDisk(updated);
    setManualMText(null);
  };

  // Keeps every SAVED tag whose current is still auto-managed (currentIsAuto !== false) in sync
  // with whatever the linked equipment/OCPD says NOW — without this, a tag saved before e.g.
  // EVA/EVB's Breaker Rating got upsized would stay frozen at the old current forever, even
  // though the live form (and everything else fed from that same data) has already moved on.
  // Recomputes the tag's full output, not just the number, since a different current can change
  // conductor size/conduit fill too. A tag with no equipmentName (Cabinet/Custom, or a generic
  // Panel/EVSE Charger picked with no real equipment link) has nothing to resolve against and is
  // left alone, same as one the user has already typed a custom current into.
  const savedTagSyncKey = JSON.stringify({
    calcs: calculations.map(c => ({
      id: c.id, equipmentName: c.inputs.equipmentName, equipmentType: c.inputs.equipmentType,
      customCurrent: c.inputs.customCurrent, currentIsAuto: c.inputs.currentIsAuto
    })),
    e03: e03AllNodes.map(n => ({
      id: n.id, breakerRatingAmps: n.breakerRatingAmps, chargerCurrentAmps: n.chargerCurrentAmps,
      chargerCount: n.chargerCount, chargerInputMode: n.chargerInputMode, connectedToId: n.connectedToId
    })),
    ocpd: (layout.ocpdCalculations || []).map(c => ({ type: c.inputs.equipmentType, nodeId: c.inputs.equipmentNodeId, amps: c.outputs.selectedAmpacity }))
  });
  useEffect(() => {
    if (calculations.length === 0) return;
    let changed = false;
    const resynced = calculations.map(calc => {
      if (calc.inputs.currentIsAuto === false || !calc.inputs.equipmentName) return calc;
      const group = equipmentOptionGroups.find(g => combinedGroupLabel(g.members) === calc.inputs.equipmentName);
      const auto = resolveAutoCurrentForEquipment(group?.representative, calc.inputs.equipmentType);
      if (auto === null || auto === calc.inputs.customCurrent) return calc;
      changed = true;
      const newInputs: CalculationInputs = { ...calc.inputs, maxAcCurrent: auto, customCurrent: auto };
      return { ...calc, inputs: newInputs, outputs: calculateConductorSizing(newInputs) };
    });
    if (!changed) return;
    syncLayoutData(resynced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedTagSyncKey]);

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

    setEquipmentType('EVSE Charger');
    setEquipmentName('');
    setCustomCurrent('');
    setCircuitConfig('Single Circuit');
    setNeutralOption(defaultGroundNeutral('EVSE Charger').neutralOption);
    setNeutralSizeCustom('');
    setGroundType(defaultGroundNeutral('EVSE Charger').groundType);
    setGroundSize('');
    setGroundSizeOverride(false);
    setPreviewMode('all');

    syncLayoutData(updatedCalcs);
  };

  const handleNewTag = () => {
    setSelectedCalcId(null);
    setEquipmentType('EVSE Charger');
    setEquipmentName('');
    setCustomCurrent('');
    setCircuitConfig('Single Circuit');
    setNeutralOption(defaultGroundNeutral('EVSE Charger').neutralOption);
    setNeutralSizeCustom('');
    setGroundType(defaultGroundNeutral('EVSE Charger').groundType);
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
    // A tag whose current is still auto-managed loads back into the form as EMPTY (still
    // live/auto), not the frozen number — otherwise re-opening an auto tag for editing would
    // look identical to a manual override, and saving it again (even unchanged) would wrongly
    // flip currentIsAuto to false and freeze it right there.
    setCustomCurrent(calc.inputs.currentIsAuto === false && calc.inputs.customCurrent !== undefined ? calc.inputs.customCurrent : '');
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
    navigator.clipboard.writeText(editableMText);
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
    const newBlockText = buildWireCalcHeaderMText() + (activeOutputs.formattedMText || activeOutputs.rawOutputText);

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
    <div className={`bg-surface-2/90 border border-border rounded-2xl shadow-2xl flex flex-col ${compact ? "p-3 gap-3" : "p-5 gap-6"}`}>
      {/* Top Header */}
      <div className={`flex flex-col sm:flex-row sm:items-center justify-between border-b border-border gap-3 ${compact ? "pb-2" : "pb-4"}`}>
        <div className="flex items-center gap-3">
          <div className={`bg-ok/10 border border-ok/30 rounded-xl text-ok ${compact ? "p-1.5" : "p-2.5"}`}>
            <ShieldCheck className={compact ? "w-4 h-4" : "w-5 h-5"} />
          </div>
          <div>
            <h3 className={`font-bold text-ink flex items-center gap-2 ${compact ? "text-sm" : "text-base"}`}>
              Wire Sizing & Conductor Load Calculations
            </h3>
            {!compact && (
              <p className="text-xs text-ink-muted font-mono">
                Deterministic NEC 310 Wire Sizing Engine & MText Generator
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={handleApplyToLayout}
          className={`bg-ok hover:bg-ok text-white font-mono font-bold text-xs rounded-xl transition-all shadow-lg  flex items-center justify-center gap-2 shrink-0 ${compact ? "px-3 py-1.5" : "px-4 py-2"}`}
        >
          <FileText className="w-4 h-4" />
          Insert / Apply to Sheet E-03
        </button>
      </div>

      <div className={`grid grid-cols-1 lg:grid-cols-12 min-h-0 flex-1 ${compact ? "gap-3" : "gap-6"}`}>
        {/* Parameters Form & Sizing runs (Left 6 Columns) */}
        <div className={`lg:col-span-6 flex flex-col overflow-y-auto pr-1 scrollbar-thin scrollbar-thumb-border ${compact ? "gap-2.5" : "gap-5"}`}>

          {/* Form panel */}
          <form onSubmit={handleSaveCalculation} className={`bg-surface-2/60 border border-border/80 rounded-xl flex flex-col shadow-xl ${compact ? "p-3 gap-2.5" : "p-5 gap-4"}`}>
            <div className="flex items-center justify-between border-b border-border/50 pb-2">
              <h3 className="text-xs font-mono font-bold text-ok uppercase tracking-wider flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5" />
                {selectedCalcId ? 'Edit Tag' : 'New Tag'}
              </h3>
              {selectedCalcId && (
                <button
                  type="button"
                  onClick={handleNewTag}
                  className="text-[10px] font-mono text-gold hover:underline"
                >
                  Clear Edit
                </button>
              )}
            </div>

            {/* ───────────────────────── INPUTS — fields you fill in ───────────────────────── */}
            <p className="text-[10px] uppercase font-mono font-bold text-ink-muted tracking-widest">Inputs</p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">
                  Tag ID <span className="text-ok normal-case">{selectedCalc ? '(editing)' : '(auto)'}</span>
                </label>
                <input
                  type="text"
                  readOnly
                  value={tagId}
                  title="Right-click a saved tag below to rename it"
                  className="w-full bg-surface-2 border border-border/50 px-2.5 py-1.5 rounded text-ok text-xs font-mono focus:outline-none cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">Equipment</label>
                <select
                  value={newEquipmentNodes.length > 0
                    // Resolve to the GROUP's representative id, not just any node matching the
                    // stored name — a non-representative member's id was deliberately dropped
                    // from the option list above, so selecting it directly would leave the
                    // dropdown showing blank.
                    ? (equipmentOptionGroups.find(g => combinedGroupLabel(g.members) === equipmentName)?.representative.id ?? '')
                    : equipmentType}
                  onChange={e => {
                    let newType: EquipmentType;
                    let chargerPoles: 2 | 3 | undefined;
                    let nodeKind: SldEquipmentKind | undefined;
                    if (newEquipmentNodes.length > 0) {
                      const group = equipmentOptionGroups.find(g => g.representative.id === e.target.value);
                      if (!group) return;
                      newType = equipmentTypeForKind(group.representative.kind);
                      chargerPoles = group.representative.chargerPoles;
                      nodeKind = group.representative.kind;
                      setEquipmentName(combinedGroupLabel(group.members));
                    } else {
                      newType = e.target.value as EquipmentType;
                    }
                    setEquipmentType(newType);
                    const { groundType: newGroundType, neutralOption: newNeutralOption } = defaultGroundNeutral(newType, chargerPoles, nodeKind);
                    setGroundType(newGroundType);
                    setNeutralOption(newNeutralOption);
                    setGroundSizeOverride(false);
                  }}
                  className="w-full bg-surface-2 border border-border/80 px-2.5 py-1.5 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono font-bold"
                >
                  {newEquipmentNodes.length > 0 ? (
                    <>
                      <option value="">Select equipment…</option>
                      {equipmentOptionGroups.map(({ representative: n, members }) => {
                        const label = combinedGroupLabel(members);
                        const kindLabel = KIND_LABELS[n.kind];
                        const suffix = label !== kindLabel && !label.startsWith(`${kindLabel} `) ? ` (${kindLabel})` : '';
                        return (
                          <option key={n.id} value={n.id}>{label}{suffix}</option>
                        );
                      })}
                    </>
                  ) : (
                    EQUIPMENT_TYPES.map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {/* Equipment-specific fields — vary by selected equipment type. Dual Circuit only
                ever applies to a Level 2 charger, so this is hidden entirely for a Level 3/DC
                Fast selection (always its own dedicated single circuit). */}
            {equipmentType === 'EVSE Charger' && !selectedChargerIsLevel3 && (
              <div className="bg-surface-2/40 border border-border/60 rounded-lg p-3">
                <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">Circuit Config</label>
                <select
                  value={circuitConfig}
                  onChange={e => setCircuitConfig(e.target.value as 'Single Circuit' | 'Dual Circuit')}
                  className="w-full bg-surface-2 border border-border/80 px-2.5 py-1.5 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono font-bold"
                >
                  <option value="Single Circuit">Single Circuit</option>
                  <option value="Dual Circuit">Dual Circuit</option>
                </select>
              </div>
            )}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">Conductor Material</label>
                <select
                  value={material}
                  onChange={e => setMaterial(e.target.value as any)}
                  className="w-full bg-surface-2 border border-border/80 px-2.5 py-1.5 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono font-bold"
                >
                  <option value="Aluminum">Aluminum (Al)</option>
                  <option value="Copper">Copper (Cu)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">Ground Type</label>
                <select
                  value={groundType}
                  onChange={e => {
                    setGroundType(e.target.value as 'GEC' | 'EGC' | 'NONE');
                    setGroundSizeOverride(false);
                  }}
                  className="w-full bg-surface-2 border border-border/80 px-2.5 py-1.5 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono font-bold"
                >
                  <option value="EGC">EGC — Equipment Ground</option>
                  <option value="GEC">GEC — Grounding Electrode</option>
                  <option value="NONE">NONE</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">Neutral Type</label>
                <select
                  value={neutralOption}
                  onChange={e => setNeutralOption(e.target.value as 'NONE' | 'Same as conductor' | 'Custom')}
                  className="w-full bg-surface-2 border border-border/80 px-2.5 py-1.5 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono font-bold"
                >
                  <option value="NONE">NONE</option>
                  <option value="Same as conductor">Same as Phase</option>
                  <option value="Custom">Custom Size</option>
                </select>
              </div>
            </div>

            {neutralOption === 'Custom' && (
              <div>
                <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">Custom Neutral Size</label>
                <input
                  type="text"
                  value={neutralSizeCustom}
                  onChange={e => setNeutralSizeCustom(e.target.value)}
                  className="w-full bg-surface-2 border border-border/80 px-2.5 py-1.5 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono"
                />
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="autoUpsize"
                checked={autoUpsize}
                onChange={e => setAutoUpsize(e.target.checked)}
                className="rounded bg-surface-2 border-border text-ok focus:ring-0 cursor-pointer"
              />
              <label htmlFor="autoUpsize" className="text-[10px] uppercase font-mono font-semibold text-ink-muted cursor-pointer select-none">Auto-upsize wire</label>
            </div>

            {/* ───────────────────────── AUTO-CALCULATED — derived, read-only ───────────────────────── */}
            <div className="border-t border-border/50 pt-3 flex flex-col gap-3">
              <p className="text-[10px] uppercase font-mono font-bold text-ok tracking-widest">Auto-Calculated</p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">
                    Max AC Current (A) {customCurrent !== ''
                      ? <span className="text-gold normal-case">(custom)</span>
                      : panelOwnLoadCurrent !== null
                        ? <span className="text-ok normal-case">(from this panel's Breaker Rating — edit to override)</span>
                        : ocpdEquipmentType !== undefined && latestMatchingOcpd !== undefined
                          ? <span className="text-ok normal-case">(from OCPD — edit to override)</span>
                          : <span className="text-gold normal-case">(custom)</span>}
                  </label>
                  <input
                    type="number"
                    required
                    value={currentFieldValue}
                    onChange={e => setCustomCurrent(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full bg-surface-2 border border-border/50 px-2.5 py-1.5 rounded text-ok text-xs font-mono font-bold focus:outline-none focus:border-ok"
                  />
                  {panelOwnLoadCurrent === null && ocpdEquipmentType !== undefined && latestMatchingOcpd === undefined && (
                    <p className="text-[9px] font-mono text-gold mt-1.5">
                      No "{ocpdEquipmentType}" OCPD panel applied yet, this equipment has no Breaker Rating set in Equipment Details, and it has no directly-connected EV Chargers with a Current-mode rating — type a current above, set a Breaker Rating in Equipment Details, or go to the OCPD tab and click "Apply to CAD Sheet".
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">Ambient Temp (°C)</label>
                  <input
                    type="text"
                    readOnly
                    value={maxAmbientTemp !== undefined ? maxAmbientTemp : ''}
                    className="w-full bg-surface-2 border border-border/50 px-2.5 py-1.5 rounded text-ok text-xs font-mono focus:outline-none cursor-not-allowed"
                  />
                  {maxAmbientTemp === undefined && (
                    <p className="text-[9px] font-mono text-gold mt-1">Set in Input Tab → General Inputs → Site Conditions</p>
                  )}
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">Parallel Feeders (P)</label>
                  <input
                    type="text"
                    readOnly
                    value={activeOutputs.effectiveParallelFeeders}
                    className="w-full bg-surface-2 border border-border/50 px-2.5 py-1.5 rounded text-ok text-xs font-mono font-bold focus:outline-none cursor-not-allowed"
                  />
                  {activeOutputs.effectiveParallelFeeders > 1 && (
                    <p className="text-[9px] font-mono text-gold mt-1">Split — single run &gt; 500 KCMIL</p>
                  )}
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">No. of Conductors</label>
                  <input
                    type="text"
                    readOnly
                    value={derivedNumConductors}
                    className="w-full bg-surface-2 border border-border/50 px-2.5 py-1.5 rounded text-ok text-xs font-mono font-bold focus:outline-none cursor-not-allowed"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center justify-between text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">
                    <span>Ground Size</span>
                    {groundType !== 'NONE' && (groundSizeOverride ? (
                      <button
                        type="button"
                        onClick={() => { setGroundSizeOverride(false); setGroundSize(''); }}
                        className="text-gold normal-case hover:underline"
                      >
                        Reset to Auto
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => { setGroundSize(activeOutputs.groundSize); setGroundSizeOverride(true); }}
                        className="text-ink-muted hover:text-ok normal-case flex items-center gap-1"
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
                    className={`w-full border px-2.5 py-1.5 rounded text-xs font-mono focus:outline-none ${
                      groundType !== 'NONE' && groundSizeOverride
                        ? 'bg-surface-2 border-border/80 text-ink focus:border-ok'
                        : 'bg-surface-2 border-border/50 text-ok cursor-not-allowed'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5">Neutral Size</label>
                  <input
                    type="text"
                    readOnly
                    value={neutralOption === 'NONE' ? 'NONE' : neutralOption === 'Same as conductor' ? activeOutputs.z : (neutralSizeCustom || '—')}
                    className="w-full bg-surface-2 border border-border/50 px-2.5 py-1.5 rounded text-ok text-xs font-mono focus:outline-none cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            {isFormIncomplete && (
              <p className="text-[10px] font-mono text-gold text-center -mb-1">
                {maxAmbientTemp === undefined
                  ? 'Set Maximum Temperature first: Input Tab → General Inputs → Site Conditions'
                  : 'Enter a Current (A) value above first'}
              </p>
            )}
            <button
              type="submit"
              disabled={isFormIncomplete}
              title={
                maxAmbientTemp === undefined
                  ? 'Set Maximum Temperature first: Input Tab → General Inputs → Site Conditions'
                  : computedCurrent === null
                    ? 'Enter a Current (A) value above first'
                    : undefined
              }
              className="w-full py-2 bg-ok hover:bg-ok disabled:bg-surface-2 disabled:text-ink-muted text-white rounded-lg font-mono font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all shadow-md  mt-1"
            >
              <Plus className="w-4 h-4" />
              {selectedCalcId ? 'Update Tag' : 'Add Tag'}
            </button>
          </form>

        </div>

        {/* Live Output & Visual LISP Preview (Right 6 Columns) */}
        <div className={`lg:col-span-6 flex flex-col ${compact ? "gap-2.5" : "gap-4"}`}>
          {/* Tag list — one row per saved tag, plus Live (current form) and All Tags (combined) */}
          <div className="flex flex-col gap-1 max-h-[220px] overflow-y-auto pr-0.5">
            <button
              type="button"
              onClick={() => setPreviewMode('live')}
              className={`w-full text-left px-2.5 py-1 text-[10px] font-mono font-bold rounded-lg border transition-all ${
                previewMode === 'live'
                  ? 'bg-ok text-white border-ok'
                  : 'bg-surface-2 text-ink-muted border-border hover:text-ink'
              }`}
            >
              Live
            </button>
            {sortedCalculations.length > 0 && (
              <button
                type="button"
                onClick={() => setPreviewMode('all')}
                className={`w-full text-left px-2.5 py-1 text-[10px] font-mono font-bold rounded-lg border transition-all ${
                  previewMode === 'all'
                    ? 'bg-ok text-white border-ok'
                    : 'bg-surface-2 text-ink-muted border-border hover:text-ink'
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
                className={`w-full px-2.5 py-1 rounded-lg border transition-all flex items-center gap-2 cursor-pointer ${
                  isActiveTab
                    ? 'bg-ok-tint/30 border-ok/60'
                    : 'bg-surface-2 border-border hover:border-border'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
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
                      className="bg-surface-2 border border-ok/60 rounded px-1.5 py-0.5 text-[10px] font-mono font-bold text-ink w-16 focus:outline-none shrink-0"
                    />
                  ) : (
                    <span
                      className={`text-[10px] font-mono font-bold flex items-center gap-1 shrink-0 ${isActiveTab ? 'text-white' : 'text-ink'}`}
                      onContextMenu={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        setEditingTagValue(calc.inputs.tagId);
                        setEditingTagCalcId(calc.id);
                      }}
                    >
                      TAG {calc.inputs.tagId}
                      <button
                        type="button"
                        title="Rename tag"
                        onClick={e => {
                          e.stopPropagation();
                          setEditingTagValue(calc.inputs.tagId);
                          setEditingTagCalcId(calc.id);
                        }}
                        className="text-ink-muted hover:text-ok transition-all"
                      >
                        <Pencil className="w-2.5 h-2.5" />
                      </button>
                    </span>
                  )}
                  <span className="text-[9px] font-mono text-ink-muted truncate">
                    {calc.inputs.equipmentType || 'Panel'} &bull; <span className="text-ok font-bold">{calc.outputs.z}</span> {calc.inputs.material} &bull; GND <span className="text-ink font-bold">{calc.outputs.groundSize || '—'}</span> ({calc.outputs.groundType || 'EGC'})
                  </span>
                </div>
                <button
                  type="button"
                  title="Delete Tag"
                  onClick={(e) => { e.stopPropagation(); handleDelete(calc.id); }}
                  className="text-ink-muted hover:text-danger transition-all shrink-0"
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
              className="w-full px-2.5 py-1 text-[10px] font-mono font-bold rounded-lg border border-dashed border-border text-ink-muted hover:text-ok hover:border-ok/50 transition-all flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              Add Tag
            </button>
          </div>

          {!hidePreview && (
            <>
              {/* Main Output Preview Card */}
              <div className={`bg-surface-2/90 border border-ok/40 rounded-xl flex flex-col gap-3 shadow-xl ${compact ? "p-2.5" : "p-4"}`}>
                <div className="flex items-center justify-between border-b border-border pb-2">
                  <span className="text-xs font-bold font-mono text-ok uppercase flex items-center gap-1.5">
                    <Info className="w-4 h-4 text-ok" />
                    {previewMode === 'live' ? 'Live Electrical Calculation Output' : previewMode === 'all' ? 'All Tags — Combined Output' : 'Saved Tag Output'}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyPlain}
                    className="px-2.5 py-1 bg-surface-2 hover:bg-surface-2 text-ink font-mono text-xs rounded transition-all flex items-center gap-1 border border-border"
                  >
                    {copiedPlain ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedPlain ? "Copied!" : "Copy Text"}
                  </button>
                </div>

                {/* Rendered Text Box */}
                <div className={`bg-surface-2 border border-border rounded-xl font-mono text-xs text-ink leading-relaxed tracking-wide select-all overflow-y-auto ${compact ? "p-2.5 max-h-[180px]" : "p-4 max-h-[300px]"}`}>
                  <pre className="whitespace-pre-wrap">{previewRawText}</pre>
                </div>
              </div>

              {/* Formatted AutoLISP MText Code Box — collapsed by default, only needed when pasting into BricsCAD */}
              <div className={`bg-surface-2/60 border border-border rounded-xl flex flex-col gap-2 ${compact ? "p-2.5" : "p-4"}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold font-mono text-ink uppercase flex items-center gap-1">
                    Visual LISP MText Output (AutoCAD / BricsCAD Format)
                  </span>
                  <div className="flex items-center gap-1.5">
                    {showLispCode && (
                      <button
                        type="button"
                        onClick={handleCopyMText}
                        className="px-2.5 py-1 bg-surface-2 hover:bg-surface-2 text-ink font-mono text-xs rounded transition-all flex items-center gap-1 border border-border"
                      >
                        {copiedMText ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedMText ? "Copied!" : "Copy LISP MText"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowLispCode(v => !v)}
                      className="px-2.5 py-1 bg-surface-2 hover:bg-surface-2 text-ink font-mono text-xs rounded transition-all border border-border"
                    >
                      {showLispCode ? "Hide" : "Show LISP MText"}
                    </button>
                  </div>
                </div>
                {showLispCode && (
                  <RichMtextEditor
                    value={editableMText}
                    onChange={handleMTextEdit}
                    rows={compact ? 3 : 6}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
