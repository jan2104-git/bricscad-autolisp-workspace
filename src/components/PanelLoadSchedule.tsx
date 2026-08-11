import React, { useEffect, useState } from 'react';
import { LayoutConfig, BlockConfig, getLoadSchedulePanels, getAllLoadSchedulePanels, loadScheduleBlockName } from '../utils/lispGenerator';
import { SavedPanel, PanelCircuit, PanelHeaderInfo, PanelPhaseConfig, PanelPhase } from '../types/nec';
import { SldEquipmentKind, SldEquipmentNode } from '../types/sld';
import { computePanelTotals, getCircuitPoles, buildPanelScheduleGrid, buildPanelBannerText, PanelScheduleSlot, findFreeCircuitSlot, syncLoadSchedulePanels } from '../utils/necCalculator';
import { Plus, Trash2, ShieldCheck, X } from 'lucide-react';
import SectionTitle from './ui/SectionTitle';
import Button from './ui/Button';

const LINK_KIND_LABELS: Record<SldEquipmentKind, string> = {
  transformer: 'Transformer', panel: 'Panel', subPanel: 'Sub Panel', evCharger: 'EV Charger'
};

interface PanelLoadScheduleProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
  onNavigateToSheet?: (sheetName: string) => void; // switches the Sheet picker to a panel's real sheet instead of just reporting it's elsewhere
  notesLibrary?: string[]; // Template Manager > Notes Library — quick-pick source for the optional Footer Note row below
}

const PHASE_CONFIGS: PanelPhaseConfig[] = ['1PH 2W', '1PH 3W', '3PH 3W', '3PH 4W'];

const inputCls = "bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono";
const cellInputCls = "w-full bg-surface-2 border border-border/80 px-1.5 py-1 rounded text-ink focus:outline-none focus:border-accent text-xs font-mono";

function formatVA(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function isLoadScheduleBlockName(name: string): boolean {
  const upper = name.toUpperCase();
  return upper.includes('LOAD') && upper.includes('SCHEDULE');
}

// A sheet can now stack more than one Load Schedule table (space permitting) — each panel in
// loadSchedulePanels gets its own indexed block name/default position so they never collide.
// The first keeps the original name (matching whatever coordinates.json already has configured
// for existing sheets); later ones are suffixed "2", "3"... The y default here is just a
// placeholder before the CAD generator's own cascading layout takes over — this only matters for
// the very first draw or for the Sheet Manager's block list.
function loadScheduleBlockDefaults(index: number) {
  return {
    name: loadScheduleBlockName(index),
    x: 0.625,
    y: 19.5 - index * 8,
    customTableProps: {
      numRows: 5,
      numCols: 6,
      colWidths: [1.8, 1.8, 1.6, 1.8, 1.8, 1.6],
      headers: ["LOAD TAG / DESC", "CONNECTED (kVA)", "DEMAND FACTOR", "DEMAND LOAD (kVA)", "VOLTAGE / PHASE", "OCPD RATING"]
    }
  };
}

type SlotInfo = PanelScheduleSlot;

export default function PanelLoadSchedule({
  layout,
  layouts,
  selectedLayoutIndex,
  updateLayouts,
  saveLispToDisk,
  onNavigateToSheet,
  notesLibrary
}: PanelLoadScheduleProps) {
  const panels = getLoadSchedulePanels(layout);

  // Poles to use for the NEXT circuit added — picked before clicking "Add Circuit" so a 2/3-pole
  // breaker is created already spanning the right number of physical rows on the same side,
  // instead of being added as a single row and manually merged after the fact.
  const [addPoles, setAddPoles] = useState<1 | 2 | 3>(1);

  // Quick "Add Sheet" right here — same defaults-by-prefix convention as the main Sheet Manager's
  // add-layout form, so a schedule that belongs on a new sheet (e.g. E-03.2) doesn't require
  // leaving this tab first. Brand new, with no blocks yet — this component's own rebuild/self-heal
  // logic populates its Load Schedule block(s) the moment a panel is linked or moved onto it.
  const [newSheetName, setNewSheetName] = useState('');
  const handleAddSheet = () => {
    const trimmed = newSheetName.trim().toUpperCase();
    if (!trimmed || trimmed === 'MODEL') return;
    if (layouts.some(l => l.name === trimmed)) return;
    const prefix = trimmed.substring(0, 2);
    let title = `${trimmed} PLAN`;
    let scale = '1:1';
    if (prefix === 'G-') { title = 'GENERAL SHEET'; scale = '1:1'; }
    else if (prefix === 'A-') { title = 'ARCHITECTURAL DETAILS'; scale = '1/4" = 1\'-0"'; }
    else if (prefix === 'E-') { title = 'ELECTRICAL DETAILS'; scale = 'N.T.S.'; }
    else if (prefix === 'S-') { title = 'STRUCTURAL DETAILS'; scale = '1/4" = 1\'-0"'; }
    const newLayout: LayoutConfig = { name: trimmed, title, scale };
    const updated = [...layouts, newLayout];
    updateLayouts(updated, false);
    saveLispToDisk(updated);
    setNewSheetName('');
  };

  // Every panel across every sheet, for the Downstream Panel picker (excluding this panel itself)
  const allPanels: SavedPanel[] = getAllLoadSchedulePanels(layouts);

  // Equipment Details' own SLD tree (E-03) is now the DRIVER of this tab's tabs — one tab per
  // real Panel/Sub Panel node, not a separately-managed list of blank schedule slots. Picking a
  // tab that has no schedule here yet creates one (already linked), so there's no separate
  // "Add Panel Schedule" step and no way to end up with an orphaned, unlinked schedule.
  const e03Nodes = layouts.find(l => l.name === 'E-03')?.sldEquipment?.nodes || [];
  const linkablePanelNodes = e03Nodes.filter(n => n.kind === 'panel' || n.kind === 'subPanel');
  const linkNodeLabel = (n: SldEquipmentNode) => n.name || (n.status === 'Existing' ? `Existing ${LINK_KIND_LABELS[n.kind]}` : (n.tagName ? `${LINK_KIND_LABELS[n.kind]} ${n.tagName}` : LINK_KIND_LABELS[n.kind]));

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  // Switching sheets: land on whichever linkable node already has a schedule on THIS sheet, else
  // just the first linkable node (its tab is still clickable-to-create).
  useEffect(() => {
    const withScheduleHere = linkablePanelNodes.find(n => panels.some(p => p.linkedEquipmentNodeId === n.id));
    setSelectedNodeId((withScheduleHere || linkablePanelNodes[0])?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout.name]);

  const selectedNode = linkablePanelNodes.find(n => n.id === selectedNodeId) || null;
  const panel = panels.find(p => p.linkedEquipmentNodeId === selectedNodeId);
  // The selected node's schedule already exists, just on a DIFFERENT sheet — surfaced instead of
  // the generic "click to create" empty state, since creating one here would duplicate it.
  const panelElsewhereSheet = selectedNode && !panel
    ? layouts.find(l => l.name !== layout.name && getLoadSchedulePanels(l).some(p => p.linkedEquipmentNodeId === selectedNode.id))
    : undefined;

  // Picking a tab whose schedule already lives on another sheet used to just report that fact —
  // now it jumps the Sheet picker straight there instead of making the user go find it by hand.
  const panelElsewhereSheetName = panelElsewhereSheet?.name;
  useEffect(() => {
    if (panelElsewhereSheetName) onNavigateToSheet?.(panelElsewhereSheetName);
  }, [panelElsewhereSheetName, onNavigateToSheet]);

  // Rebuilds the sheet's Load Schedule table blocks to exactly match the current panels array —
  // reuses whatever block already exists for a given index's name (preserving its real
  // position/visibility), adds one for a newly-added panel, and drops any indexed block beyond
  // the current count (a deleted panel's table). Every persist goes through this, so the block
  // set can never drift out of sync with panels.length.
  const rebuildBlocksForPanels = (updatedPanels: SavedPanel[], currentBlocks: BlockConfig[]): BlockConfig[] => {
    const nonLoadBlocks = currentBlocks.filter(b => !isLoadScheduleBlockName(b.name));
    const loadBlocks = updatedPanels.map((_, i) => {
      const d = loadScheduleBlockDefaults(i);
      const existing = currentBlocks.find(b => b.name.toUpperCase() === d.name.toUpperCase());
      return existing || { name: d.name, x: d.x, y: d.y, scale: 1.0, visible: true, isCustomTable: true, customTableProps: d.customTableProps };
    });
    return [...nonLoadBlocks, ...loadBlocks];
  };

  const persistPanels = (updatedPanels: SavedPanel[]) => {
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = {
      ...layout,
      loadSchedulePanels: updatedPanels,
      loadSchedulePanel: undefined,
      blocks: rebuildBlocksForPanels(updatedPanels, layout.blocks || [])
    };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  const persist = (updatedPanel: SavedPanel) => {
    persistPanels(panels.map(p => p.id === updatedPanel.id ? updatedPanel : p));
  };

  // Self-heals a sheet whose block set doesn't match its panels — covers both a sheet whose
  // panel(s) were created/edited before this per-index block system existed, and any drift from
  // manual block edits elsewhere.
  useEffect(() => {
    if (panels.length === 0) return;
    const currentBlocks = layout.blocks || [];
    const rebuilt = rebuildBlocksForPanels(panels, currentBlocks);
    if (JSON.stringify(rebuilt) === JSON.stringify(currentBlocks)) return;
    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: rebuilt };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layouts, panels.length]);

  // Auto-populates circuits AND header fields from each panel's own linked Panel/Sub Panel node
  // — one circuit per physical EV Charger unit, one Downstream Panel circuit per Sub Panel
  // child, and the header's Panel Name/(N)-(E)/Rating/Voltage/Phase mirror that node's own
  // name/status/panelRatingAmps/systemVoltage. Runs for EVERY panel on the sheet, not just the
  // one currently being viewed, so switching tabs doesn't pause syncing for the others. Only
  // ever touches circuits it created itself, and only header fields still marked *Auto — see
  // syncPanelCircuitsFromEquipment and PanelHeaderInfo for the per-field "still auto" rules that
  // keep a hand-edited field from being overwritten.
  const syncKey = JSON.stringify({
    panels: panels.map(p => ({
      linkedId: p.linkedEquipmentNodeId,
      header: p.header,
      circuits: p.circuits.map(c => ({
        id: c.id, sourceNodeId: c.sourceNodeId, name: c.name, ocpdRatingAmps: c.ocpdRatingAmps,
        connectedVA: c.connectedVA, chargerCurrentAmps: c.chargerCurrentAmps, downstreamPanelId: c.downstreamPanelId,
        nameAuto: c.nameAuto, ocpdAuto: c.ocpdAuto, loadAuto: c.loadAuto
      }))
    })),
    e03Nodes: e03Nodes.map(n => ({
      id: n.id, kind: n.kind, connectedToId: n.connectedToId, name: n.name, status: n.status,
      chargerCount: n.chargerCount, chargerPoles: n.chargerPoles, chargerInputMode: n.chargerInputMode,
      chargerCurrentAmps: n.chargerCurrentAmps, connectedVA: n.connectedVA, breakerRatingAmps: n.breakerRatingAmps,
      panelRatingAmps: n.panelRatingAmps, systemVoltage: n.systemVoltage
    })),
    downstreamLinks: allPanels.map(p => ({ id: p.id, linkedId: p.linkedEquipmentNodeId }))
  });
  useEffect(() => {
    if (panels.length === 0) return;
    const { panels: updatedPanels, changed } = syncLoadSchedulePanels(panels, linkablePanelNodes, e03Nodes, allPanels);
    if (!changed) return;
    persistPanels(updatedPanels);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

  const patchHeader = (patch: Partial<PanelHeaderInfo>) => {
    if (!panel) return;
    persist({ ...panel, header: { ...panel.header, ...patch } });
  };

  const patchCircuit = (id: string, patch: Partial<PanelCircuit>) => {
    if (!panel) return;
    persist({ ...panel, circuits: panel.circuits.map(c => c.id === id ? { ...c, ...patch } : c) });
  };

  // Charger Current drives Connected Load directly — the two stay in sync the same way a
  // downstream panel's VA stays live off its own totals. Connected Load = current x line-to-line
  // voltage for a 2-pole breaker, current x line-to-neutral for a 1-pole breaker (derived from
  // the circuit's own circuitNumbers via getCircuitPoles, same source the schedule grid itself
  // reads); a 3-pole breaker = current x line-to-line voltage x 1.732. Same formula and same
  // 1.732 constant (not Math.sqrt(3)) used everywhere else in the project (OCPD calcs,
  // syncPanelCircuitsFromEquipment) for consistency.
  const patchChargerCurrent = (c: PanelCircuit, raw: string) => {
    if (!panel) return;
    const amps = raw === '' ? undefined : Number(raw);
    const poles = getCircuitPoles(c);
    const voltage = poles === 1 ? (panel.header.voltageLN || 120) : (panel.header.voltageLL || 208);
    const phaseFactor = poles === 3 ? 1.732 : 1;
    patchCircuit(c.id, {
      chargerCurrentAmps: amps,
      connectedVA: amps !== undefined ? voltage * amps * phaseFactor : undefined
    });
  };

  // Clicking a tab that already has a schedule here just switches to it; one that doesn't (and
  // has no schedule waiting on another sheet either) creates it on the spot, already linked to
  // that node — no separate "Add Panel Schedule" step, and no way to end up with an unlinked
  // schedule floating around.
  const handleSelectNode = (nodeId: string) => {
    const node = linkablePanelNodes.find(n => n.id === nodeId);
    if (!node) return;
    setSelectedNodeId(nodeId);
    if (panels.some(p => p.linkedEquipmentNodeId === nodeId)) return;
    if (allPanels.some(p => p.linkedEquipmentNodeId === nodeId)) {
      // Lives on another sheet — jump the Sheet picker there in the SAME click (batched with
      // setSelectedNodeId above) so the target sheet's data lands on the very first paint instead
      // of flashing the "already on sheet X" empty state for a frame first.
      const elsewhere = layouts.find(l => l.name !== layout.name && getLoadSchedulePanels(l).some(p => p.linkedEquipmentNodeId === nodeId));
      if (elsewhere) onNavigateToSheet?.(elsewhere.name);
      return;
    }
    const newPanel: SavedPanel = {
      id: `panel-${Date.now()}`,
      header: {
        panelName: linkNodeLabel(node),
        isNew: node.status === 'New',
        phaseConfig: '3PH 4W',
        enclosureType: 'NEMA 3R',
        continuousFactor: 1.25
      },
      circuits: [],
      linkedEquipmentNodeId: nodeId,
      createdAt: new Date().toISOString()
    };
    persistPanels([...panels, newPanel]);
  };

  // Removes this node's schedule from THIS sheet (its tab stays — clicking it again just
  // recreates a fresh one) — never touches the underlying Equipment Details node itself.
  const handleDeletePanelForNode = (nodeId: string) => {
    persistPanels(panels.filter(p => p.linkedEquipmentNodeId !== nodeId));
  };

  // Moves one panel schedule off THIS sheet and onto another one entirely — e.g. a schedule
  // built while on E-03.1 that actually belongs on E-03.2. Removes it (and rebuilds this sheet's
  // blocks to match) from here, appends it (and rebuilds blocks there) on the target sheet. The
  // panel then only shows up on the target sheet's own Load Calculation tab — switch to that
  // sheet in Sheet Manager to keep editing it there.
  const handleMoveToSheet = (panelId: string, targetLayoutName: string) => {
    if (!targetLayoutName || targetLayoutName === layout.name) return;
    const targetIdx = layouts.findIndex(l => l.name === targetLayoutName);
    if (targetIdx < 0) return;
    const movingPanel = panels.find(p => p.id === panelId);
    if (!movingPanel) return;
    const remainingPanels = panels.filter(p => p.id !== panelId);
    const targetLayout = layouts[targetIdx];
    const targetPanels = [...getLoadSchedulePanels(targetLayout), movingPanel];

    const updatedLayouts = [...layouts];
    updatedLayouts[selectedLayoutIndex] = {
      ...layout,
      loadSchedulePanels: remainingPanels,
      loadSchedulePanel: undefined,
      blocks: rebuildBlocksForPanels(remainingPanels, layout.blocks || [])
    };
    updatedLayouts[targetIdx] = {
      ...targetLayout,
      loadSchedulePanels: targetPanels,
      loadSchedulePanel: undefined,
      blocks: rebuildBlocksForPanels(targetPanels, targetLayout.blocks || [])
    };
    updateLayouts(updatedLayouts, false);
    saveLispToDisk(updatedLayouts);
  };

  // Every other sheet a panel schedule could be moved to — any layout, not just the E-03.x
  // family, since the user should be free to put a Load Schedule wherever it actually needs to
  // go on their sheet set.
  const otherSheetNames = layouts.map(l => l.name).filter(n => n !== layout.name);

  const handleAddCircuit = () => {
    if (!panel) return;
    // findFreeCircuitSlot alternates left/right so circuits fill both columns evenly instead of
    // stacking down the left side while the right stays empty.
    const newCircuit: PanelCircuit = {
      id: `ckt-${Date.now()}`,
      circuitNumbers: findFreeCircuitSlot(panel.circuits, addPoles),
      name: '',
      feedType: 'Direct Load',
      connectedVA: undefined
    };
    persist({ ...panel, circuits: [...panel.circuits, newCircuit] });
  };

  const handleDeleteCircuit = (id: string) => {
    if (!panel) return;
    persist({ ...panel, circuits: panel.circuits.filter(c => c.id !== id) });
  };

  // Tab bar — one tab per real Panel/Sub Panel node in Equipment Details, not per already-created
  // schedule. A dashed border + "+" marks a node with no schedule on this sheet yet; clicking it
  // creates one (see handleSelectNode). The X only appears once a schedule actually exists here.
  const tabBar = (
    <div className="flex items-center gap-1.5 flex-wrap">
      {linkablePanelNodes.map(n => {
        const hasHere = panels.some(p => p.linkedEquipmentNodeId === n.id);
        const active = n.id === selectedNodeId;
        return (
          <div key={n.id} className="relative group">
            <button
              type="button"
              onClick={() => handleSelectNode(n.id)}
              title={hasHere ? undefined : "Click to create this panel's Load Schedule on this sheet"}
              className={`px-3 py-1.5 ${hasHere ? 'pr-6' : ''} rounded-lg font-mono font-bold text-[10px] uppercase tracking-wider border transition-all ${
                active
                  ? 'bg-ok text-white border-ok'
                  : hasHere
                    ? 'text-ink-muted border-border hover:text-ink hover:border-border'
                    : 'text-ink-muted border-dashed border-border hover:text-ok hover:border-ok/50'
              }`}
            >
              {linkNodeLabel(n)} ({LINK_KIND_LABELS[n.kind]}){!hasHere ? ' +' : ''}
            </button>
            {hasHere && (
              <button
                type="button"
                onClick={() => handleDeletePanelForNode(n.id)}
                title="Delete this panel's schedule (from this sheet only)"
                className="absolute right-1 top-1/2 -translate-y-1/2 text-ink-muted hover:text-danger opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );

  if (linkablePanelNodes.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        <SectionTitle>Load Schedule ({layout.name})</SectionTitle>
        <div className="flex flex-col items-center justify-center text-ink-muted py-12 text-center bg-surface-2/20 border border-border rounded-lg gap-3">
          <ShieldCheck className="w-8 h-8 opacity-20 text-accent" />
          <p className="italic text-xs font-mono text-ink-muted">No Panel/Sub Panel exists in Equipment Details yet — add one there first, then its Load Schedule shows up here.</p>
        </div>
      </div>
    );
  }

  if (!panel) {
    return (
      <div className="flex flex-col gap-3">
        <SectionTitle>Load Schedule ({layout.name})</SectionTitle>
        {tabBar}
        <div className="flex flex-col items-center justify-center text-ink-muted py-12 text-center bg-surface-2/20 border border-border rounded-lg gap-3">
          <ShieldCheck className="w-8 h-8 opacity-20 text-accent" />
          {panelElsewhereSheet ? (
            <p className="italic text-xs font-mono text-ink-muted">
              {selectedNode ? linkNodeLabel(selectedNode) : 'This panel'}'s schedule is already on sheet {panelElsewhereSheet.name} — open it there, or use its own Sheet selector to move it to {layout.name}.
            </p>
          ) : (
            <p className="italic text-xs font-mono text-ink-muted">
              Click "{selectedNode ? linkNodeLabel(selectedNode) : 'a panel'}" above to create its Load Schedule table on this sheet.
            </p>
          )}
        </div>
      </div>
    );
  }

  const totals = computePanelTotals(panel, allPanels);
  const phaseConfig = panel.header.phaseConfig || '3PH 4W';
  const isThreePhase = phaseConfig.startsWith('3PH');
  const phaseCols: PanelPhase[] = isThreePhase ? ['A', 'B', 'C'] : phaseConfig === '1PH 2W' ? ['A'] : ['A', 'B'];
  const phaseTotals: Record<PanelPhase, typeof totals.phaseA> = { A: totals.phaseA, B: totals.phaseB, C: totals.phaseC };

  const scheduleGrid = buildPanelScheduleGrid(panel, allPanels);

  const name = (c: PanelCircuit, sideSpan: number) => (
    <td key="name" rowSpan={sideSpan} className="px-2 py-1 border border-border min-w-[150px] align-top">
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={c.isSpace ? 'SPACE' : c.name}
          disabled={c.isSpace}
          onChange={e => patchCircuit(c.id, { name: e.target.value.toUpperCase(), nameAuto: false })}
          className={cellInputCls + (c.isSpace ? " opacity-50" : "")}
        />
        <label className="flex items-center gap-0.5 text-[8px] text-ink-muted shrink-0" title="No load — spare space">
          <input type="checkbox" checked={!!c.isSpace} onChange={e => patchCircuit(c.id, { isSpace: e.target.checked })} className="rounded bg-surface-2 border-border" />
          SP
        </label>
      </div>
    </td>
  );
  const ocpd = (c: PanelCircuit, sideSpan: number) => (
    <td key="ocpd" rowSpan={sideSpan} className="px-2 py-1 border border-border w-16 align-top">
      <input
        type="number"
        value={c.ocpdRatingAmps ?? ''}
        disabled={c.isSpace}
        onChange={e => patchCircuit(c.id, { ocpdRatingAmps: e.target.value === '' ? undefined : Number(e.target.value), ocpdAuto: false })}
        className={cellInputCls + (c.isSpace ? " opacity-50" : "")}
      />
    </td>
  );
  const poles = (c: PanelCircuit, sideSpan: number) => (
    <td key="poles" rowSpan={sideSpan} className="px-2 py-1 border border-border w-10 text-center align-top text-ink font-bold">
      {getCircuitPoles(c)}
    </td>
  );

  // Ckt# and Connected Load are per physical row (not merged, not comma-joined) — Name/OCPD/Poles
  // are the only cells that merge across a multi-pole breaker's rows. Left reads
  // Name→OCPD→Poles outward from center; right is a true mirror, not the same cells repeated, so
  // the header labels line up with what's actually in each column.
  const renderMergedCells = (slot: SlotInfo, side: 'left' | 'right') => {
    const { circuit: c, sideSpan } = slot;
    const cells = [name(c, sideSpan), ocpd(c, sideSpan), poles(c, sideSpan)];
    return side === 'left' ? cells : [...cells].reverse();
  };

  const renderEmptyMerged = (side: 'left' | 'right') => {
    const cells = [
      <td key="name" className="px-2 py-1 border border-border min-w-[150px] text-ink-muted italic">—</td>,
      <td key="ocpd" className="px-2 py-1 border border-border w-16 text-ink-muted">—</td>,
      <td key="poles" className="px-2 py-1 border border-border w-10 text-center text-ink-muted">—</td>,
    ];
    return side === 'left' ? cells : [...cells].reverse();
  };

  return (
    <div className="flex flex-col gap-3">
      <SectionTitle>Load Schedule ({layout.name})</SectionTitle>

      {tabBar}

      {/* Which physical sheet THIS panel schedule's table actually draws on — defaults to
          wherever it was created, but a schedule isn't stuck there. Picking a different sheet
          moves it there immediately (and rebuilds both sheets' block lists to match); it then
          only shows up under that sheet's own Load Calculation tab. */}
      <div className="flex items-center gap-2">
        <label className="text-[9px] uppercase font-mono font-semibold text-ink-muted shrink-0">Sheet</label>
        <select
          value={layout.name}
          onChange={e => handleMoveToSheet(panel.id, e.target.value)}
          className={inputCls + " font-bold"}
        >
          <option value={layout.name}>{layout.name}</option>
          {otherSheetNames.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        <span className="text-[9px] font-mono text-ink-muted">Move this panel schedule's table to a different sheet</span>
        <div className="flex items-center gap-1.5 ml-auto">
          <input
            type="text"
            value={newSheetName}
            onChange={e => setNewSheetName(e.target.value.toUpperCase())}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddSheet(); } }}
            className={inputCls + " w-28"}
          />
          <button
            type="button"
            onClick={handleAddSheet}
            disabled={!newSheetName.trim()}
            className="px-2.5 py-1.5 bg-ok hover:bg-ok disabled:bg-surface-2 disabled:text-ink-muted text-white rounded-lg font-mono font-bold text-[10px] uppercase tracking-wider flex items-center gap-1 transition-all shrink-0"
          >
            <Plus className="w-3 h-3" />
            Add Sheet
          </button>
        </div>
      </div>

      {/* Panel header */}
      <div className="bg-surface-2/60 border border-border/80 rounded-xl p-3 grid grid-cols-3 md:grid-cols-6 gap-2.5">
        <div className="col-span-2">
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Panel Name</label>
          <div className="flex items-center gap-1.5">
            <label className="flex items-center gap-1 text-[9px] font-mono text-gold shrink-0">
              <input type="checkbox" checked={!!panel.header.isNew} onChange={e => patchHeader({ isNew: e.target.checked, isNewAuto: false })} className="rounded bg-surface-2 border-border" />
              (N)
            </label>
            <input type="text" value={panel.header.panelName} onChange={e => patchHeader({ panelName: e.target.value.toUpperCase(), panelNameAuto: false })} className={inputCls + " w-full"} />
          </div>
        </div>
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Rating (A)</label>
          <input type="number" required value={panel.header.ratingAmps ?? ''} onChange={e => patchHeader({ ratingAmps: e.target.value === '' ? undefined : Number(e.target.value), ratingAmpsAuto: false })} className={inputCls + " w-full"} />
        </div>
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Voltage LL / LN</label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              required
              value={panel.header.voltageLL ?? ''}
              onChange={e => patchHeader({ voltageLL: e.target.value === '' ? undefined : Number(e.target.value), voltageAuto: false })}
              className={inputCls + " w-full"}
            />
            <span className="text-ink-muted">/</span>
            <input
              type="number"
              required
              value={panel.header.voltageLN ?? ''}
              onChange={e => patchHeader({ voltageLN: e.target.value === '' ? undefined : Number(e.target.value), voltageAuto: false })}
              className={inputCls + " w-full"}
            />
          </div>
        </div>
        <div>
          <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Phase / Wire</label>
          <select value={phaseConfig} onChange={e => patchHeader({ phaseConfig: e.target.value as PanelPhaseConfig, phaseConfigAuto: false })} className={inputCls + " w-full font-bold"}>
            {PHASE_CONFIGS.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
      </div>

      {/* Circuits — mirrored double-column panel schedule (odd slots left, even slots right,
          phase derived from physical row so a 2-pole breaker naturally spans two phases) */}
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase font-mono font-bold text-ink-muted tracking-wider">Circuits ({panel.circuits.length})</span>
        <div className="flex items-center gap-1.5">
          <span className="text-[9px] uppercase font-mono text-ink-muted">Poles</span>
          <div className="flex gap-0.5 bg-surface-2 p-0.5 rounded-lg border border-border">
            {([1, 2, 3] as const).map(p => (
              <button
                key={p}
                type="button"
                onClick={() => setAddPoles(p)}
                title={`${p}-pole breaker — spans ${p} row${p > 1 ? 's' : ''}`}
                className={`px-2 py-1 rounded font-mono font-bold text-[10px] transition-all cursor-pointer ${
                  addPoles === p
                    ? 'option-block-opened'
                    : 'bg-surface-2/60 text-ink-muted option-block-hovered border border-transparent'
                }`}
              >
                {p}P
              </button>
            ))}
          </div>
          <Button
            variant="ok"
            onClick={handleAddCircuit}
            className="inline-flex items-center gap-1 !px-2.5 !py-1"
          >
            <Plus className="w-3 h-3" />
            Add Circuit
          </Button>
        </div>
      </div>

      {panel.circuits.length === 0 ? (
        <div className="border border-dashed border-border rounded-xl p-4 text-center text-ink-muted text-xs font-mono italic bg-surface-2/30">
          No circuits yet. Click "Add Circuit" to start listing loads (individual chargers) or downstream panels.
        </div>
      ) : (
        <div className="overflow-x-auto border border-border rounded-lg">
          <table className="w-full text-xs font-mono border-collapse">
            <thead>
              <tr className="bg-accent-tint text-accent text-[10px] font-bold">
                <th colSpan={5 + phaseCols.length + 5} className="px-2 py-1.5 border border-border text-center uppercase tracking-wider">
                  {buildPanelBannerText(panel.header)}
                </th>
              </tr>
              <tr className="bg-surface-2 text-ink-muted uppercase text-[9px]">
                <th className="px-2 py-2 border border-border text-left">Circuit</th>
                <th className="px-2 py-2 border border-border text-left">Name</th>
                <th className="px-2 py-2 border border-border text-left">OCPD Rating</th>
                <th className="px-2 py-2 border border-border text-left">Poles</th>
                <th className="px-2 py-2 border border-border text-right">Connected Load</th>
                {phaseCols.map(p => <th key={p} className="px-2 py-2 border border-border text-right">{p}</th>)}
                <th className="px-2 py-2 border border-border text-right">Connected Load</th>
                <th className="px-2 py-2 border border-border text-left">Poles</th>
                <th className="px-2 py-2 border border-border text-left">OCPD Rating</th>
                <th className="px-2 py-2 border border-border text-left">Name</th>
                <th className="px-2 py-2 border border-border text-left">Circuit</th>
              </tr>
            </thead>
            <tbody>
              {scheduleGrid.map(({ row, left, right }) => {
                return (
                  <tr key={row} className="bg-surface-2/40 hover:bg-surface-2/40 transition-all">
                    <td className="px-2 py-1 border border-border w-14 text-center text-ink font-bold">{left ? left.slotNum : '—'}</td>
                    {left && left.isFirstRowOfSide ? renderMergedCells(left, 'left') : !left ? renderEmptyMerged('left') : null}
                    <td className="px-2 py-1 border border-border text-right text-ok font-bold whitespace-nowrap">
                      {left ? formatVA(left.legVA) : '—'}
                    </td>
                    {phaseCols.map(p => {
                      const rowPhase = left?.phase ?? right?.phase;
                      if (rowPhase !== p) return <td key={p} className="px-2 py-1 border border-border" />;
                      const sum = (left?.legVA || 0) + (right?.legVA || 0);
                      return <td key={p} className="px-2 py-1 border border-border text-right text-ink">{formatVA(sum)}</td>;
                    })}
                    <td className="px-2 py-1 border border-border text-right text-ok font-bold whitespace-nowrap">
                      {right ? formatVA(right.legVA) : '—'}
                    </td>
                    {right && right.isFirstRowOfSide ? renderMergedCells(right, 'right') : !right ? renderEmptyMerged('right') : null}
                    <td className="px-2 py-1 border border-border w-14 text-center text-ink font-bold">{right ? right.slotNum : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-surface-2/60">
                <td colSpan={5} className="px-2 py-1.5 border border-border text-right text-[10px] font-mono font-bold text-ink-muted uppercase">Connected Load (VA)</td>
                {phaseCols.map(p => <td key={p} className="px-2 py-1.5 border border-border text-right text-ink">{formatVA(phaseTotals[p].connectedVA)}</td>)}
                <td colSpan={5} className="px-2 py-1.5 border border-border text-center text-ink font-bold">Total Connected Load (VA): {formatVA(totals.totalConnectedVA)}</td>
              </tr>
              <tr className="bg-surface-2/60">
                <td colSpan={5} className="px-2 py-1.5 border border-border text-right text-[10px] font-mono font-bold text-ink-muted uppercase">Demand Load (VA)</td>
                {phaseCols.map(p => <td key={p} className="px-2 py-1.5 border border-border text-right text-ink">{formatVA(phaseTotals[p].demandVA)}</td>)}
                <td colSpan={5} className="px-2 py-1.5 border border-border text-center text-ink font-bold">Total Demand: {formatVA(totals.totalDemandVA)} VA / {totals.totalDemandA.toFixed(2)} A</td>
              </tr>
              <tr className="bg-surface-2/60">
                <td colSpan={5} className="px-2 py-1.5 border border-border text-right text-[10px] font-mono font-bold text-ink-muted uppercase">Line Current (A)</td>
                {phaseCols.map(p => <td key={p} className="px-2 py-1.5 border border-border text-right text-ok font-bold">{phaseTotals[p].lineCurrentA.toFixed(2)}</td>)}
                <td colSpan={5} className="px-2 py-1.5 border border-border text-center text-ok font-bold">Max Line Current (A): {totals.maxLineCurrentA.toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Optional Footer Note — prints as its own full-width row at the bottom of this panel's
          real Load Calculations Schedule table (see buildLoadScheduleTableGrid) when non-blank;
          left empty, nothing extra is added. */}
      {panel && (
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <label className="block text-[10px] uppercase font-mono font-bold text-ink-muted tracking-wider mb-1">Footer Note (optional)</label>
            <input
              type="text"
              value={panel.header.footerNote || ''}
              onChange={e => patchHeader({ footerNote: e.target.value.toUpperCase() })}
              placeholder="e.g. LOAD MANAGEMENT LIMITS TOTAL CURRENT PER PHASE TO..."
              className={inputCls + " w-full"}
            />
          </div>
          {notesLibrary && notesLibrary.length > 0 && (
            <select
              value=""
              onChange={e => { if (e.target.value) patchHeader({ footerNote: e.target.value }); }}
              className={inputCls + " max-w-[160px]"}
              title="Insert from Notes Library"
            >
              <option value="">+ From Library…</option>
              {notesLibrary.map((note, idx) => (
                <option key={idx} value={note}>{note.slice(0, 45)}{note.length > 45 ? "…" : ""}</option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Delete circuit list — the mirrored table above has no room for a delete affordance per
          merged cell without breaking the rowSpan layout, so circuit removal lives here. */}
      <div className="flex flex-col gap-1">
        <span className="text-[10px] uppercase font-mono font-bold text-ink-muted tracking-wider">Remove a Circuit</span>
        <div className="flex flex-wrap gap-1.5">
          {panel.circuits.map(c => (
            <button
              key={c.id}
              type="button"
              onClick={() => handleDeleteCircuit(c.id)}
              title={`Delete circuit ${c.circuitNumbers}`}
              className="px-2 py-1 bg-surface-2/60 border border-border hover:border-danger/60 hover:text-danger text-ink-muted rounded font-mono text-[10px] flex items-center gap-1 transition-all"
            >
              <Trash2 className="w-3 h-3" />
              {c.circuitNumbers || '?'} — {c.isSpace ? 'SPACE' : (c.name || 'Unnamed')}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
