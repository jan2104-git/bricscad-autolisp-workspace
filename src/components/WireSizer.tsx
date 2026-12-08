import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { LayoutConfig } from '../utils/lispGenerator';
import { CalculationInputs, SavedCalculation, EquipmentType, CodeYear, SavedOcpdCalculation } from '../types/nec';
import { SldEquipmentKind, SldEquipmentNode } from '../types/sld';
import { calculateConductorSizing, buildConduitTableGrid, sortByTagId, getNextTagId, compareTagIds, buildWireCalcHeaderPlain, buildWireCalcHeaderMText, DEFAULT_UTILITY_INSTALL_NOTE } from '../utils/necCalculator';
import { computeEvChargerUnitRanges, formatChargerRange } from '../utils/sldTopology';
import { CONDUIT_TYPES, CONDUIT_TYPE_LABELS, ConduitType, copperAmpacityTable, aluminumAmpacityTable } from '../utils/necTables';
import { Plus, Trash2, FileText, Copy, Check, Pencil, AlertTriangle, RefreshCcw } from 'lucide-react';
import RichMtextEditor from './RichMtextEditor';
import Button from './ui/Button';

const KIND_LABELS: Record<SldEquipmentKind, string> = {
  transformer: 'Transformer',
  stepUpTransformer: 'Step-Up Transformer',
  stepDownTransformer: 'Step-Down Transformer',
  ctCabinet: 'CT Cabinet',
  panel: 'Panel',
  subPanel: 'Sub Panel',
  evCharger: 'EV Charger',
  utilityMeter: 'Utility Meter',
  acDisconnect: 'AC Disconnect'
};

// Grounding-default category a real Equipment Details node maps to — panels/sub panels behave
// like "Panel" (neutral, no separate ground), EV Chargers like "EVSE Charger" (ground, no
// neutral); Transformer doesn't fit either pattern so it falls back to "Custom".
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
  onNavigateToMaxAmbientTemp?: () => void; // Jumps straight to Input Tab > General Inputs > Site Conditions > Maximum Temperature when this field is still empty
  // When provided, the Ambient Temp field below becomes directly editable here instead of a
  // read-only "click to go to General Inputs" field — lets a UAT tester locked out of General
  // Inputs (Electrical Calculations-only tester links) still set this without needing that tab.
  onMaxAmbientTempChange?: (value: number | undefined) => void;
  // OCPD tab's saved results for whichever sheet IT currently has selected — the OCPD and Wire
  // Size tabs track their own active sheet independently, so this can differ from `layout` below.
  // Shown alongside the Wire Calc preview so both calculations are visible together on the right,
  // and used as a fallback source for Max Current's auto-fill (see matchingOcpdCalcs below) so a
  // just-applied OCPD calc is picked up even when the two tabs happen to be on different sheets.
  ocpdCalculations?: SavedOcpdCalculation[];
  // When provided, the tag list + OCPD/Wire preview column is portaled into this DOM node instead
  // of rendering inline next to the form — lets the caller pin it in a fixed sidebar (e.g. the
  // Electric Calculations tab's sticky 1/3-width preview pane) while the form scrolls elsewhere.
  // Falls back to rendering inline in its normal spot when omitted/null.
  previewPortalEl?: HTMLElement | null;
  // Which card(s) the portaled preview shows — lets the sidebar track the caller's current step
  // (OCPD step -> just the OCPD Preview card, Wire Size step -> just the Wire Calc preview card)
  // instead of always showing both. Omitted/undefined shows both, same as before.
  previewSection?: "ocpd" | "wiresize";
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
  hidePreview,
  onNavigateToMaxAmbientTemp,
  onMaxAmbientTempChange,
  ocpdCalculations,
  previewPortalEl,
  previewSection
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

  // The label shown/stored for a group of equipment nodes sharing one Tag ID — a single member
  // just uses its own label; a group of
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
  const [conductorSize, setConductorSize] = useState('');
  const [conductorSizeOverride, setConductorSizeOverride] = useState(false);
  const [parallelFeeders, setParallelFeeders] = useState(1);
  const [parallelFeedersOverride, setParallelFeedersOverride] = useState(false);
  const [conduitType, setConduitType] = useState<ConduitType>('PVC Sch 40');
  const [autoUpsize, setAutoUpsize] = useState(true);
  // Same "installed by utility/others, not sized by this tool" flag Conduit Schedule already has
  // (CalculationInputs.installedByOthers/installedByOthersNote) — surfaced here too since Wire
  // Size is where a tag's own printed calculation text is built; checking it swaps that tag's
  // WIRE SIZING block for the note instead (see calculateConductorSizingSingle).
  const [installedByOthers, setInstalledByOthers] = useState(false);
  const [installedByOthersNote, setInstalledByOthersNote] = useState('');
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
  const [previewMode, setPreviewMode] = useState<'live' | 'all' | string>('all');

  // Tag ID inline rename state — right-click a saved tag's label to edit it directly
  const [editingTagCalcId, setEditingTagCalcId] = useState<string | null>(null);
  const [editingTagValue, setEditingTagValue] = useState('');

  // Toggles the free-text entry next to the Tag picker buttons — for a Tag ID that isn't already
  // in Equipment Details or a saved Wire Sizer tag yet.
  const [showCustomTagInput, setShowCustomTagInput] = useState(false);

  // Tag ID defaults to auto-assigned (next plain number for a new tag, or the existing tag's
  // own ID while editing one) but is directly editable below — typing a custom value overrides
  // it, and saving an edited tag renames it the same way the saved-tag list's right-click rename
  // does. tagIdOverride resets to null (falls back to the auto value) on New Tag / after Save /
  // when selecting a different saved tag to edit.
  const selectedCalc = calculations.find(c => c.id === selectedCalcId);
  const nextTagId = getNextTagId(calculations.map(c => c.inputs.tagId));
  const tagId = selectedCalc ? selectedCalc.inputs.tagId : nextTagId;
  const [tagIdOverride, setTagIdOverride] = useState<string | null>(null);
  const effectiveTagId = tagIdOverride !== null ? tagIdOverride : tagId;

  // Every Tag ID already entered somewhere — either on equipment in Equipment Details (E-03),
  // e.g. "1", "2", "E", or on an already-saved Wire Sizer tag itself — so a new/edited tag can be
  // pinned to a Tag ID that's already in use instead of typing it blind. Sorted the same
  // numeric-then-letter way saved tags themselves sort (compareTagIds), not plain string order.
  const equipmentDetailsTagIds = Array.from(
    new Set(e03AllNodes.map(n => (n.tagName || '').trim()).filter(t => t !== ''))
  ).sort(compareTagIds);
  const enteredTagIds = Array.from(
    new Set([...equipmentDetailsTagIds, ...calculations.map(c => c.inputs.tagId.trim()).filter(t => t !== '')])
  ).sort(compareTagIds);

  // On first open, default the Tag picker to the first entered tag instead of leaving every
  // button unselected (the auto-assigned next tag ID rarely matches a real equipment tag, so
  // nothing in the picker would otherwise appear active) — same effect as if the user had
  // clicked that first button themselves.
  useEffect(() => {
    if (tagIdOverride === null && !selectedCalcId && enteredTagIds.length > 0) {
      setTagIdOverride(enteredTagIds[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Button label for a Tag ID in the picker below — the real equipment name(s) sharing that tag
  // when any exist (same grouping saved tags use), else just the bare Tag ID.
  const tagButtonLabel = (id: string): string => {
    const nodesForTag = e03AllNodes.filter(n => (n.tagName || '').trim() === id);
    return nodesForTag.length > 0 ? combinedGroupLabel(nodesForTag) : id;
  };

  // The real Equipment Details node(s) whose own Tag ID matches this tag's Tag ID — this is what
  // "Equipment Connection" shows/derives from below, replacing the old manual Equipment picker:
  // a wire-sizing tag is tied to whatever equipment already carries the same physical Tag ID in
  // Equipment Details, not a separately-chosen equipment. Used to size ITS OWN feeder current from
  // ITS OWN load, so MDP/EVA/EVB each get their own real current instead of all Panels sharing one
  // global OCPD number. Any member works as the representative since every member sharing a Tag ID
  // is the same physical equipment (or an identically-rated group of it).
  const linkedEquipmentNodes = newEquipmentNodes.length > 0
    ? e03AllNodes.filter(n => (n.tagName || '').trim() !== '' && (n.tagName || '').trim() === effectiveTagId.trim())
    : [];
  // A Utility Meter shares its downstream equipment's Tag ID (see computeAutoWireTags in
  // sldTopology.ts — a meter is a pass-through, not its own circuit boundary), so a group can
  // contain both a meter and the panel it feeds. Prefer the non-meter member as the
  // representative — otherwise array order alone could pick the meter, which has no
  // breakerRatingAmps/current of its own, silently breaking panelOwnLoadCurrent below. Falls back
  // to the meter itself only when it's the sole member (e.g. no downstream equipment tagged yet).
  const selectedEquipmentNode = linkedEquipmentNodes.find(n => n.kind !== 'utilityMeter') || linkedEquipmentNodes[0];
  // Dual Circuit (two circuits sharing one conduit run) only applies to a Level 2 (2-pole)
  // charger — a Level 3/DC Fast charger is always its own dedicated single circuit.
  const selectedChargerIsLevel3 = selectedEquipmentNode?.kind === 'evCharger' && selectedEquipmentNode.chargerPoles === 3;
  // A Voltage Drop row (any sheet) sharing this same Tag ID and carrying a real Conductor Size —
  // the "Sync from Voltage Drop" button on the Conductor Size field below reads it directly, as a
  // manual escape hatch for when the automatic push the other direction (patchConductorSizeRow in
  // VoltageDropSchedule.tsx) doesn't find this tag: it matches by Termination TEXT against this
  // tag's own equipmentName, which can legitimately disagree for an EV Charger — Voltage Drop
  // groups charger rows by parent node while Wire Sizing's own combinedGroupLabel groups tags by
  // shared rating, so the same physical run can end up phrased differently on each side. Tag ID
  // is the one identifier both tabs actually derive from the same Equipment Details node, so it's
  // used here instead of that same fragile text match.
  const matchingVoltageDropRow = effectiveTagId.trim()
    ? layouts.flatMap(l => l.voltageDropRows || []).find(r =>
        (r.inputs.tagId || '').trim().toUpperCase() === effectiveTagId.trim().toUpperCase() && r.inputs.conductorSize
      )
    : undefined;
  const panelOwnLoadCurrent = (() => {
    // An EV Charger tag's Max Current always comes from the matching OCPD calc (below), never
    // from the charger node's own raw rating — OCPD applies the continuous-load factor and
    // NEC-240.6(A) rounding that a wire size must be based on.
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

  // Equipment Type/Name follow the Tag ID automatically when real Equipment Details data exists
  // (replaces the old manual Equipment picker) — picking/typing a Tag ID re-derives which
  // equipment it's linked to and resets Ground/Neutral to that equipment's sensible default, the
  // same way choosing from the old picker used to. Gated on tagIdOverride !== null so this only
  // fires from an actual Tag ID interaction, never right after loading an existing saved tag for
  // editing (handleSelect already restores that tag's own saved equipment/ground/neutral values).
  useEffect(() => {
    if (newEquipmentNodes.length === 0 || tagIdOverride === null) return;
    const rep = linkedEquipmentNodes[0];
    const newType: EquipmentType = rep ? equipmentTypeForKind(rep.kind) : 'Custom';
    setEquipmentType(newType);
    setEquipmentName(rep ? combinedGroupLabel(linkedEquipmentNodes) : '');
    const { groundType: newGroundType, neutralOption: newNeutralOption } = defaultGroundNeutral(newType, rep?.chargerPoles, rep?.kind);
    setGroundType(newGroundType);
    setNeutralOption(newNeutralOption);
    setGroundSizeOverride(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveTagId, tagIdOverride]);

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
  // Falls back to the OCPD tab's own currently-selected sheet (the `ocpdCalculations` prop) when
  // THIS Wire Size sheet has no matching calc of its own — otherwise a calc just applied while
  // the OCPD tab happened to be on a different E-03.x sheet silently never reaches here.
  const matchingOcpdCalcsFallback = ocpdEquipmentType
    ? (ocpdCalculations || []).filter(c => c.inputs.equipmentType === ocpdEquipmentType)
    : [];
  const latestMatchingOcpd = matchingOcpdCalcs[matchingOcpdCalcs.length - 1]
    ?? matchingOcpdCalcsFallback[matchingOcpdCalcsFallback.length - 1];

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
  // the neutral, when this tag actually has one. Hots alone: 2 for a genuinely single-phase
  // circuit (120/240 split-phase only), 3 for a three-phase one (208Y/120 and 480Y/277 are both
  // 3-phase WYE systems, or a 3-pole/Level 3 EV Charger) — same convention used in the
  // Single-Line Preview. Falls back to the previous 3-phase-only assumption when no real
  // equipment is selected (generic Panel/EVSE Charger/Cabinet/Custom with no systemVoltage/
  // chargerPoles to go on). Neutral is added on top only when neutralOption isn't 'NONE' (e.g.
  // present on a Panel/Sub Panel feeder, or a Level 3 charger branch; absent on a Level 2 charger
  // branch — see defaultGroundNeutral above). Dual Circuit still doubles the whole hots+neutral total.
  const baseHotConductorCount = !selectedEquipmentNode ? 3
    : selectedEquipmentNode.kind === 'evCharger' ? ((selectedEquipmentNode.chargerPoles ?? 2) >= 3 ? 3 : 2)
    : selectedEquipmentNode.systemVoltage === '120/240' ? 2 : 3;
  const baseConductorCount = baseHotConductorCount + (neutralOption !== 'NONE' ? 1 : 0);
  // Dual Circuit only ever applies to a Level 2 charger (see selectedChargerIsLevel3) — gated
  // here too so a stale Dual Circuit selection left over from a previously-picked Level 2
  // charger can't silently double the conductor count once the equipment picker switches to a
  // Level 3 charger (whose Circuit Config field is hidden, but circuitConfig state persists).
  const derivedNumConductors = equipmentType === 'EVSE Charger' && circuitConfig === 'Dual Circuit' && !selectedChargerIsLevel3
    ? baseConductorCount * 2
    : baseConductorCount;
  // NEC 310.15(E)(3): a 3-phase, 4-wire circuit's neutral is assumed non-current-carrying
  // (predominantly linear load) and left out of the ">3 conductors" ampacity adjustment factor —
  // only a genuinely 2-wire+neutral (single/split-phase) circuit's neutral carries full return
  // current and must still count there. Gated on baseHotConductorCount >= 3 rather than reading
  // derivedNumConductors directly, since that's already safe against Dual Circuit's doubling —
  // Dual Circuit only ever applies when baseHotConductorCount is 2 (a Level 2 charger), so this
  // branch and that doubling can never both apply to the same tag. See
  // CalculationInputs.derateNumConductors for how calculateConductorSizingSingle uses this.
  const derateNumConductors = (neutralOption !== 'NONE' && baseHotConductorCount >= 3)
    ? derivedNumConductors - 1
    : derivedNumConductors;

  // Compute live calculations
  const isFormIncomplete =
    computedCurrent === null ||
    maxAmbientTemp === undefined;

  // Parallel Feeders defaults to fully automatic: starts from a single run and lets
  // calculateConductorSizing raise it as needed to keep each run ≤ 500 kcmil. Editable via the
  // Parallel Feeders field's own Edit/Reset to Auto toggle, same convention as Conductor Size/
  // Ground Size above — e.g. to intentionally run a single 600 KCMIL conductor, or force more
  // runs than the auto-split would pick. Ambient temp is sourced from the project-wide Maximum
  // Temperature (Input Tab > General Inputs), not entered per tag.
  const activeInputs: CalculationInputs = {
    tagId: effectiveTagId || '1',
    maxAcCurrent: computedCurrent || 0,
    ambientTemp: maxAmbientTemp !== undefined ? maxAmbientTemp : 30,
    numConductors: derivedNumConductors,
    derateNumConductors,
    circuitConfig: equipmentType === 'EVSE Charger' && !selectedChargerIsLevel3 ? circuitConfig : undefined,
    material,
    parallelRuns: parallelFeedersOverride ? parallelFeeders : 1,
    parallelFeeders: parallelFeedersOverride ? parallelFeeders : 1,
    parallelFeedersManual: parallelFeedersOverride,
    neutralOption,
    neutralSizeCustom: neutralOption === 'Custom' ? neutralSizeCustom : undefined,
    groundType,
    groundSize: groundSizeOverride && groundSize ? groundSize : undefined,
    conductorSizeOverride: conductorSizeOverride && conductorSize ? conductorSize : undefined,
    conduitType,
    autoUpsize,
    installedByOthers,
    installedByOthersNote: installedByOthers ? installedByOthersNote : undefined,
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

  const handleSaveCalculation = (e: React.FormEvent) => {
    e.preventDefault();
    if (isFormIncomplete) return;

    // A Tag ID typed/picked here can already belong to another saved calculation (the Tag picker
    // above now redirects that case into editing it — see its onClick — but a hand-typed Custom
    // Tag ID can still land on one) — save() always resolves to updating THAT existing entry
    // instead of appending a second SavedCalculation sharing the same Tag ID, no matter how the
    // form got into this state. Falls back to a fresh id only when truly nothing else has this tag.
    const conflictingCalc = calculations.find(c => c.id !== selectedCalcId && c.inputs.tagId.trim() === effectiveTagId.trim());
    const targetId = selectedCalcId || conflictingCalc?.id || `calc-${Date.now()}`;
    const targetCreatedAt = (selectedCalcId ? selectedCalc : conflictingCalc)?.createdAt;

    // Persist the effective parallel-feeder count (may have been auto-increased to keep runs ≤ 500 kcmil)
    // so the conduit table's run count always matches the sized conductor.
    const newCalc: SavedCalculation = {
      id: targetId,
      inputs: {
        ...activeInputs,
        parallelFeeders: activeOutputs.effectiveParallelFeeders,
        parallelRuns: activeOutputs.effectiveParallelFeeders
      },
      outputs: { ...activeOutputs },
      createdAt: targetCreatedAt || new Date().toISOString()
    };

    let updatedCalcs: SavedCalculation[] = [];
    if (selectedCalcId || conflictingCalc) {
      updatedCalcs = calculations.map(c => c.id === targetId ? newCalc : c);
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
    setConductorSize('');
    setConductorSizeOverride(false);
    setParallelFeeders(1);
    setParallelFeedersOverride(false);
    setConduitType('PVC Sch 40');
    setTagIdOverride(null);
    setPreviewMode('all');
    setInstalledByOthers(false);
    setInstalledByOthersNote('');

    syncLayoutData(updatedCalcs);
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
    setTagIdOverride(null);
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
    setConductorSizeOverride(!!calc.inputs.conductorSizeOverride);
    setConductorSize(calc.inputs.conductorSizeOverride || '');
    setParallelFeedersOverride(!!calc.inputs.parallelFeedersManual);
    setParallelFeeders(calc.inputs.parallelFeeders || 1);
    setConduitType(calc.inputs.conduitType || 'PVC Sch 40');
    setAutoUpsize(calc.inputs.autoUpsize !== undefined ? calc.inputs.autoUpsize : true);
    setInstalledByOthers(!!calc.inputs.installedByOthers);
    setInstalledByOthersNote(calc.inputs.installedByOthersNote || '');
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

  // Tag list — kept with the form (not the preview) when portaled, so the sticky preview sidebar
  // is dedicated entirely to the OCPD/Wire Calc output instead of giving up space to tag
  // selection controls. Still bundled alongside the preview in the non-portaled fallback layout.
  const tagSelectorContent = sortedCalculations.length > 0 && (
    // Saved-tag cards — click to load one back into the form for editing/deleting. Only rendered
    // once at least one tag has been saved; the Live/All Tags preview-mode toggle and the
    // standalone "Add Tag" button were removed as redundant now that the Tag picker above the
    // form already covers starting/targeting a tag. Sits inline with the header (same row as the
    // title and Insert/Apply button), scrolling sideways instead of wrapping to its own row.
    <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
          {sortedCalculations.map(calc => {
            const isActiveTab = previewMode === calc.id || selectedCalcId === calc.id;
            return (
            <div
              key={calc.id}
              role="button"
              tabIndex={0}
              onClick={() => handleSelect(calc)}
              title={`${calc.inputs.tagId} — ${calc.inputs.equipmentType || 'Panel'} • ${calc.outputs.z} ${calc.inputs.material} • GND ${calc.outputs.groundSize || '—'} (${calc.outputs.groundType || 'EGC'})`}
              className={`shrink-0 px-2 py-1 rounded-lg border transition-all flex items-center gap-1.5 cursor-pointer ${
                isActiveTab
                  ? 'bg-ok-tint/30 border-ok/60'
                  : 'bg-surface-2 border-border hover:border-border'
              }`}
            >
              {editingTagCalcId === calc.id ? (
                <input
                  type="text"
                  autoFocus
                  value={editingTagValue}
                  onClick={e => e.stopPropagation()}
                  onChange={e => setEditingTagValue(e.target.value.toUpperCase())}
                  onBlur={() => { handleRenameTag(calc.id, editingTagValue); setEditingTagCalcId(null); }}
                  onKeyDown={e => {
                    if (e.key === 'Enter') { handleRenameTag(calc.id, editingTagValue); setEditingTagCalcId(null); }
                    if (e.key === 'Escape') setEditingTagCalcId(null);
                  }}
                  className="bg-surface-2 border border-ok/60 rounded px-1.5 py-0.5 text-[10px] font-mono font-bold text-ink w-16 focus:outline-none shrink-0"
                />
              ) : (
                <span
                  className={`text-[10px] font-mono font-bold flex items-center gap-1 shrink-0 whitespace-nowrap ${isActiveTab ? 'text-white' : 'text-ink'}`}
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
    </div>
  );

  // OCPD/Wire preview only — extracted so it can be rendered either inline (Right 6 Columns,
  // default) or portaled into a caller-provided sticky sidebar (previewPortalEl) without
  // duplicating this JSX in both branches.
  const previewOnlyContent = (
    <>
      {!hidePreview && (
        <>
          {/* OCPD Preview — only when the caller's current step is OCPD (previewSection), or
              when no step is being tracked at all (previewSection undefined -> show both, same
              as before). */}
          {previewSection !== "wiresize" && ocpdCalculations && ocpdCalculations.length > 0 && (
            <div className={`preview-card border rounded-xl flex flex-col gap-2 shadow-xl shrink-0 ${compact ? "p-2" : "p-2.5"}`}>
              {/* Redundant with the sidebar's own "OCPD Preview" header when previewSection is
                  scoped to just OCPD — only shown when both cards are displayed together
                  (previewSection undefined), where it's needed to tell the two apart. */}
              {previewSection !== "ocpd" && (
                <span className="text-xs font-bold font-mono text-ink uppercase border-b border-border pb-1.5">OCPD Preview</span>
              )}
              {/* Sized naturally to its content — the sidebar's own outer wrapper is the single
                  scrollbar for this whole pane, so this card doesn't need its own independent
                  scroll (which previously either clipped the last line or double-scrolled). */}
              <div className={`bg-surface-2 border border-border rounded-xl font-mono text-xs text-ink leading-relaxed tracking-wide select-all ${compact ? "p-2" : "p-2.5"}`}>
                <pre className="whitespace-pre-wrap">{ocpdCalculations.map(c => c.outputs.plainSummaryText).join('\n\n')}</pre>
              </div>
            </div>
          )}
          {/* Main Output Preview Card — only when the caller's current step is Wire Size, or
              when no step is being tracked (previewSection undefined -> show both). */}
          {previewSection !== "ocpd" && (
          <div className={`preview-card border rounded-xl flex flex-col gap-2 shadow-xl shrink-0 ${compact ? "p-2" : "p-2.5"}`}>
            <div className="flex items-center justify-end border-b border-border pb-1.5">
              <button
                type="button"
                onClick={handleCopyPlain}
                className="px-2 py-0.5 bg-surface-2 hover:bg-surface-2 text-ink font-mono text-xs rounded transition-all flex items-center gap-1 border border-border"
              >
                {copiedPlain ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedPlain ? "Copied!" : "Copy Text"}
              </button>
            </div>

            {/* Rendered Text Box — sized naturally, same reason as the OCPD card above. */}
            <div className={`bg-surface-2 border border-border rounded-xl font-mono text-xs text-ink leading-relaxed tracking-wide select-all ${compact ? "p-2" : "p-2.5"}`}>
              <pre className="whitespace-pre-wrap">{previewRawText}</pre>
            </div>
          </div>
          )}
        </>
      )}
    </>
  );

  // Inputs table fields — built as a flat list (not fixed JSX pairs) so the 2-per-row table below
  // packs tightly no matter which conditional fields (Circuit Config, Custom Neutral Size) are
  // present: a fixed-position pairing left Conductor Material alone with half a row of empty
  // space whenever Circuit Config was hidden, instead of shifting up to fill the gap.
  const inputFields: { label: React.ReactNode; control: React.ReactNode }[] = [];
  if (equipmentType === 'EVSE Charger' && !selectedChargerIsLevel3) {
    inputFields.push({
      label: 'Circuit Config',
      control: (
        <select
          value={circuitConfig}
          onChange={e => setCircuitConfig(e.target.value as 'Single Circuit' | 'Dual Circuit')}
          className="w-full bg-surface-2 border border-border/80 px-2.5 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono font-bold"
        >
          <option value="Single Circuit">Single Circuit</option>
          <option value="Dual Circuit">Dual Circuit</option>
        </select>
      )
    });
  }
  inputFields.push({
    label: 'Conductor Material',
    control: (
      <div className="grid grid-cols-2 gap-1 bg-surface-2 p-0.5 rounded-lg border border-border/80">
        {(['Copper', 'Aluminum'] as const).map(m => (
          <button
            key={m}
            type="button"
            onClick={() => setMaterial(m)}
            title={m === 'Copper' ? 'Copper (Cu)' : 'Aluminum (Al)'}
            className={`px-2 py-1 rounded font-mono font-bold text-[10px] transition-all cursor-pointer ${
              material === m
                ? 'option-block-opened'
                : 'bg-surface-2/60 text-ink-muted option-block-hovered border border-transparent'
            }`}
          >
            {m === 'Copper' ? 'Cu' : 'Al'}
          </button>
        ))}
      </div>
    )
  });
  inputFields.push({
    label: 'Ground Type',
    control: (
      <select
        value={groundType}
        onChange={e => {
          setGroundType(e.target.value as 'GEC' | 'EGC' | 'NONE');
          setGroundSizeOverride(false);
        }}
        className="w-full bg-surface-2 border border-border/80 px-2.5 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono font-bold"
      >
        <option value="EGC">EGC — Equipment Ground</option>
        <option value="GEC">GEC — Grounding Electrode</option>
        <option value="NONE">NONE</option>
      </select>
    )
  });
  inputFields.push({
    label: 'Neutral Type',
    control: (
      <div className="grid grid-cols-3 gap-1 bg-surface-2 p-0.5 rounded-lg border border-border/80">
        {([
          ['NONE', 'None'],
          ['Same as conductor', 'Phase'],
          ['Custom', 'Custom']
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setNeutralOption(value)}
            title={value === 'Same as conductor' ? 'Same as Phase' : value === 'Custom' ? 'Custom Size' : 'NONE'}
            className={`px-1 py-1 rounded font-mono font-bold text-[9px] leading-tight whitespace-nowrap overflow-hidden text-ellipsis transition-all cursor-pointer ${
              neutralOption === value
                ? 'option-block-opened'
                : 'bg-surface-2/60 text-ink-muted option-block-hovered border border-transparent'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    )
  });
  inputFields.push({
    label: 'Conduit Type',
    control: (
      <select
        value={conduitType}
        onChange={e => setConduitType(e.target.value as ConduitType)}
        className="w-full bg-surface-2 border border-border/80 px-2.5 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono font-bold"
      >
        {CONDUIT_TYPES.map(t => (
          <option key={t} value={t}>{CONDUIT_TYPE_LABELS[t]}</option>
        ))}
      </select>
    )
  });
  if (neutralOption === 'Custom') {
    inputFields.push({
      label: 'Custom Neutral Size',
      control: (
        <input
          type="text"
          value={neutralSizeCustom}
          onChange={e => setNeutralSizeCustom(e.target.value)}
          className="w-full bg-surface-2 border border-border/80 px-2.5 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono"
        />
      )
    });
  }
  inputFields.push({
    label: (
      <label htmlFor="autoUpsize" className="text-[10px] uppercase font-mono font-semibold text-ink-muted cursor-pointer select-none">Auto-upsize wire</label>
    ),
    control: (
      <input
        type="checkbox"
        id="autoUpsize"
        checked={autoUpsize}
        onChange={e => setAutoUpsize(e.target.checked)}
        className="rounded bg-surface-2 border-border text-ok focus:ring-0 cursor-pointer"
      />
    )
  });
  // Same "installed by utility/others, not sized by this tool" flag Conduit Schedule already has
  // — checking it here replaces this tag's own WIRE SIZING calculation text with the note instead
  // (see calculateConductorSizingSingle), same substitution Conduit Schedule's table does.
  inputFields.push({
    label: (
      <label htmlFor="installedByOthers" className="text-[10px] uppercase font-mono font-semibold text-ink-muted cursor-pointer select-none">Installed by Utility/Others</label>
    ),
    control: (
      <input
        type="checkbox"
        id="installedByOthers"
        title="Installed by utility/others — not sized by this tool"
        checked={installedByOthers}
        onChange={e => setInstalledByOthers(e.target.checked)}
        className="rounded bg-surface-2 border-border text-gold focus:ring-0 cursor-pointer"
      />
    )
  });
  if (installedByOthers) {
    inputFields.push({
      label: 'Note',
      control: (
        <textarea
          rows={2}
          value={installedByOthersNote}
          onChange={e => setInstalledByOthersNote(e.target.value.toUpperCase())}
          placeholder={DEFAULT_UTILITY_INSTALL_NOTE}
          className="w-full bg-surface-2 border border-border/80 px-2.5 py-1 rounded text-gold focus:outline-none focus:border-accent text-[11px] font-mono resize-none"
        />
      )
    });
  }
  // Auto-Calculated fields — same flat-list-then-chunk approach as inputFields above, so this
  // table packs the same way (3 fields per row, no stranded lone field with empty columns).
  const autoCalcFields: { label: React.ReactNode; control: React.ReactNode }[] = [
    {
      // The source (custom/panel/OCPD) used to spell itself out as "(panel)"/"(OCPD)"/"(custom)"
      // appended right in the label text — long enough that it alone wrapped this one label onto
      // 2 lines while every sibling label in the same row stayed on 1, making the row look uneven
      // even though the columns themselves were sized identically. A single colored dot + tooltip
      // conveys the same info without changing this label's line count.
      label: (
        <span className="flex items-center gap-1 text-[10px] uppercase font-mono font-semibold text-ink-muted whitespace-nowrap">
          <span>Max Current (A)</span>
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 cursor-help ${
              customCurrent !== '' || (panelOwnLoadCurrent === null && !(ocpdEquipmentType !== undefined && latestMatchingOcpd !== undefined))
                ? 'bg-gold'
                : 'bg-ok'
            }`}
            title={customCurrent !== ''
              ? 'Custom value'
              : panelOwnLoadCurrent !== null
                ? "From this panel's Breaker Rating — edit to override"
                : ocpdEquipmentType !== undefined && latestMatchingOcpd !== undefined
                  ? 'From OCPD — edit to override'
                  : 'Custom value'}
          />
          {panelOwnLoadCurrent === null && ocpdEquipmentType !== undefined && latestMatchingOcpd === undefined && (
            <AlertTriangle
              className="w-3 h-3 text-gold shrink-0 cursor-help"
              title={`No "${ocpdEquipmentType}" OCPD panel applied yet, this equipment has no Breaker Rating set in Equipment Details, and it has no directly-connected EV Chargers with a Current-mode rating — type a current above, set a Breaker Rating in Equipment Details, or go to the OCPD tab and click "Apply to CAD Sheet".`}
            />
          )}
        </span>
      ),
      control: (
        <input
          type="number"
          required
          value={currentFieldValue}
          onChange={e => setCustomCurrent(e.target.value === '' ? '' : Number(e.target.value))}
          className="w-full bg-surface-2 border border-border/50 px-2.5 py-1 rounded text-ok text-xs font-mono font-bold focus:outline-none focus:border-accent"
        />
      )
    },
    {
      label: 'Ambient Temp (°C)',
      control: onMaxAmbientTempChange ? (
        <input
          type="number"
          value={maxAmbientTemp ?? ''}
          onChange={e => onMaxAmbientTempChange(e.target.value === '' ? undefined : Number(e.target.value))}
          title="Site design ambient temperature — also mirrored in Input Tab → General Inputs → Site Conditions"
          className="w-full bg-surface-2 border border-border/50 px-2.5 py-1 rounded text-ok text-xs font-mono font-bold focus:outline-none focus:border-accent"
        />
      ) : (
        <input
          type="text"
          readOnly
          value={maxAmbientTemp !== undefined ? maxAmbientTemp : ''}
          onClick={() => onNavigateToMaxAmbientTemp?.()}
          title="Click to go to Input Tab → General Inputs → Site Conditions"
          className="w-full bg-surface-2 border border-border/50 px-2.5 py-1 rounded text-ok text-xs font-mono focus:outline-none cursor-pointer hover:border-accent"
        />
      )
    },
    {
      label: 'Parallel Feeders',
      control: (
        <div
          className="flex items-center gap-1.5"
          title={!parallelFeedersOverride && activeOutputs.effectiveParallelFeeders > 1 ? "Split — single run exceeds 500 kcmil" : undefined}
        >
          {parallelFeedersOverride ? (
            <input
              type="number"
              min={1}
              max={10}
              value={parallelFeeders}
              onChange={e => setParallelFeeders(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
              className="w-14 shrink-0 bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono font-bold"
            />
          ) : (
            <input
              type="text"
              readOnly
              value={activeOutputs.effectiveParallelFeeders}
              className="w-14 shrink-0 bg-surface-2 border border-border/50 px-2 py-1 rounded text-ok text-xs font-mono font-bold focus:outline-none cursor-not-allowed"
            />
          )}
          {parallelFeedersOverride ? (
            <button
              type="button"
              onClick={() => { setParallelFeedersOverride(false); setParallelFeeders(1); }}
              className="text-gold normal-case hover:underline text-[10px] shrink-0"
            >
              Reset
            </button>
          ) : (
            <button
              type="button"
              onClick={() => { setParallelFeeders(activeOutputs.effectiveParallelFeeders); setParallelFeedersOverride(true); }}
              className="text-accent hover:text-accent-bright normal-case flex items-center gap-1 text-[10px] shrink-0"
              title="Pick the run count manually — e.g. a single 600 KCMIL run, or more runs than auto-split would pick"
            >
              <Pencil className="w-3 h-3" />
            </button>
          )}
          {!parallelFeedersOverride && activeOutputs.effectiveParallelFeeders > 1 && (
            <AlertTriangle className="w-3 h-3 text-gold shrink-0" />
          )}
        </div>
      )
    },
    {
      label: 'No. of Conductors',
      control: (
        <input
          type="text"
          readOnly
          value={derivedNumConductors}
          className="w-full bg-surface-2 border border-border/50 px-2.5 py-1 rounded text-ok text-xs font-mono font-bold focus:outline-none cursor-not-allowed"
        />
      )
    },
    {
      label: 'Conductor Size',
      control: (
        <div className="flex items-center gap-1.5">
          {conductorSizeOverride ? (
            <select
              value={conductorSize}
              onChange={e => setConductorSize(e.target.value)}
              className="w-full bg-surface-2 border border-border/80 px-2.5 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono font-bold"
            >
              {(material === 'Aluminum' ? aluminumAmpacityTable : copperAmpacityTable).map(r => (
                <option key={r.size} value={r.size}>{r.size}</option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              readOnly
              value={activeOutputs.z}
              className="w-full bg-surface-2 border border-border/50 px-2.5 py-1 rounded text-ok text-xs font-mono font-bold focus:outline-none cursor-not-allowed"
            />
          )}
          {conductorSizeOverride ? (
            <button
              type="button"
              onClick={() => { setConductorSizeOverride(false); setConductorSize(''); }}
              className="text-gold normal-case hover:underline text-[10px] shrink-0"
            >
              Reset
            </button>
          ) : (
            <button
              type="button"
              onClick={() => { setConductorSize(activeOutputs.z); setConductorSizeOverride(true); }}
              className="text-accent hover:text-accent-bright normal-case flex items-center gap-1 text-[10px] shrink-0"
              title="Upsize the conductor manually — e.g. to meet a voltage drop limit"
            >
              <Pencil className="w-3 h-3" />
            </button>
          )}
          {/* Manual escape hatch for when Voltage Drop's own conductorSize override doesn't
              auto-push here (see matchingVoltageDropRow above) — pulls that same size in directly
              instead of the user having to look it up and re-pick it from the dropdown by hand. */}
          {matchingVoltageDropRow && matchingVoltageDropRow.inputs.conductorSize !== (conductorSizeOverride ? conductorSize : activeOutputs.z) && (
            <button
              type="button"
              onClick={() => { setConductorSize(matchingVoltageDropRow.inputs.conductorSize!); setConductorSizeOverride(true); }}
              title={`Voltage Drop (Tag ${matchingVoltageDropRow.inputs.tagId}) has this circuit sized at ${matchingVoltageDropRow.inputs.conductorSize} — click to match it here instead of picking a size by hand`}
              className="text-accent hover:text-accent-bright normal-case flex items-center gap-1 text-[10px] shrink-0"
            >
              <RefreshCcw className="w-3 h-3" />
              Sync {matchingVoltageDropRow.inputs.conductorSize}
            </button>
          )}
        </div>
      )
    },
    {
      label: 'Ground Size',
      control: (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            readOnly={groundType === 'NONE' || !groundSizeOverride}
            value={groundType === 'NONE' ? 'NONE' : (groundSizeOverride ? groundSize : activeOutputs.groundSize)}
            onChange={e => setGroundSize(e.target.value)}
            className={`w-full border px-2.5 py-1 rounded text-xs font-mono focus:outline-none ${
              groundType !== 'NONE' && groundSizeOverride
                ? 'bg-surface-2 border-border/80 text-ink focus:border-accent'
                : 'bg-surface-2 border-border/50 text-ok cursor-not-allowed'
            }`}
          />
          {groundType !== 'NONE' && (groundSizeOverride ? (
            <button
              type="button"
              onClick={() => { setGroundSizeOverride(false); setGroundSize(''); }}
              className="text-gold normal-case hover:underline text-[10px] shrink-0"
            >
              Reset
            </button>
          ) : (
            <button
              type="button"
              onClick={() => { setGroundSize(activeOutputs.groundSize); setGroundSizeOverride(true); }}
              className="text-accent hover:text-accent-bright normal-case flex items-center gap-1 text-[10px] shrink-0"
              title="Edit ground size"
            >
              <Pencil className="w-3 h-3" />
            </button>
          ))}
        </div>
      )
    },
    {
      label: 'Neutral Size',
      control: (
        <input
          type="text"
          readOnly
          value={neutralOption === 'NONE' ? 'NONE' : neutralOption === 'Same as conductor' ? activeOutputs.z : (neutralSizeCustom || '—')}
          className="w-full bg-surface-2 border border-border/50 px-2.5 py-1 rounded text-ok text-xs font-mono focus:outline-none cursor-not-allowed"
        />
      )
    }
  ];

  // Three fields per row (not two) — packs tighter now that there's a wide, full-screen form
  // column to work with, instead of leaving a third of each row empty.
  const FIELD_COLS = 3;
  const chunkFieldRows = (fields: typeof inputFields) => {
    const rows: (typeof inputFields)[] = [];
    for (let i = 0; i < fields.length; i += FIELD_COLS) rows.push(fields.slice(i, i + FIELD_COLS));
    return rows;
  };
  const inputFieldRows = chunkFieldRows(inputFields);
  const autoCalcFieldRows = chunkFieldRows(autoCalcFields);

  // Shared renderer for both tables below — each row fills FIELD_COLS label|value pairs; a
  // shorter last row (e.g. a lone Neutral Size) has its final value cell span the remaining
  // columns instead of leaving them as dangling empty <td>s.
  const renderFieldRows = (rows: (typeof inputFields)[]) => rows.map((row, i) => (
    <tr key={i} className={i < rows.length - 1 ? "border-b border-border/30" : ""}>
      {row.map((field, j) => {
        const isLastInRow = j === row.length - 1;
        return (
          <React.Fragment key={j}>
            <td className="py-1 pr-2 align-middle">
              {typeof field.label === 'string'
                ? <label className="text-[10px] uppercase font-mono font-semibold text-ink-muted whitespace-nowrap">{field.label}</label>
                : field.label}
            </td>
            <td className={isLastInRow ? "" : "py-1 pr-2"} colSpan={isLastInRow ? 1 + (FIELD_COLS - row.length) * 2 : 1}>
              {field.control}
            </td>
          </React.Fragment>
        );
      })}
    </tr>
  ));

  return (
    <div className={`bg-surface-2/90 border border-border rounded-2xl shadow-2xl flex flex-col ${compact ? "p-3 gap-3" : "p-5 gap-6"}`}>
      {/* Top Header — title, tag picker, and the Insert/Apply button all on one row instead of
          the tag picker wrapping to a second line underneath. */}
      <div className={`flex items-center gap-3 border-b border-border ${compact ? "pb-2" : "pb-3"}`}>
        <div className="flex items-center gap-3 shrink-0">
          <h3 className={`font-bold text-ink flex items-center gap-2 whitespace-nowrap ${compact ? "text-sm" : "text-base"}`}>
            Wire Calculations
          </h3>
        </div>
        {/* Tag selector stays with the header when the preview is portaled to a sidebar — keeps
            tag selection next to what it edits, and leaves the sidebar dedicated to output. */}
        {previewPortalEl && (
          <div className="flex-1 min-w-0">
            {tagSelectorContent}
          </div>
        )}
        <Button
          variant="ok"
          onClick={handleApplyToLayout}
          className={`inline-flex items-center justify-center gap-2 shrink-0 ml-auto ${compact ? "!px-3 !py-1" : ""}`}
        >
          <FileText className="w-4 h-4" />
          Insert / Apply to Sheet E-03
        </Button>
      </div>

      <div className={previewPortalEl
        ? `flex flex-col min-h-0 flex-1 ${compact ? "gap-3" : "gap-6"}`
        : `grid grid-cols-1 lg:grid-cols-12 min-h-0 flex-1 ${compact ? "gap-3" : "gap-6"}`
      }>
        {/* Parameters Form & Sizing runs (full width when the preview column is portaled into a
            sidebar elsewhere, else Left 6 Columns) */}
        <div className={`${previewPortalEl ? "w-full" : "lg:col-span-6"} flex flex-col overflow-y-auto pr-1 scrollbar-thin scrollbar-thumb-border ${compact ? "gap-2.5" : "gap-5"}`}>

          {/* Form panel */}
          <form
            onSubmit={handleSaveCalculation}
            className={`bg-surface border border-border rounded-[14px] flex flex-col shadow-xl w-full ${compact ? "p-3 gap-2" : "px-4 py-3.5 gap-2.5"}`}
            style={{ borderTop: '3px solid var(--maroon-active)' }}
          >
            {/* Tag picker — buttons (same pattern as the equipment tags created in the Input
                tab / Equipment Details) instead of a Tag ID dropdown + a separate read-only
                Equipment field: picking a tag button IS picking the equipment, since Equipment
                Type/Name/Ground/Neutral all auto-derive from whichever tag is selected below. */}
            <div>
              <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1">
                Tag <span className="text-ok normal-case">{tagIdOverride !== null ? '(custom)' : selectedCalc ? '(editing)' : '(auto)'}</span>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {enteredTagIds.map(id => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setShowCustomTagInput(false);
                      // A Tag ID picked here can already have a saved calculation behind it (this
                      // picker lists every Tag ID in Equipment Details, not just ones still
                      // unsized) — load THAT tag for editing instead of just setting the override,
                      // or Save would go on to create a second SavedCalculation sharing the same
                      // Tag ID (the duplicate "TAG 1" row bug this fixes) rather than updating the
                      // existing one.
                      const existing = calculations.find(c => c.inputs.tagId.trim() === id.trim());
                      if (existing) { handleSelect(existing); return; }
                      setTagIdOverride(id);
                    }}
                    title={id}
                    className={`px-2.5 py-1 rounded-lg font-mono font-bold text-[10px] border transition-all cursor-pointer ${
                      effectiveTagId === id
                        ? 'option-block-opened'
                        : 'bg-surface-2/60 text-ink-muted option-block-hovered border-transparent'
                    }`}
                  >
                    {tagButtonLabel(id)}
                  </button>
                ))}
                {showCustomTagInput ? (
                  <input
                    type="text"
                    autoFocus
                    value={tagIdOverride ?? ''}
                    onChange={e => setTagIdOverride(e.target.value.toUpperCase())}
                    onBlur={() => { if (!effectiveTagId) setShowCustomTagInput(false); }}
                    placeholder="Custom Tag ID…"
                    className="w-28 bg-surface-2 border border-accent px-2 py-1 rounded text-ok text-[10px] font-mono font-bold focus:outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowCustomTagInput(true)}
                    title="Type a custom Tag ID not listed above"
                    className="px-2.5 py-1 rounded-lg font-mono font-bold text-[10px] border border-dashed border-border text-ink-muted hover:text-ink hover:border-accent transition-all flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Custom
                  </button>
                )}
              </div>
            </div>

            {/* A table (two fields per row, label | value | label | value) instead of a
                multi-column grid — a fixed 2/3/4-col grid left an orphaned item wrapping to its
                own row whenever the field count wasn't a clean multiple of the column count
                ("floating" fields), and pairing fields two-per-row uses the form column's full
                width instead of leaving it mostly empty. Rows are packed dynamically from
                inputFields above so a hidden conditional field (Circuit Config, Custom Neutral
                Size) never leaves the next field stranded alone with a half-empty row — table-fixed
                keeps every select/input a consistent, sensible size regardless of option text
                length. */}
            <table className="w-full table-fixed text-xs font-mono border-separate border-spacing-0">
              <colgroup>
                <col className="w-[14%]" /><col className="w-[19.3%]" />
                <col className="w-[14%]" /><col className="w-[19.3%]" />
                <col className="w-[14%]" /><col className="w-[19.3%]" />
              </colgroup>
              <tbody>
                {renderFieldRows(inputFieldRows)}
              </tbody>
            </table>
            {!compact && (
              <p className="text-[9px] font-mono text-ink-muted">"Installed by Utility/Others" = conductors/conduit installed by utility/others, not sized by this tool.</p>
            )}

            {/* ───────────────────────── AUTO-CALCULATED — derived, read-only ───────────────────────── */}
            <div className="border-t border-border/50 pt-2 flex flex-col gap-1.5">
              <p className="text-[10px] uppercase font-mono font-bold text-ok tracking-widest">Auto-Calculated</p>

              <table className="w-full table-fixed text-xs font-mono border-separate border-spacing-0">
                <colgroup>
                  <col className="w-[14%]" /><col className="w-[19.3%]" />
                  <col className="w-[14%]" /><col className="w-[19.3%]" />
                  <col className="w-[14%]" /><col className="w-[19.3%]" />
                </colgroup>
                <tbody>
                  {renderFieldRows(autoCalcFieldRows)}
                </tbody>
              </table>
            </div>

            {isFormIncomplete && (
              <p className="text-[10px] font-mono text-gold text-center -mb-1">
                {maxAmbientTemp === undefined
                  ? 'Set Maximum Temperature first: Input Tab → General Inputs → Site Conditions'
                  : 'Enter a Current (A) value above first'}
              </p>
            )}
            <Button
              type="submit"
              variant="primary"
              disabled={isFormIncomplete}
              title={
                maxAmbientTemp === undefined
                  ? 'Set Maximum Temperature first: Input Tab → General Inputs → Site Conditions'
                  : computedCurrent === null
                    ? 'Enter a Current (A) value above first'
                    : undefined
              }
              style={!isFormIncomplete ? { backgroundColor: 'var(--maroon-active)', borderColor: 'var(--maroon-border)', color: 'var(--text-on-accent)' } : undefined}
              className="w-full inline-flex items-center justify-center gap-1.5 disabled:bg-surface-2 disabled:text-ink-muted disabled:border-border/50 disabled:opacity-50 mt-1 transition-all"
            >
              <Plus className="w-4 h-4" />
              {selectedCalcId ? 'Update Tag' : 'Add Tag'}
            </Button>
          </form>

        </div>

        {/* Live Output & Visual LISP Preview — rendered inline as the Right 6 Columns (tag
            selector + preview together), unless previewPortalEl points the preview-only part at
            a sticky sidebar elsewhere (tagSelectorContent then moves up next to the form above). */}
        {!previewPortalEl && (
          <div className={`lg:col-span-6 flex flex-col ${compact ? "gap-2.5" : "gap-4"}`}>
            {tagSelectorContent}
            {previewOnlyContent}
          </div>
        )}
      </div>
      {previewPortalEl && createPortal(
        <div className={`flex flex-col ${compact ? "gap-2.5" : "gap-4"}`}>
          {previewOnlyContent}
        </div>,
        previewPortalEl
      )}
    </div>
  );
}
