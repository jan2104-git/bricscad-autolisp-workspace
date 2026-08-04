// SLD Equipment/Connection editor (E-03) — a manual, freeform graph of real equipment entities
// with tags/status. Single source of truth for the Equipment Details tab and its Single-Line
// Preview, and for the model-space AutoLISP SLD emission.

export type SldEquipmentKind = 'transformer' | 'meter' | 'panel' | 'subPanel' | 'evCharger';
export type SldEquipmentStatus = 'New' | 'Existing';

export interface SldEquipmentNode {
  id: string;
  kind: SldEquipmentKind;
  tagName: string;              // blank on creation, user types it in
  status: SldEquipmentStatus;   // default 'New'
  x: number;
  y: number;
  notes?: string;                // optional free text (rating/model)
  name?: string;                 // panel/sub panel label, e.g. "EVD PANEL"
  ratingKVA?: number;             // transformer rating, kVA
  paramValue?: string;            // Dynamic block property value to apply on insert (e.g. Transformer's "TRANSFORMERS" lookup — "277/480V SECONDARY" etc.), matched against the block's own allowed-values list by SetDynamicBlockPropertyAuto. Per-instance — overrides the kind-wide default set in the SLD tab's Block Mapping.
  connectedToId?: string;         // id of the upstream equipment node this one is fed from
                                  // (Panel <- Transformer/Meter, Sub Panel <- Panel/Sub Panel,
                                  // EV Charger <- Panel/Sub Panel)
  connectedVA?: number;          // input for the Load Calculation table (E-03.x) — also doubles
                                  // as Charger Power (VA) when chargerInputMode is 'Power'
  demandFactor?: number;         // default 1.25 when undefined
  chargerInputMode?: 'Current' | 'Power'; // which of the two fields below is the live entry
  chargerCurrentAmps?: number;   // rated current per EV charger (A)
  chargerCount?: number;         // number of chargers this node represents/aggregates
  systemVoltage?: '120/240' | '208Y/120' | '480Y/277'; // drives connectedVA = LL voltage x current x count
  chargerPoles?: 2 | 3;          // Level 2 charger = 2-pole (default), DC fast/Level 3 = 3-pole —
                                  // drives how the Load Schedule auto-generates this node's circuits
  panelRatingAmps?: number;      // Panel/Sub Panel bus rating (A), e.g. 400
  breakerRatingAmps?: number;    // Panel/Sub Panel's own main/feeder breaker (OCPD) rating (A)
  breakerRatingAuto?: boolean;   // true while breakerRatingAmps is still auto-synced from OCPD
                                  // (EquipmentTagList); false once the user picks a value from
                                  // the dropdown by hand, so it stops getting overwritten —
                                  // stored on the node (not a transient ref) so it survives a
                                  // remount/reload instead of silently freezing either way
}

export interface SldEquipmentConnection {
  id: string;
  fromId: string; // SldEquipmentNode.id
  toId: string;   // SldEquipmentNode.id
}

export interface SldEquipmentDiagram {
  nodes: SldEquipmentNode[];
  connections: SldEquipmentConnection[];
}
