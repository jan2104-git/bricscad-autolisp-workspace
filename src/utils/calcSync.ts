import {
  LayoutConfig,
  rebuildBlocksForPanels,
  reflowLoadSchedulePanels,
  ensureVoltageDropBlocks,
  stripVoltageDropBlocks,
  reflowVoltageDropTable,
  getLoadSchedulePanels,
  getAllLoadSchedulePanels,
  VOLTAGE_DROP_TABLE_HEADERS,
  VOLTAGE_DROP_TABLE_COL_WIDTHS
} from './lispGenerator';
import {
  calculateConductorSizing,
  buildConduitTableGrid,
  sortByTagId,
  buildWireCalcHeaderMText,
  syncLoadSchedulePanels,
  syncVoltageDropRowsFromEquipment
} from './necCalculator';
import { EquipmentType, SavedCalculation, SavedOcpdCalculation } from '../types/nec';
import { SldEquipmentNode } from '../types/sld';
import coordinatesConfig from '../config/coordinates.json';

// Project-wide equipment -> calc sync. Wire Size, Load Schedule and Voltage Drop all derive
// auto-managed values from Equipment Details (E-03) — this used to run inside each tab's own
// component, so it only happened for the one sheet that tab happened to be showing, and not at
// all while the tab was closed. The LISP/PDF output, Sheet Manager and every other sheet then
// kept stale values until someone visited each tab/sheet by hand. Running it here, once, over
// every sheet, keeps every tab looking at the same numbers no matter which one made the edit.

const vdBlockCfg = coordinatesConfig.voltageDropTableBlock;
export const VOLTAGE_DROP_BLOCK_DEFAULTS = {
  name: vdBlockCfg.name,
  x: vdBlockCfg.x,
  y: vdBlockCfg.y,
  customTableProps: {
    numRows: vdBlockCfg.numRows,
    numCols: VOLTAGE_DROP_TABLE_HEADERS.length,
    colWidths: VOLTAGE_DROP_TABLE_COL_WIDTHS,
    headers: VOLTAGE_DROP_TABLE_HEADERS
  }
};

const e03NodesOf = (layouts: LayoutConfig[]): SldEquipmentNode[] =>
  layouts.find(l => l.name === 'E-03')?.sldEquipment?.nodes || [];

const latestOcpdAmps = (calcs: SavedOcpdCalculation[], ocpdType: string): number | null => {
  const matches = calcs.filter(c => c.inputs.equipmentType === ocpdType);
  return matches.length > 0 ? matches[matches.length - 1].outputs.selectedAmpacity : null;
};

// Same priority WireSizer's live form uses: a Panel/Sub Panel's own Breaker Rating, else the sum
// of its directly-connected Current-mode chargers; otherwise the matching OCPD calc — this
// sheet's own first, then any other E-03 sheet's (so OCPD applied on a different sheet than Wire
// Size is looking at still reaches it).
export function resolveAutoCurrentForEquipment(
  node: SldEquipmentNode | undefined,
  type: EquipmentType | undefined,
  e03Nodes: SldEquipmentNode[],
  sheetOcpd: SavedOcpdCalculation[],
  projectOcpd: SavedOcpdCalculation[]
): number | null {
  if (node && (node.kind === 'panel' || node.kind === 'subPanel')) {
    if (node.breakerRatingAmps !== undefined) return node.breakerRatingAmps;
    const currentModeChargers = e03Nodes.filter(n =>
      n.kind === 'evCharger' && n.connectedToId === node.id && (n.chargerInputMode || 'Current') === 'Current'
    );
    if (currentModeChargers.length === 0) return null;
    return currentModeChargers.reduce((sum, n) => sum + (n.chargerCurrentAmps ?? 0) * (n.chargerCount ?? 1), 0);
  }
  const ocpdType = type === 'Panel' ? 'EV Distribution Panel' : type === 'EVSE Charger' ? 'EV Charger' : undefined;
  if (!ocpdType) return null;
  return latestOcpdAmps(sheetOcpd, ocpdType) ?? latestOcpdAmps(projectOcpd, ocpdType);
}

function syncWireCalcs(layouts: LayoutConfig[], maxAmbientTemp: number | undefined): { layouts: LayoutConfig[]; changed: boolean } {
  const e03Nodes = e03NodesOf(layouts);
  const projectOcpd = layouts.filter(l => /^E-03(\.\d+)?$/.test(l.name)).flatMap(l => l.ocpdCalculations || []);
  const freshAmbientTemp = maxAmbientTemp !== undefined ? maxAmbientTemp : 30;
  let anyChanged = false;
  const next = layouts.map(layout => {
    const calcs = layout.calculations || [];
    if (calcs.length === 0) return layout;
    let changed = false;
    const resynced: SavedCalculation[] = calcs.map(calc => {
      let nextInputs = calc.inputs;
      if (calc.inputs.currentIsAuto !== false && calc.inputs.equipmentName) {
        const linked = e03Nodes.find(n => (n.tagName || '').trim() === calc.inputs.tagId.trim());
        const auto = resolveAutoCurrentForEquipment(linked, calc.inputs.equipmentType, e03Nodes, layout.ocpdCalculations || [], projectOcpd);
        if (auto !== null && auto !== nextInputs.customCurrent) {
          nextInputs = { ...nextInputs, maxAcCurrent: auto, customCurrent: auto };
        }
      }
      if (nextInputs.ambientTemp !== freshAmbientTemp) {
        nextInputs = { ...nextInputs, ambientTemp: freshAmbientTemp };
      }
      if (nextInputs === calc.inputs) return calc;
      changed = true;
      return { ...calc, inputs: nextInputs, outputs: calculateConductorSizing(nextInputs) };
    });
    if (!changed) return layout;
    anyChanged = true;
    return {
      ...layout,
      calculations: resynced,
      conduitTableData: buildConduitTableGrid(resynced),
      wireCalculationText: buildWireCalcHeaderMText() + sortByTagId(resynced).map(c => c.outputs.formattedMText || c.outputs.rawOutputText).join('\n\n')
    };
  });
  return { layouts: anyChanged ? next : layouts, changed: anyChanged };
}

function syncLoadSchedules(layouts: LayoutConfig[]): { layouts: LayoutConfig[]; changed: boolean } {
  const e03Nodes = e03NodesOf(layouts);
  const linkablePanelNodes = e03Nodes.filter(n => n.kind === 'panel' || n.kind === 'subPanel');
  const allPanels = getAllLoadSchedulePanels(layouts);
  let anyChanged = false;
  const next = layouts.map(layout => {
    const panels = getLoadSchedulePanels(layout);
    if (panels.length === 0) return layout;
    const { panels: updatedPanels, changed } = syncLoadSchedulePanels(panels, linkablePanelNodes, e03Nodes, allPanels);
    if (!changed) return layout;
    anyChanged = true;
    return {
      ...layout,
      loadSchedulePanels: updatedPanels,
      loadSchedulePanel: undefined,
      blocks: rebuildBlocksForPanels(updatedPanels, layout.blocks || [])
    };
  });
  return anyChanged ? { layouts: reflowLoadSchedulePanels(next), changed: true } : { layouts, changed: false };
}

// Mirrors the Electrical tab's defaultE03xSheet: E-03.1 (or the first E-03.x) that holds a Load
// Schedule, else the first E-03.x, else E-03 itself.
export function defaultVoltageDropSheetIndex(layouts: LayoutConfig[]): number {
  const e03x = layouts.filter(l => /^E-03\.\d+$/.test(l.name));
  const withPanels = e03x.filter(l => getLoadSchedulePanels(l).length > 0);
  const pick = withPanels.find(l => l.name === 'E-03.1') || withPanels[0] || e03x[0] || layouts.find(l => l.name === 'E-03');
  return pick ? layouts.indexOf(pick) : -1;
}

function syncVoltageDrop(layouts: LayoutConfig[]): { layouts: LayoutConfig[]; changed: boolean } {
  const e03Nodes = e03NodesOf(layouts);
  let current = layouts;
  let anyChanged = false;
  // Sheets that already hold rows keep syncing where they are; a project with no rows anywhere
  // yet gets its first ones on the same default sheet the Voltage Drop tab opens to.
  const withRows = layouts.map((l, i) => ((l.voltageDropRows || []).length > 0 ? i : -1)).filter(i => i >= 0);
  const targets = withRows.length > 0 ? withRows : [defaultVoltageDropSheetIndex(layouts)].filter(i => i >= 0);
  // Sheet by sheet against the running result, so rows created on one sheet count as "already
  // covered" (allRows) for the next — same no-duplicates rule the per-tab sync used.
  targets.forEach(idx => {
    const layout = current[idx];
    const rows = sortByTagId(layout.voltageDropRows || []);
    const allRows = current.flatMap(l => l.voltageDropRows || []);
    const allCalculations = current.flatMap(l => l.calculations || []);
    const { rows: updatedRows, changed } = syncVoltageDropRowsFromEquipment(rows, e03Nodes, allRows, allCalculations);
    if (!changed) return;
    anyChanged = true;
    const blocks = updatedRows.length === 0
      ? stripVoltageDropBlocks(layout.blocks || [])
      : ensureVoltageDropBlocks(layout, VOLTAGE_DROP_BLOCK_DEFAULTS);
    current = [...current];
    current[idx] = { ...layout, voltageDropRows: updatedRows, blocks };
  });
  return anyChanged ? { layouts: reflowVoltageDropTable(current), changed: true } : { layouts, changed: false };
}

// Wire Size first — Voltage Drop borrows each wire tag's sized conductor/parallel-run count, so
// it has to see the freshly re-sized tags, not the pre-sync ones.
export function syncCalcsFromEquipment(
  layouts: LayoutConfig[],
  maxAmbientTemp: number | undefined
): { layouts: LayoutConfig[]; changed: boolean } {
  const wire = syncWireCalcs(layouts, maxAmbientTemp);
  const load = syncLoadSchedules(wire.layouts);
  const vd = syncVoltageDrop(load.layouts);
  return { layouts: vd.layouts, changed: wire.changed || load.changed || vd.changed };
}
