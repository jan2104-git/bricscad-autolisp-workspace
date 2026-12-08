import React, { useState, useRef, useEffect } from "react";
import {
  DEFAULT_LAYOUTS_CONFIG,
  LayoutConfig,
  BlockConfig,
  ProjectInfo,
  BLOCK_COORDINATE_MAPS,
  generateAutoLispCode,
  DEFAULT_PROJECT_SCOPE,
  DEFAULT_G02_COLUMNS,
  GeneralNotesColumn,
  GeneralNotesSection,
  buildLoadScheduleRows,
  buildVoltageDropTableRows,
  splitCodeNotes,
  DEFAULT_ADDITIONAL_CODE_NOTES,
  collectProjectImages,
  SldBlockMappingEntry,
  getLoadSchedulePanels,
  getAllLoadSchedulePanels,
  loadScheduleBlockName,
  applyAutoSheetTitles,
  projectCommandSlug,
  projectMainCommand,
  projectReloadCommand,
  generatePythonController,
  TabFeedback,
  EntityFeedback,
  VOLTAGE_DROP_TABLE_HEADERS,
  VOLTAGE_DROP_TABLE_COL_WIDTHS,
  LogoLibraryEntry,
  formatSiteCoordinates,
} from "./utils/lispGenerator";
import { parseLispProject, ParsedLispImport } from "./utils/lispParser";
import { PanelHeaderInfo, PanelPhaseConfig, SavedPanel } from "./types/nec";
import { SldEquipmentKind } from "./types/sld";
import { equipmentDetailsIncomplete } from "./utils/sldTopology";
import { syncLoadSchedulePanels } from "./utils/necCalculator";
import { syncCalcsFromEquipment } from "./utils/calcSync";
import { parseUsAddress } from "./utils/addressParse";
import { geocodeAddress as geocodeLatLng } from "./utils/geocode";
import { generateMultiSheetPdf, downloadPdf } from "./utils/pdfGenerator";
import WireSizer from "./components/WireSizer";
import { mascotSrc } from "./components/Mascot";

const headerMascotSrc = mascotSrc("header");
import OcpdSizer from "./components/OcpdSizer";
import EquipmentTagList from "./components/EquipmentTagList";
import ConduitSchedule from "./components/ConduitSchedule";
import VoltageDropSchedule from "./components/VoltageDropSchedule";
import PanelLoadSchedule from "./components/PanelLoadSchedule";
import LookupTables from "./components/LookupTables";
import SheetPdfPreview from "./components/SheetPdfPreview";
import SheetNotesTab from "./components/SheetNotesTab";
import SldGeneratorTab from "./components/SldGeneratorTab";
import retiredNotesConfig from "./config/retiredNotes.json";
import NotesEditor, { parseNotesItems, formatNotesContent } from "./components/NotesEditor";
import G02NotesEditor from "./components/G02NotesEditor";
import NecCecTags from "./components/NecCecTags";
import Card from "./components/ui/Card";
import SectionTitle from "./components/ui/SectionTitle";
import Badge from "./components/ui/Badge";
import Button from "./components/ui/Button";
import { clampPopupX, clampPopupY } from "./utils/popupPosition";
import revisionReasonsConfig from "./config/revisionReasons.json";
import labelsConfig from "./config/labels.json";
import projectScopeConfig from "./config/projectScope.json";
import defaultsLibraryCategoriesConfig from "./config/defaultsLibraryCategories.json";
import workspaceTabsConfig from "./config/workspaceTabs.json";
import workspaceTabGroupsConfig from "./config/workspaceTabGroups.json";
import sampleDefaultsConfig from "./config/sampleDefaults.json";
import aerialViewConfig from "./config/aerialView.json";
import editPermissionsConfig from "./config/editPermissions.json";
import AerialViewTab from "./components/AerialViewTab";
import { 
  Copy,
  Check,
  Download,
  Plus, 
  X, 
  FolderSync, 
  FileCode2,
  Save,
  Cpu,
  Layers,
  Zap,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  ArrowLeft,
  ClipboardList,
  BookOpen,
  Lock,
  Unlock,
  Trash2,
  Eye,
  EyeOff,
  Table,
  Settings,
  Pencil,
  UserPlus,
  Users,
  Palette,
  ImagePlus,
  Search,
  CheckSquare,
  Square,
  GitBranch,
  RefreshCcw,
  Sun,
  Moon,
  FilePlus,
  FolderOpen,
  MessageSquare,
  Filter,
  Upload,
  AlertTriangle,
  Rocket,
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Shield,
  Link as LinkIcon,
  MapPin,
} from "lucide-react";

export interface ThemeVariant {
  id: string;
  name: string;
  active: string;
  hover: string;
  border: string;
  previewBg: string;
  description: string;
}

export const THEME_VARIANTS: ThemeVariant[] = [
  { id: "standard", name: "Standard Theme", active: "#c00000", hover: "#a00000", border: "#000000", previewBg: "#2e0000", description: "Standard CAD red theme with exact vivid red shade active in both default (light) and dark mode" },
  { id: "maroon", name: "Deep Maroon", active: "#4a0700", hover: "#660e03", border: "#000000", previewBg: "#220b0e", description: "Classic rich dark maroon industrial CAD theme" },
  { id: "rose", name: "Crimson Rose", active: "#701128", hover: "#8c1735", border: "#360410", previewBg: "#290710", description: "Vibrant burgundy red accent theme" },
  { id: "emerald", name: "Emerald Forest", active: "#064e3b", hover: "#047857", border: "#022c22", previewBg: "#06231c", description: "Deep dark green NEC electrical engineering theme" },
  { id: "cobalt", name: "Midnight Cobalt", active: "#1e3a8a", hover: "#1d4ed8", border: "#0f172a", previewBg: "#0f1c3f", description: "Deep navy cobalt blue workstation style" },
  { id: "amethyst", name: "Royal Amethyst", active: "#4c1d95", hover: "#6d28d9", border: "#2e1065", previewBg: "#1e0a38", description: "Sleek deep purple violet accent" },
  { id: "cyan", name: "Cyber Cyan", active: "#0891b2", hover: "#06b6d4", border: "#164e63", previewBg: "#0e303b", description: "Modern teal cyber cyan high-contrast theme" },
  { id: "amber", name: "Burnt Amber", active: "#78350f", hover: "#b45309", border: "#451a03", previewBg: "#2b1406", description: "Warm bronze amber metallic palette" },
  { id: "slate", name: "Charcoal Slate", active: "#334155", hover: "#475569", border: "#0f172a", previewBg: "#1e293b", description: "Minimalist dark slate monochrome" },
];

// Default MLeader + MText label for G-01's Location Map / Vicinity Map blocks — applies until
// the user right-clicks and overrides it, so the common case needs no manual entry.
const DEFAULT_LEADER_TEXT = labelsConfig.mapLeaderDefaultText;

// Defaults Library categories offered as type-or-pick dropdowns (<datalist id="lib-<key>">).
const LIBRARY_DATALIST_KEYS = ["evChargerName", "county", "permittingAuthority", "utility"] as const;

// Top-level tabs that hold other workspace tabs as sub-tabs (see workspaceTabGroups.json).
const WORKSPACE_TAB_GROUPS: { id: string; label: string; tabs: string[] }[] = workspaceTabGroupsConfig;

// Wrapping next/previous lookup for the arrow-key tab navigation (Up/Down/Left/Right,
// Ctrl+Left/Right) — shared by every tab row it cycles through.
function cycleValue<T>(order: readonly T[], current: T, dir: 1 | -1): T {
  const idx = order.indexOf(current);
  const nextIdx = idx === -1 ? 0 : (idx + dir + order.length) % order.length;
  return order[nextIdx];
}

// Sets a controlled <input>/<textarea>'s value the way a real user keystroke would, so React's
// own onChange fires with the new value — a plain `el.value = x` doesn't trigger React's
// synthetic event system, since React tracks value changes through the native setter it patched.
// Used by the Excel-style grid-cell paste (Ctrl+V) below to push pasted text into a table cell
// without needing every table component to wire up its own paste handler.
function setReactControlledValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

// A "grid cell" for Ctrl+C/Ctrl+V purposes — any text/number input or textarea living inside a
// table cell (the Load Schedule, Conduit Schedule, Voltage Drop, Lookup Tables, etc.), as opposed
// to a plain standalone form field elsewhere in the app. Scoping to <td>/<th> keeps this from
// hijacking Ctrl+C/V on ordinary fields like Project Name.
function isGridCell(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") return false;
  return !!el.closest("td, th");
}

// Whether a grid cell currently has a highlighted text selection (as opposed to just a blinking
// cursor) — when it does, Ctrl+C/V should fall through to the browser's normal substring
// copy/paste instead of the whole-cell Excel-style behavior. Wrapped in try/catch because
// selectionStart/End throw on input types that don't support text selection (e.g. type="number").
function gridCellHasSelection(el: HTMLInputElement | HTMLTextAreaElement): boolean {
  try {
    return el.selectionStart !== el.selectionEnd;
  } catch {
    return false;
  }
}

// Notes Library starter point #1 — kept in sync with src/config/notes.json's own seed entry (that
// file is read/written live through /api/read-notes and /api/save-notes, never statically
// imported, so this is duplicated rather than shared — see the projectInfo useState migration
// below and resolveNotesLibrary). {CODE_YEAR} is resolved per-project (e.g. "2023 NEC"/"2025 CEC")
// rather than baked in, so it can't go stale the moment a project switches code editions.
const MANDATORY_FIRST_LIBRARY_NOTE = "SCOPE OF WORK SHALL COMPLY WITH THE {CODE_YEAR} ART. 625 – ELECTRIC VEHICLE POWER TRANSFER SYSTEM.";

// A brand-new project's blank ProjectInfo — shared between the initial useState fallback and the
// "Reset Inputs" button so both produce the exact same blank slate.
const BLANK_PROJECT_INFO: ProjectInfo = {
  projectName: sampleDefaultsConfig.defaultProjectName,
  address: "",
  city: "",
  state: "",
  zip: "",
  siteCoordinates: "",
  county: "",
  permittingAuthority: "",
  utility: "",
  projectScope: DEFAULT_PROJECT_SCOPE
};

// One full (projectInfo + layouts) snapshot for multi-project support — the header's "New
// Project" / "Projects" buttons switch between these. The currently active project's data IS the
// live layouts/projectInfo state (same as before this existed); this list only holds every OTHER
// saved snapshot, refreshed with the current state right before a switch/new so nothing is lost.
interface SavedProject {
  id: string;
  name: string;
  projectInfo: ProjectInfo;
  layouts: LayoutConfig[];
  updatedAt: string;
  archived?: boolean; // hidden from the quick-switch dropdown/list until unarchived; cleared
  // automatically the next time this project becomes active again (snapshotActiveProject's own
  // literal never carries it forward — see there)
}

// Strips the "(Table)"/"(MText)" suffix for display — the block name itself ("TEMPLATE BLOCK")
// already matches the real dynamic block name inside the .dwg, so no aliasing is needed.
const displayBlockName = (name: string) => name.replace(/\s*\((Table|MText)\)/i, "");

// G-01 block text composers — pure functions of ProjectInfo, shared between the Input Tab's
// General Inputs fields and the G-01 sheet's own right-click popups so both stay in sync no
// matter which surface an edit comes from.
function composeTitleBlockText(info: ProjectInfo): string {
  const line1 = (info.projectName || "").toUpperCase().trim();
  const line2 = "ELECTRIC VEHICLE CHARGING STATION";
  const line3 = `${info.address || ""}, ${info.city || ""}, ${info.state || ""} ${info.zip || ""}`.toUpperCase();
  return `${line1}\n${line2}\n${line3}`;
}

function composeApplicableCodesText(info: ProjectInfo): string {
  const isCec = info.codeStandard === "CEC";
  const codeLines = isCec
    ? [
        `${info.cecYear || 2025} CALIFORNIA ELECTRICAL CODE`,
        `${info.cbcYear || 2025} CALIFORNIA BUILDING CODE`,
        `${info.cfcYear || 2025} CALIFORNIA FIRE CODE`,
      ]
    : [
        `${info.necYear || 2023} NATIONAL ELECTRICAL CODE (NEC)`,
        `${info.ibcYear || 2021} INTERNATIONAL BUILDING CODE (IBC)`,
        `${info.ifcYear || 2021} INTERNATIONAL FIRE CODE (IFC)`,
      ];
  const { before: codeNotesBefore, after: codeNotesAfter } = splitCodeNotes(info.additionalCodeNotes);
  return [...codeNotesBefore, ...codeLines, ...codeNotesAfter].join("\n");
}

// "2023 NEC" / "2025 CEC" — same electrical-code year + standard abbreviation pairing
// composeApplicableCodesText uses for G-01's own codeLines[0], factored out here so a Notes
// Library entry can reference the project's actual selected code edition instead of a literal
// year that goes stale the moment the project switches editions.
function resolveCodeYearLabel(info: ProjectInfo): string {
  return info.codeStandard === "CEC" ? `${info.cecYear || 2025} CEC` : `${info.necYear || 2023} NEC`;
}

// Notes Library entries can carry a {CODE_YEAR} placeholder (see MANDATORY_FIRST_LIBRARY_NOTE)
// that's resolved here — every "+ Add Predefined" quick-pick (NotesEditor) should be fed this
// resolved list, not projectInfo.notesLibrary directly, so what actually gets inserted onto a
// sheet reads the real code year, not the literal placeholder text. The Library management UI
// itself (Template Manager) is the one place that should keep showing the RAW unresolved entries,
// so the user is still editing the real template.
function resolveNotesLibrary(library: string[] | undefined, info: ProjectInfo): string[] {
  const codeYearLabel = resolveCodeYearLabel(info);
  return (library || []).map(note => note.replace(/\{CODE_YEAR\}/g, codeYearLabel));
}

function composeLocationInfoText(info: ProjectInfo): string {
  const rows: [string, string][] = [
    ["SITE COORDINATES", formatSiteCoordinates(info.siteCoordinates)],
    ["ADDRESS", info.address || ""],
    ["CITY", info.city || ""],
    ["STATE", info.state || ""],
    ["ZIP", info.zip || ""],
    ["COUNTY", info.county || ""],
    ["PERMITTING AUTHORITY", info.permittingAuthority || ""],
    ["UTILITY", info.utility || ""],
  ];
  return rows.map(([label, val]) => `${label} : ${val}`.toUpperCase()).join("\n");
}

// ASCE/SEI edition tracks the *building* code (IBC for NEC projects, CBC for CEC projects) that
// references it — not the electrical code — per labels.json's asceByBuildingCodeYear thresholds.
function deriveAsceFromBuildingCode(info: ProjectInfo): string {
  const year = (info.codeStandard || "NEC") === "CEC" ? (info.cbcYear || 2025) : (info.ibcYear || 2021);
  const tiers = labelsConfig.asceByBuildingCodeYear as { minYear: number; value: string }[];
  const match = tiers.find(t => year >= t.minYear);
  return match?.value || "";
}

type ProjectScopeFieldKey = "numEvcs" | "evcsMfgModel" | "evcsMounting" | "electricalService" | "pedestalQty" | "bollardQty" | "wheelstopQty" | "signageQty" | "numAccessibleEvcs" | "asce" | "windSpeed" | "snowLoad" | "windExposureCat" | "riskCategory";
// Same list/order the LISP generator prints (src/config/projectScope.json).
const PROJECT_SCOPE_FIELDS: [string, ProjectScopeFieldKey][] = projectScopeConfig.fields.map(f => [f.label, f.field as ProjectScopeFieldKey]);
// Fields whose row is left out of the G-01 scope table when blank (projectScope.json omitWhenBlank).
const PROJECT_SCOPE_OMIT_WHEN_BLANK = new Set(projectScopeConfig.fields.filter(f => "omitWhenBlank" in f && f.omitWhenBlank).map(f => f.field));

function composeProjectScopeText(info: ProjectInfo): string {
  const hidden = info.projectScopeHidden || [];
  return PROJECT_SCOPE_FIELDS
    .filter(([, field]) => !hidden.includes(field))
    .filter(([, field]) => !PROJECT_SCOPE_OMIT_WHEN_BLANK.has(field) || String(info[field] ?? "").trim() !== "")
    .map(([label, field]) => `${label} : ${info[field] || ""}`.toUpperCase())
    .join("\n");
}

// Groups every E-03(.x) sheet contiguously, in numeric order (E-03, E-03.1, E-03.2, ...), at
// wherever the first one currently sits — the sheet ORDER here is what actually drives the DWG's
// layout tab order (see generateAutoLispCode's targetLayouts/CreateLayouts, built straight off
// this array's order), so a project where something else ended up wedged between E-03.1 and
// E-03.2 (e.g. SS, added afterward) would print/tab in that same split order. Every non-E-03 sheet
// keeps its own relative position; returns the same array reference when nothing needs to move.
function reorderE03FamilyAdjacent(list: LayoutConfig[]): LayoutConfig[] {
  const isE03 = (n: string) => /^E-03(\.\d+)?$/.test(n);
  const e03Sheets = list.filter(l => isE03(l.name));
  if (e03Sheets.length <= 1) return list;
  const suffixOf = (n: string) => { const m = n.match(/^E-03\.(\d+)$/); return m ? parseInt(m[1], 10) : 0; };
  const sortedE03 = [...e03Sheets].sort((a, b) => suffixOf(a.name) - suffixOf(b.name));
  const result: LayoutConfig[] = [];
  let inserted = false;
  list.forEach(l => {
    if (isE03(l.name)) {
      if (!inserted) { result.push(...sortedE03); inserted = true; }
    } else {
      result.push(l);
    }
  });
  const unchanged = result.length === list.length && result.every((l, i) => l === list[i]);
  return unchanged ? list : result;
}

export default function App() {
  // Per-tester links — a UAT tester with no company login opens yoursite.com/p/<slug> and lands
  // straight in a project scoped to just them, restricted to the Electrical Calculations tab
  // (see ELECTRICAL-ONLY tester lockdown below); everyone else (the bare "/" URL) is admin mode
  // with the full app. Parsed once — this app never client-side navigates between different slugs
  // mid-session, and is read before any state that needs to know about it (activeWorkspaceTab's
  // initializer included).
  const testerSlug = (() => {
    const m = window.location.pathname.match(/^\/p\/([\w-]+)/);
    return m ? m[1] : null;
  })();

  // An Admin Account's own link — yoursite.com/a/<slug>, the ONLY way into Admin Mode (see the
  // Mode toggle below, which no longer switches into "admin" itself). Same parse-once convention
  // as testerSlug above.
  const adminSlug = (() => {
    const m = window.location.pathname.match(/^\/a\/([\w-]+)/);
    return m ? m[1] : null;
  })();

  // Admin Accounts (server.ts /api/admins) — named, password-protected accounts, each with its
  // own shareable link (adminSlug above), that gate access to Admin Mode. Only Developer Mode
  // (the bare "/" instance) can create/edit/delete them, via the Manage Admins modal below.
  // loggedInAdmin persists across reloads (so returning to an already-logged-into link doesn't
  // re-ask for the password every time) but is keyed to a SPECIFIC slug — see isAdminLinkAuthed
  // below, which only trusts it when it matches THIS link's own adminSlug.
  interface AdminAccount { id: string; slug: string; name: string; moduleId?: string; createdAt: string; updatedAt: string; }
  const [adminAccounts, setAdminAccounts] = useState<AdminAccount[]>([]);
  const [loggedInAdmin, setLoggedInAdmin] = useState<{ id: string; slug: string; name: string; moduleId?: string } | null>(() => {
    try {
      const saved = localStorage.getItem("bricscad_logged_in_admin");
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  const setLoggedInAdminPersisted = (admin: { id: string; slug: string; name: string; moduleId?: string } | null) => {
    setLoggedInAdmin(admin);
    try {
      if (admin) localStorage.setItem("bricscad_logged_in_admin", JSON.stringify(admin));
      else localStorage.removeItem("bricscad_logged_in_admin");
    } catch {}
  };
  // True once this exact link's login has succeeded (this session or a prior one, same browser).
  // adminSlug === null (root "/" or a tester link) is trivially "authenticated" — this only gates
  // an actual /a/<slug> visit.
  const isAdminLinkAuthed = !adminSlug || loggedInAdmin?.slug === adminSlug;

  // Developer Mode vs Admin Mode — only meaningful for this non-tester ("/") app instance, a
  // separate axis from testerSlug above. Developer Mode is just a sandboxed dev/testing
  // interface — no dedicated "TEST" project required, whichever project happens to be active
  // stays active and its generated commands are still named after it (see cmdPrefix in
  // generateAutoLispCode); New Project/Projects switching stays hidden while in this mode.
  // Admin Mode is the existing full app, and additionally auto-saves the active project to the
  // server under a fixed "admin" slug (see the debounced effect near the tester auto-save one) so
  // it shows up in Settings > UAT Report alongside real testers instead of staying local-only.
  // Reachable ONLY via an Admin Account's own link (adminSlug, after isAdminLinkAuthed) — the
  // root "/" instance has no same-page way to become "admin" anymore, only to manage/create those
  // links (Manage Admins). An /a/<slug> visit starts as "developer" (i.e. locked out) until that
  // link's own login succeeds, even if this browser's last-used mode elsewhere was "admin" — a
  // stray localStorage default must never grant Admin Mode to an unauthenticated link visit.
  const [appMode, setAppModeState] = useState<"developer" | "admin">(() => {
    if (adminSlug) return isAdminLinkAuthed ? "admin" : "developer";
    try { return (localStorage.getItem("bricscad_app_mode") as "developer" | "admin") || "admin"; } catch { return "admin"; }
  });
  // Notes text is editable while it's being developed (editPermissions.json notesEditable); once
  // that's switched off, only Developer mode can still edit it.
  const notesEditable = editPermissionsConfig.notesEditable || appMode === "developer";

  const loadAdminAccounts = () => {
    return fetch("/api/admins")
      .then(r => (r.ok ? r.json() : { admins: [] }))
      .then(data => setAdminAccounts(data.admins || []))
      .catch(err => console.error("Failed to load admin accounts:", err));
  };

  // /a/<slug> login screen state — resolves just this one account's name (never the full
  // roster — see GET /api/admins/by-slug/:slug) and checks its password.
  const [adminLinkAccountName, setAdminLinkAccountName] = useState<string | null>(null);
  const [adminLinkNotFound, setAdminLinkNotFound] = useState(false);
  const [adminLinkPassword, setAdminLinkPassword] = useState("");
  const [adminLinkError, setAdminLinkError] = useState<string | null>(null);
  const [adminLinkSubmitting, setAdminLinkSubmitting] = useState(false);
  useEffect(() => {
    if (!adminSlug || isAdminLinkAuthed) return;
    fetch(`/api/admins/by-slug/${adminSlug}`)
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(data => setAdminLinkAccountName(data.name))
      .catch(() => setAdminLinkNotFound(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminSlug]);

  const handleAdminLinkLogin = async () => {
    if (!adminSlug) return;
    setAdminLinkSubmitting(true);
    setAdminLinkError(null);
    try {
      const res = await fetch("/api/admins/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: adminSlug, password: adminLinkPassword })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setAdminLinkError(data.error || "Login failed"); return; }
      setLoggedInAdminPersisted({ id: data.admin.id, slug: adminSlug, name: data.admin.name, moduleId: data.admin.moduleId || "" });
      setAppMode("admin");
    } catch {
      setAdminLinkError("Login failed — check the server connection.");
    } finally {
      setAdminLinkSubmitting(false);
    }
  };

  // Refreshes an already-authed admin session's own moduleId/name on load — so a Module change
  // made in Manage Admins takes effect the next time this admin opens their link, without forcing
  // a re-login. Same by-slug lookup the pre-login screen uses above (data shape already includes
  // moduleId for exactly this reason).
  useEffect(() => {
    if (!adminSlug || !loggedInAdmin || loggedInAdmin.slug !== adminSlug) return;
    fetch(`/api/admins/by-slug/${adminSlug}`)
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(data => setLoggedInAdminPersisted({ ...loggedInAdmin, name: data.name, moduleId: data.moduleId || "" }))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminSlug]);

  // Manage Admins (Developer Mode / root "/" only, now a Settings sub-tab — see
  // activeSettingsSubTab === "admins") — create/rename/reset-password/delete the Admin Accounts
  // above, and copy each one's own /a/<slug> link.
  const [newAdminName, setNewAdminName] = useState("");
  const [newAdminPassword, setNewAdminPassword] = useState("");
  // "" means Full Access (unrestricted) — same convention as the server's moduleId default.
  const [newAdminModuleId, setNewAdminModuleId] = useState("");
  const [manageAdminsError, setManageAdminsError] = useState<string | null>(null);
  const [editingAdminId, setEditingAdminId] = useState<string | null>(null);
  const [editAdminName, setEditAdminName] = useState("");
  const [editAdminPassword, setEditAdminPassword] = useState("");
  const [editAdminModuleId, setEditAdminModuleId] = useState("");

  // UAT module catalog (src/config/uatModules.json) — each module names which workspace tabs a
  // tester assigned to it can see. Loaded once for both the admin (module picker/manager in
  // Settings) and a tester (to resolve their own moduleId into visibleTabs).
  // visibleSubTabs restricts sub-tabs WITHIN an already-visible top-level tab (see
  // UAT_MODULE_SUB_TAB_OPTIONS below) — keyed by the parent tab's id. A parent tab with no entry
  // here (or an entry that lists every one of its sub-tab options) is unrestricted: all of its
  // sub-tabs show. This keeps every module saved before sub-tab control existed valid as-is.
  // requiredSections is a SUBSET of visibleTabs — which of this module's visible tabs actually
  // need UAT sign-off in the Feedback tab (a tab can be visible to browse without requiring formal
  // verification). No entry (or one covering every visibleTabs entry) means "require all of
  // them", same convention as visibleSubTabs' own default. bricscadEntities is a separate,
  // developer-authored free-text checklist (e.g. "Title Block", "SLD Diagram") shown as its own
  // table in the Feedback tab — independent of any actual generated sheet block (that's
  // BlockConfig.uatStatus, a different mechanism entirely).
  interface UatModule { id: string; name: string; description: string; visibleTabs: string[]; visibleSubTabs?: Record<string, string[]>; requiredSections?: string[]; bricscadEntities?: string[]; }
  const [uatModules, setUatModules] = useState<UatModule[]>([]);
  const loadUatModules = () => {
    return fetch("/api/config-file/uatModules.json")
      .then(r => (r.ok ? r.json() : null))
      .then(data => { if (data?.content) setUatModules(JSON.parse(data.content)); })
      .catch(err => console.error("Failed to load UAT modules:", err));
  };
  useEffect(() => { loadUatModules(); }, []);

  const [layouts, setLayouts] = useState<LayoutConfig[]>(() => {
    try {
      const saved = localStorage.getItem("bricscad_layouts_config");
      if (saved) {
        const parsed = JSON.parse(saved) as LayoutConfig[];
        // Resolved once for the whole array (not per-layout) — same {CODE_YEAR} -> "2023 NEC"/
        // "2025 CEC" resolution resolveNotesLibrary applies to a live Notes Library pick, needed
        // again here to retroactively fix a NOTE block that already has the literal placeholder
        // baked into its stored text (inserted before this resolution existed, or before the
        // parseNotesItems bug below was fixed).
        let codeYearInfoForMigration: ProjectInfo = BLANK_PROJECT_INFO;
        try {
          const savedInfo = localStorage.getItem("bricscad_project_info");
          if (savedInfo) codeYearInfoForMigration = JSON.parse(savedInfo) as ProjectInfo;
        } catch {}
        const codeYearLabelForMigration = resolveCodeYearLabel(codeYearInfoForMigration);
        // Only fill in default blocks for a layout that has none saved yet — never overwrite existing edits
        const migrated = parsed.map(layout => {
          let currentBlocks = layout.blocks || [];
          if (currentBlocks.length === 0) {
            const defaultConfig = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === layout.name);
            if (defaultConfig?.blocks) {
              currentBlocks = defaultConfig.blocks;
            }
          }

          // Strip any pre-existing right-side title block entries left over from a prior save —
          // the feature has been removed, so these are no longer registered on any layout.
          currentBlocks = currentBlocks.filter(b => !/RIGHT SIDE TITLE BLOCK|RIGHT TITLE BLOCK|TEMPLATE BLOCK/i.test(b.name));

          // Ensure G-02's General Notes sections are all registered as blocks — backfill any missing from a prior save
          if (layout.name === "G-02") {
            const existingNames = new Set(currentBlocks.map(b => b.name.toUpperCase()));
            const g02Defaults = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === "G-02")?.blocks || [];
            const missing = g02Defaults.filter(b => !existingNames.has(b.name.toUpperCase()));
            if (missing.length > 0) currentBlocks = [...currentBlocks, ...missing];
          }

          // Ensure E-03's OCPD Calculation block is registered — backfill for prior saves made
          // before this block existed, so OCPD Sizer output has somewhere to reach the drawing.
          if (layout.name === "E-03" && !currentBlocks.some(b => b.name.toUpperCase().includes("OCPD"))) {
            const ocpdDefault = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === "E-03")?.blocks.find(b => b.name.toUpperCase().includes("OCPD"));
            if (ocpdDefault) currentBlocks = [...currentBlocks, ocpdDefault];
          }

          // Repair any NOTE block whose stored text already carries the bug fixed in
          // NotesEditor.tsx's parseNotesItems (an empty note round-trips through
          // formatNotesContent as "[x] ", loses its trailing space to .trim(), and the bare
          // "[x]" that's left silently became the note's literal printed text instead of parsing
          // back to "empty") and/or a still-unresolved "{CODE_YEAR}" placeholder (a Library pick
          // inserted before resolveNotesLibrary existed). Re-parsing with the FIXED parser drops
          // the bogus "[x]" item (its text is genuinely empty now), and {CODE_YEAR} is resolved
          // the same way a live Library pick already is. Runs for every sheet, not just E-03 —
          // the corrupted/unresolved text could have landed on any NOTE block.
          currentBlocks = currentBlocks.map(b => {
            if (!b.name.toUpperCase().includes("NOTE") || !b.textContent) return b;
            const items = parseNotesItems(b.textContent)
              .filter(i => i.text.trim())
              .map(i => ({ ...i, text: i.text.replace(/\{CODE_YEAR\}/g, codeYearLabelForMigration) }));
            const fixed = formatNotesContent(items);
            return fixed === b.textContent ? b : { ...b, textContent: fixed };
          });

          // Ensure A-01 / E-01 have their Sheet Title block ("SITE PLAN" / "ENLARGED EVCS SITE
          // PLAN:") — backfill for prior saves.
          if ((layout.name === "A-01" || layout.name === "E-01") && !currentBlocks.some(b => b.name.toUpperCase().includes("SHEET TITLE"))) {
            const titleDefault = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === layout.name)?.blocks.find(b => b.name.toUpperCase().includes("SHEET TITLE"));
            if (titleDefault) currentBlocks = [titleDefault, ...currentBlocks];
          }
          // A-01's title was briefly seeded as "SITE PLAN" (no colon) — bring those up to date.
          if (layout.name === "A-01") {
            currentBlocks = currentBlocks.map(b => b.name.toUpperCase().includes("SHEET TITLE") && b.textContent === "SITE PLAN"
              ? { ...b, textContent: sampleDefaultsConfig.a01.sheetTitleText } : b);
          }

          // (E-03's NOTES block is no longer seeded with starter notes — sheets start empty and
          // get notes from General Inputs > NOTES.)

          // Ensure E-03.1 has its "Sheet Title" block registered (LOAD CALCULATIONS, above the
          // Load Schedule table) — backfill for prior saves made before it existed.
          if (layout.name === "E-03.1" && !currentBlocks.some(b => b.name.toUpperCase().includes("SHEET TITLE"))) {
            const titleDefault = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === "E-03.1")?.blocks.find(b => b.name.toUpperCase().includes("SHEET TITLE"));
            if (titleDefault) currentBlocks = [titleDefault, ...currentBlocks];
          }
          // Ensure any E-03.x sheet that actually HAS Voltage Drop rows also has a "Voltage Drop
          // Title" MText block above its table. E-03.1's own default template no longer includes
          // this block (Voltage Drop moved to E-03.2's template in a later restructure — see
          // DEFAULT_LAYOUTS_CONFIG), so a project whose Voltage Drop table still lives on E-03.1
          // (or was moved to some other E-03.x sheet via VoltageDropSchedule's "Move to Sheet")
          // could never get one backfilled by looking up that sheet's OWN template, since it might
          // not have one to copy. E-03.2's template still does, so that's the one borrowed from —
          // its block shape (position, default text) is the same regardless of which sheet it
          // ends up on.
          if (/^E-03\.\d+$/.test(layout.name) && (layout.voltageDropRows || []).length > 0
              && !currentBlocks.some(b => b.name.toUpperCase().includes("VOLTAGE DROP TITLE"))) {
            const vdTitleDefault = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === "E-03.2")?.blocks.find(b => b.name.toUpperCase().includes("VOLTAGE DROP TITLE"));
            if (vdTitleDefault) currentBlocks = [vdTitleDefault, ...currentBlocks];
          }

          // Rename any pre-existing Voltage Drop table block still carrying its old registered
          // name/printed banner ("...SCHEDULE") — the block name IS the text printed on the
          // drawing for this generic-custom-table path (see generateAutoLispCode's
          // isCustomTable branch), so a project saved before this rename would otherwise keep
          // printing "VOLTAGE DROP CALCULATIONS SCHEDULE" forever, no matter what
          // DEFAULT_LAYOUTS_CONFIG/coordinates.json now say for a BRAND NEW block.
          currentBlocks = currentBlocks.map(b =>
            b.name.toUpperCase() === "VOLTAGE DROP CALCULATIONS SCHEDULE (TABLE)"
              ? { ...b, name: "VOLTAGE DROP CALCULATIONS (Table)" }
              : b
          );

          // A "LOAD CALCULATIONS SCHEDULE..." table block still sitting at its old x=0.625" —
          // 0.75" further left than Sheet Title/Voltage Drop Title/Voltage Drop table's own left
          // margin (1.375"), which every template now uses (see loadScheduleBlockDefaults). A
          // project saved before that fix has its table's left edge sticking out past its own
          // heading and never lining up with the Voltage Drop table cascaded below it — this only
          // touches blocks still at the exact stale 0.625" default, so a position the user
          // deliberately moved elsewhere is left alone.
          currentBlocks = currentBlocks.map(b =>
            b.isCustomTable && b.name.toUpperCase().includes("LOAD") && b.name.toUpperCase().includes("SCHEDULE") && Math.abs(b.x - 0.625) < 0.01
              ? { ...b, x: 1.375 }
              : b
          );

          // Any E-03(.x) sheet can end up carrying a "Voltage Drop Title"/table block with no real
          // data behind it — either a project saved before the E-03.1 -> E-03.2 template
          // restructure (including the plain "E-03" wire calc sheet, which is where Voltage Drop
          // originally lived before it got E-03.1/E-03.2 of its own), or (more commonly now) a
          // sheet VoltageDropSchedule's "Move to Sheet" just moved the table OFF of, leaving its
          // blocks behind since the move only ever touches the TARGET sheet's blocks. Drop it here,
          // but only when THIS layout's own voltageDropRows are actually empty — a sheet with real
          // Voltage Drop data of its own keeps it.
          if (/^E-03(\.\d+)?$/.test(layout.name) && (layout.voltageDropRows || []).length === 0) {
            currentBlocks = currentBlocks.filter(b => !b.name.toUpperCase().includes("VOLTAGE DROP"));
          }

          // A Voltage-Drop-only E-03.x sheet (no Load Schedule table of its own) whose Title/Table
          // are still sitting at DEFAULT_LAYOUTS_CONFIG's "E-03.2" template values — that template
          // assumes the Title cascades below a Load Schedule table on the SAME sheet (mid-sheet Y,
          // table nudged right of it), which strands the Title mid-sheet with the Table floating
          // off to the right, disconnected from it, once there's no Load Schedule table above to
          // cascade from. Reposition both to the top-left corner (matching every other sheet's
          // Sheet Title position) with the Table exactly 1" below — gated to the exact stale
          // default position so a Title the user deliberately moved elsewhere is never overwritten.
          if (/^E-03\.\d+$/.test(layout.name) && getLoadSchedulePanels(layout).length === 0) {
            const STALE_TITLE = { x: 1.375, y: 13.0625 };
            const STALE_TABLE = { x: 14.5, y: 19.5 };
            const TOP_LEFT = { x: 1.375, y: 22.875 };
            const isAt = (b: BlockConfig, p: { x: number; y: number }) => Math.abs(b.x - p.x) < 0.01 && Math.abs(b.y - p.y) < 0.01;
            currentBlocks = currentBlocks.map(b => {
              const nameUpper = b.name.toUpperCase();
              if (nameUpper.includes("VOLTAGE DROP TITLE") && isAt(b, STALE_TITLE)) {
                return { ...b, x: TOP_LEFT.x, y: TOP_LEFT.y };
              }
              if (nameUpper.includes("VOLTAGE DROP") && b.isCustomTable && isAt(b, STALE_TABLE)) {
                return { ...b, x: TOP_LEFT.x, y: TOP_LEFT.y - 1.0 };
              }
              return b;
            });
          }

          // Re-header any pre-existing "CONDUIT SCHEDULE" block from before the Conduit Schedule
          // tab's data shape was finalized — its real conduitTableData rows were still pouring in
          // correctly, just under old mismatched column labels ("CONDUIT ID"/"FROM"/"TO"/etc.
          // instead of TAG ID/PARALLEL RUNS/CONDUCTOR/NEUTRAL/GROUND), which read as "hardcoded."
          currentBlocks = currentBlocks.map(b => {
            if (!b.isCustomTable || !b.customTableProps || !b.name.toUpperCase().includes("CONDUIT")) return b;
            const correctHeaders = ["TAG ID", "PARALLEL RUNS", "CONDUIT SIZE", "CONDUCTOR", "NEUTRAL", "GROUND"];
            // Total width kept at 1'-7 1/16" (19.0625") — TAG ID/PARALLEL RUNS only ever hold a
            // one/two-digit number, so both are trimmed down and the freed width goes to GROUND,
            // whose single-conductor text ("(1) 6 AWG THHN/THWN-2 (Cu)") was wrapping to 2 lines
            // at the old 2.8926" width.
            const correctColWidths = [1.7, 2.5, 3.0638, 3.7446, 3.7446, 4.3095];
            if (JSON.stringify(b.customTableProps.headers) === JSON.stringify(correctHeaders)
                && JSON.stringify(b.customTableProps.colWidths) === JSON.stringify(correctColWidths)) return b;
            return {
              ...b,
              customTableProps: {
                ...b.customTableProps,
                headers: correctHeaders,
                colWidths: correctColWidths,
                rowsData: undefined // stale hardcoded placeholder rows — conduitTableData supplies real rows instead
              }
            };
          });

          // Re-header any pre-existing "VOLTAGE DROP" block still on an older column shape — kept
          // in sync with VOLTAGE_DROP_TABLE_HEADERS/VOLTAGE_DROP_TABLE_COL_WIDTHS (lispGenerator.ts),
          // the single shared source buildVoltageDropTableRows and voltageDropBlockDefaults
          // (VoltageDropSchedule.tsx) both read too, so none of the three can drift apart.
          currentBlocks = currentBlocks.map(b => {
            if (!b.isCustomTable || !b.customTableProps || !b.name.toUpperCase().includes("VOLTAGE DROP")) return b;
            if (JSON.stringify(b.customTableProps.headers) === JSON.stringify(VOLTAGE_DROP_TABLE_HEADERS)
                && JSON.stringify(b.customTableProps.colWidths) === JSON.stringify(VOLTAGE_DROP_TABLE_COL_WIDTHS)) return b;
            return {
              ...b,
              customTableProps: {
                ...b.customTableProps,
                numCols: VOLTAGE_DROP_TABLE_HEADERS.length,
                headers: VOLTAGE_DROP_TABLE_HEADERS,
                colWidths: VOLTAGE_DROP_TABLE_COL_WIDTHS,
                rowsData: undefined
              }
            };
          });

          // Drop leftover "Ref point" blocks — placeholder coordinate anchors from the old
          // template that InsertBlockAt (lispGenerator.ts) was inserting as real, visible blocks
          // on every regenerate. They carry no data of their own, so removing them is a pure
          // cleanup, not a data migration.
          currentBlocks = currentBlocks.filter(b => b.name.trim().toLowerCase() !== "ref point");

          // Drop stale auto-created placeholder blocks on E-01/E-02 (old template's NOTES/NA2/
          // A$C69E32D9E and bollard/reach-range/pick-point entries) — these were auto-populated,
          // not added by the user, so these sheets start empty until the user adds real blocks.
          // Kept: the Sheet Title block (E-01's "ENLARGED EVCS SITE PLAN:", backfilled if missing)
          // and a "NOTES (MText)" block that actually has notes (added from General Inputs > NOTES).
          if (layout.name === "E-01" || layout.name === "E-02") {
            currentBlocks = currentBlocks.filter(b => {
              const n = b.name.trim().toUpperCase();
              return n.includes("SHEET TITLE") || (n === "NOTES (MTEXT)" && !!((b.textContent || "").trim() || (b.textContentCec || "").trim()));
            });
            const titleDefault = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === layout.name)?.blocks.find(b => b.name.toUpperCase().includes("SHEET TITLE"));
            if (titleDefault && !currentBlocks.some(b => b.name.toUpperCase().includes("SHEET TITLE"))) currentBlocks = [titleDefault, ...currentBlocks];
          }

          return { ...layout, blocks: currentBlocks };
        });
        return reorderE03FamilyAdjacent(migrated);
      }

      // Legacy format migration
      const legacySaved = localStorage.getItem("bricscad_layouts");
      if (legacySaved) {
        const names = JSON.parse(legacySaved) as string[];
        return names.map(name => {
          const match = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === name);
          return match || { name, title: `${name} PLAN`, scale: "1:1" };
        });
      }
    } catch {}
    return DEFAULT_LAYOUTS_CONFIG;
  });
  const [newLayoutName, setNewLayoutName] = useState<string>("");
  const [activeTab, setActiveTab] = useState<string>(() => {
    try {
      const saved = localStorage.getItem("bricscad_active_tab");
      if (saved && layouts.some(l => l.name === saved)) return saved;
    } catch {}
    return "E-03";
  });
  const [activeEditorFile, setActiveEditorFile] = useState<"lsp">("lsp");
  const [copied, setCopied] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [openInBricscadStatus, setOpenInBricscadStatus] = useState<"idle" | "opening" | "opened" | "error">("idle");
  const [openInBricscadError, setOpenInBricscadError] = useState<string | null>(null);
  const [editingNames, setEditingNames] = useState<Record<number, string>>({});
  const WORKSPACE_TABS = ["sequence", "blocks", "aerial", "siteplan", "general", "electrical", "sld", "lisp", "projects", "settings"] as const;
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<typeof WORKSPACE_TABS[number]>(() => {
    // Tester links are scoped to Electrical Calculations only — always start there, never restore
    // an admin's last-used tab from this browser's localStorage.
    if (testerSlug) return "electrical";
    try {
      const saved = localStorage.getItem("bricscad_active_workspace_tab");
      if (saved && (WORKSPACE_TABS as readonly string[]).includes(saved)) return saved as typeof WORKSPACE_TABS[number];
    } catch {}
    return "blocks";
  });
  // Last sub-tab used inside each tab group (USER INPUTS etc.), so the group's top button returns there.
  const [lastGroupTab, setLastGroupTab] = useState<Record<string, string>>({});
  useEffect(() => {
    const group = WORKSPACE_TAB_GROUPS.find(g => g.tabs.includes(activeWorkspaceTab));
    if (group) setLastGroupTab(prev => (prev[group.id] === activeWorkspaceTab ? prev : { ...prev, [group.id]: activeWorkspaceTab }));
  }, [activeWorkspaceTab]);
  const [lispSubTab, setLispSubTab] = useState<"lisp" | "json">("lisp");
  const [configFiles, setConfigFiles] = useState<string[]>([]);
  const [activeConfigFile, setActiveConfigFile] = useState<string>("");
  const [configFileContent, setConfigFileContent] = useState<string>("");
  const [configFileError, setConfigFileError] = useState<string>("");
  const [configSaveStatus, setConfigSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const ELECTRICAL_CALC_TABS = ["inputs", "ocpd", "wiresize", "conduit", "loadschedule", "voltagedrop"] as const;
  const [activeElectricalCalcTab, setActiveElectricalCalcTab] = useState<
    "inputs" | "ocpd" | "wiresize" | "conduit" | "loadschedule" | "voltagedrop"
  >(() => {
    try {
      const saved = localStorage.getItem("bricscad_active_electrical_calc_tab");
      if (saved && (ELECTRICAL_CALC_TABS as readonly string[]).includes(saved)) return saved as typeof ELECTRICAL_CALC_TABS[number];
    } catch {}
    return "inputs";
  });
  // Which sheet each Electrical Calculations sub-tab was last viewing — restored on load same as
  // activeTab/activeWorkspaceTab/activeElectricalCalcTab above; resolveCalcSheet/resolveLoadScheduleSheet
  // already fall back gracefully if the saved sheet name no longer exists (deleted since).
  const loadCalcSheet = (key: string): string => {
    try {
      const saved = localStorage.getItem(key);
      if (saved && layouts.some(l => l.name === saved)) return saved;
    } catch {}
    return "";
  };
  // DOM node the "Electric Calculations" tab's sticky OCPD/Wire Size preview sidebar renders
  // into — WireSizer portals its preview column here (see previewPortalEl prop) so that column
  // stays pinned in a fixed-width pane while the rest of the tab (equipment fields, wire sizer
  // form, conduit schedule) scrolls independently in the remaining space.
  const [wireSizerPreviewEl, setWireSizerPreviewEl] = useState<HTMLDivElement | null>(null);
  const [activeOcpdCalcSheet, setActiveOcpdCalcSheet] = useState<string>(() => loadCalcSheet("bricscad_active_ocpd_sheet"));
  const [activeWiresizeCalcSheet, setActiveWiresizeCalcSheet] = useState<string>(() => loadCalcSheet("bricscad_active_wiresize_sheet"));
  const [activeConduitCalcSheet, setActiveConduitCalcSheet] = useState<string>(() => loadCalcSheet("bricscad_active_conduit_sheet"));
  const [activeLoadScheduleCalcSheet, setActiveLoadScheduleCalcSheet] = useState<string>(() => loadCalcSheet("bricscad_active_loadschedule_sheet"));
  const [activeVoltageDropCalcSheet, setActiveVoltageDropCalcSheet] = useState<string>(() => loadCalcSheet("bricscad_active_voltagedrop_sheet"));
  useEffect(() => {
    try { localStorage.setItem("bricscad_active_ocpd_sheet", activeOcpdCalcSheet); } catch {}
  }, [activeOcpdCalcSheet]);
  useEffect(() => {
    try { localStorage.setItem("bricscad_active_wiresize_sheet", activeWiresizeCalcSheet); } catch {}
  }, [activeWiresizeCalcSheet]);
  useEffect(() => {
    try { localStorage.setItem("bricscad_active_conduit_sheet", activeConduitCalcSheet); } catch {}
  }, [activeConduitCalcSheet]);
  useEffect(() => {
    try { localStorage.setItem("bricscad_active_loadschedule_sheet", activeLoadScheduleCalcSheet); } catch {}
  }, [activeLoadScheduleCalcSheet]);
  useEffect(() => {
    try { localStorage.setItem("bricscad_active_voltagedrop_sheet", activeVoltageDropCalcSheet); } catch {}
  }, [activeVoltageDropCalcSheet]);
  const [activeSettingsSubTab, setActiveSettingsSubTab] = useState<"links" | "modules" | "projectinfo" | "themes" | "ui" | "admins">("links");
  // Users/Modules/UAT Report/Manage Admins are Developer-only (see the Settings sub-nav below) —
  // if Admin Mode is entered while one of those was active (e.g. a Developer session's last-used
  // sub-tab persisting into a fresh /a/<slug> login), fall back to Theme Color Presets instead of
  // silently rendering a panel whose own nav button is hidden.
  useEffect(() => {
    if (appMode !== "admin") return;
    if (activeSettingsSubTab === "links" || activeSettingsSubTab === "modules" || activeSettingsSubTab === "projectinfo" || activeSettingsSubTab === "admins") {
      setActiveSettingsSubTab("themes");
    }
  }, [appMode, activeSettingsSubTab]);
  // Settings > UAT Report filters — client-side text filters over the flattened
  // {user, projectName, tabFeedback, entityFeedback} rows built from serverProjects below.
  const [projectInfoFilterUser, setProjectInfoFilterUser] = useState("");
  const [projectInfoFilterProject, setProjectInfoFilterProject] = useState("");
  const [newTesterName, setNewTesterName] = useState("");
  const [newTesterModuleId, setNewTesterModuleId] = useState("electrical-calcs");
  // Set while editing an existing user (Users table's Edit/pencil button) — repurposes the "Add
  // User" form fields above the table into an edit form for this slug instead of creating a new
  // user, mirroring how the Modules sub-tab's own edit button reuses its "Add New Module" form.
  const [editingTesterSlug, setEditingTesterSlug] = useState<string | null>(null);
  // Keeps the "New Link" module picker pointed at a module that actually still exists. Without
  // this, the "electrical-calcs" literal above (or a since-deleted module a user had picked)
  // stays selected in state even after that module is gone from the catalog — the <select> then
  // visually renders whatever module happens to be first while state silently still holds the
  // dangling id, so "New Link" creates a tester pointed at a module that resolves to nothing
  // (falls back to Electrical Inputs only, with no visible sign why).
  useEffect(() => {
    if (uatModules.length === 0) return;
    if (!uatModules.some(m => m.id === newTesterModuleId)) {
      setNewTesterModuleId(uatModules[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uatModules]);
  const [newModuleName, setNewModuleName] = useState("");
  const [newModuleDescription, setNewModuleDescription] = useState("");
  const [newModuleTabs, setNewModuleTabs] = useState<string[]>(["electrical"]);
  // Sub-tab restrictions being edited, keyed by parent tab id — only meaningful (and only shown
  // in the form) for a parent that's also checked in newModuleTabs. Absent key = unrestricted
  // (every sub-tab of that parent visible), matching visibleSubTabs' own default semantics.
  const [newModuleSubTabs, setNewModuleSubTabs] = useState<Record<string, string[]>>({});
  // Which of newModuleTabs actually require UAT sign-off in the Feedback tab (see UatModule's
  // requiredSections above) — defaults to "all of them", same starting point as newModuleTabs.
  const [newModuleRequiredSections, setNewModuleRequiredSections] = useState<string[]>(["electrical"]);
  // Free-text BricsCAD entity checklist being edited (see UatModule's bricscadEntities above) +
  // the draft text for the "add one" input beside it.
  const [newModuleEntities, setNewModuleEntities] = useState<string[]>([]);
  const [newEntityDraft, setNewEntityDraft] = useState("");
  // A required section that's no longer a visible tab can't stay required — drops it the moment
  // its checkbox is unchecked, whether that came from the form itself or handleStartEditModule/
  // handleCancelModuleForm loading a different module's data in.
  useEffect(() => {
    setNewModuleRequiredSections(prev => prev.filter(t => newModuleTabs.includes(t)));
  }, [newModuleTabs]);
  // Non-null while the "Add New Module" form is instead editing an existing module — keeps that
  // module's original id (tester links reference it as a foreign key) while letting name/
  // description/visibleTabs change. Null means the form is in "create new" mode.
  const [editingModuleId, setEditingModuleId] = useState<string | null>(null);
  // Which workspace tabs a UAT module can expose to a tester — mirrors WORKSPACE_TABS minus
  // "settings" (always admin-only, never assignable to a tester link).
  const UAT_MODULE_TAB_OPTIONS: { id: string; label: string }[] = workspaceTabsConfig;

  // Sub-tabs a module can further restrict WITHIN a top-level tab it already exposes — keyed by
  // the parent tab's id, values match the literal keys each parent's own sub-tab state uses
  // (activeSheetSlide / activeInputSubTab / activeElectricalCalcTab / lispSubTab) so filtering can
  // compare directly against them. "sequence" has no sub-tabs, so it has no entry here.
  const UAT_MODULE_SUB_TAB_OPTIONS: Record<string, { id: string; label: string }[]> = {
    blocks: [
      { id: "inputs", label: "Inputs (Blocks)" },
      { id: "tables", label: "Tables" },
      { id: "layout", label: "Preview" }
    ],
    general: [
      { id: "general", label: "General Inputs" },
      { id: "library", label: "Library" },
      { id: "specs", label: "Spec Sheets" },
      { id: "nectables", label: "NEC Code Tables" }
    ],
    electrical: [
      { id: "inputs", label: "Inputs" },
      { id: "ocpd", label: "OCPD" },
      { id: "wiresize", label: "Wire Size" },
      { id: "loadschedule", label: "Load Schedule" },
      { id: "voltagedrop", label: "Voltage Drop" }
    ],
    lisp: [
      { id: "lisp", label: "LISP Code" },
      { id: "json", label: "JSON Config" }
    ]
  };

  const [themeVariant, setThemeVariant] = useState<string>(() => {
    try { return localStorage.getItem("bricscad_theme_variant") || "standard"; } catch { return "standard"; }
  });

  const [customTheme, setCustomTheme] = useState<{ active: string; hover: string; border: string; previewBg: string }>(() => {
    try {
      const saved = localStorage.getItem("bricscad_custom_theme");
      if (saved) return JSON.parse(saved);
    } catch {}
    return { active: "#4a0700", hover: "#660e03", border: "#000000", previewBg: "#220b0e" };
  });

  useEffect(() => {
    let active = "#4a0700";
    let hover = "#660e03";
    let border = "#000000";
    let previewBg = "#220b0e";

    if (themeVariant === "custom") {
      active = customTheme.active;
      hover = customTheme.hover;
      border = customTheme.border;
      previewBg = customTheme.previewBg;
    } else {
      const variant = THEME_VARIANTS.find(v => v.id === themeVariant) || THEME_VARIANTS[0];
      active = variant.active;
      hover = variant.hover;
      border = variant.border;
      previewBg = variant.previewBg;
    }

    document.documentElement.style.setProperty('--maroon-active', active);
    document.documentElement.style.setProperty('--maroon-hover', hover);
    document.documentElement.style.setProperty('--maroon-border', border);
    document.documentElement.style.setProperty('--preview-bg', previewBg);
    // --accent/--hover/--tab-accent drive every bg-accent/border-accent button app-wide (Equipment
    // Details "+Add" buttons, primary buttons, the top toolbar) — without these, picking a preset
    // only changed the tab bar and left every other maroon-branded element on the fixed default.
    document.documentElement.style.setProperty('--accent', active);
    document.documentElement.style.setProperty('--hover', hover);
    document.documentElement.style.setProperty('--tab-accent', active);

    try {
      localStorage.setItem("bricscad_theme_variant", themeVariant);
      localStorage.setItem("bricscad_custom_theme", JSON.stringify(customTheme));
    } catch {}
  }, [themeVariant, customTheme]);

  // Descriptive role label on a Users entry — purely informational (who this person is on the
  // team); moduleId is what actually drives their tab/sub-tab access, set separately below.
  const USER_ROLE_OPTIONS = ["Admin", "Designer", "Engineer", "QC", "Viewer"] as const;
  const [newTesterRole, setNewTesterRole] = useState<string>("Designer");
  const [activeInputSubTab, setActiveInputSubTab] = useState<"general" | "specs" | "nectables" | "library">("general");
  const [activeLibrarySection, setActiveLibrarySection] = useState<"notes" | "mleaders" | "defaults" | "generalnotes" | "mleaderlabels" | "company">("notes");
  const [selectedMleaderLibrarySheet, setSelectedMleaderLibrarySheet] = useState("");
  const [selectedMleaderLibraryBlock, setSelectedMleaderLibraryBlock] = useState("");
  const [mleaderLibrarySearch, setMleaderLibrarySearch] = useState("");
  const [activeGeneralSection, setActiveGeneralSection] = useState<"inputs" | "notes" | "template" | "mleaders" | "generalnotes">("inputs");
  // Which version (NEC/CEC) the notes editors show; null = follow the project's code standard.
  const [notesEditCec, setNotesEditCec] = useState<boolean | null>(null);
  const [notesLibrarySearch, setNotesLibrarySearch] = useState("");
  const [activeSheetSlide, setActiveSheetSlide] = useState<"inputs" | "tables" | "layout">("inputs");
  const [activeTablesCategory, setActiveTablesCategory] = useState<string>("details");
  const [showMapper, setShowMapper] = useState(false);
  const [exportPdfMenu, setExportPdfMenu] = useState<{ x: number; y: number } | null>(null);
  const [selectedPdfSheets, setSelectedPdfSheets] = useState<string[] | null>(null); // null = not yet touched, defaults to "all"
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem("bricscad_theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch {}
    return "light";
  });
  useEffect(() => {
    document.body.className = theme === "dark" ? "mode-dark" : "mode-light";
    try {
      localStorage.setItem("bricscad_theme", theme);
    } catch {}
  }, [theme]);

  // Remembers where you were — which sheet, which top-level tab, which Electrical Calculations
  // sub-tab — so reopening the app lands back there instead of always resetting to E-03/Sheet
  // Manager/Inputs.
  useEffect(() => {
    try { localStorage.setItem("bricscad_active_tab", activeTab); } catch {}
  }, [activeTab]);
  useEffect(() => {
    try { localStorage.setItem("bricscad_active_workspace_tab", activeWorkspaceTab); } catch {}
  }, [activeWorkspaceTab]);
  useEffect(() => {
    try { localStorage.setItem("bricscad_active_electrical_calc_tab", activeElectricalCalcTab); } catch {}
  }, [activeElectricalCalcTab]);

  // Default template text blocks are edited via right-click > Edit, not direct typing
  const [editingBlockKey, setEditingBlockKey] = useState<string | null>(null);
  const [g01Popup, setG01Popup] = useState<{ x: number; y: number; kind: "title" | "generic" | "catalog" | "codes" | "location" | "scope" | "leader"; catalogRowIdx?: number } | null>(null);
  const [activeG02Column, setActiveG02Column] = useState(0);
  const [g02SectionPopup, setG02SectionPopup] = useState<{ x: number; y: number; colIdx: number; secIdx: number } | null>(null);
  const [blockContextMenu, setBlockContextMenu] = useState<{ key: string; x: number; y: number } | null>(null);

  // Custom Table Creator Modal State
  const [isCreateTableModalOpen, setIsCreateTableModalOpen] = useState(false);
  const [newTableName, setNewTableName] = useState("PANEL SCHEDULE A");
  const [newTableX, setNewTableX] = useState(5.5);
  const [newTableY, setNewTableY] = useState(18.0);
  const [newTableRows, setNewTableRows] = useState(4);
  const [newTableCols, setNewTableCols] = useState(3);
  const [newTableHeaders, setNewTableHeaders] = useState("CIRCUIT NO., DESCRIPTION, RATING (A)");
  const [projectInfo, setProjectInfo] = useState<ProjectInfo>(() => {
    try {
      const saved = localStorage.getItem("bricscad_project_info");
      if (saved) {
        const parsed = JSON.parse(saved) as ProjectInfo;
        if (!parsed.projectScope || parsed.projectScope.length === 0) {
          parsed.projectScope = DEFAULT_PROJECT_SCOPE;
        }
        // Backfill the "SCOPE OF WORK... ART. 625..." Notes Library starter point as entry #1 —
        // {CODE_YEAR} is resolved live (see resolveNotesLibrary below) from whichever NEC/CEC
        // year the project actually has selected, so it can never go stale the way a literal
        // "2023 NEC" would the moment a project switches code editions.
        if (!(parsed.notesLibrary || []).includes(MANDATORY_FIRST_LIBRARY_NOTE)) {
          parsed.notesLibrary = [MANDATORY_FIRST_LIBRARY_NOTE, ...(parsed.notesLibrary || [])];
        }
        return parsed;
      }
    } catch {}
    return BLANK_PROJECT_INFO;
  });
  // Notes Library, with {CODE_YEAR}-style placeholders resolved against this project's actual
  // selected code edition — pass this (not projectInfo.notesLibrary directly) to every "+ Add
  // Predefined" quick-pick, so what lands on a sheet reads the real year, not a literal
  // placeholder. The Library management UI itself still edits the raw, unresolved entries.
  const resolvedNotesLibrary = resolveNotesLibrary(projectInfo.notesLibrary, projectInfo);

  // Multi-project support (header's New Project / Projects buttons) — see SavedProject above.
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>(() => {
    try {
      const saved = localStorage.getItem("bricscad_projects_list");
      if (saved) return JSON.parse(saved) as SavedProject[];
    } catch {}
    return [];
  });
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    try { return localStorage.getItem("bricscad_active_project_id"); } catch { return null; }
  });
  const [showProjectsMenu, setShowProjectsMenu] = useState(false);
  // PROJECTS tab (Admin Mode only) — explicit "Save Project" feedback + archived-section collapse.
  const [projectSaveStatus, setProjectSaveStatus] = useState<"idle" | "saved">("idle");
  const [showArchivedProjects, setShowArchivedProjects] = useState(false);
  const projectsMenuRef = useRef<HTMLDivElement>(null);
  const [renamingProjectId, setRenamingProjectId] = useState<"current" | string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // "New Project" name entry — a styled in-app modal instead of window.prompt(), which some
  // embedded/webview hosts (this app is often run inside a VSCode webview) block outright, making
  // "New Project" silently do nothing.
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [newProjectNameDraft, setNewProjectNameDraft] = useState("");

  // "Import from .lsp" — reconstructs a project from a previously generated .lsp file (paste or
  // upload). Two-step in one modal: paste/upload -> Parse -> review recovered fields/warnings ->
  // Create Project. `importResult` doubles as the "has Parse run yet" flag for which step shows.
  const [showImportLispModal, setShowImportLispModal] = useState(false);
  const [importLspText, setImportLspText] = useState("");
  const [importResult, setImportResult] = useState<ParsedLispImport | null>(null);
  const [importProjectNameDraft, setImportProjectNameDraft] = useState("");
  const [importParseError, setImportParseError] = useState<string | null>(null);

  // Header "Tools" sidebar — New Project / Projects / Project Status / Settings are used far less
  // often than the theme toggle / Export PDF / Update Lisp, so they're tucked behind a single
  // slide-out panel instead of crowding the header on every load.
  const [showToolsSidebar, setShowToolsSidebar] = useState(false);

  // Gates the auto-save effect below so it can never fire (and overwrite the tester's real saved
  // project with a blank default) before their existing data has actually finished loading.
  const [testerProjectLoaded, setTesterProjectLoaded] = useState(!testerSlug);

  // A tester's one link/slug can hold MULTIPLE named projects (see server.ts's StoredTesterRecord)
  // — these track which one is currently open and the lightweight list for the Projects switcher.
  // Kept as id/name/updatedAt only (not full layouts/projectInfo) so switching projects doesn't
  // mean holding every project's full data in memory at once.
  interface TesterProjectSummary { id: string; name: string; updatedAt: string; }
  const [testerProjects, setTesterProjects] = useState<TesterProjectSummary[]>([]);
  const [activeTesterProjectId, setActiveTesterProjectId] = useState<string>("");
  const [testerModuleId, setTesterModuleId] = useState<string>("");
  // A tester whose stored Role is exactly "Admin" bypasses their assigned module's tab
  // restriction entirely (see isRoleAdmin below) — the one real effect Role has, alongside the
  // Users table's ADMIN UAT module option.
  const [testerRole, setTesterRole] = useState<string>("");
  // Tester's own Settings (theme + which of their allowed tabs to show) — a personal display
  // preference, purely client-side, keyed to this one tester's slug so it doesn't leak across
  // different testers sharing a browser. Never touches testerVisibleTabs/moduleId — a tab hidden
  // here is still one the tester is ALLOWED to see (the developer's module grant is unaffected);
  // this just declutters their own tab bar. See isTabShown below for how the two combine.
  const [showTesterSettingsModal, setShowTesterSettingsModal] = useState(false);
  const [testerHiddenTabs, setTesterHiddenTabsState] = useState<string[]>(() => {
    if (!testerSlug) return [];
    try {
      const saved = localStorage.getItem(`bricscad_tester_hidden_tabs_${testerSlug}`);
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });
  const setTesterHiddenTabs = (ids: string[]) => {
    setTesterHiddenTabsState(ids);
    if (testerSlug) {
      try { localStorage.setItem(`bricscad_tester_hidden_tabs_${testerSlug}`, JSON.stringify(ids)); } catch {}
    }
  };
  // Admin-only "preview as" state — set when the admin opens a specific user's project from
  // Settings > Users (handleLoadServerProject below), so the admin's own tab bar mirrors that
  // user's assigned module (visibleTabs/visibleSubTabs) instead of showing every tab. Cleared by
  // handleNewProject/handleLoadProject, which return the admin to their own unrestricted project.
  const [adminViewingModuleId, setAdminViewingModuleId] = useState<string | null>(null);
  const [adminViewingRole, setAdminViewingRole] = useState<string | null>(null);
  // A user whose stored Role is exactly "Admin" bypasses their assigned module's restriction
  // entirely, same as a plain unrestricted admin session — the one real effect the Role field has
  // (see USER_ROLE_OPTIONS/Users table). Module still governs the restricted case for every other
  // role. Declared here (rather than down by testerVisibleTabs) so the tab-jump effect right below
  // and testerVisibleTabs/etc. further down both read the same value.
  const isRoleAdmin = (testerSlug ? testerRole : adminViewingRole) === "Admin";

  useEffect(() => {
    if (!testerSlug) return;
    (async () => {
      try {
        const res = await fetch(`/api/projects/${testerSlug}`);
        let record: any;
        if (res.ok) {
          record = await res.json();
        } else {
          // Defensive fallback — normally generateTesterLink() already created this tester's
          // record (with a first project) before handing out the link, so this only fires if a
          // link somehow got shared before that finished. Derive a readable display name from the
          // slug ("jane-doe-x7f3k2" -> "Jane Doe") for their first project.
          const ownerName = testerSlug.replace(/-[a-z0-9]{6}$/i, "").replace(/-/g, " ")
            .replace(/\b\w/g, c => c.toUpperCase());
          const firstId = `p-${Date.now()}`;
          const firstProject = { id: firstId, name: ownerName, layouts: DEFAULT_LAYOUTS_CONFIG, projectInfo: { ...BLANK_PROJECT_INFO, projectName: ownerName } };
          const createRes = await fetch(`/api/projects/${testerSlug}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ownerName, activeProjectId: firstId, project: firstProject })
          });
          record = (await createRes.json()).record;
        }
        const projects = record.projects || [];
        const activeId = record.activeProjectId || projects[0]?.id || "";
        const active = projects.find((p: any) => p.id === activeId) || projects[0];
        setTesterProjects(projects.map((p: any) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt })));
        setActiveTesterProjectId(activeId);
        setTesterModuleId(record.moduleId || "");
        setTesterRole(record.role || "");
        setLayouts(active?.layouts && active.layouts.length > 0 ? active.layouts : DEFAULT_LAYOUTS_CONFIG);
        setProjectInfo(active?.projectInfo && Object.keys(active.projectInfo).length > 0 ? active.projectInfo : BLANK_PROJECT_INFO);
      } catch (err) {
        console.error("Failed to load tester project:", err);
      } finally {
        setTesterProjectLoaded(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testerSlug]);

  // Debounced auto-save to the server for a tester's CURRENTLY OPEN project — the single choke
  // point that covers every way layouts/projectInfo can change (updateLayouts, direct setLayouts
  // in sync effects, updateProjectInfoSynced, etc.) instead of hunting down each call site
  // individually. Which project this writes to is whatever activeTesterProjectId currently is.
  useEffect(() => {
    if (!testerSlug || !testerProjectLoaded || !activeTesterProjectId) return;
    const t = setTimeout(() => {
      const name = projectInfo.projectName?.trim() || "Untitled Project";
      fetch(`/api/projects/${testerSlug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activeProjectId: activeTesterProjectId,
          project: { id: activeTesterProjectId, name, layouts, projectInfo }
        })
      }).then(() => {
        setTesterProjects(prev => prev.map(p => p.id === activeTesterProjectId
          ? { ...p, name, updatedAt: new Date().toISOString() }
          : p));
      }).catch(err => console.error("Failed to auto-save tester project:", err));
    }, 800);
    return () => clearTimeout(t);
  }, [testerSlug, testerProjectLoaded, activeTesterProjectId, layouts, projectInfo]);

  // Admin Mode auto-save — mirrors the tester auto-save effect above but keys off a fixed "admin"
  // slug (same /api/projects/:slug storage every tester record uses) so the admin's own UAT
  // sign-off/feedback shows up as a row in Settings > UAT Report alongside real testers, instead of
  // staying local-only. Uses activeProjectId (falling back to "default" before the admin's first
  // project has been assigned one) so switching between the admin's own saved projects lands as
  // separate projects under the same "admin" record, same as a tester's multi-project support.
  useEffect(() => {
    if (testerSlug || appMode !== "admin") return;
    const t = setTimeout(() => {
      const id = activeProjectId || "default";
      const name = projectInfo.projectName?.trim() || "Untitled Project";
      fetch(`/api/projects/admin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerName: "Admin",
          activeProjectId: id,
          project: { id, name, layouts, projectInfo }
        })
      }).catch(err => console.error("Failed to auto-save admin project:", err));
    }, 800);
    return () => clearTimeout(t);
  }, [testerSlug, appMode, activeProjectId, layouts, projectInfo]);

  // Once both the tester's assigned module and the module catalog are loaded, jump off the
  // "electrical" synchronous default (set in activeWorkspaceTab's initializer, before any of this
  // could possibly be known yet) onto whichever tab that module actually leads with.
  useEffect(() => {
    if ((!testerSlug && !adminViewingModuleId) || isRoleAdmin) return;
    // Falls back to the catalog's first module when testerModuleId doesn't resolve (empty,
    // legacy, or deleted module) — same degrade as testerVisibleTabs above, so this effect and
    // what's actually rendered never disagree about which module is "in effect". An admin
    // previewing a user's project (adminViewingModuleId) follows that user's module the same way.
    const mod = uatModules.find(m => m.id === (testerSlug ? testerModuleId : adminViewingModuleId)) || uatModules[0];
    if (!mod || mod.visibleTabs.length === 0) return;
    if (!mod.visibleTabs.includes(activeWorkspaceTab)) {
      setActiveWorkspaceTab(mod.visibleTabs[0] as typeof WORKSPACE_TABS[number]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testerSlug, testerModuleId, adminViewingModuleId, uatModules]);

  const handleTesterNewProject = (name: string) => {
    const trimmed = name.trim() || "Untitled Project";
    const newId = `p-${Date.now()}`;
    const newInfo: ProjectInfo = { ...BLANK_PROJECT_INFO, projectName: trimmed };
    setActiveTesterProjectId(newId);
    setLayouts(DEFAULT_LAYOUTS_CONFIG);
    setProjectInfo(newInfo);
    setTesterProjects(prev => [...prev, { id: newId, name: trimmed, updatedAt: new Date().toISOString() }]);
    fetch(`/api/projects/${testerSlug}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ activeProjectId: newId, project: { id: newId, name: trimmed, layouts: DEFAULT_LAYOUTS_CONFIG, projectInfo: newInfo } })
    }).catch(err => console.error("Failed to create tester project:", err));
  };

  // Tester-mode counterpart to handleImportedProject — same parsed-.lsp seeding, saved through
  // the tester's own server-first project API instead of localStorage.
  const handleTesterImportedProject = (name: string, imported: ParsedLispImport) => {
    const trimmed = name.trim() || "Untitled Project";
    const newId = `p-${Date.now()}`;
    const mergedInfo: ProjectInfo = { ...BLANK_PROJECT_INFO, ...imported.projectInfo, projectName: trimmed };
    const mergedLayouts = imported.layouts.length > 0 ? imported.layouts : DEFAULT_LAYOUTS_CONFIG;
    setActiveTesterProjectId(newId);
    setLayouts(mergedLayouts);
    setProjectInfo(mergedInfo);
    setTesterProjects(prev => [...prev, { id: newId, name: trimmed, updatedAt: new Date().toISOString() }]);
    fetch(`/api/projects/${testerSlug}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ activeProjectId: newId, project: { id: newId, name: trimmed, layouts: mergedLayouts, projectInfo: mergedInfo } })
    }).catch(err => console.error("Failed to create imported tester project:", err));
  };

  // Switching fetches the full record fresh rather than relying on testerProjects (which only
  // ever holds id/name/updatedAt) — the target project's actual layouts/projectInfo were never
  // held client-side once you switched away from them.
  const handleTesterSwitchProject = async (id: string) => {
    if (id === activeTesterProjectId) return;
    try {
      const res = await fetch(`/api/projects/${testerSlug}`);
      if (!res.ok) return;
      const record = await res.json();
      const target = (record.projects || []).find((p: any) => p.id === id);
      if (!target) return;
      setActiveTesterProjectId(id);
      setLayouts(target.layouts && target.layouts.length > 0 ? target.layouts : DEFAULT_LAYOUTS_CONFIG);
      setProjectInfo(target.projectInfo && Object.keys(target.projectInfo).length > 0 ? target.projectInfo : BLANK_PROJECT_INFO);
      fetch(`/api/projects/${testerSlug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activeProjectId: id })
      }).catch(() => {});
    } catch (err) {
      console.error("Failed to switch tester project:", err);
    }
  };

  const handleTesterDeleteProject = async (id: string) => {
    if (testerProjects.length <= 1) { window.alert("You need at least one project."); return; }
    try {
      const res = await fetch(`/api/projects/${testerSlug}/${id}`, { method: "DELETE" });
      if (!res.ok) return;
      const { record } = await res.json();
      const projects = record.projects || [];
      setTesterProjects(projects.map((p: any) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt })));
      if (id === activeTesterProjectId) {
        const nextActive = projects.find((p: any) => p.id === record.activeProjectId) || projects[0];
        setActiveTesterProjectId(record.activeProjectId || "");
        setLayouts(nextActive?.layouts && nextActive.layouts.length > 0 ? nextActive.layouts : DEFAULT_LAYOUTS_CONFIG);
        setProjectInfo(nextActive?.projectInfo && Object.keys(nextActive.projectInfo).length > 0 ? nextActive.projectInfo : BLANK_PROJECT_INFO);
      }
    } catch (err) {
      console.error("Failed to delete tester project:", err);
    }
  };

  // Admin-only: every tester on the server (each with their own list of projects), for the
  // Settings > UAT Tester Links table.
  interface ServerProjectSummary {
    slug: string;
    ownerName: string;
    role: string;
    moduleId: string;
    projects: {
      id: string; name: string; updatedAt: string;
      tabFeedback: TabFeedback;
      entityFeedback: EntityFeedback;
    }[];
    createdAt: string;
    updatedAt: string;
  }
  const [serverProjects, setServerProjects] = useState<ServerProjectSummary[]>([]);
  const [serverProjectsLoading, setServerProjectsLoading] = useState(false);
  const loadServerProjects = () => {
    setServerProjectsLoading(true);
    return fetch("/api/projects")
      .then(r => (r.ok ? r.json() : { projects: [] }))
      .then(data => setServerProjects(data.projects || []))
      .catch(err => console.error("Failed to load server projects:", err))
      .finally(() => setServerProjectsLoading(false));
  };
  // slug "admin" is not a real tester link — it's the bookkeeping record the Admin Mode
  // auto-save effect (below) writes so the root admin's own UAT sign-off shows up as a row in
  // Settings > UAT Report alongside real testers. Root Admin Mode (appMode === "admin") is
  // ALWAYS unrestricted regardless of any Module — nothing reads this record's moduleId/role to
  // gate access — so showing it in Users (access management) falsely implies assigning it a
  // Module controls the admin's own tab access. Filtered out here; still included in
  // projectInfoRows below (UAT Report) where its presence is intentional.
  const managedUsers = serverProjects.filter(p => p.slug !== "admin");
  useEffect(() => {
    if (testerSlug) return; // admin-only list — never fetched in tester mode
    loadServerProjects();
    // The full Admin Accounts roster is only ever shown in Manage Admins, which itself is hidden
    // for an /a/<slug> visit (see !adminSlug gate on that button) — skip fetching it there too,
    // so a logged-in admin's session never even holds every other admin's name in memory.
    if (!adminSlug) loadAdminAccounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testerSlug]);

  // Settings > UAT Report — one row per (tester, project), one column per developer-curated
  // checklist item (Web Section / BricsCAD Entity) that project's assigned UAT module actually
  // asks for — see Settings > Modules' "Required For Verification" and "BricsCAD Entities To
  // Verify" (uatModules.json's requiredSections/bricscadEntities). Sign-off comes from that
  // project's own tabFeedback/entityFeedback (Feedback tab), not raw Sheet Manager block data —
  // a fixed, developer-picked checklist rather than one column per every block that happens to
  // exist on a sheet. A plain derived const (not memoized, matching this component's existing
  // style) so the table and the Export CSV button below read the exact same set instead of
  // recomputing it twice.
  const projectInfoRows = serverProjects.flatMap(p =>
    p.projects.map(proj => ({
      key: `${p.slug}:${proj.id}`,
      user: p.ownerName || p.slug,
      projectName: proj.name || "Untitled Project",
      moduleId: p.moduleId,
      tabFeedback: proj.tabFeedback || {},
      entityFeedback: proj.entityFeedback || {},
      updatedAt: proj.updatedAt,
    }))
  );
  const filteredProjectInfoRows = projectInfoRows.filter(r =>
    r.user.toLowerCase().includes(projectInfoFilterUser.trim().toLowerCase()) &&
    r.projectName.toLowerCase().includes(projectInfoFilterProject.trim().toLowerCase())
  );
  // Column set is dynamic (whatever modules are actually assigned to a user) but derived from
  // EVERY project, not just the filtered ones — so narrowing the User/Project filters doesn't
  // also shuffle which columns are shown. Web Section columns come first (each module's own tab
  // order), then BricsCAD Entity columns, deduped across every module referenced by a project.
  interface ProjectInfoChecklistColumn { key: string; kind: "tab" | "entity"; id: string; label: string; }
  const projectInfoChecklistColumns: ProjectInfoChecklistColumn[] = (() => {
    const usedModuleIds = new Set(projectInfoRows.map(r => r.moduleId));
    const modules = uatModules.filter(m => usedModuleIds.has(m.id));
    const tabCols: ProjectInfoChecklistColumn[] = [];
    const seenTabs = new Set<string>();
    modules.forEach(m => {
      (m.requiredSections || m.visibleTabs).forEach(tabId => {
        if (tabId === "feedback" || seenTabs.has(tabId)) return;
        seenTabs.add(tabId);
        tabCols.push({ key: `tab:${tabId}`, kind: "tab", id: tabId, label: workspaceTabsConfig.find(t => t.id === tabId)?.label || tabId });
      });
    });
    const entityCols: ProjectInfoChecklistColumn[] = [];
    const seenEntities = new Set<string>();
    modules.forEach(m => {
      (m.bricscadEntities || []).forEach(entity => {
        if (seenEntities.has(entity)) return;
        seenEntities.add(entity);
        entityCols.push({ key: `entity:${entity}`, kind: "entity", id: entity, label: entity });
      });
    });
    return [...tabCols, ...entityCols];
  })();

  // Loads one of a tester's projects into the admin's own live editor for review — every tab
  // (Layouts, General Inputs, Electrical Inputs, LISP Code) then just shows that project's data
  // like it was the admin's own. Defaults to whichever project the tester had open last.
  const handleLoadServerProject = async (slug: string, projectId?: string, moduleId?: string) => {
    try {
      const res = await fetch(`/api/projects/${slug}`);
      if (!res.ok) return;
      const record = await res.json();
      const projects = record.projects || [];
      const targetId = projectId || record.activeProjectId || projects[0]?.id;
      const target = projects.find((p: any) => p.id === targetId) || projects[0];
      const targetLayouts = target?.layouts && target.layouts.length > 0 ? target.layouts : DEFAULT_LAYOUTS_CONFIG;
      const targetInfo = target?.projectInfo && Object.keys(target.projectInfo).length > 0 ? target.projectInfo : BLANK_PROJECT_INFO;
      persistProjectsList(snapshotActiveProject(savedProjects));
      setActiveProject(null); // server projects aren't part of the localStorage savedProjects list
      // Restricts the admin's own tab bar to this user's assigned module while reviewing their
      // project — same visibleTabs/visibleSubTabs that user's own link shows them.
      setAdminViewingModuleId(moduleId || record.moduleId || null);
      setAdminViewingRole(record.role || null);
      setLayouts(targetLayouts);
      setProjectInfo(targetInfo);
      try {
        localStorage.setItem("bricscad_layouts_config", JSON.stringify(targetLayouts));
        localStorage.setItem("bricscad_project_info", JSON.stringify(targetInfo));
      } catch {}
      saveLispWithProject(targetLayouts, targetInfo);
      setShowProjectsMenu(false);
    } catch (err) {
      console.error("Failed to load server project:", err);
    }
  };

  // Two-click delete confirmation for destructive Settings actions (tester link / module delete)
  // — replaces window.confirm(), which some browsers silently auto-dismiss (returns false with
  // no dialog and no visible sign anything happened) once a page has shown a few dialogs in a
  // row, e.g. Firefox's "Prevent this page from creating additional dialogs" throttle. First
  // click on a given key arms it (and auto-disarms after 4s); a second click on the SAME key
  // within that window runs the action. Any other click just re-arms a different key.
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const confirmDeleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Transient "name to save this logo as" text for the Client/Company Logo Library controls in
  // Template Details — not persisted, just holds the input until the Save button is clicked.
  const [newClientLogoName, setNewClientLogoName] = useState("");
  const [newCompanyLogoName, setNewCompanyLogoName] = useState("");
  const requestDeleteConfirm = (key: string, action: () => void) => {
    if (confirmDeleteTimerRef.current) clearTimeout(confirmDeleteTimerRef.current);
    if (confirmDeleteKey === key) {
      setConfirmDeleteKey(null);
      action();
      return;
    }
    setConfirmDeleteKey(key);
    confirmDeleteTimerRef.current = setTimeout(() => setConfirmDeleteKey(null), 4000);
  };

  const handleDeleteServerProject = async (slug: string, label: string) => {
    try {
      const res = await fetch(`/api/projects/${slug}`, { method: "DELETE" });
      if (!res.ok) { window.alert("Couldn't delete this user."); return; }
      await loadServerProjects();
    } catch (err) {
      console.error("Failed to delete server project:", err);
      window.alert("Couldn't delete this user — check your connection and try again.");
    }
  };

  // Deletes ONE project pill from a user's list (e.g. a leftover duplicate from clicking "New
  // Project" more than once with the same name) without touching the rest of that user's
  // record — same DELETE /api/projects/:slug/:projectId endpoint the tester's own project
  // switcher already uses (handleTesterDeleteProject), just admin-side and for any slug.
  // Refetches instead of patching serverProjects locally so the row's shape (feedback/
  // blockStatus columns) never drifts from what the server actually computed.
  const handleDeleteUserProject = async (slug: string, projectId: string) => {
    try {
      const res = await fetch(`/api/projects/${slug}/${projectId}`, { method: "DELETE" });
      if (!res.ok) { window.alert("Couldn't delete this project."); return; }
      await loadServerProjects();
    } catch (err) {
      console.error("Failed to delete user project:", err);
      window.alert("Couldn't delete this project — check your connection and try again.");
    }
  };

  // Updates an existing user's name/role/module — POSTing only the changed field(s) is enough:
  // server.ts's upsert merges them into the existing record without touching projects/createdAt.
  // Updates local state optimistically so the UI doesn't visually snap back while the request is
  // in flight (the Module dropdown's onChange calls this directly for a quick single-field edit).
  const handleUpdateTester = async (slug: string, patch: { ownerName?: string; role?: string; moduleId?: string }) => {
    setServerProjects(prev => prev.map(p => (p.slug === slug ? { ...p, ...patch } : p)));
    try {
      const res = await fetch(`/api/projects/${slug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch)
      });
      if (!res.ok) throw new Error("request failed");
    } catch (err) {
      console.error("Failed to update user:", err);
      window.alert("Couldn't update this user — check your connection and try again.");
      loadServerProjects();
    }
  };

  // Edit button — repurposes the Add User form (pre-filled) into edit mode for this user.
  const handleStartEditTester = (p: { slug: string; ownerName: string; role: string; moduleId: string }) => {
    setEditingTesterSlug(p.slug);
    setNewTesterName(p.ownerName || "");
    setNewTesterRole(p.role || "Designer");
    setNewTesterModuleId(p.moduleId);
  };

  const handleCancelTesterEdit = () => {
    setEditingTesterSlug(null);
    setNewTesterName("");
    setNewTesterRole("Designer");
    setNewTesterModuleId(uatModules[0]?.id || "electrical-calcs");
  };

  // "localhost" only ever resolves on THIS machine — a shareable link built from it silently
  // fails for anyone else who opens it. Swaps in the server's LAN IP (see /api/server-address)
  // whenever the admin is browsing via localhost; any other origin (LAN IP, real domain, tunnel)
  // is already reachable by whoever gets the link, so it's used as-is. Used both when a link is
  // first generated and whenever an existing one is re-copied — either path building a link
  // straight from window.location.origin without this reproduces the localhost bug.
  const resolveShareOrigin = async (): Promise<string> => {
    if (window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
      return window.location.origin;
    }
    try {
      const addrRes = await fetch("/api/server-address");
      const addrData = addrRes.ok ? await addrRes.json() : null;
      if (addrData?.lanUrl) return addrData.lanUrl;
    } catch {}
    return window.location.origin;
  };

  // navigator.clipboard requires a secure context (HTTPS, or localhost/127.0.0.1) — the LAN-IP
  // tester links (see resolveShareOrigin) are plain HTTP, so navigator.clipboard is undefined
  // there and writeText throws before it ever copies anything. Falls back to a hidden-textarea +
  // document.execCommand('copy'), which isn't restricted to secure contexts.
  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {}
    }
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const success = document.execCommand("copy");
      document.body.removeChild(textarea);
      return success;
    } catch {
      return false;
    }
  };

  // Generates a new tester link: name -> slug ("jane doe" -> "jane-doe-x7f3k2"), creates the
  // tester's record (with a first empty project) on the server immediately (so it's visible in
  // the list right away, even before the tester ever opens their link), and returns the full
  // shareable URL. moduleId decides which tabs the tester sees for every project they create —
  // set once here, at link-creation time, not per-project (see src/config/uatModules.json).
  const generateTesterLink = async (name: string, moduleId: string, role: string): Promise<string | null> => {
    const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (!base) return null;
    const suffix = Math.random().toString(36).slice(2, 8);
    const slug = `${base}-${suffix}`;
    const firstProjectId = `p-${Date.now()}`;
    try {
      const res = await fetch(`/api/projects/${slug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerName: name.trim(),
          role,
          moduleId,
          activeProjectId: firstProjectId,
          project: { id: firstProjectId, name: name.trim(), layouts: DEFAULT_LAYOUTS_CONFIG, projectInfo: { ...BLANK_PROJECT_INFO, projectName: name.trim() } }
        })
      });
      // A stale server process (server.ts changed but not restarted — no --watch on the dev
      // script) 404s here instead of throwing, so this must be checked explicitly or the link
      // gets handed out while silently never having been saved.
      if (!res.ok) {
        console.error("Failed to generate tester link:", res.status, await res.text().catch(() => ""));
        return null;
      }
      await loadServerProjects();
      return `${await resolveShareOrigin()}/p/${slug}`;
    } catch (err) {
      console.error("Failed to generate tester link:", err);
      return null;
    }
  };

  // Self-UAT preview — lets the admin see exactly what a module's tester experience looks like
  // without the Users form (name/module picker/submit/copy/paste-into-new-tab). Deterministic
  // slug ("preview-<moduleId>") instead of generateTesterLink's random one, so repeated clicks
  // reuse the same preview tester instead of spawning a new one each time it's clicked. Shows up
  // as a normal row in the Users table and counts toward that module's usage stat — that's fine,
  // it's real data (the admin's own preview run), not worth extra filtering logic to hide.
  const handlePreviewModule = async (m: UatModule) => {
    const slug = `preview-${m.id}`;
    try {
      const existing = await fetch(`/api/projects/${slug}`);
      if (!existing.ok) {
        const firstProjectId = `p-${Date.now()}`;
        const name = `Preview: ${m.name}`;
        const res = await fetch(`/api/projects/${slug}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ownerName: name,
            role: "Preview",
            moduleId: m.id,
            activeProjectId: firstProjectId,
            project: { id: firstProjectId, name, layouts: DEFAULT_LAYOUTS_CONFIG, projectInfo: { ...BLANK_PROJECT_INFO, projectName: name } }
          })
        });
        if (!res.ok) {
          console.error("Failed to create preview tester:", res.status, await res.text().catch(() => ""));
          return;
        }
        await loadServerProjects();
      }
      window.open(`${await resolveShareOrigin()}/p/${slug}`, "_blank");
    } catch (err) {
      console.error("Failed to open module preview:", err);
    }
  };

  // Populates the Add/Edit form with an existing module's data instead of a blank one — the
  // module keeps its original id (tester links reference it as a foreign key), only name/
  // description/visibleTabs are editable.
  const handleStartEditModule = (m: UatModule) => {
    setEditingModuleId(m.id);
    setNewModuleName(m.name);
    setNewModuleDescription(m.description || "");
    setNewModuleTabs(m.visibleTabs);
    setNewModuleSubTabs(m.visibleSubTabs || {});
    setNewModuleRequiredSections(m.requiredSections || m.visibleTabs);
    setNewModuleEntities(m.bricscadEntities || []);
    setNewEntityDraft("");
  };

  const handleCancelModuleForm = () => {
    setEditingModuleId(null);
    setNewModuleName("");
    setNewModuleDescription("");
    setNewModuleTabs(["electrical"]);
    setNewModuleSubTabs({});
    setNewModuleRequiredSections(["electrical"]);
    setNewModuleEntities([]);
    setNewEntityDraft("");
  };

  const addModuleEntity = () => {
    const name = newEntityDraft.trim();
    if (!name || newModuleEntities.includes(name)) return;
    setNewModuleEntities(prev => [...prev, name]);
    setNewEntityDraft("");
  };

  const removeModuleEntity = (name: string) => {
    setNewModuleEntities(prev => prev.filter(e => e !== name));
  };

  const toggleModuleSubTab = (parentId: string, subId: string, checked: boolean) => {
    setNewModuleSubTabs(prev => {
      const options = UAT_MODULE_SUB_TAB_OPTIONS[parentId] || [];
      const current = prev[parentId] ?? options.map(o => o.id);
      const next = checked ? [...current, subId] : current.filter(s => s !== subId);
      return { ...prev, [parentId]: next };
    });
  };

  // Reduces newModuleSubTabs down to only the parents still checked in newModuleTabs, and drops
  // any parent whose selection covers every one of its options — matching visibleSubTabs' "no
  // entry = unrestricted" default so a module that was restricted and then had every sub-tab
  // re-checked serializes the same as one that was never restricted at all.
  const buildVisibleSubTabs = (): Record<string, string[]> | undefined => {
    const result: Record<string, string[]> = {};
    for (const tabId of newModuleTabs) {
      const options = UAT_MODULE_SUB_TAB_OPTIONS[tabId];
      if (!options) continue;
      const selected = newModuleSubTabs[tabId] ?? options.map(o => o.id);
      if (selected.length < options.length) result[tabId] = selected;
    }
    return Object.keys(result).length > 0 ? result : undefined;
  };

  // Creates OR updates an entry in the UAT module catalog (src/config/uatModules.json) via the
  // app's existing generic config-file API — no bespoke module CRUD route needed. Branches on
  // editingModuleId: editing keeps the module's original id in place (so existing tester links
  // stay pointed at it), creating derives a fresh id from the name. Newly created modules are
  // selected immediately in the New Link form below.
  const handleSaveModule = async () => {
    const name = newModuleName.trim();
    if (!name) return;
    if (newModuleTabs.length === 0) { window.alert("Pick at least one tab for this module."); return; }
    for (const tabId of newModuleTabs) {
      const options = UAT_MODULE_SUB_TAB_OPTIONS[tabId];
      if (options && (newModuleSubTabs[tabId] ?? options.map(o => o.id)).length === 0) {
        window.alert(`Pick at least one sub-tab for "${UAT_MODULE_TAB_OPTIONS.find(o => o.id === tabId)?.label || tabId}".`);
        return;
      }
    }
    const visibleSubTabs = buildVisibleSubTabs();
    // "Requires all of them" (the common case) serializes as no entry at all — same convention as
    // visibleSubTabs above — so a module nobody ever narrowed down still reads back as "every
    // visible tab required" via the (m.requiredSections || m.visibleTabs) fallback elsewhere.
    const requiredSections = newModuleRequiredSections.length < newModuleTabs.length ? newModuleRequiredSections : undefined;
    const bricscadEntities = newModuleEntities.length > 0 ? newModuleEntities : undefined;

    let updated: UatModule[];
    let selectId: string | null = null;
    if (editingModuleId) {
      updated = uatModules.map(m => m.id === editingModuleId
        ? { ...m, name, description: newModuleDescription.trim(), visibleTabs: newModuleTabs, visibleSubTabs, requiredSections, bricscadEntities }
        : m);
    } else {
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `module-${Date.now()}`;
      if (uatModules.some(m => m.id === id)) { window.alert("A module with that name already exists."); return; }
      updated = [...uatModules, { id, name, description: newModuleDescription.trim(), visibleTabs: newModuleTabs, visibleSubTabs, requiredSections, bricscadEntities }];
      selectId = id;
    }

    try {
      const res = await fetch("/api/config-file/uatModules.json", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: JSON.stringify(updated, null, 2) })
      });
      if (!res.ok) { window.alert(editingModuleId ? "Couldn't save changes to this module." : "Couldn't save the new module."); return; }
      setUatModules(updated);
      if (selectId) setNewTesterModuleId(selectId);
      setEditingModuleId(null);
      setNewModuleName("");
      setNewModuleDescription("");
      setNewModuleTabs(["electrical"]);
      setNewModuleSubTabs({});
      setNewModuleRequiredSections(["electrical"]);
      setNewModuleEntities([]);
      setNewEntityDraft("");
    } catch (err) {
      console.error("Failed to save UAT module:", err);
    }
  };

  // Removes a module from the catalog. Doesn't touch any tester whose link already points at it
  // — testerVisibleTabs already falls back to Electrical Inputs only for an unresolved moduleId
  // (see its definition above), so an orphaned tester link degrades gracefully instead of breaking.
  const handleDeleteModule = async (id: string) => {
    if (uatModules.length <= 1) { window.alert("You need at least one module."); return; }
    const updated = uatModules.filter(m => m.id !== id);
    try {
      const res = await fetch("/api/config-file/uatModules.json", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: JSON.stringify(updated, null, 2) })
      });
      if (!res.ok) { window.alert("Couldn't delete this module."); return; }
      setUatModules(updated);
      if (newTesterModuleId === id) setNewTesterModuleId(updated[0]?.id || "");
    } catch (err) {
      console.error("Failed to delete UAT module:", err);
    }
  };

  useEffect(() => {
    if (!showProjectsMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (projectsMenuRef.current && !projectsMenuRef.current.contains(e.target as Node)) {
        setShowProjectsMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showProjectsMenu]);

  // Tester's own Projects switcher (header) — same click-outside pattern as the admin's
  // projectsMenuRef above, just scoped to testerSlug's own project list.
  const [showTesterProjectsMenu, setShowTesterProjectsMenu] = useState(false);
  const testerProjectsMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showTesterProjectsMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (testerProjectsMenuRef.current && !testerProjectsMenuRef.current.contains(e.target as Node)) {
        setShowTesterProjectsMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showTesterProjectsMenu]);

  // Undo/Redo — a single combined (layouts + projectInfo) history stack, since almost every edit
  // touches one or both (e.g. updateProjectInfoSynced writes both in the same logical action).
  // Snapshots are pushed BEFORE a change is applied, so "Undo" restores the state as it was right
  // before the most recent edit. Throttled so a fast burst (typing in a text field fires one
  // update per keystroke) collapses into a single undo step instead of one per character. A real
  // edit (pushUndoSnapshot) clears the redo stack, same as any standard editor. Keyboard-only
  // (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or +Y) — no visible button, so no need to track canUndo/canRedo.
  const undoStackRef = useRef<{ layouts: LayoutConfig[]; projectInfo: ProjectInfo }[]>([]);
  const redoStackRef = useRef<{ layouts: LayoutConfig[]; projectInfo: ProjectInfo }[]>([]);
  const lastUndoPushRef = useRef<number>(0);
  const pushUndoSnapshot = (snapshotLayouts: LayoutConfig[], snapshotProjectInfo: ProjectInfo) => {
    const now = Date.now();
    if (undoStackRef.current.length > 0 && now - lastUndoPushRef.current < 700) return;
    lastUndoPushRef.current = now;
    undoStackRef.current = [...undoStackRef.current.slice(-49), { layouts: snapshotLayouts, projectInfo: snapshotProjectInfo }];
    redoStackRef.current = [];
  };
  const handleUndo = () => {
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    redoStackRef.current = [...redoStackRef.current, { layouts, projectInfo }];
    lastUndoPushRef.current = 0; // next edit after an undo always starts a fresh snapshot
    setLayouts(prev.layouts);
    setProjectInfo(prev.projectInfo);
    try {
      localStorage.setItem("bricscad_layouts_config", JSON.stringify(prev.layouts));
      localStorage.setItem("bricscad_project_info", JSON.stringify(prev.projectInfo));
    } catch {}
    saveLispWithProject(prev.layouts, prev.projectInfo);
  };
  const handleRedo = () => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current = [...undoStackRef.current, { layouts, projectInfo }];
    lastUndoPushRef.current = 0;
    setLayouts(next.layouts);
    setProjectInfo(next.projectInfo);
    try {
      localStorage.setItem("bricscad_layouts_config", JSON.stringify(next.layouts));
      localStorage.setItem("bricscad_project_info", JSON.stringify(next.projectInfo));
    } catch {}
    saveLispWithProject(next.layouts, next.projectInfo);
  };

  // Refs mirroring the latest render's values, read by the single global keydown listener below
  // so it can stay registered once ([] deps) instead of re-subscribing on every keystroke/render.
  const layoutsRef = useRef(layouts);
  layoutsRef.current = layouts;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const activeCodeRef = useRef("");
  const activeWorkspaceTabRef = useRef(activeWorkspaceTab);
  activeWorkspaceTabRef.current = activeWorkspaceTab;
  const activeInputSubTabRef = useRef(activeInputSubTab);
  activeInputSubTabRef.current = activeInputSubTab;
  const activeElectricalCalcTabRef = useRef(activeElectricalCalcTab);
  activeElectricalCalcTabRef.current = activeElectricalCalcTab;
  // Last value copied from a grid cell via Ctrl+C — a synchronous fallback for Ctrl+V when
  // navigator.clipboard.readText() isn't available/permitted (e.g. the tab lost focus, or the
  // browser hasn't granted clipboard-read yet), so paste still works using this session's own
  // last copy even though the OS clipboard round-trip failed.
  const gridClipboardRef = useRef<string | null>(null);

  useEffect(() => {
    const isTypingTarget = (el: Element | null) => {
      if (!el) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const ctrlOrCmd = e.ctrlKey || e.metaKey;
      if (ctrlOrCmd && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (ctrlOrCmd && (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (ctrlOrCmd && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveLispToDisk(layoutsRef.current);
        return;
      }
      if (ctrlOrCmd && e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        navigator.clipboard.writeText(activeCodeRef.current);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
        return;
      }

      // Excel-style cell copy/paste — Ctrl+C/Ctrl+V on a focused table-cell input with no
      // highlighted text (just a cursor) acts on the WHOLE cell, same as a spreadsheet: Ctrl+C
      // copies its current value (to both this session's own clipboard ref and the real OS
      // clipboard, so it can be pasted into Excel too), Ctrl+V overwrites the target cell's
      // whole value. A cell with an actual text selection is left to the browser's normal
      // substring copy/paste instead (see gridCellHasSelection) so mid-edit text operations
      // keep working exactly as before.
      if (ctrlOrCmd && !e.shiftKey && e.key.toLowerCase() === "c") {
        const active = document.activeElement;
        if (isGridCell(active) && !gridCellHasSelection(active)) {
          gridClipboardRef.current = active.value;
          navigator.clipboard.writeText(active.value).catch(() => {});
          return;
        }
      }
      if (ctrlOrCmd && !e.shiftKey && e.key.toLowerCase() === "v") {
        const active = document.activeElement;
        if (isGridCell(active) && !gridCellHasSelection(active)) {
          e.preventDefault();
          const target = active;
          navigator.clipboard.readText()
            .then(text => setReactControlledValue(target, text.trim()))
            .catch(() => {
              if (gridClipboardRef.current != null) setReactControlledValue(target, gridClipboardRef.current);
            });
          return;
        }
      }

      // Tab navigation — Up/Down cycles the current "vertical" sidebar nav (if any), Left/Right
      // cycles the current "internal" horizontal tab row, Ctrl/Cmd+Left/Right cycles the
      // outermost "external" workspace tab row. Skipped entirely while typing in a field so
      // normal text-cursor movement (including Ctrl+Left/Right word-jump) keeps working.
      const isArrow = e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight";
      if (!isArrow || isTypingTarget(document.activeElement)) return;

      // Screen order: each group's sub-tabs (USER INPUTS > Layouts, Map View, ...), then the rest.
      const workspaceOrder = [...WORKSPACE_TAB_GROUPS.flatMap(g => g.tabs), "blocks", "lisp"] as typeof WORKSPACE_TABS[number][];

      if (ctrlOrCmd && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !testerSlug) {
        e.preventDefault();
        setActiveWorkspaceTab(cycleValue(workspaceOrder, activeWorkspaceTabRef.current, e.key === "ArrowRight" ? 1 : -1));
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const dir = e.key === "ArrowRight" ? 1 : -1;
        if (activeWorkspaceTabRef.current === "blocks") {
          e.preventDefault();
          const sheetOrder = layoutsRef.current.map(l => l.name);
          setActiveTab(cycleValue(sheetOrder, activeTabRef.current, dir));
        } else if (activeWorkspaceTabRef.current === "general") {
          e.preventDefault();
          const subTabOrder = ["general", "library", "specs", "nectables"] as const;
          setActiveInputSubTab(cycleValue([...subTabOrder], activeInputSubTabRef.current, dir));
        }
        return;
      }

      // ArrowUp / ArrowDown
      const dir = e.key === "ArrowDown" ? 1 : -1;
      if (activeWorkspaceTabRef.current === "electrical") {
        e.preventDefault();
        const calcOrder = ["inputs", "ocpd", "wiresize", "conduit", "loadschedule", "voltagedrop"] as const;
        setActiveElectricalCalcTab(cycleValue([...calcOrder], activeElectricalCalcTabRef.current, dir));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateProjectInfo = (updated: ProjectInfo) => {
    pushUndoSnapshot(layouts, projectInfo);
    setProjectInfo(updated);
    try { localStorage.setItem("bricscad_project_info", JSON.stringify(updated)); } catch {};
    // Max Ambient Temp (General Inputs) feeds every Wire Size tag, and switching sync mode back to
    // auto should catch up on anything edited while it was manual.
    let nextLayouts = layouts;
    const tempChanged = updated.maxAmbientTemp !== projectInfo.maxAmbientTemp;
    const becameAuto = updated.calcSyncMode !== "manual" && projectInfo.calcSyncMode === "manual";
    if (updated.calcSyncMode !== "manual" && (tempChanged || becameAuto)) {
      const { layouts: synced, changed } = syncCalcsFromEquipment(layouts, updated.maxAmbientTemp);
      if (changed) {
        nextLayouts = applyAutoSheetTitles(reorderLayouts(adjustLayoutNames(synced)));
        setLayouts(nextLayouts);
        try { localStorage.setItem("bricscad_layouts_config", JSON.stringify(nextLayouts)); } catch {}
      }
    }
    saveLispWithProject(nextLayouts, updated);
    // Keep src/config/notes.json in sync with the Notes Library every time it changes here,
    // so the file always reflects what's shown in the web UI (fire-and-forget; local state/
    // localStorage remain the source of truth if this request fails).
    fetch("/api/save-notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notesLibrary: updated.notesLibrary || [] }),
    }).catch(() => {});
  };

  // On first load, pull notes.json from disk so the Notes Library persists across browsers/
  // machines instead of living only in this browser's localStorage. Only fills in notes when
  // none are set locally yet, so it never clobbers in-progress local edits.
  useEffect(() => {
    if (projectInfo.notesLibrary && projectInfo.notesLibrary.length > 0) return;
    fetch("/api/read-notes")
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data.notesLibrary) && data.notesLibrary.length > 0) {
          setProjectInfo(prev => {
            if (prev.notesLibrary && prev.notesLibrary.length > 0) return prev;
            const merged = { ...prev, notesLibrary: data.notesLibrary };
            try { localStorage.setItem("bricscad_project_info", JSON.stringify(merged)); } catch {}
            return merged;
          });
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One-time backfill: seed the M-Leaders Library with whatever leader labels already exist on
  // Location Map / Vicinity Map blocks across the project (explicit edits, or the default label
  // if never customized), so the library isn't empty the first time this tab is opened.
  useEffect(() => {
    if (projectInfo.mleaderLibrary && projectInfo.mleaderLibrary.length > 0) return;
    const existingTexts = new Set<string>();
    layouts.forEach(l => {
      (l.blocks || []).forEach(b => {
        const n = b.name.toUpperCase();
        if (n.includes("LOCATION MAP") || n.includes("VICINITY MAP")) {
          const text = (b.leaderText !== undefined ? b.leaderText : DEFAULT_LEADER_TEXT).trim();
          if (text) existingTexts.add(text);
        }
      });
    });
    if (existingTexts.size === 0) return;
    setProjectInfo(prev => {
      if (prev.mleaderLibrary && prev.mleaderLibrary.length > 0) return prev;
      const merged = { ...prev, mleaderLibrary: Array.from(existingTexts) };
      try { localStorage.setItem("bricscad_project_info", JSON.stringify(merged)); } catch {}
      return merged;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One-time backfill: seed each Defaults Library category with its standard option list (from
  // defaultsLibraryCategories.json's "seed") PLUS whatever value is already set in THIS project
  // for that field — so a block isn't just generic options, it also shows/keeps values already
  // created here (e.g. a Designer Name already typed in, or a NEC year already picked).
  useEffect(() => {
    const current = projectInfo.defaultsLibrary || {};
    const projectFields = projectInfo as unknown as Record<string, unknown>;
    let changed = false;
    const next: Record<string, string[]> = { ...current };
    defaultsLibraryCategoriesConfig.categories.forEach(cat => {
      if (current[cat.key] && current[cat.key].length > 0) return; // already has values, don't touch
      const values = new Set<string>(cat.seed);
      const projectValue = projectFields[cat.key];
      if (typeof projectValue === "string" && projectValue.trim() !== "") values.add(projectValue.trim());
      if (typeof projectValue === "number") values.add(String(projectValue));
      if (values.size === 0) return;
      next[cat.key] = Array.from(values);
      changed = true;
    });
    if (!changed) return;
    setProjectInfo(prev => {
      const prevLibrary = prev.defaultsLibrary || {};
      const stillNeeded = Object.keys(next).some(k => !prevLibrary[k] || prevLibrary[k].length === 0);
      if (!stillNeeded) return prev;
      const merged = { ...prev, defaultsLibrary: { ...prevLibrary, ...next } };
      try { localStorage.setItem("bricscad_project_info", JSON.stringify(merged)); } catch {}
      return merged;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Updates ProjectInfo and re-syncs every G-01 block whose text is derived from it (Title
  // Block, Applicable Codes, Location Information, Project Scope of Work) — used by both the
  // Input Tab's General Inputs fields and G-01's own right-click popups so edits from either
  // surface stay consistent.
  const updateProjectInfoSynced = (updated: ProjectInfo) => {
    // ASCE/SEI edition auto-tracks the building code year until the user picks one by hand.
    if (updated.asceAuto !== false) updated = { ...updated, asce: deriveAsceFromBuildingCode(updated) };

    updateProjectInfo(updated);
    const g01Idx = layouts.findIndex(l => l.name === "G-01");
    if (g01Idx === -1) return;
    const g01 = layouts[g01Idx];
    const g01Blocks = g01.blocks || [];
    const updatedBlocks = g01Blocks.map(bl => {
      const n = bl.name.toUpperCase();
      if (n.includes("TITLE BLOCK") && !n.includes("RIGHT SIDE")) return { ...bl, textContent: composeTitleBlockText(updated) };
      if (n.includes("APPLICABLE CODES")) return { ...bl, textContent: composeApplicableCodesText(updated) };
      if (n.includes("LOCATION INFORMATION")) return { ...bl, textContent: composeLocationInfoText(updated) };
      if (n.includes("PROJECT SCOPE OF WORK")) return { ...bl, textContent: composeProjectScopeText(updated) };
      return bl;
    });
    const updatedLayouts = [...layouts];
    updatedLayouts[g01Idx] = { ...g01, blocks: updatedBlocks };
    updateLayouts(updatedLayouts);
  };

  // Site Coordinates auto-fill: once Address + City/Zip are entered, geocode them (server's US
  // Census geocoder) after typing pauses. Only while the field is empty or still auto-filled
  // (siteCoordinatesAuto) — a hand-typed value is never overwritten. The async result is applied
  // through refs to the LATEST state, so edits made while the lookup ran aren't reverted.
  const [geocodeStatus, setGeocodeStatus] = useState<"idle" | "looking" | "notfound">("idle");
  const projectInfoRef = useRef(projectInfo);
  projectInfoRef.current = projectInfo;
  const updateProjectInfoSyncedRef = useRef(updateProjectInfoSynced);
  updateProjectInfoSyncedRef.current = updateProjectInfoSynced;
  const geocodeAddress = [projectInfo.address, projectInfo.city, [projectInfo.state, projectInfo.zip].filter(Boolean).join(" ")]
    .map(s => (s || "").trim()).filter(Boolean).join(", ");
  const coordsAutoFill = projectInfo.siteCoordinatesAuto === true || !(projectInfo.siteCoordinates || "").trim();
  const lookupSiteCoordinates = async (address: string, force = false) => {
    setGeocodeStatus("looking");
    try {
      const data = await geocodeLatLng(address);
      const latest = projectInfoRef.current;
      const latestAddress = [latest.address, latest.city, [latest.state, latest.zip].filter(Boolean).join(" ")]
        .map(s => (s || "").trim()).filter(Boolean).join(", ");
      if (latestAddress !== address) { setGeocodeStatus("idle"); return; }
      if (!data) { setGeocodeStatus("notfound"); return; }
      setGeocodeStatus("idle");
      const stillAuto = latest.siteCoordinatesAuto === true || !(latest.siteCoordinates || "").trim();
      if (!force && !stillAuto) return;
      const d = aerialViewConfig.geocodeAutofill.decimals;
      const coords = `${data.lat.toFixed(d)}, ${data.lng.toFixed(d)}`;
      if (coords === latest.siteCoordinates && latest.siteCoordinatesAuto === true) return;
      updateProjectInfoSyncedRef.current({ ...latest, siteCoordinates: coords, siteCoordinatesAuto: true });
    } catch {
      setGeocodeStatus("notfound");
    }
  };
  useEffect(() => {
    if (!coordsAutoFill || !projectInfo.address?.trim() || !(projectInfo.city?.trim() || projectInfo.zip?.trim())) return;
    const t = setTimeout(() => lookupSiteCoordinates(geocodeAddress), aerialViewConfig.geocodeAutofill.debounceMs);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geocodeAddress, coordsAutoFill]);

  // Jumps straight to Input Tab > General Inputs > Site Conditions > Maximum Temperature — used
  // by Wire Sizer's read-only Ambient Temp field when it's still empty, instead of just telling
  // the user where to go and leaving them to find it themselves.
  const navigateToMaxAmbientTemp = () => {
    setActiveWorkspaceTab("general");
    setActiveInputSubTab("general");
    setActiveGeneralSection("inputs");
    requestAnimationFrame(() => {
      const el = document.getElementById("input-max-ambient-temp");
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      (el as HTMLInputElement | null)?.focus();
    });
  };

  // Clears the E-03 Equipment Details list (transformer/panel/subPanel/EV charger nodes)
  // AND every saved calculation derived from it — OCPD, Wire Sizer, Conduit Schedule, Load
  // Schedule, Voltage Drop — across EVERY sheet, not just E-03, since a calc/schedule can live on
  // any sheet while still pointing back at an E-03 node. Leaving those behind after wiping
  // Equipment Details would orphan them (stale results referencing equipment that no longer
  // exists), so a real reset has to clear both halves together. Goes through updateLayouts, so
  // it's on the same undo stack as everything else — one Ctrl+Z away from recovering.
  // Uses requestDeleteConfirm (see its definition above) instead of window.confirm — the same
  // reason: some browsers silently auto-dismiss confirm() after a page has shown a few dialogs,
  // which made this button look completely broken (no popup, no error, nothing happens).
  const handleResetElectricalInputs = () => {
    const updated = layouts.map(l => ({
      ...l,
      ...(l.name === "E-03" ? { sldEquipment: { nodes: [], connections: [] } } : {}),
      ocpdCalculations: [],
      ocpdCalculationText: "",
      calculations: [],
      wireCalculationText: "",
      conduitTableData: undefined,
      voltageDropRows: [],
      voltageDropFooterNote: "",
      loadSchedulePanels: [],
      loadSchedulePanel: undefined
    }));
    updateLayouts(updated, false);
  };

  // Shared UI for the Client Logo / Company Logo cards' library controls in Template Details — a
  // dropdown to load a previously saved logo, a name+Save control to add the currently active
  // image, and the saved list itself with delete buttons. Client Logo and Company Logo are
  // otherwise identical in shape (one active Data URI + aspect ratio on ProjectInfo), so this is
  // the one place that logic lives instead of duplicating it per card.
  const renderLogoLibraryControls = (
    activeImage: string | undefined,
    activeAspectRatio: number | undefined,
    library: LogoLibraryEntry[] | undefined,
    newName: string,
    setNewName: (v: string) => void,
    onApply: (entry: LogoLibraryEntry) => void,
    onSave: (entry: LogoLibraryEntry) => void,
    onDelete: (id: string) => void,
    keyPrefix: string
  ) => (
    <>
      {(library?.length ?? 0) > 0 && (
        <select
          value=""
          onChange={(e) => {
            const entry = library?.find(x => x.id === e.target.value);
            if (entry) onApply(entry);
          }}
          className="w-full bg-surface-2 border border-border focus:border-accent px-2 py-1.5 rounded-lg text-ink focus:outline-none text-[11px] font-mono"
        >
          <option value="">Use a saved logo…</option>
          {library!.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
      )}
      {activeImage && (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            placeholder="Name to save as…"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="flex-1 bg-surface-2 border border-border focus:border-accent px-2 py-1 rounded-lg text-ink focus:outline-none text-[11px] font-mono"
          />
          <button
            type="button"
            disabled={!newName.trim()}
            onClick={() => {
              onSave({ id: `logo-${Date.now()}`, name: newName.trim(), image: activeImage, aspectRatio: activeAspectRatio });
              setNewName("");
            }}
            className="px-2 py-1 bg-ok-tint hover:bg-ok/15 border border-ok/60 text-ok rounded-lg text-[10px] font-mono font-bold disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          >
            Save to Library
          </button>
        </div>
      )}
      {(library?.length ?? 0) > 0 && (
        <div className="space-y-1">
          {library!.map(entry => (
            <div key={entry.id} className="flex items-center gap-1.5 p-1 rounded-lg border border-border bg-surface-2/60">
              <img src={entry.image} alt={entry.name} className="w-6 h-6 object-contain bg-white rounded shrink-0" />
              <span className="flex-1 truncate text-[10px] text-ink-muted">{entry.name}</span>
              <button
                type="button"
                onClick={() => requestDeleteConfirm(`${keyPrefix}:${entry.id}`, () => onDelete(entry.id))}
                title={confirmDeleteKey === `${keyPrefix}:${entry.id}` ? "Click again to confirm" : "Delete from library"}
                className={`rounded shrink-0 p-1 transition-all ${confirmDeleteKey === `${keyPrefix}:${entry.id}` ? "text-danger bg-danger-tint" : "text-ink-muted hover:text-danger"}`}
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );

  // Full Revision History table (add/edit/remove rows) — shared between the Template Manager's
  // Revision History category and General Inputs so both surfaces show/edit the exact same rows
  // instead of drifting apart or duplicating ~100 lines of table/select logic twice.
  const renderRevisionHistoryEditor = () => (
    <>
      <div className="border border-border rounded-lg overflow-hidden">
        <table className="w-full text-left text-xs font-mono">
          <thead>
            <tr className="bg-surface-2/50 border-b border-border text-[10px] uppercase font-mono font-bold text-ink-muted tracking-wider">
              <th className="py-2 px-2.5 w-16">Rev</th>
              <th className="py-2 px-2.5 w-28">Date</th>
              <th className="py-2 px-2.5">Description</th>
              <th className="py-2 px-2.5 w-8"></th>
            </tr>
          </thead>
          <tbody>
            {(projectInfo.revisionHistory || []).map((row, idx) => (
              <tr key={row.id} className="border-b border-border/50">
                {(["rev", "date"] as const).map((field) => (
                  <td key={field} className="py-1 px-2.5">
                    <input
                      type="text"
                      value={row[field]}
                      onChange={(e) => {
                        const next = [...(projectInfo.revisionHistory || [])];
                        next[idx] = { ...next[idx], [field]: field === "rev" ? e.target.value.toUpperCase() : e.target.value };
                        updateProjectInfo({ ...projectInfo, revisionHistory: next });
                      }}
                      className="w-full bg-surface-2/60 border border-border focus:border-accent px-1.5 py-1 rounded text-ink focus:outline-none text-xs font-mono"
                    />
                  </td>
                ))}
                <td className="py-1 px-2.5">
                  {/* Rev A (first row) is always the initial permit submission — free text.
                      Every later revision picks from the standard reason list instead. */}
                  {idx === 0 ? (
                    <input
                      type="text"
                      value={row.description}
                      onChange={(e) => {
                        const next = [...(projectInfo.revisionHistory || [])];
                        next[idx] = { ...next[idx], description: e.target.value.toUpperCase() };
                        updateProjectInfo({ ...projectInfo, revisionHistory: next });
                      }}
                      className="w-full bg-surface-2/60 border border-border focus:border-accent px-1.5 py-1 rounded text-ink focus:outline-none text-xs font-mono"
                    />
                  ) : (
                    <select
                      value={row.description}
                      onChange={(e) => {
                        const next = [...(projectInfo.revisionHistory || [])];
                        next[idx] = { ...next[idx], description: e.target.value };
                        updateProjectInfo({ ...projectInfo, revisionHistory: next });
                      }}
                      className="w-full bg-surface-2/60 border border-border focus:border-accent px-1.5 py-1 rounded text-ink focus:outline-none text-xs font-mono font-bold"
                    >
                      <option value="">Select…</option>
                      {revisionReasonsConfig.options.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  )}
                </td>
                <td className="py-1 px-2.5 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      const next = (projectInfo.revisionHistory || []).filter((_, i) => i !== idx);
                      updateProjectInfo({ ...projectInfo, revisionHistory: next });
                    }}
                    className="text-ink-muted hover:text-danger"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
            {(projectInfo.revisionHistory || []).length === 0 && (
              <tr>
                <td colSpan={4} className="py-4 text-center text-ink-muted italic text-[11px]">No revisions yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        onClick={() => {
          const existing = projectInfo.revisionHistory || [];
          const isFirst = existing.length === 0;
          // Sequential A, B, C… — same letter sequence regardless of how many rows already exist.
          const nextRev = String.fromCharCode(65 + existing.length);
          const newRow = {
            id: `rev-${Date.now()}`,
            rev: nextRev,
            date: new Date().toLocaleDateString(),
            description: isFirst ? (projectInfo.defaultRevisionDescription || labelsConfig.defaultRevisionDescription) : ""
          };
          updateProjectInfo({ ...projectInfo, revisionHistory: [...existing, newRow] });
        }}
        className="flex items-center gap-1.5 bg-ok-tint hover:bg-ok/15 border border-ok/60 text-ok rounded-xl font-mono font-bold transition-all px-2.5 py-1 text-[11px]"
      >
        <Plus className="w-3.5 h-3.5" />
        <span>Add Revision Row</span>
      </button>
    </>
  );

  const saveLispWithProject = async (updatedLayouts: LayoutConfig[], info: ProjectInfo) => {
    setSaveStatus("saving");
    try {
      const code = generateAutoLispCode(updatedLayouts, info, appMode === "developer");
      const images = collectProjectImages(updatedLayouts, info);
      const response = await fetch("/api/save-lisp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, images })
      });
      if (response.ok) {
        setSaveStatus("saved");
        setTimeout(() => setSaveStatus("idle"), 2500);
      } else {
        setSaveStatus("error");
      }
    } catch {
      setSaveStatus("error");
    }
  };

  // Persists the projects list (both state + localStorage) in one call.
  const persistProjectsList = (list: SavedProject[]) => {
    setSavedProjects(list);
    try { localStorage.setItem("bricscad_projects_list", JSON.stringify(list)); } catch {}
  };

  const setActiveProject = (id: string | null) => {
    setActiveProjectId(id);
    try {
      if (id) localStorage.setItem("bricscad_active_project_id", id);
      else localStorage.removeItem("bricscad_active_project_id");
    } catch {}
  };

  // Saves the CURRENT live (layouts + projectInfo) state into the list under activeProjectId —
  // called right before starting/loading a different project so whichever one is being left
  // behind isn't lost. A session that hasn't been assigned an id yet (the very first project,
  // before "New Project"/"Projects" has ever been used) is adopted retroactively here instead of
  // being silently dropped.
  const snapshotActiveProject = (list: SavedProject[]): SavedProject[] => {
    const id = activeProjectId || `proj-${Date.now()}`;
    if (!activeProjectId) setActiveProject(id);
    const existing = list.find(p => p.id === id);
    const name = projectInfo.projectName?.trim() || existing?.name || "Untitled Project";
    const snapshot: SavedProject = { id, name, projectInfo, layouts, updatedAt: new Date().toISOString() };
    const idx = list.findIndex(p => p.id === id);
    if (idx === -1) return [...list, snapshot];
    const updated = [...list];
    updated[idx] = snapshot;
    return updated;
  };

  // Saves the current project into the list, then resets to a blank slate under a brand-new
  // project id — same undo-free "hard reset" as handleResetInputs, but for the WHOLE project
  // (layouts included), and non-destructive since the outgoing project is saved first.
  const handleNewProject = (name: string) => {
    persistProjectsList(snapshotActiveProject(savedProjects));
    setActiveProject(`proj-${Date.now()}`);
    setAdminViewingModuleId(null);
    setAdminViewingRole(null);
    const newProjectInfo: ProjectInfo = { ...BLANK_PROJECT_INFO, projectName: name.trim() || "Untitled Project" };
    setLayouts(DEFAULT_LAYOUTS_CONFIG);
    setProjectInfo(newProjectInfo);
    try {
      localStorage.setItem("bricscad_layouts_config", JSON.stringify(DEFAULT_LAYOUTS_CONFIG));
      localStorage.setItem("bricscad_project_info", JSON.stringify(newProjectInfo));
    } catch {}
    saveLispWithProject(DEFAULT_LAYOUTS_CONFIG, newProjectInfo);
    setShowProjectsMenu(false);
  };

  // Creates a project from a parsed .lsp import (see src/utils/lispParser.ts) — same save path as
  // handleNewProject, just seeded from `imported` instead of a blank slate. Any ProjectInfo field
  // the parser didn't recover falls back to BLANK_PROJECT_INFO rather than leaking `undefined`
  // into a controlled input.
  const handleImportedProject = (name: string, imported: ParsedLispImport) => {
    persistProjectsList(snapshotActiveProject(savedProjects));
    setActiveProject(`proj-${Date.now()}`);
    setAdminViewingModuleId(null);
    setAdminViewingRole(null);
    const mergedInfo: ProjectInfo = { ...BLANK_PROJECT_INFO, ...imported.projectInfo, projectName: name.trim() || "Untitled Project" };
    const mergedLayouts = imported.layouts.length > 0 ? imported.layouts : DEFAULT_LAYOUTS_CONFIG;
    setLayouts(mergedLayouts);
    setProjectInfo(mergedInfo);
    try {
      localStorage.setItem("bricscad_layouts_config", JSON.stringify(mergedLayouts));
      localStorage.setItem("bricscad_project_info", JSON.stringify(mergedInfo));
    } catch {}
    saveLispWithProject(mergedLayouts, mergedInfo);
    setShowProjectsMenu(false);
  };

  // Switches to a different saved project — the one currently open is saved first so nothing is
  // lost, then the picked project's own layouts/projectInfo become the live state.
  const handleLoadProject = (project: SavedProject) => {
    persistProjectsList(snapshotActiveProject(savedProjects));
    setActiveProject(project.id);
    setAdminViewingModuleId(null);
    setAdminViewingRole(null);
    setLayouts(project.layouts);
    setProjectInfo(project.projectInfo);
    try {
      localStorage.setItem("bricscad_layouts_config", JSON.stringify(project.layouts));
      localStorage.setItem("bricscad_project_info", JSON.stringify(project.projectInfo));
    } catch {}
    saveLispWithProject(project.layouts, project.projectInfo);
    setShowProjectsMenu(false);
  };

  const setAppMode = (mode: "developer" | "admin") => {
    setAppModeState(mode);
    try { localStorage.setItem("bricscad_app_mode", mode); } catch {}
  };

  // Developer Mode doesn't need a dedicated project — it's just a sandboxed dev/testing
  // interface, and whichever project happens to be active stays active, including its own
  // project-prefixed command names (see cmdPrefix in generateAutoLispCode). Dropping back to
  // Developer Mode also logs out whichever admin was active, so returning to that admin's own
  // link later always re-prompts for a password rather than silently reusing the old session.
  const enterDeveloperMode = () => {
    setAppMode("developer");
    setLoggedInAdminPersisted(null);
  };

  // Creates a new Admin Account and returns its shareable login link (yoursite.com/a/<slug>) —
  // same name -> slug minting as generateTesterLink above, just against /api/admins.
  const generateAdminLink = async (name: string, password: string, moduleId: string): Promise<string | null> => {
    const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (!base) return null;
    const suffix = Math.random().toString(36).slice(2, 8);
    const slug = `${base}-${suffix}`;
    try {
      const res = await fetch("/api/admins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), password, slug, moduleId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setManageAdminsError(data.error || "Couldn't add this admin."); return null; }
      await loadAdminAccounts();
      return `${await resolveShareOrigin()}/a/${slug}`;
    } catch {
      setManageAdminsError("Couldn't reach the server.");
      return null;
    }
  };

  // Admin Accounts CRUD (Manage Admins modal, Developer Mode only) — mirrors the Users
  // (generateTesterLink/handleUpdateTester) add/edit pattern but against /api/admins.
  const handleAddAdmin = async () => {
    if (!newAdminName.trim()) { setManageAdminsError("Name is required."); return; }
    if (newAdminPassword.length < 4) { setManageAdminsError("Password must be at least 4 characters."); return; }
    setManageAdminsError(null);
    const link = await generateAdminLink(newAdminName, newAdminPassword, newAdminModuleId);
    if (!link) return;
    await copyTextToClipboard(link);
    window.alert(`Link for ${newAdminName.trim()} (copied to clipboard):\n${link}`);
    setNewAdminName("");
    setNewAdminPassword("");
    setNewAdminModuleId("");
  };

  const handleCopyAdminLink = async (a: AdminAccount) => {
    const link = `${await resolveShareOrigin()}/a/${a.slug}`;
    await copyTextToClipboard(link);
    window.alert(`Link for ${a.name} (copied to clipboard):\n${link}`);
  };

  const handleStartEditAdmin = (a: AdminAccount) => {
    setEditingAdminId(a.id);
    setEditAdminName(a.name);
    setEditAdminPassword("");
    setEditAdminModuleId(a.moduleId || "");
    setManageAdminsError(null);
  };

  const handleSaveEditAdmin = async () => {
    if (!editingAdminId) return;
    if (!editAdminName.trim()) { setManageAdminsError("Name is required."); return; }
    setManageAdminsError(null);
    try {
      const body: { name: string; password?: string; moduleId: string } = { name: editAdminName.trim(), moduleId: editAdminModuleId };
      if (editAdminPassword) body.password = editAdminPassword;
      const res = await fetch(`/api/admins/${editingAdminId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setManageAdminsError(data.error || "Couldn't save changes."); return; }
      setEditingAdminId(null);
      setEditAdminPassword("");
      loadAdminAccounts();
    } catch {
      setManageAdminsError("Couldn't reach the server.");
    }
  };

  const handleDeleteAdmin = async (id: string) => {
    await fetch(`/api/admins/${id}`, { method: "DELETE" }).catch(() => {});
    if (loggedInAdmin?.id === id) setLoggedInAdminPersisted(null);
    loadAdminAccounts();
  };

  const handleDeleteProject = (id: string) => {
    persistProjectsList(savedProjects.filter(p => p.id !== id));
  };

  const handleArchiveProject = (id: string, archived: boolean) => {
    persistProjectsList(savedProjects.map(p => (p.id === id ? { ...p, archived } : p)));
  };

  // Explicit manual save — folds the live project into savedProjects right now, instead of
  // waiting for the next New/Load/Import to snapshot it (see snapshotActiveProject above).
  const handleSaveProject = () => {
    persistProjectsList(snapshotActiveProject(savedProjects));
    setProjectSaveStatus("saved");
    setTimeout(() => setProjectSaveStatus("idle"), 2000);
  };

  // Renaming updates BOTH the list entry's display name AND its projectInfo.projectName —
  // snapshotActiveProject() always re-derives `name` from projectInfo.projectName on the next
  // save, so touching only the list name would get silently overwritten the next time this
  // project is loaded, edited, and switched away from. "current" renames the live project instead
  // of a savedProjects entry, since the active project's data lives in the layouts/projectInfo
  // state directly, not (necessarily yet) in the list.
  const handleRenameProject = (id: "current" | string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    if (id === "current") {
      updateProjectInfoSynced({ ...projectInfo, projectName: trimmed });
      return;
    }
    const updated = savedProjects.map(p =>
      p.id === id ? { ...p, name: trimmed, projectInfo: { ...p.projectInfo, projectName: trimmed } } : p
    );
    persistProjectsList(updated);
  };

  // Generate codes on the fly
  const generatedLisp = generateAutoLispCode(layouts, projectInfo, appMode === "developer");

  const activeCode = generatedLisp;
  const activeFileName = "generate_sheets.lsp";
  activeCodeRef.current = activeCode; // kept fresh for the Ctrl+Shift+C global shortcut

  // Lock the code editor scroll position so it doesn't jump when code regenerates
  const codeEditorRef = useRef<HTMLDivElement>(null);
  const savedScrollTop = useRef<number>(0);

  // Save scroll before render
  if (codeEditorRef.current) {
    savedScrollTop.current = codeEditorRef.current.scrollTop;
  }

  // Restore scroll after render
  useEffect(() => {
    if (codeEditorRef.current) {
      codeEditorRef.current.scrollTop = savedScrollTop.current;
    }
  });

  const adjustLayoutNames = (list: LayoutConfig[]): LayoutConfig[] => {
    // Find all layouts representing structural sheets ("SS", "SS-01", or "SS-TEMP-*")
    const ssLayouts = list.filter(l => l.name === "SS" || /^SS(-?\d+)?$/.test(l.name) || l.name.startsWith("SS-TEMP-"));
    
    if (ssLayouts.length === 1) {
      return list.map(l => {
        if (l.name === ssLayouts[0].name) {
          return { ...l, name: "SS" };
        }
        return l;
      });
    } else if (ssLayouts.length > 1) {
      let count = 1;
      return list.map(l => {
        const isSS = l.name === "SS" || /^SS(-?\d+)?$/.test(l.name) || l.name.startsWith("SS-TEMP-");
        if (isSS) {
          const paddedNum = String(count++).padStart(2, '0');
          return { ...l, name: `SS-${paddedNum}` };
        }
        return l;
      });
    }
    return list;
  };

  // Keeps the project's sheet ORDER correct regardless of where in the array a new sheet actually
  // got appended (Sheet Manager's "Add Sheet", PanelLoadSchedule/VoltageDropSchedule's own quick-add
  // controls, and the Load Schedule/Voltage Drop overflow auto-flow all just push to the end) — two
  // rules: (1) SS/Spec Sheet entries always sort last, after every other sheet, and (2) E-03.x
  // continuation sheets stay grouped immediately after E-03 (or E-03.1 if there's no plain E-03),
  // in ascending numeric order, instead of possibly landing after an SS sheet or anywhere else a
  // naive append could strand them. Runs every time through updateLayouts below, so it's a no-op
  // whenever the order is already correct — cheap enough (a handful of sheets) not to matter.
  const reorderLayouts = (list: LayoutConfig[]): LayoutConfig[] => {
    const isSS = (name: string) => name === "SS" || /^SS(-?\d+)?$/.test(name) || name.startsWith("SS-TEMP-");
    const ss = list.filter(l => isSS(l.name));
    const nonSS = list.filter(l => !isSS(l.name));

    const isE03x = (name: string) => /^E-03\.\d+$/.test(name);
    const e03xSheets = nonSS.filter(l => isE03x(l.name)).sort((a, b) => {
      const na = parseInt(a.name.split(".")[1], 10);
      const nb = parseInt(b.name.split(".")[1], 10);
      return na - nb;
    });
    let ordered = nonSS;
    if (e03xSheets.length > 0) {
      const withoutE03x = nonSS.filter(l => !isE03x(l.name));
      const e03Idx = withoutE03x.findIndex(l => l.name === "E-03");
      const insertAt = e03Idx >= 0 ? e03Idx + 1 : withoutE03x.length;
      ordered = [...withoutE03x.slice(0, insertAt), ...e03xSheets, ...withoutE03x.slice(insertAt)];
    }

    return [...ordered, ...ss];
  };

  // Every layout edit, from any tab, re-derives Wire Size / Load Schedule / Voltage Drop from
  // Equipment Details across ALL sheets (see calcSync.ts) — unless the project is in manual sync
  // mode, where only the Refresh Now button (refreshCalcsFromEquipment) does it.
  const updateLayouts = (updated: LayoutConfig[], shouldSaveToDisk = true) => {
    pushUndoSnapshot(layouts, projectInfo);
    const synced = projectInfo.calcSyncMode === "manual" ? updated : syncCalcsFromEquipment(updated, projectInfo.maxAmbientTemp).layouts;
    const adjusted = applyAutoSheetTitles(reorderLayouts(adjustLayoutNames(synced)));
    setLayouts(adjusted);
    try { localStorage.setItem("bricscad_layouts_config", JSON.stringify(adjusted)); } catch {}
    if (shouldSaveToDisk) {
      saveLispToDisk(adjusted);
    }
  };

  // Electrical sub-nav's Refresh Now — forces the equipment sync even in manual sync mode.
  const refreshCalcsFromEquipment = () => {
    const { layouts: synced, changed } = syncCalcsFromEquipment(layouts, projectInfo.maxAmbientTemp);
    if (changed) updateLayouts(synced);
  };

  const saveLispToDisk = async (rawLayouts: LayoutConfig[]) => {
    setSaveStatus("saving");
    // Components pass the array they handed to updateLayouts, i.e. before the equipment sync —
    // apply it here too so the saved .lsp matches what every tab now shows (no-op when synced).
    const updatedLayouts = projectInfo.calcSyncMode === "manual" ? rawLayouts : syncCalcsFromEquipment(rawLayouts, projectInfo.maxAmbientTemp).layouts;
    try {
      const code = generateAutoLispCode(updatedLayouts, projectInfo, appMode === "developer");
      const images = collectProjectImages(updatedLayouts, projectInfo);
      const response = await fetch("/api/save-lisp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, images, projectSlug: projectCommandSlug(projectInfo.projectName) })
      });
      if (response.ok) {
        setSaveStatus("saved");
        setTimeout(() => setSaveStatus("idle"), 2500);
      } else {
        setSaveStatus("error");
      }
    } catch (err) {
      console.error("Error saving LISP code to disk:", err);
      setSaveStatus("error");
    }
  };

  // PanelLoadSchedule.tsx only syncs the ONE sheet currently mounted in that tab — a panel whose
  // Load Schedule table lives on a sheet the user hasn't opened since editing Equipment Details
  // (E-03) would otherwise keep stale voltage/charger-current/phase values until that sheet's tab
  // happens to be visited. This runs the same per-sheet sync across EVERY sheet on any E-03
  // Equipment Details change, so exported LISP/PDF output never depends on which tabs were opened.
  const e03NodesKey = JSON.stringify(layouts.find(l => l.name === "E-03")?.sldEquipment?.nodes || []);
  // Tracks the previous run's linkable (panel/subPanel) node IDs so a node deleted mid-session can
  // be told apart from one that was already gone before this effect ever ran — only a node that
  // JUST disappeared prunes its Load Schedule panel below. A panel already orphaned from an older
  // session is left alone here (its tab is already gone from the editor with no way to relink or
  // delete it from the UI, but silently deleting old saved panel data the moment the project
  // loads would be a surprise) — reported 2026-08-13: a stale linkedEquipmentNodeId left a
  // "MAIN DISTRIBUTION PANEL" schedule permanently at 0 circuits/0 load, still rendering into the
  // BricsCAD sheet as an all-zero table with no way to fix it from the app.
  const prevLinkableNodeIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    const e03Nodes = layouts.find(l => l.name === "E-03")?.sldEquipment?.nodes || [];
    const linkablePanelNodes = e03Nodes.filter(n => n.kind === "panel" || n.kind === "subPanel");
    const linkableIds = new Set(linkablePanelNodes.map(n => n.id));
    const removedIds = prevLinkableNodeIdsRef.current
      ? [...prevLinkableNodeIdsRef.current].filter(id => !linkableIds.has(id))
      : [];
    prevLinkableNodeIdsRef.current = linkableIds;

    const allPanels = getAllLoadSchedulePanels(layouts);
    let anyChanged = false;
    const updated = layouts.map(l => {
      const panels = getLoadSchedulePanels(l);
      if (panels.length === 0) return l;
      const prunedPanels = removedIds.length > 0
        ? panels.filter(p => !removedIds.includes(p.linkedEquipmentNodeId || ""))
        : panels;
      const { panels: syncedPanels, changed: syncChanged } = syncLoadSchedulePanels(prunedPanels, linkablePanelNodes, e03Nodes, allPanels);
      const changed = syncChanged || prunedPanels.length !== panels.length;
      if (!changed) return l;
      anyChanged = true;
      return { ...l, loadSchedulePanels: syncedPanels, loadSchedulePanel: undefined };
    });
    if (!anyChanged) return;
    setLayouts(updated);
    try { localStorage.setItem("bricscad_layouts_config", JSON.stringify(updated)); } catch {}
    saveLispToDisk(updated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [e03NodesKey]);

  // Strip the retired auto-seeded E-03 starter notes (retiredNotes.json) from any saved sheet —
  // covers every load path (localStorage, saved/server/tester projects) since they all land in
  // `layouts`. A text that's also in the Notes Library is kept, so it can still be picked on purpose.
  useEffect(() => {
    const libraryTexts = new Set((projectInfo.notesLibrary || []).map(t => t.trim()));
    const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const retired = retiredNotesConfig.notes
      .filter(t => !libraryTexts.has(t.trim()))
      .map(t => new RegExp(`^${escape(t).replace(escape("{CODE_YEAR}"), ".+?")}$`));
    if (retired.length === 0) return;
    const clean = (text?: string) => {
      if (!text) return text;
      const items = parseNotesItems(text);
      const kept = items.filter(i => !retired.some(r => r.test(i.text.trim())));
      return kept.length === items.length ? text : formatNotesContent(kept);
    };
    let anyChanged = false;
    const updated = layouts.map(l => {
      let changed = false;
      const blocks = (l.blocks || []).map(b => {
        if (!b.name.toUpperCase().includes("NOTE")) return b;
        const textContent = clean(b.textContent);
        const textContentCec = clean(b.textContentCec);
        if (textContent === b.textContent && textContentCec === b.textContentCec) return b;
        changed = true;
        return { ...b, textContent, textContentCec };
      });
      if (!changed) return l;
      anyChanged = true;
      return { ...l, blocks };
    });
    if (!anyChanged) return;
    setLayouts(updated);
    try { localStorage.setItem("bricscad_layouts_config", JSON.stringify(updated)); } catch {}
    saveLispToDisk(updated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layouts, projectInfo.notesLibrary]);

  const handleCopyCode = () => {
    navigator.clipboard.writeText(activeCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadLisp = () => {
    const blob = new Blob([activeCode], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${projectCommandSlug(projectInfo.projectName)}.lsp`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Downloads the paired Python/pywin32 COM automation script (drives a locally installed desktop
  // BricsCAD to load this project's .lsp, run its _MAIN command, then SaveAs a real .dwg + publish
  // a PDF) — needs to be run on whichever machine actually has BricsCAD installed, alongside the
  // .lsp from handleDownloadLisp above (same project slug, so the filenames line up).
  const handleDownloadPythonController = () => {
    const code = generatePythonController(projectInfo, appMode === "developer");
    const blob = new Blob([code], { type: "text/x-python" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${projectCommandSlug(projectInfo.projectName)}_controller.py`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // One-click alternative to the DWG Script download above — since this dev server runs on the
  // same machine BricsCAD is installed on (a local single-user tool, not hosted), it can drive
  // BricsCAD itself via /api/open-in-bricscad instead of making the user download a script and
  // run it in a terminal. Just loads generate_sheets.lsp and runs this project's command; doesn't
  // save a .dwg or publish a PDF (use DWG Script for that). Saves to disk first so whatever's
  // loaded is never stale.
  const handleOpenInBricscad = async () => {
    setOpenInBricscadStatus("opening");
    setOpenInBricscadError(null);
    try {
      await saveLispToDisk(layouts);
      const mainCommand = projectMainCommand(projectInfo.projectName, appMode === "developer");
      const response = await fetch("/api/open-in-bricscad", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mainCommand })
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setOpenInBricscadStatus("opened");
        setTimeout(() => setOpenInBricscadStatus("idle"), 2500);
      } else {
        setOpenInBricscadStatus("error");
        setOpenInBricscadError(data.error || "Failed to open in BricsCAD");
      }
    } catch (err: any) {
      setOpenInBricscadStatus("error");
      setOpenInBricscadError(err?.message || "Failed to open in BricsCAD");
    }
  };

  // Settings > UAT Report's "Export CSV" — same Blob/download pattern as handleDownloadLisp
  // above, just text/csv instead of text/plain. Exports whatever's CURRENTLY FILTERED (by
  // User/Project), not every row — an admin who's already narrowed the table to one user almost
  // certainly wants that subset, not the whole table. One CSV row per project, one column per
  // checklist item (Pass/Fail/blank-if-not-reviewed), matching the table exactly.
  const csvEscape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const handleExportEntityReportCsv = (rows: typeof filteredProjectInfoRows, columns: typeof projectInfoChecklistColumns) => {
    const header = ["User", "Project Name", ...columns.map(c => c.label), "Last Updated"];
    const lines: string[][] = [header];
    rows.forEach(r => {
      const cells = columns.map(c => {
        const status = c.kind === "tab" ? r.tabFeedback[c.id]?.status : r.entityFeedback[c.id]?.status;
        return status === "pass" ? "Pass" : status === "fail" ? "Fail" : "";
      });
      lines.push([r.user, r.projectName, ...cells, r.updatedAt]);
    });
    const blob = new Blob([lines.map(cols => cols.map(csvEscape).join(",")).join("\r\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `uat-entity-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Fetch the list of src/config/*.json files once when the JSON sub-tab is first opened.
  useEffect(() => {
    if (lispSubTab !== "json" || configFiles.length > 0) return;
    fetch("/api/config-files")
      .then(r => r.json())
      .then(data => {
        const files: string[] = data.files || [];
        setConfigFiles(files);
        if (files.length > 0) setActiveConfigFile(files[0]);
      })
      .catch(err => console.error("Failed to list config files:", err));
  }, [lispSubTab, configFiles.length]);

  // Load the selected config file's raw content whenever the selection changes.
  useEffect(() => {
    if (!activeConfigFile) return;
    setConfigFileError("");
    fetch(`/api/config-file/${encodeURIComponent(activeConfigFile)}`)
      .then(r => r.json())
      .then(data => setConfigFileContent(data.content ?? ""))
      .catch(err => {
        console.error("Failed to load config file:", err);
        setConfigFileError("Failed to load file.");
      });
  }, [activeConfigFile]);

  const saveConfigFileToDisk = async () => {
    try {
      JSON.parse(configFileContent);
    } catch (err: any) {
      setConfigFileError(`Invalid JSON: ${err.message}`);
      return;
    }
    setConfigFileError("");
    setConfigSaveStatus("saving");
    try {
      const response = await fetch(`/api/config-file/${encodeURIComponent(activeConfigFile)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: configFileContent }),
      });
      if (response.ok) {
        setConfigSaveStatus("saved");
        setTimeout(() => setConfigSaveStatus("idle"), 2500);
      } else {
        const data = await response.json().catch(() => ({}));
        setConfigFileError(data.error || "Save failed.");
        setConfigSaveStatus("error");
      }
    } catch (err: any) {
      console.error("Error saving config file to disk:", err);
      setConfigFileError(err.message || "Save failed.");
      setConfigSaveStatus("error");
    }
  };

  const handleAddLayout = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLayoutName.trim().toUpperCase();
    if (!trimmed) return;
    if (trimmed === "MODEL") {
      alert("Model tab is protected and always remains unchanged.");
      return;
    }
    
    const isAddingSS = trimmed === "SS" || /^SS(-?\d+)?$/.test(trimmed);
    if (!isAddingSS && layouts.some(l => l.name === trimmed)) {
      alert(`Layout '${trimmed}' already exists in target sequence.`);
      return;
    }
    
    // Guess default values based on prefix
    const prefix = trimmed.substring(0, 2);
    let title = `${trimmed} PLAN`;
    let scale = "1:1";
    if (prefix === "G-") { title = "GENERAL SHEET"; scale = "1:1"; }
    else if (prefix === "A-") { title = "ARCHITECTURAL DETAILS"; scale = "1/4\" = 1'-0\""; }
    else if (prefix === "E-") { title = "ELECTRICAL DETAILS"; scale = "N.T.S."; }
    else if (prefix === "SS" || trimmed === "SS") { title = "STRUCTURAL PLAN & DETAILS"; scale = "1/4\" = 1'-0\""; }
    else if (prefix === "S-") { title = "STRUCTURAL DETAILS"; scale = "1/4\" = 1'-0\""; }

    const newLayoutNameResolved = isAddingSS ? `SS-TEMP-${Date.now()}` : trimmed;
    const newLayout: LayoutConfig = { name: newLayoutNameResolved, title, scale };
    const updated = [...layouts, newLayout];
    updateLayouts(updated);
    
    // Find selection index matching newly added sheet
    const adjusted = adjustLayoutNames(updated);
    if (adjusted.length > 0) {
      setActiveTab(adjusted[adjusted.length - 1].name);
    }
    setNewLayoutName("");
  };

  const moveLayout = (index: number, direction: number) => {
    const updated = [...layouts];
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= updated.length) return;
    
    const temp = updated[index];
    updated[index] = updated[targetIndex];
    updated[targetIndex] = temp;
    
    updateLayouts(updated);
    setActiveTab(updated[targetIndex].name);
  };

  const handleRemoveLayout = (index: number) => {
    const updated = [...layouts];
    const removedName = updated[index].name;
    updated.splice(index, 1);
    updateLayouts(updated);
    
    if (activeTab === removedName) {
      setActiveTab(updated.length > 0 ? updated[Math.min(index, updated.length - 1)].name : "Model");
    }
  };

  const resetToDefaultLayouts = () => {
    updateLayouts(DEFAULT_LAYOUTS_CONFIG);
    if (DEFAULT_LAYOUTS_CONFIG.length > 0) {
      setActiveTab(DEFAULT_LAYOUTS_CONFIG[0].name);
    } else {
      setActiveTab("Model");
    }
  };

  const syncFromDisk = async () => {
    try {
      const res = await fetch("/api/read-layouts");
      const data = await res.json();
      if (data.layouts && data.layouts.length > 0) {
        const names = data.layouts as string[];
        const synced = names.map(name => {
          const match = layouts.find(l => l.name === name) || DEFAULT_LAYOUTS_CONFIG.find(d => d.name === name);
          return match || { name, title: `${name} DETAILS`, scale: "1:1" };
        });
        setLayouts(synced);
        try { localStorage.setItem("bricscad_layouts_config", JSON.stringify(synced)); } catch {}
        setSaveStatus("saved");
        setTimeout(() => setSaveStatus("idle"), 2000);
      }
    } catch (e) {
      setSaveStatus("error");
    }
  };

  // A logged-in Admin Account (/a/<slug> login) carries its own moduleId restriction, independent
  // of adminViewingModuleId (which is about the root admin PREVIEWING a specific tester's project
  // instead). "" (Full Access, the default) means unrestricted, same convention as the server.
  const loggedInAdminModuleId = (adminSlug && loggedInAdmin?.slug === adminSlug && loggedInAdmin.moduleId) ? loggedInAdmin.moduleId : null;
  // Which workspace tabs are visible, resolved from the assigned module — a real tester's own
  // module (testerModuleId), an admin currently previewing a specific user's project from
  // Settings > Users (adminViewingModuleId, set by handleLoadServerProject), or a logged-in Admin
  // Account's own module (loggedInAdminModuleId) — all three see that module's restricted set.
  // Falls back to the catalog's own first module (not a hardcoded tab list) if the module catalog
  // hasn't loaded yet or the moduleId isn't found in it, so this degrades to whatever the first
  // real module currently is instead of a frozen list that drifts out of sync as uatModules.json
  // changes (see getDefaultModuleId in server.ts for the same fix on the save side). null (plain
  // admin, no user's project open, OR isRoleAdmin) means unrestricted — every tab shows.
  const restrictedModuleId = testerSlug ? testerModuleId : (adminViewingModuleId || loggedInAdminModuleId);
  const testerVisibleTabs = (testerSlug || adminViewingModuleId || loggedInAdminModuleId) && !isRoleAdmin
    ? (uatModules.find(m => m.id === restrictedModuleId)?.visibleTabs || uatModules[0]?.visibleTabs || [])
    : null;
  // Sub-tab restrictions within an already-visible parent tab (see UAT_MODULE_SUB_TAB_OPTIONS) —
  // isSubTabVisible returns true unconditionally once the admin isn't previewing anyone's project,
  // so none of the sub-nav bars below need a separate "am I a tester" branch.
  const testerVisibleSubTabs = (testerSlug || adminViewingModuleId || loggedInAdminModuleId) && !isRoleAdmin
    ? (uatModules.find(m => m.id === restrictedModuleId)?.visibleSubTabs || uatModules[0]?.visibleSubTabs || {})
    : null;
  const isSubTabVisible = (parentId: string, subId: string) => {
    if (!testerVisibleSubTabs) return true;
    const restricted = testerVisibleSubTabs[parentId];
    return !restricted || restricted.includes(subId);
  };
  // A top-level tab button shows only if the module allows it AND the tester hasn't personally
  // hidden it (testerHiddenTabs, Tester Settings) — the two gates are independent; hiding one here
  // never grants/denies module access, it only declutters this one tester's own tab bar.
  const isTabShown = (id: string) => (!testerVisibleTabs || testerVisibleTabs.includes(id)) && !testerHiddenTabs.includes(id);
  const toggleTesterHiddenTab = (id: string, hidden: boolean) => {
    const allowedIds = testerVisibleTabs || workspaceTabsConfig.map(t => t.id);
    const currentlyShown = allowedIds.filter(t => !testerHiddenTabs.includes(t));
    // Refuses to hide the last remaining visible tab — a tester with zero clickable tabs would
    // have no way back into the app (and no way to reopen this Settings panel either).
    if (hidden && currentlyShown.length <= 1 && currentlyShown.includes(id)) return;
    const next = hidden ? [...testerHiddenTabs, id] : testerHiddenTabs.filter(t => t !== id);
    setTesterHiddenTabs(next);
    if (hidden && activeWorkspaceTab === id) {
      const fallback = allowedIds.find(t => t !== id && !next.includes(t));
      if (fallback) setActiveWorkspaceTab(fallback as typeof WORKSPACE_TABS[number]);
    }
  };
  // Same correction as the activeWorkspaceTab effect above, one level down — whichever sub-tab
  // happens to be active within each parent tab (freshly defaulted, or restored from
  // localStorage) might not be one the restricted module allows. Jumps each of the four sub-tab
  // state groups onto their own first-allowed option once the module/catalog are known.
  useEffect(() => {
    if ((!testerSlug && !adminViewingModuleId && !loggedInAdminModuleId) || isRoleAdmin) return;
    const mod = uatModules.find(m => m.id === restrictedModuleId) || uatModules[0];
    if (!mod) return;
    const firstAllowed = (parentId: string, options: { id: string }[]) => {
      const restricted = mod.visibleSubTabs?.[parentId];
      const pool = restricted && restricted.length > 0 ? options.filter(o => restricted.includes(o.id)) : options;
      return pool[0]?.id;
    };
    const nextGeneral = firstAllowed("general", UAT_MODULE_SUB_TAB_OPTIONS.general);
    if (nextGeneral && !isSubTabVisible("general", activeInputSubTab)) setActiveInputSubTab(nextGeneral as typeof activeInputSubTab);
    const nextElectrical = firstAllowed("electrical", UAT_MODULE_SUB_TAB_OPTIONS.electrical);
    if (nextElectrical && !isSubTabVisible("electrical", activeElectricalCalcTab)) setActiveElectricalCalcTab(nextElectrical as typeof activeElectricalCalcTab);
    const nextLisp = firstAllowed("lisp", UAT_MODULE_SUB_TAB_OPTIONS.lisp);
    if (nextLisp && !isSubTabVisible("lisp", lispSubTab)) setLispSubTab(nextLisp as typeof lispSubTab);
    const nextBlocks = firstAllowed("blocks", UAT_MODULE_SUB_TAB_OPTIONS.blocks);
    if (nextBlocks && !isSubTabVisible("blocks", activeSheetSlide)) setActiveSheetSlide(nextBlocks as typeof activeSheetSlide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testerSlug, testerModuleId, loggedInAdminModuleId, uatModules]);

  // An /a/<slug> visit that hasn't logged in yet gets ONLY this login screen — never the main
  // app shell below, regardless of what appMode/loggedInAdmin happen to be in this browser's
  // localStorage from some other session (see isAdminLinkAuthed above).
  if (adminSlug && !isAdminLinkAuthed) {
    return (
      <div className="h-screen bg-page text-ink font-sans flex items-center justify-center p-4">
        <form
          onSubmit={e => { e.preventDefault(); handleAdminLinkLogin(); }}
          className="bg-surface-2 border border-border/80 rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden font-mono text-xs"
        >
          <div className="flex items-center justify-center gap-2 p-5 border-b border-border bg-surface-2/60 text-accent font-bold">
            <Lock className="w-5 h-5" />
            <span className="text-sm">Admin Login</span>
          </div>

          <div className="p-5 space-y-3">
            {adminLinkNotFound ? (
              <p className="text-danger leading-snug">This admin link isn&apos;t valid — check the URL or ask for a new one.</p>
            ) : (
              <>
                <p className="text-ink-muted">
                  Log in as <span className="text-ink font-bold">{adminLinkAccountName || "…"}</span>
                </p>
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">Password</label>
                  <input
                    type="password"
                    autoFocus
                    value={adminLinkPassword}
                    onChange={e => setAdminLinkPassword(e.target.value)}
                    className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink"
                  />
                </div>
                {adminLinkError && <p className="text-danger">{adminLinkError}</p>}
              </>
            )}
          </div>

          {!adminLinkNotFound && (
            <div className="p-4 border-t border-border bg-surface-2 flex justify-end">
              <Button variant="ok" type="submit" disabled={adminLinkSubmitting || !adminLinkAccountName} className="inline-flex items-center gap-1.5 shadow-md">
                <Lock className="w-4 h-4" />
                {adminLinkSubmitting ? "Checking..." : "Log In"}
              </Button>
            </div>
          )}
        </form>
      </div>
    );
  }

  return (
    <div className="h-screen bg-page text-ink font-sans flex flex-col selection:bg-accent/30 selection:text-white overflow-hidden">
      {/* Defaults Library option lists for free-text fields (input list="lib-<key>") — rendered
          once here so General Inputs and Sheet Manager share them. Hidden values are left out. */}
      {LIBRARY_DATALIST_KEYS.map(key => (
        <datalist key={key} id={`lib-${key}`}>
          {(projectInfo.defaultsLibrary?.[key] || []).filter(v => v && !(projectInfo.defaultsLibraryHidden?.[key] || []).includes(v)).map(v => <option key={v} value={v} />)}
        </datalist>
      ))}

      {/* Sleek Top Header */}
      <header className="relative z-40 flex flex-col md:flex-row items-start md:items-center justify-between border-b border-border p-3.5 md:px-6 bg-surface shrink-0 shadow-xs">
        <div className="flex items-center gap-3">
          {/* Logo doubles as the Tools trigger (New Project / Projects / Project Status /
              Settings) — admin-only, same as the button it replaced; a tester link has no click
              handler here since those routes aren't available to them either. */}
          <div
            onClick={!testerSlug ? () => setShowToolsSidebar(true) : undefined}
            title={!testerSlug ? "Project tools — New Project, Projects, Project Status, Settings" : undefined}
            className={`w-9 h-9 rounded-lg flex items-center justify-center font-bold text-lg shadow-md select-none overflow-hidden transition-all ${
              headerMascotSrc ? "bg-white" : "bg-accent text-white"
            } ${
              !testerSlug ? "cursor-pointer hover:brightness-110 active:scale-95" : ""
            }`}
          >
            {headerMascotSrc ? <img src={headerMascotSrc} alt="" draggable={false} className="w-full h-full object-contain" /> : "B"}
          </div>
          <div className="min-w-0">
            <h1 className="text-base md:text-lg font-display font-semibold tracking-tight text-ink flex items-center gap-2">
              AutoLISP Generator
            </h1>
            <p
              className="text-[11px] font-mono font-semibold text-accent truncate max-w-[260px]"
              title={appMode === "developer" ? "Developer Mode" : (projectInfo.projectName?.trim() || "Untitled Project")}
            >
              {appMode === "developer" ? "Developer Mode" : (projectInfo.projectName?.trim() || "Untitled Project")}
            </p>
          </div>
        </div>

        {/* Header Actions */}
        <div className="flex items-center flex-wrap gap-3 w-full md:w-auto">

          {/* Light/Dark mode toggle */}
          <div className="flex items-center gap-1 rounded-lg p-1 bg-surface-2 border-2 border-[var(--tab-accent)] backdrop-blur-xs">
            <button
              type="button"
              onClick={() => setTheme("light")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer ${
                theme === "light"
                  ? "bg-[var(--tab-accent)] text-white shadow-md"
                  : "text-[var(--tab-accent)] dark:text-white hover:bg-[var(--tab-accent)]/10"
              }`}
            >
              <Sun className={`w-3.5 h-3.5 shrink-0 ${theme === "light" ? "text-white" : "text-[var(--tab-accent)] dark:text-white"}`} />
              <span>Default</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer ${
                theme === "dark"
                  ? "bg-[var(--tab-accent)] text-white shadow-md"
                  : "text-[var(--tab-accent)] dark:text-white hover:bg-[var(--tab-accent)]/10"
              }`}
            >
              <Moon className={`w-3.5 h-3.5 shrink-0 ${theme === "dark" ? "text-white" : "text-[var(--tab-accent)] dark:text-white"}`} />
              <span>Dark</span>
            </button>
          </div>

          {/* Open in BricsCAD button — lives in the persistent header (not the LISP Code tab)
              so it's reachable from any tab without switching away from what you're editing. */}
          {openInBricscadStatus !== "idle" && (
            <span className={`px-2 py-0.5 text-[9px] rounded font-mono ${
              openInBricscadStatus === "opening" ? "bg-gold/10 text-gold border border-gold/20" :
              openInBricscadStatus === "opened" ? "bg-ok/10 text-ok border border-ok/20" :
              "bg-danger/10 text-danger border-danger/20"
            }`}>
              {openInBricscadStatus === "opening" ? "Opening..." :
               openInBricscadStatus === "opened" ? "Opened!" :
               "Failed"}
            </span>
          )}
          <Button
            variant="ok"
            onClick={handleOpenInBricscad}
            disabled={openInBricscadStatus === "opening"}
            className="inline-flex items-center gap-1.5"
            title={openInBricscadStatus === "error" && openInBricscadError ? openInBricscadError : "Saves to disk, then loads generate_sheets.lsp directly into a running (or freshly launched) local BricsCAD and runs this project's command — requires BricsCAD and Python (pywin32) installed on this machine"}
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>Open in BricsCAD</span>
          </Button>

          {/* Save Project — Admin Mode only, folds the live project into the Projects list right
              now (see handleSaveProject) instead of waiting for the next New/Load/Import to do it. */}
          {appMode === "admin" && !testerSlug && (
            <>
              {projectSaveStatus === "saved" && (
                <span className="px-2 py-0.5 text-[9px] rounded font-mono bg-ok/10 text-ok border border-ok/20">Saved!</span>
              )}
              <Button
                variant="primary"
                onClick={handleSaveProject}
                className="inline-flex items-center gap-1.5"
                title="Saves this project's current data into your Projects list right now"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Project</span>
              </Button>
            </>
          )}

          {testerSlug && (
            <div className="relative" ref={testerProjectsMenuRef}>
              <button
                type="button"
                onClick={() => setShowTesterProjectsMenu(!showTesterProjectsMenu)}
                title="Your projects — switch between them or start a new one"
                className="flex items-center gap-1.5 px-3 py-2 bg-surface-2 border-1.5 border-[var(--tab-accent)] hover:bg-[var(--tab-accent)]/10 rounded-lg text-xs font-mono font-bold text-ink transition-all cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[var(--tab-accent)]" />
                <span>{projectInfo.projectName || "Your Project"}</span>
                {testerProjects.length > 1 && (
                  <span className="text-[9px] bg-[var(--tab-accent)] text-white rounded-full px-1.5 min-w-[16px] text-center font-bold">{testerProjects.length}</span>
                )}
              </button>
              {showTesterProjectsMenu && (
                <div
                  className="absolute left-0 top-full mt-2 w-64 border-2 border-[var(--tab-accent)] rounded-lg shadow-xl p-2 font-mono text-xs max-h-80 overflow-y-auto z-50"
                  style={{ backgroundColor: "var(--surface-2)" }}
                >
                  <button
                    type="button"
                    onClick={() => { setNewProjectNameDraft(""); setShowNewProjectModal(true); setShowTesterProjectsMenu(false); }}
                    className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded text-accent hover:bg-accent-tint font-bold"
                  >
                    <Plus className="w-3 h-3" /> New Project
                  </button>
                  <button
                    type="button"
                    onClick={() => { setImportLspText(""); setImportResult(null); setImportParseError(null); setImportProjectNameDraft(""); setShowImportLispModal(true); setShowTesterProjectsMenu(false); }}
                    title="Reconstruct a project from a previously generated .lsp file"
                    className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded text-accent hover:bg-accent-tint font-bold"
                  >
                    <Upload className="w-3 h-3" /> Import from .lsp
                  </button>
                  <div className="border-t border-border/60 my-1.5" />
                  {testerProjects.map(p => (
                    <div key={p.id} className="flex items-center justify-between gap-1 px-2 py-1.5 hover:bg-surface-2 rounded group">
                      <button
                        type="button"
                        onClick={() => { handleTesterSwitchProject(p.id); setShowTesterProjectsMenu(false); }}
                        className={`flex-1 min-w-0 text-left truncate ${p.id === activeTesterProjectId ? "text-accent font-semibold" : "text-ink-muted hover:text-ink"}`}
                        title={p.name}
                      >
                        {p.name || "Untitled Project"}
                      </button>
                      {testerProjects.length > 1 && (
                        <button
                          type="button"
                          onClick={() => requestDeleteConfirm(`tester-project:${p.id}`, () => handleTesterDeleteProject(p.id))}
                          className={`shrink-0 transition-all ${confirmDeleteKey === `tester-project:${p.id}`
                            ? "text-danger"
                            : "opacity-0 group-hover:opacity-100 text-ink-muted hover:text-danger"
                          }`}
                          title={confirmDeleteKey === `tester-project:${p.id}` ? "Click again to confirm — this cannot be undone" : "Delete this project"}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tester Settings — testers have no Tools sidebar/Settings tab at all (that's
              Developer/Admin-only), so this is their one entry point: theme + which of their own
              allowed tabs to show (isTabShown/toggleTesterHiddenTab above). */}
          {testerSlug && (
            <button
              type="button"
              onClick={() => setShowTesterSettingsModal(true)}
              title="Settings — theme, show/hide tabs"
              className="flex items-center gap-1.5 px-3 py-2 bg-surface-2 border-1.5 border-[var(--tab-accent)] hover:bg-[var(--tab-accent)]/10 rounded-lg text-xs font-mono font-bold text-ink transition-all cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 text-[var(--tab-accent)]" />
            </button>
          )}

          {/* Status indicator */}
          {saveStatus !== "idle" && (
            <div className={`flex items-center gap-2 px-3 py-2 border-1.5 rounded-lg text-xs transition-all ${
              saveStatus === "saving" ? "bg-gold-tint text-gold border-gold/20" :
              saveStatus === "saved" ? "bg-ok-tint text-ok border-ok/20" :
              "bg-danger-tint text-danger border-danger/20"
            }`}>
              <span className={`w-2 h-2 rounded-full ${
                saveStatus === "saving" ? "bg-gold animate-pulse" :
                saveStatus === "saved" ? "bg-ok" :
                "bg-danger"
              }`}></span>
              <span className="font-mono text-[11px]">
                {saveStatus === "saving" ? "Generating LISP..." :
                 saveStatus === "saved" ? "LISP updated!" :
                 "Update failed"}
              </span>
            </div>
          )}

          {/* EXPORT PDF button */}
          <button
            onClick={async () => {
              if (layouts.length === 0) return;
              const bytes = await generateMultiSheetPdf(layouts, projectInfo, layouts);
              downloadPdf(bytes, `${projectInfo.projectName || "Project"}-Sheets.pdf`);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setExportPdfMenu({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY) });
            }}
            className="flex items-center gap-2 px-4 py-2 bg-surface-2 hover:bg-[var(--tab-accent)]/10 border-1.5 border-[var(--tab-accent)] text-ink rounded-lg text-xs font-bold font-mono tracking-wider transition-all active:scale-95"
            title="Click: publish all sheets as one PDF. Right-click: select specific sheets to publish."
          >
            <FileCode2 className="w-3.5 h-3.5 text-[var(--tab-accent)]" />
            EXPORT PDF
          </button>

          {exportPdfMenu && (() => {
            const effectivePdfSheets = selectedPdfSheets || layouts.map(l => l.name);
            const toggleSheet = (name: string) => {
              const base = selectedPdfSheets || layouts.map(l => l.name);
              setSelectedPdfSheets(base.includes(name) ? base.filter(n => n !== name) : [...base, name]);
            };
            return (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setExportPdfMenu(null)} />
                <div
                  className="fixed z-50 bg-surface border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2 w-64"
                  style={{ top: exportPdfMenu.y, left: exportPdfMenu.x }}
                >
                  <div className="flex items-center justify-between border-b border-border pb-1.5">
                    <span className="text-[10px] font-mono font-bold text-accent uppercase">Publish Sheets</span>
                    <button type="button" onClick={() => setExportPdfMenu(null)} className="text-ink-muted hover:text-ink">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-mono">
                    <button type="button" onClick={() => setSelectedPdfSheets(layouts.map(l => l.name))} className="text-ok hover:underline">All</button>
                    <span className="text-border">|</span>
                    <button type="button" onClick={() => setSelectedPdfSheets([])} className="text-ink-muted hover:underline">None</button>
                  </div>
                  <div className="flex flex-col gap-1 max-h-64 overflow-y-auto">
                    {layouts.map(l => (
                      <label key={l.name} className="flex items-center gap-2 text-xs font-mono text-ink hover:bg-surface-2 px-1.5 py-1 rounded cursor-pointer">
                        <input
                          type="checkbox"
                          checked={effectivePdfSheets.includes(l.name)}
                          onChange={() => toggleSheet(l.name)}
                          className="rounded bg-surface-2 border-border text-accent focus:ring-0"
                        />
                        <span className="font-bold">{l.name}</span>
                        <span className="text-ink-muted truncate">{l.title}</span>
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={effectivePdfSheets.length === 0}
                    onClick={async () => {
                      const selected = layouts.filter(l => effectivePdfSheets.includes(l.name));
                      if (selected.length === 0) return;
                      const bytes = await generateMultiSheetPdf(selected, projectInfo, layouts);
                      downloadPdf(bytes, `${projectInfo.projectName || "Project"}-Sheets.pdf`);
                      setExportPdfMenu(null);
                    }}
                    className="mt-1 px-3 py-1.5 bg-ok hover:opacity-90 disabled:bg-surface-2 disabled:text-ink-muted text-white rounded-lg font-mono font-bold text-[11px] uppercase tracking-wider transition-all"
                  >
                    Publish {effectivePdfSheets.length} Sheet{effectivePdfSheets.length === 1 ? "" : "s"}
                  </button>
                </div>
              </>
            );
          })()}

          {/* UPDATE LISP button — accent-bright fill so it's distinguishable from the header's
              base accent color behind it, while staying in the same maroon/rust family */}
          <button
            onClick={() => saveLispToDisk(layouts)}
            className="flex items-center gap-2 px-4 py-2 bg-accent-bright hover:brightness-110 text-white rounded-lg text-xs font-bold font-mono tracking-wider shadow-lg transition-all active:scale-95"
            title="Regenerate generate_sheets.lsp with all current layouts, blocks and project info"
          >
            <Save className="w-3.5 h-3.5" />
            UPDATE LISP
          </button>
        </div>
      </header>

      {/* TOOLS sidebar — New Project / Projects / Project Status / Settings, collapsed behind
          the header's "Tools" toggle since they're used far less often than the theme toggle /
          Export PDF / Update Lisp. */}
      {showToolsSidebar && !testerSlug && (
        <>
          {/* z-45/z-50 — the header itself sits at z-40, so this backdrop needs to be strictly
              above it (not the same z-40) or stacking order between two same-z fixed elements
              falls back to DOM order, which read as the sidebar "overlapping"/glitching against
              the header instead of cleanly covering it. */}
          <div className="fixed inset-0 z-[45] bg-black/40" onClick={() => setShowToolsSidebar(false)} />
          {/* bg-surface-2, not bg-surface — --surface is intentionally translucent app-wide
              (#ffe7b463, an 8-digit hex with an alpha channel, used for the parchment-layered
              look elsewhere) which let the tab bar/content behind this drawer show through.
              -2 has no alpha channel, so it's actually opaque. */}
          <div className="fixed top-0 left-0 z-50 h-full w-72 bg-surface-2 border-r border-border shadow-2xl flex flex-col overflow-y-auto">
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-border shrink-0">
              <span className="text-xs font-mono font-bold uppercase tracking-wider text-ink-muted">Project Tools</span>
              <button type="button" onClick={() => setShowToolsSidebar(false)} className="text-ink-muted hover:text-ink">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-2 p-3">
              {/* MODE — only shown on the root "/" instance (never on an /a/<slug> admin link,
                  which has its own login screen and no reason to see "Developer" at all).
                  Developer Mode is a sandboxed dev/testing interface (no New Project/Projects
                  switching, no dedicated "TEST" project required) for whichever project is
                  currently active; Admin Mode is the full app and additionally syncs the active
                  project to the server so it appears in Settings > UAT Report alongside real
                  testers. Admin is no longer reachable by clicking a button here — only by
                  opening one of the links Manage Admins generates (see adminSlug/isAdminLinkAuthed
                  above) — so "Admin" below is a plain status indicator, not a toggle. */}
              {!adminSlug && (
                <div className="flex items-center gap-1 rounded-lg p-1 bg-surface-2 border-1.5 border-[var(--tab-accent)] mb-1">
                  <button
                    type="button"
                    onClick={enterDeveloperMode}
                    title="Sandbox dev/testing interface — no New Project/Projects switching, no dedicated TEST project required"
                    className={`flex-1 px-2.5 py-1.5 rounded-md text-[11px] font-mono font-bold transition-all cursor-pointer ${
                      appMode === "developer"
                        ? "bg-[var(--tab-accent)] text-white shadow-md"
                        : "text-[var(--tab-accent)] dark:text-white hover:bg-[var(--tab-accent)]/10"
                    }`}
                  >
                    Developer
                  </button>
                  <div
                    title="Admin Mode is only reachable via an Admin Account's own link — create or copy one below"
                    className={`flex-1 px-2.5 py-1.5 rounded-md text-[11px] font-mono font-bold text-center ${
                      appMode === "admin"
                        ? "bg-[var(--tab-accent)] text-white shadow-md"
                        : "text-[var(--tab-accent)] dark:text-white opacity-60"
                    }`}
                  >
                    Admin
                  </div>
                </div>
              )}

              {appMode === "admin" && loggedInAdmin && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 mb-1 rounded-lg bg-surface-2 border border-border text-[10px] font-mono">
                  <span className="text-ink-muted truncate">
                    Logged in as <span className="text-ink font-bold">{loggedInAdmin.name}</span>
                  </span>
                  <button
                    type="button"
                    onClick={enterDeveloperMode}
                    className="text-ink-muted hover:text-danger font-bold shrink-0"
                    title="Log out"
                  >
                    Log out
                  </button>
                </div>
              )}

              {appMode !== "developer" && (
                <>
              {/* NEW PROJECT — saves the current project and starts a blank one */}
              <button
                type="button"
                onClick={() => { setNewProjectNameDraft(""); setShowNewProjectModal(true); setShowToolsSidebar(false); }}
                title="Save the current project and start a new blank one"
                className="flex items-center gap-1.5 px-3 py-2 bg-surface-2 border-1.5 border-[var(--tab-accent)] hover:bg-[var(--tab-accent)]/10 text-ink rounded-lg text-xs font-mono font-bold transition-all shadow-xs cursor-pointer"
              >
                <FilePlus className="w-3.5 h-3.5 text-[var(--tab-accent)]" />
                <span>New Project</span>
              </button>

              {/* IMPORT FROM .LSP — reconstructs a project's fields from a previously generated
                  .lsp file, for when the original saved project data was lost/overwritten. */}
              <button
                type="button"
                onClick={() => { setImportLspText(""); setImportResult(null); setImportParseError(null); setImportProjectNameDraft(""); setShowImportLispModal(true); setShowToolsSidebar(false); }}
                title="Reconstruct a project from a previously generated .lsp file"
                className="flex items-center gap-1.5 px-3 py-2 bg-surface-2 border-1.5 border-[var(--tab-accent)] hover:bg-[var(--tab-accent)]/10 text-ink rounded-lg text-xs font-mono font-bold transition-all shadow-xs cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[var(--tab-accent)]" />
                <span>Import from .lsp</span>
              </button>

              {/* PROJECTS — switch between every saved project */}
              <div ref={projectsMenuRef}>
                <button
                  type="button"
                  onClick={() => setShowProjectsMenu(!showProjectsMenu)}
                  title="Switch to a different saved project"
                  className="w-full flex items-center gap-1.5 px-3 py-2 bg-surface-2 border-1.5 border-[var(--tab-accent)] hover:bg-[var(--tab-accent)]/10 text-ink rounded-lg text-xs font-mono font-bold transition-all shadow-xs cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[var(--tab-accent)]" />
                  <span>Projects</span>
                  {savedProjects.length > 0 && (
                    <span className="text-[9px] bg-[var(--tab-accent)] text-white rounded-full px-1.5 min-w-[16px] text-center font-bold">{savedProjects.length}</span>
                  )}
                </button>
                {showProjectsMenu && (
                  <div
                    className="mt-2 w-full border-2 border-[var(--tab-accent)] rounded-lg shadow-xl p-2 font-mono text-xs max-h-80 overflow-y-auto"
                    style={{ backgroundColor: 'var(--surface-2)' }}
                  >
                    <p className="text-[10px] text-[var(--tab-accent)] uppercase px-2 py-1 font-bold">Current</p>
                    {renamingProjectId === "current" ? (
                      <input
                        type="text"
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value.toUpperCase())}
                        onBlur={() => { handleRenameProject("current", renameDraft); setRenamingProjectId(null); }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") { handleRenameProject("current", renameDraft); setRenamingProjectId(null); }
                          if (e.key === "Escape") setRenamingProjectId(null);
                        }}
                        className="w-full px-2 py-1.5 rounded bg-surface border border-accent text-ink font-semibold focus:outline-none"
                      />
                    ) : (
                      <div className="flex items-center justify-between gap-1 px-2 py-1.5 rounded bg-accent-tint group">
                        <span className="flex-1 text-accent font-semibold truncate" title={projectInfo.projectName?.trim() || "Untitled Project"}>
                          {projectInfo.projectName?.trim() || "Untitled Project"}
                        </span>
                        <button
                          type="button"
                          onClick={() => { setRenamingProjectId("current"); setRenameDraft(projectInfo.projectName?.trim() || ""); }}
                          className="opacity-0 group-hover:opacity-100 text-accent hover:text-accent-bright transition-all shrink-0"
                          title="Rename this project"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                    <p className="text-[10px] text-[var(--tab-accent)] uppercase px-2 py-1 font-bold mt-1.5">Saved Projects</p>
                    {savedProjects.filter(p => p.id !== activeProjectId && !p.archived).length === 0 ? (
                      <p className="px-2 py-2 text-ink-muted italic leading-snug">No other saved projects yet. Click &quot;New Project&quot; to start one.</p>
                    ) : (
                      savedProjects.filter(p => p.id !== activeProjectId && !p.archived).map(p => (
                        <div key={p.id} className="flex items-center justify-between gap-1 px-2 py-1.5 hover:bg-surface-2 rounded group">
                          {renamingProjectId === p.id ? (
                            <input
                              type="text"
                              autoFocus
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value.toUpperCase())}
                              onBlur={() => { handleRenameProject(p.id, renameDraft); setRenamingProjectId(null); }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") { handleRenameProject(p.id, renameDraft); setRenamingProjectId(null); }
                                if (e.key === "Escape") setRenamingProjectId(null);
                              }}
                              className="flex-1 min-w-0 px-1.5 py-1 rounded bg-surface border border-accent text-ink focus:outline-none"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => { handleLoadProject(p); setShowToolsSidebar(false); }}
                              className="flex-1 text-left truncate text-ink-muted hover:text-ink"
                              title={p.name}
                            >
                              {p.name}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => { setRenamingProjectId(p.id); setRenameDraft(p.name); }}
                            className="opacity-0 group-hover:opacity-100 text-ink-muted hover:text-accent transition-all shrink-0"
                            title="Rename this project"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => requestDeleteConfirm(`saved-project:${p.id}`, () => handleDeleteProject(p.id))}
                            className={`shrink-0 transition-all ${confirmDeleteKey === `saved-project:${p.id}`
                              ? "text-danger"
                              : "opacity-0 group-hover:opacity-100 text-ink-muted hover:text-danger"
                            }`}
                            title={confirmDeleteKey === `saved-project:${p.id}` ? "Click again to confirm — this cannot be undone" : "Delete this saved project"}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
                </>
              )}

              {/* SETTINGS */}
              <button
                onClick={() => { setActiveWorkspaceTab("settings"); setShowToolsSidebar(false); }}
                className={`flex items-center gap-1.5 px-3 py-2 border-1.5 rounded-lg text-xs font-mono font-bold transition-all ${
                  activeWorkspaceTab === "settings"
                    ? "bg-[var(--tab-accent)] text-white border-[var(--tab-accent)] shadow-lg"
                    : "bg-surface-2 border-[var(--tab-accent)] text-ink hover:bg-[var(--tab-accent)]/10"
                }`}
                title="Open Tool Settings & Access Management"
              >
                <Settings className="w-3.5 h-3.5 text-[var(--tab-accent)]" />
                <span>Settings</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Main Content Workspace Layout */}
      <main className="flex-1 p-4 md:p-6 flex flex-col overflow-hidden min-h-0">
        {/* Full Width Primary Interface Column */}
        <section className="flex-1 bg-surface border border-border rounded-xl flex flex-col overflow-hidden shadow-xl min-h-0">

              {/* Tab Header Selector — Configurable via src/styles/theme.css. A tester only sees
                  whichever tabs their assigned UAT module lists in visibleTabs (testerVisibleTabs,
                  above) — every other tab is hidden entirely rather than just visually
                  de-emphasized, since there's no other nav path to them once the Tools sidebar
                  (which held the only route to Settings) is also hidden. */}
              <div className="tab-pill-container shrink-0">
                {/* Grouped tabs (workspaceTabGroups.json, e.g. USER INPUTS) — one top button per
                    group, landing on the group's last-used visible sub-tab. */}
                {WORKSPACE_TAB_GROUPS.map(group => {
                  const shown = group.tabs.filter(isTabShown);
                  if (shown.length === 0) return null;
                  const active = group.tabs.includes(activeWorkspaceTab);
                  return (
                    <button
                      key={group.id}
                      onClick={() => {
                        const last = lastGroupTab[group.id];
                        setActiveWorkspaceTab((last && shown.includes(last) ? last : shown[0]) as typeof WORKSPACE_TABS[number]);
                      }}
                      className={`tab-pill-btn ${active ? "tab-active-layouts" : "tab-inactive"}`}
                    >
                      {group.label.toUpperCase()}
                    </button>
                  );
                })}
                {isTabShown("blocks") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("blocks")}
                    className={`tab-pill-btn ${activeWorkspaceTab === "blocks" ? "tab-active-sheet-manager" : "tab-inactive"}`}
                  >
                    SHEET MANAGER
                  </button>
                )}
                {isTabShown("lisp") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("lisp")}
                    className={`tab-pill-btn ${activeWorkspaceTab === "lisp" ? "tab-active-lisp-code" : "tab-inactive"}`}
                  >
                    LISP CODE
                  </button>
                )}
                {/* PROJECTS — Admin Mode only, same gating as New Project/Import/Projects in the
                    Tools sidebar (testers have their own separate project switcher). */}
                {appMode !== "developer" && !testerSlug && (
                  <button
                    onClick={() => setActiveWorkspaceTab("projects")}
                    className={`tab-pill-btn ${activeWorkspaceTab === "projects" ? "tab-active-projects" : "tab-inactive"}`}
                  >
                    PROJECTS
                  </button>
                )}
              </div>

              {/* Sub-tab bar for the active group (e.g. USER INPUTS > Layouts / Map View / ...) */}
              {(() => {
                const group = WORKSPACE_TAB_GROUPS.find(g => g.tabs.includes(activeWorkspaceTab));
                if (!group) return null;
                return (
                  <div className="flex items-center gap-2 px-3 py-2 bg-surface-2/60 border-b border-border shrink-0 overflow-x-auto">
                    {group.tabs.filter(isTabShown).map(id => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setActiveWorkspaceTab(id as typeof WORKSPACE_TABS[number])}
                        className={`subtab-btn ${activeWorkspaceTab === id ? "subtab-active-electrical" : ""}`}
                      >
                        <span>{(workspaceTabsConfig.find(t => t.id === id)?.label || id).toUpperCase()}</span>
                      </button>
                    ))}
                  </div>
                );
              })()}

              {/* Conditional Panel Rendering */}
              {activeWorkspaceTab === "sequence" ? (
                <div className="flex flex-col flex-1 min-h-0">
                  {/* Sequence Header & Controls */}
                  <div className="p-4 border-b border-border/80 bg-surface-2/40 flex flex-wrap items-center justify-between gap-3 shrink-0">
                    <div className="flex items-center gap-2">
                      <FileCode2 className="w-4 h-4 text-rose-400" />
                      <span className="text-xs font-mono font-bold text-ink uppercase tracking-wider">Paper Space Layout Sequence</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={syncFromDisk}
                        className="px-3 py-1.5 text-[11px] bg-amber-500/10 text-amber-400 border border-amber-500/30 hover:bg-amber-500/20 font-mono font-semibold rounded-lg flex items-center gap-1.5 transition-all shadow-sm"
                        title="Load layout list from generate_sheets.lsp on disk"
                      >
                        <FolderSync className="w-3.5 h-3.5" />
                        <span>Sync Disk</span>
                      </button>
                      <button
                        onClick={resetToDefaultLayouts}
                        className="px-3 py-1.5 text-[11px] bg-rose-500/10 text-rose-400 border border-rose-500/30 hover:bg-rose-500/20 font-mono font-semibold rounded-lg flex items-center gap-1.5 transition-all shadow-sm"
                        title="Restore default layout sequence"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset Defaults</span>
                      </button>
                    </div>
                  </div>

                  {/* Add Layout Inline Form */}
                  <form onSubmit={handleAddLayout} className="p-3 border-b border-border/80 bg-surface-2/20 flex items-center gap-2 shrink-0">
                    <input
                      type="text"
                      placeholder="ENTER NEW LAYOUT NAME (e.g. E-04)..."
                      value={newLayoutName}
                      onChange={(e) => setNewLayoutName(e.target.value.toUpperCase())}
                      className="flex-1 bg-surface-2 text-xs text-ink placeholder-ink-muted/60 rounded-xl border border-border focus:border-rose-500 px-3.5 py-2 focus:outline-none transition-all font-mono uppercase shadow-inner"
                    />
                    <Button
                      type="submit"
                      variant="ok"
                      className="inline-flex items-center gap-1.5 shrink-0 px-4 py-2 shadow-md"
                    >
                      <Plus className="w-4 h-4" />
                      Add Layout Sheet
                    </Button>
                  </form>

                  {/* Layout Sequence Table */}
                  <div className="flex-1 overflow-auto p-4 scrollbar-thin scrollbar-thumb-border">
                    <div className="w-full min-w-[650px] bg-surface-2/30 border border-border/80 rounded-2xl p-2 shadow-lg">
                      <table className="w-full border-collapse text-left font-mono text-xs">
                        <thead>
                          <tr className="border-b border-border/80 text-[10px] uppercase font-mono font-bold text-ink-muted tracking-wider bg-surface-2/60">
                            <th className="py-3 px-3 w-20 text-center">Tab Order</th>
                            <th className="py-3 px-3 w-36">Layout Name</th>
                            <th className="py-3 px-3">Sheet Title</th>
                            <th className="py-3 px-3 w-24 text-center">Reorder</th>
                            <th className="py-3 px-3 w-20 text-center">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {/* Fixed Model Row (Always first) */}
                          <tr 
                            onClick={() => setActiveTab("Model")}
                            className="group border-b border-border/60 transition-all hover:bg-surface-2/40 cursor-pointer text-ink-muted"
                          >
                            <td className="py-3 px-3 text-center">
                              <span className="px-2 py-0.5 text-[9px] font-bold rounded bg-surface-2 text-ink-muted border border-border">TAB 00</span>
                            </td>
                            <td className="py-3 px-3 font-mono font-bold text-amber-400">Model</td>
                            <td className="py-3 px-3 italic text-ink-muted text-[11px]">Primary Model Space Workspace</td>
                            <td className="py-3 px-3 text-center text-ink-muted">-</td>
                            <td className="py-3 px-3 text-center">
                              <Badge tone="warning">Protected</Badge>
                            </td>
                          </tr>

                          {/* Configurable Paper Space Layout Rows */}
                          {layouts.map((layout, index) => {
                            const isSelected = activeTab === layout.name;
                            const inputValue = editingNames[index] !== undefined ? editingNames[index] : layout.name;
                            
                            return (
                              <tr 
                                key={layout.name}
                                onClick={() => setActiveTab(layout.name)}
                                className={`group border-b border-border/40 transition-all hover:bg-surface-2/60 cursor-pointer ${
                                  isSelected
                                    ? "bg-surface-2/40 text-ink"
                                    : "text-ink"
                                }`}
                              >
                                {/* Tab Order Badge */}
                                <td className="py-3 px-3 text-center">
                                  <span className="px-2 py-0.5 text-[9px] font-bold font-mono rounded bg-surface-2 text-ink border border-white/80">
                                    TAB {String(index + 1).padStart(2, '0')}
                                  </span>
                                </td>
                                
                                {/* Layout Name Input */}
                                <td className="py-2.5 px-3" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="text"
                                    value={inputValue}
                                    onChange={(e) => {
                                      setEditingNames(prev => ({ ...prev, [index]: e.target.value.toUpperCase() }));
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        (e.target as HTMLInputElement).blur();
                                      }
                                    }}
                                    onBlur={() => {
                                      const rawValue = editingNames[index];
                                      if (rawValue === undefined) return;
                                      
                                      const cleanName = rawValue.trim().toUpperCase();
                                      if (!cleanName) {
                                        setEditingNames(prev => {
                                          const next = { ...prev };
                                          delete next[index];
                                          return next;
                                        });
                                        return;
                                      }
                                      
                                      const exists = layouts.some((l, idx) => l.name === cleanName && idx !== index);
                                      if (exists) {
                                        alert(`Layout name '${cleanName}' already exists.`);
                                        setEditingNames(prev => {
                                          const next = { ...prev };
                                          delete next[index];
                                          return next;
                                        });
                                        return;
                                      }
                                      
                                      const oldName = layouts[index].name;
                                      const updated = [...layouts];
                                      updated[index] = {
                                        ...updated[index],
                                        name: cleanName
                                      };
                                      
                                      updateLayouts(updated);
                                      
                                      if (activeTab === oldName) {
                                        setActiveTab(cleanName);
                                      }
                                      
                                      setEditingNames(prev => {
                                        const next = { ...prev };
                                        delete next[index];
                                        return next;
                                      });
                                    }}
                                    className="w-full bg-surface-2 text-xs text-ink font-bold placeholder-ink-muted rounded-lg border border-white/80 focus:border-white px-3 py-1.5 focus:outline-none transition-all font-mono uppercase shadow-inner"
                                  />
                                </td>
                                
                                {/* Sheet Title Input */}
                                <td className="py-2.5 px-3" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="text"
                                    value={layout.title}
                                    onChange={(e) => {
                                      const updated = [...layouts];
                                      updated[index] = {
                                        ...updated[index],
                                        title: e.target.value.toUpperCase(),
                                        titleAuto: false
                                      };
                                      updateLayouts(updated, false);
                                    }}
                                    onBlur={() => saveLispToDisk(layouts)}
                                    className="w-full bg-surface-2 text-xs text-ink font-bold placeholder-ink-muted/50 rounded-lg border border-white/80 focus:border-white px-3.5 py-1.5 focus:outline-none transition-all font-mono uppercase"
                                  />
                                </td>
                                
                                {/* Reorder Up/Down arrows */}
                                <td className="py-2.5 px-3" onClick={(e) => e.stopPropagation()}>
                                  <div className="flex items-center justify-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={index === 0}
                                      onClick={() => moveLayout(index, -1)}
                                      className={`p-1.5 rounded-lg border transition-all ${
                                        index === 0 
                                          ? "text-ink-muted/30 border-transparent cursor-not-allowed" 
                                          : "text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20"
                                      }`}
                                      title="Move Up"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={index === layouts.length - 1}
                                      onClick={() => moveLayout(index, 1)}
                                      className={`p-1.5 rounded-lg border transition-all ${
                                        index === layouts.length - 1 
                                          ? "text-ink-muted/30 border-transparent cursor-not-allowed" 
                                          : "text-cyan-400 border-cyan-500/30 hover:bg-cyan-500/20"
                                      }`}
                                      title="Move Down"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                                
                                {/* Delete Layout Action */}
                                <td className="py-2.5 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveLayout(index)}
                                    className="text-rose-400 hover:text-rose-300 p-1.5 rounded-lg border border-rose-500/30 hover:bg-rose-500/20 transition-all"
                                    title={`Remove layout ${layout.name}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                          
                          {layouts.length === 0 && (
                            <tr>
                              <td colSpan={5} className="p-8 text-center text-ink-muted italic">
                                No layouts defined. Use the input form above to append structures.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ) : activeWorkspaceTab === "blocks" ? (
                <div className="flex flex-col flex-1 min-h-0 bg-surface-2">
                  {/* Horizontal Tab Bar */}
                  <div className="flex border-b border-border bg-surface-2/40 px-4 pt-2 gap-1.5 overflow-x-auto scrollbar-none shrink-0">
                    {layouts.map(layout => {
                      const isSelected = activeTab === layout.name;
                      return (
                        <button
                          key={layout.name}
                          onClick={() => setActiveTab(layout.name)}
                          title={layout.title}
                          className={`px-3 py-1.5 text-[11px] font-mono rounded-t-lg border-t border-x transition-all shrink-0 flex flex-col items-start leading-tight ${
                            isSelected
                              ? "bg-surface border-border text-accent font-semibold"
                              : "bg-transparent border-transparent hover:bg-surface-2 text-ink-muted hover:text-ink"
                          }`}
                        >
                          <span>{layout.name}</span>
                          {layout.title && (
                            <span className={`text-[9px] font-normal normal-case tracking-normal ${isSelected ? "text-accent/70" : "text-ink-muted"}`}>
                              {layout.title}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Blocks Content — split: preview + table */}
                  {(() => {
                    const selectedLayoutIndex = layouts.findIndex(l => l.name === activeTab);
                    if (selectedLayoutIndex === -1) {
                      return (
                        <div className="flex-1 flex flex-col items-center justify-center text-ink-muted py-8 text-center">
                          <Cpu className="w-8 h-8 opacity-20 mb-2 animate-pulse" />
                          <p className="italic">Model tab selected. Select a Paper Space layout tab.</p>
                        </div>
                      );
                    }

                    const layout = layouts[selectedLayoutIndex];
                    const blocks = layout.blocks || [];

                    // Dynamic G-01 zone map derived from real CAD coordinates
                    const mapKey = "G-01";
                    const mappedG01Blocks = BLOCK_COORDINATE_MAPS[mapKey] || [];
                    const ZONE_COLORS = ["#3b82f6","#10b981","#f59e0b","#ef4444","#8b5cf6","#06b6d4","#ec4899","#84cc16","#f97316"];
                    const isG01 = layout.name === "G-01" && blocks.length > 0;

                    // G-01 (Cover Sheet) gets one vertical tab per registered block instead of a
                    // lumped "Details" list — every other sheet keeps its existing category set.
                    // E-03/E-03.x used to carry live OCPD/Wiresize/Conduit/Voltage Drop/Load Schedule/
                    // Load Calculation/SLD Equipment editors here too; those now live exclusively in
                    // Electrical Inputs, so Sheet Manager stays Details + Notes (a preview, not an editor).
                    const tablesNavItems: [string, string, typeof FileCode2][] =
                      layout.name === "G-01"
                        ? blocks
                            .map((b, bIdx) => ({ b, bIdx }))
                            .filter(({ b }) => !b.name.toUpperCase().includes("TEMPLATE BLOCK"))
                            .map(({ b, bIdx }): [string, string, typeof FileCode2] => [
                              `block-${bIdx}`,
                              b.name.replace(/\s*\((Table|MText)\)/i, ""),
                              FileCode2,
                            ])
                        : layout.name === "G-02"
                        ? [["generalnotes", "General Notes", ClipboardList]]
                        : [
                            ["details", "Details", FileCode2],
                            ["notes", "Notes", ClipboardList],
                          ];
                    const effectiveTablesCategory = tablesNavItems.some(([k]) => k === activeTablesCategory)
                      ? activeTablesCategory
                      : tablesNavItems[0]?.[0];

                    const renderBlockCard = (b, bIdx) => {
                      const isMtext = b.name.toLowerCase().includes("mtext") || b.name.toLowerCase().includes("title") || b.name.toLowerCase().includes("note");
                      const blockKey = `${layout.name}::${bIdx}`;
                      return (
                        <div key={bIdx} className="bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                          <div className="flex items-center justify-between border-b border-border pb-2">
                            <div className="flex items-center gap-2">
                              <span className={`px-2 py-0.5 text-[9px] font-bold rounded uppercase ${
                                isMtext ? "bg-gold/10 text-gold border border-gold/20" : "bg-accent/10 text-accent border border-accent/20"
                              }`}>
                                {isMtext ? "MTEXT FIELD" : "TABLE BLOCK"}
                              </span>
                              <h5 className="text-xs font-bold text-ink">{displayBlockName(b.name)}</h5>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const updatedBlocks = [...blocks];
                                const isLocked = updatedBlocks[bIdx].locked === true;
                                updatedBlocks[bIdx] = { ...b, locked: !isLocked };
                                const updatedLayouts = [...layouts];
                                updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                updateLayouts(updatedLayouts);
                              }}
                              className={`p-1 rounded transition-all shrink-0 ${
                                b.locked === true ? "text-gold hover:bg-gold/10" : "text-ink-muted hover:text-ink hover:bg-surface-2/50"
                              }`}
                              title={b.locked === true ? "Locked (Click to Unlock)" : "Unlocked (Click to Lock)"}
                            >
                              {b.locked === true ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                          <div className="mt-2.5">
                            {editingBlockKey === blockKey ? (
                              <textarea
                                autoFocus
                                rows={2}
                                value={b.textContent !== undefined ? b.textContent : b.name.replace(/\s*\((Table|MText)\)/i, "")}
                                disabled={b.locked === true}
                                onChange={(e) => {
                                  const updatedBlocks = [...blocks];
                                  updatedBlocks[bIdx] = { ...b, textContent: e.target.value.toUpperCase() };
                                  const updatedLayouts = [...layouts];
                                  updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                  updateLayouts(updatedLayouts);
                                }}
                                onBlur={() => setEditingBlockKey(null)}
                                className={`w-full bg-surface-2 border border-ok focus:ring-1 focus:ring-emerald-500/50 px-4 py-2.5 rounded-xl text-ink text-sm font-mono transition-all resize-y min-h-[54px] ${
                                  b.locked === true ? "opacity-60 cursor-not-allowed" : ""
                                }`}
                              />
                            ) : (
                              <div
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  if (b.locked === true) return;
                                  setBlockContextMenu({ key: blockKey, x: clampPopupX(e.clientX), y: clampPopupY(e.clientY) });
                                }}
                                title={b.locked === true ? "Locked" : "Right-click to edit"}
                                className={`w-full bg-surface-2/60 border border-border px-4 py-2.5 rounded-xl text-ink text-sm font-mono min-h-[54px] whitespace-pre-wrap select-none ${
                                  b.locked === true ? "opacity-60 cursor-not-allowed" : "cursor-default"
                                }`}
                              >
                                {(b.textContent !== undefined ? b.textContent : b.name.replace(/\s*\((Table|MText)\)/i, "")) || (
                                  <span className="text-ink-muted italic">Empty — right-click to edit</span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    };

                    // Read-only preview for computed content — OCPD/Wire calc text and CAD tables
                    // (Conduit/Load Schedule/Voltage Drop) are edited exclusively in Electrical
                    // Inputs now; this renders what actually reaches generate_sheets.lsp for them.
                    const renderComputedPreview = (b, bIdx) => {
                      const n = b.name.toUpperCase();
                      const pillCls = "px-2 py-0.5 text-[9px] font-bold rounded uppercase bg-gold/10 text-gold border border-gold/20";

                      let headers: string[] | undefined;
                      let rows: string[][] | undefined;
                      if (b.isCustomTable && b.customTableProps) {
                        headers = b.customTableProps.headers;
                        if (n.includes("CONDUIT")) {
                          rows = layout.conduitTableData;
                        } else if (n.includes("LOAD") && n.includes("SCHEDULE")) {
                          // A sheet can stack more than one Load Schedule table — resolve THIS
                          // block back to which panel in the array it is by its indexed name.
                          const sheetPanels = getLoadSchedulePanels(layout);
                          const panelIndex = sheetPanels.findIndex((_, i) => loadScheduleBlockName(i).toUpperCase() === n);
                          if (panelIndex >= 0) {
                            rows = buildLoadScheduleRows(sheetPanels[panelIndex], getAllLoadSchedulePanels(layouts));
                          }
                        } else if (n.includes("VOLTAGE DROP") && layout.voltageDropRows) {
                          rows = buildVoltageDropTableRows(layout.voltageDropRows);
                        }
                      }

                      if (headers) {
                        return (
                          <div key={bIdx} className="bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                            <div className="flex items-center justify-between border-b border-border pb-2">
                              <div className="flex items-center gap-2">
                                <span className={pillCls}>READ-ONLY — EDIT IN ELECTRICAL INPUTS</span>
                                <h5 className="text-xs font-bold text-ink">{displayBlockName(b.name)}</h5>
                              </div>
                            </div>
                            {rows && rows.length > 0 ? (
                              <div className="overflow-x-auto">
                                <table className="w-full text-left text-[11px] font-mono">
                                  <thead>
                                    <tr className="border-b border-border text-ink-muted uppercase">
                                      {headers.map((h, i) => <th key={i} className="py-1.5 px-2 font-bold">{h}</th>)}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {rows.map((row, ri) => (
                                      <tr key={ri} className="border-b border-border/50">
                                        {row.map((cell, ci) => <td key={ci} className="py-1.5 px-2 text-ink">{cell}</td>)}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <div className="w-full bg-surface-2/60 border border-border px-4 py-2.5 rounded-xl text-xs min-h-[54px] flex items-center">
                                <span className="text-ink-muted italic">Not yet calculated — see Electrical Inputs.</span>
                              </div>
                            )}
                          </div>
                        );
                      }

                      if (n.includes("WIRE") || n.includes("OCPD") || n.includes("OVERCURRENT")) {
                        const text = n.includes("WIRE") ? layout.wireCalculationText : layout.ocpdCalculationText;
                        return (
                          <div key={bIdx} className="bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                            <div className="flex items-center justify-between border-b border-border pb-2">
                              <div className="flex items-center gap-2">
                                <span className={pillCls}>READ-ONLY — EDIT IN ELECTRICAL INPUTS</span>
                                <h5 className="text-xs font-bold text-ink">{displayBlockName(b.name)}</h5>
                              </div>
                            </div>
                            <div className="w-full bg-surface-2/60 border border-border px-4 py-2.5 rounded-xl text-ink text-xs whitespace-pre-wrap min-h-[54px]">
                              {text || (
                                <span className="text-ink-muted italic">Not yet calculated — see Electrical Inputs.</span>
                              )}
                            </div>
                          </div>
                        );
                      }

                      return null;
                    };

                    return (
                      <div className="flex flex-col flex-1 min-h-0 overflow-hidden pt-3">
                        {/* Sub-slide navigation (Inputs vs. Tables vs. Notes) */}
                        <div className="flex border-b border-border bg-surface-2/20 px-4 py-1.5 gap-2 shrink-0">
                          {isSubTabVisible("blocks", "inputs") && (
                            <button
                              onClick={() => setActiveSheetSlide("inputs")}
                              className={`px-4 py-1.5 text-xs font-mono rounded-lg border font-semibold transition-all ${
                                activeSheetSlide === "inputs"
                                  ? "bg-accent-tint text-accent border-accent/20 shadow-md  font-bold"
                                  : "bg-transparent border-transparent hover:bg-surface-2 text-ink-muted hover:text-ink"
                              }`}
                            >
                              Inputs (Blocks)
                            </button>
                          )}
                          {isSubTabVisible("blocks", "tables") && (
                            <button
                              onClick={() => setActiveSheetSlide("tables")}
                              className={`px-4 py-1.5 text-xs font-mono rounded-lg border font-semibold transition-all ${
                                activeSheetSlide === "tables"
                                  ? "bg-accent-tint text-accent border-accent/20 shadow-md  font-bold"
                                  : "bg-transparent border-transparent hover:bg-surface-2 text-ink-muted hover:text-ink"
                              }`}
                            >
                              Tables
                            </button>
                          )}
                          {isSubTabVisible("blocks", "layout") && (
                            <button
                              onClick={() => setActiveSheetSlide("layout")}
                              className={`px-4 py-1.5 text-xs font-mono rounded-lg border font-semibold transition-all ${
                                activeSheetSlide === "layout"
                                  ? "bg-accent-tint text-accent border-accent/20 shadow-md  font-bold"
                                  : "bg-transparent border-transparent hover:bg-surface-2 text-ink-muted hover:text-ink"
                              }`}
                            >
                              Preview
                            </button>
                          )}
                        </div>

                        {activeSheetSlide === "layout" ? (
                          <div className="flex-1 px-4 pb-4 pt-3 min-h-0 flex">
                            <SheetPdfPreview layout={layout} layouts={layouts} projectInfo={projectInfo} />
                          </div>
                        ) : activeSheetSlide === "inputs" ? (
                          <div className="flex-1 px-4 pb-4 flex flex-col gap-3 overflow-y-auto scrollbar-thin scrollbar-thumb-border min-h-0">

                          {/* Header row */}
                          <div className="flex items-center justify-between pt-1 shrink-0">
                            <p className="text-[9px] uppercase font-mono font-semibold text-ink-muted tracking-wider">
                              Registered Blocks
                            </p>
                          </div>

                          {/* Table */}
                          <div className="border border-border rounded-lg overflow-hidden bg-surface-2/20 shrink-0">
                            <table className="w-full text-left font-sans text-xs">
                              <thead>
                                <tr className="bg-surface-2/50 border-b border-border text-[10px] uppercase font-mono font-bold text-ink-muted tracking-wider">
                                  <th className="py-2 px-3 w-8">#</th>
                                  <th className="py-2 px-3">Block / Element Name</th>
                                  <th className="py-2 px-3 w-20 text-center">Visible</th>
                                  <th className="py-2 px-3 w-20 text-center">Locked</th>
                                  <th className="py-2 px-3 w-24 text-center">UAT</th>
                                </tr>
                              </thead>
                              <tbody>
                                {blocks.map((block, bIdx) => (
                                  <tr key={bIdx} className="border-b border-border/50 hover:bg-surface-2/10">
                                    <td className="py-1.5 px-3">
                                      <div
                                        className="w-4 h-4 rounded flex items-center justify-center text-[8px] font-bold font-mono text-white"
                                        style={{ background: ZONE_COLORS[bIdx % ZONE_COLORS.length] }}
                                      >
                                        {bIdx + 1}
                                      </div>
                                    </td>
                                    <td className="py-1.5 px-3">
                                      <input
                                        type="text"
                                        value={block.name}
                                        disabled={block.locked === true}
                                        onChange={(e) => {
                                          const updatedBlocks = [...blocks];
                                          updatedBlocks[bIdx] = { ...block, name: e.target.value.toUpperCase() };
                                          const updatedLayouts = [...layouts];
                                          updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                          updateLayouts(updatedLayouts);
                                        }}
                                        className={`w-full bg-surface-2/55 border border-border focus:border-accent px-2.5 py-1 rounded text-ink focus:outline-none font-mono text-xs ${
                                          block.locked === true ? "opacity-60 cursor-not-allowed" : ""
                                        }`}
                                      />
                                    </td>
                                    <td className="py-1.5 px-3 text-center">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const updatedBlocks = [...blocks];
                                          const isVis = updatedBlocks[bIdx].visible !== false;
                                          updatedBlocks[bIdx] = { ...block, visible: !isVis };
                                          const updatedLayouts = [...layouts];
                                          updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                          updateLayouts(updatedLayouts);
                                        }}
                                        className={`p-1 rounded transition-all ${
                                          block.visible !== false ? "text-ok hover:bg-ok/10" : "text-danger hover:bg-danger/10"
                                        }`}
                                        title={block.visible !== false ? "Visible in CAD (Click to Hide)" : "Hidden from CAD (Click to Show)"}
                                      >
                                        {block.visible !== false ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                                      </button>
                                    </td>
                                    <td className="py-1.5 px-3 text-center">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const updatedBlocks = [...blocks];
                                          const isLocked = updatedBlocks[bIdx].locked === true;
                                          updatedBlocks[bIdx] = { ...block, locked: !isLocked };
                                          const updatedLayouts = [...layouts];
                                          updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                          updateLayouts(updatedLayouts);
                                        }}
                                        className={`p-1 rounded transition-all ${
                                          block.locked === true ? "text-gold hover:bg-gold/10" : "text-ink-muted hover:text-ink hover:bg-surface-2/50"
                                        }`}
                                        title={block.locked === true ? "Element Locked (Click to Unlock)" : "Element Unlocked (Click to Lock)"}
                                      >
                                        {block.locked === true ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                                      </button>
                                    </td>
                                    <td className="py-1.5 px-3">
                                      <div className="flex items-center justify-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const updatedBlocks = [...blocks];
                                            const next = block.uatStatus === "pass" ? undefined : "pass";
                                            updatedBlocks[bIdx] = { ...block, uatStatus: next };
                                            const updatedLayouts = [...layouts];
                                            updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                            updateLayouts(updatedLayouts);
                                          }}
                                          className={`p-1 rounded transition-all ${
                                            block.uatStatus === "pass" ? "bg-ok text-white" : "text-ink-muted hover:text-ok hover:bg-ok/10"
                                          }`}
                                          title="Mark this entity Pass (UAT sign-off, verified in BricsCAD)"
                                        >
                                          <Check className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const updatedBlocks = [...blocks];
                                            const next = block.uatStatus === "fail" ? undefined : "fail";
                                            updatedBlocks[bIdx] = { ...block, uatStatus: next };
                                            const updatedLayouts = [...layouts];
                                            updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                            updateLayouts(updatedLayouts);
                                          }}
                                          className={`p-1 rounded transition-all ${
                                            block.uatStatus === "fail" ? "bg-danger text-white" : "text-ink-muted hover:text-danger hover:bg-danger/10"
                                          }`}
                                          title="Mark this entity Fail (UAT sign-off, did not render correctly in BricsCAD)"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                                {blocks.length === 0 && (
                                  <tr>
                                    <td colSpan={5} className="py-6 text-center text-ink-muted italic text-[11px]">
                                      No blocks registered on this sheet.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>

                        </div>
                      ) : (
                        <div className="flex-1 px-4 pb-4 flex flex-col gap-4 overflow-y-auto scrollbar-thin scrollbar-thumb-border min-h-0">
                          {/* Registered Blocks & Tables — vertical category tabs */}
                          <div className="flex gap-4 flex-1 min-h-0">
                            {/* Vertical category nav — differs per sheet family; skipped entirely when
                                there's only one category (nothing to switch between) */}
                            {(tablesNavItems.length > 1 || /^E-03\.\d+$/.test(layout.name)) && (
                            <div className="w-36 shrink-0 flex flex-col gap-1.5">
                              {tablesNavItems.length > 1 && tablesNavItems.map(([key, label, Icon]) => (
                                <button
                                  key={key}
                                  type="button"
                                  onClick={() => setActiveTablesCategory(key)}
                                  className={`px-3 py-2 pl-2.5 text-left text-xs font-mono font-bold rounded-lg border border-border transition-all flex items-center gap-2 ${
                                    effectiveTablesCategory === key
                                      ? "bg-accent-tint text-accent"
                                      : "bg-surface-2 text-ink-muted hover:text-ink hover:bg-surface"
                                  }`}
                                  style={{ borderLeft: effectiveTablesCategory === key ? "3px solid var(--accent)" : undefined }}
                                >
                                  <Icon className="w-3.5 h-3.5 shrink-0" />
                                  {label}
                                </button>
                              ))}

                              {/^E-03\.\d+$/.test(layout.name) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const suffixes = layouts
                                      .map(l => l.name.match(/^E-03\.(\d+)$/))
                                      .filter((m): m is RegExpMatchArray => m !== null)
                                      .map(m => parseInt(m[1], 10));
                                    const nextNum = suffixes.length > 0 ? Math.max(...suffixes) + 1 : 1;
                                    const newName = `E-03.${nextNum}`;
                                    const sourceLayout = layouts.find(l => l.name === layout.name)!;
                                    const clonedBlocks = (sourceLayout.blocks || []).map(b => ({
                                      ...b,
                                      textContent: undefined
                                    }));
                                    const newLayout: LayoutConfig = {
                                      name: newName,
                                      title: sourceLayout.title,
                                      scale: sourceLayout.scale,
                                      blocks: clonedBlocks
                                    };
                                    const sourceIdx = layouts.findIndex(l => l.name === layout.name);
                                    const updated = [...layouts];
                                    updated.splice(sourceIdx + 1, 0, newLayout);
                                    updateLayouts(updated);
                                    setActiveTab(newName);
                                  }}
                                  className="mt-2 px-3 py-2 text-left text-xs font-mono font-bold rounded-lg border border-dashed border-border text-ink-muted hover:bg-accent hover:text-white hover:border-accent transition-all flex items-center gap-2"
                                  title="Clone this sheet's Load Schedule / Voltage Drop tables into a new continuation sheet"
                                >
                                  <Plus className="w-3.5 h-3.5 shrink-0" />
                                  Add Sheet
                                </button>
                              )}
                            </div>
                            )}

                            {/* Category content */}
                            <div className="flex-1 min-w-0">
                              {effectiveTablesCategory === "details" ? (
                                <div className="flex flex-col gap-3">
                                  <div className="flex items-center justify-between">
                                    <h4 className="text-xs font-mono font-bold text-accent uppercase tracking-wider">
                                      Details ({layout.name})
                                    </h4>
                                    <Button
                                      variant="ok"
                                      onClick={() => setIsCreateTableModalOpen(true)}
                                      className="inline-flex items-center gap-1 !px-3 !py-1"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                      Create Custom CAD Table
                                    </Button>
                                  </div>

                                  {(() => {
                                    const detailBlocks = blocks
                                      .map((b, bIdx) => ({ b, bIdx }))
                                      .filter(({ b }) => {
                                        const n = b.name.toUpperCase();
                                        return !(
                                          b.isCustomTable === true ||
                                          n.includes("NOTE") ||
                                          n.includes("WIRE") ||
                                          n.includes("OCPD") ||
                                          n.includes("OVERCURRENT") ||
                                          n.includes("TEMPLATE BLOCK") ||
                                          n.includes("RIGHT TITLE BLOCK") ||
                                          n.includes("REF POINT")
                                        );
                                      });
                                    const computedBlocks = blocks
                                      .map((b, bIdx) => ({ b, bIdx }))
                                      .filter(({ b }) => {
                                        const n = b.name.toUpperCase();
                                        return b.isCustomTable === true || n.includes("WIRE") || n.includes("OCPD") || n.includes("OVERCURRENT");
                                      });
                                    if (detailBlocks.length === 0 && computedBlocks.length === 0) {
                                      return (
                                        <div className="flex flex-col items-center justify-center text-ink-muted py-12 text-center bg-surface-2/20 border border-border rounded-lg">
                                          <Cpu className="w-8 h-8 opacity-20 mb-2 animate-pulse text-accent" />
                                          <p className="italic text-xs font-mono text-ink-muted">No elements configured on sheet {layout.name}.</p>
                                        </div>
                                      );
                                    }
                                    return (
                                      <>
                                        {detailBlocks.length > 0 && (
                                          <div className="space-y-3">
                                            {detailBlocks.map(({ b, bIdx }) => renderBlockCard(b, bIdx))}
                                          </div>
                                        )}
                                        {computedBlocks.length > 0 && (
                                          <div className={`space-y-3 ${detailBlocks.length > 0 ? "mt-4 pt-4 border-t border-border/60" : ""}`}>
                                            <h5 className="text-[10px] uppercase font-mono font-bold text-ink-muted tracking-wider">
                                              Computed Tables — Read-Only Preview
                                            </h5>
                                            {computedBlocks.map(({ b, bIdx }) => renderComputedPreview(b, bIdx))}
                                          </div>
                                        )}
                                      </>
                                    );
                                  })()}
                                </div>
                              ) : effectiveTablesCategory === "notes" ? (
                                <div className="flex flex-col gap-2">
                                  <h4 className="text-xs font-mono font-bold text-accent uppercase tracking-wider">
                                    Notes ({layout.name})
                                  </h4>
                                  {(() => {
                                    const noteIdx = blocks.findIndex(bl => bl.name.toUpperCase().includes("NOTE"));
                                    const noteBlock = noteIdx !== -1 ? blocks[noteIdx] : null;
                                    if (!noteBlock) {
                                      return (
                                        <div className="flex flex-col items-center justify-center text-ink-muted py-6 text-center bg-surface-2/20 border border-border rounded-lg">
                                          <p className="italic text-[11px] font-mono text-ink-muted">No Notes block registered on sheet {layout.name}.</p>
                                        </div>
                                      );
                                    }
                                    return (
                                      <NotesEditor
                                        compact
                                        textContent={noteBlock.textContent || ""}
                                        disabled={noteBlock.locked === true || !notesEditable}
                                        library={resolvedNotesLibrary}
                                        onUpdateContent={(newContent) => {
                                          const updatedBlocks = [...blocks];
                                          updatedBlocks[noteIdx] = { ...noteBlock, textContent: newContent };
                                          const updatedLayouts = [...layouts];
                                          updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                          updateLayouts(updatedLayouts);
                                        }}
                                      />
                                    );
                                  })()}
                                </div>
                              ) : effectiveTablesCategory.startsWith("block-") ? (
                                (() => {
                                  const bIdx = parseInt(effectiveTablesCategory.replace("block-", ""), 10);
                                  const b = blocks[bIdx];
                                  if (!b) return null;

                                  const nameUpper = b.name.toUpperCase();
                                  const isTitleBlock = nameUpper.includes("TITLE BLOCK") && !nameUpper.includes("RIGHT SIDE");
                                  const isSheetCatalog = nameUpper.includes("SHEET CATALOG");
                                  const isApplicableCodes = nameUpper.includes("APPLICABLE CODES");
                                  const isLocationInfo = nameUpper.includes("LOCATION INFORMATION");
                                  const isProjectScope = nameUpper.includes("PROJECT SCOPE OF WORK");
                                  const titleInputCls = "w-full bg-surface-2/60 border border-border focus:border-accent px-3 py-2 rounded-lg text-ink focus:outline-none text-xs font-mono";
                                  const CA_CODE_YEARS = [2025, 2022, 2019, 2016] as const;
                                  const NEC_YEARS = [2023, 2020, 2017, 2014] as const;
                                  const IBC_IFC_YEARS = [2024, 2021, 2018, 2015] as const;
                                  const isCecStandard = projectInfo.codeStandard === "CEC";

                                  const updateCodeYear = (field: "cecYear" | "cbcYear" | "cfcYear" | "necYear" | "ibcYear" | "ifcYear", year: number) => {
                                    updateProjectInfoSynced({ ...projectInfo, [field]: year });
                                  };

                                  type LocationField = "siteCoordinates" | "address" | "city" | "state" | "zip" | "county" | "permittingAuthority" | "utility";
                                  const locationRows = (info: ProjectInfo): [string, string][] => [
                                    ["SITE COORDINATES", formatSiteCoordinates(info.siteCoordinates)],
                                    ["ADDRESS", info.address || ""],
                                    ["CITY", info.city || ""],
                                    ["STATE", info.state || ""],
                                    ["ZIP", info.zip || ""],
                                    ["COUNTY", info.county || ""],
                                    ["PERMITTING AUTHORITY", info.permittingAuthority || ""],
                                    ["UTILITY", info.utility || ""],
                                  ];
                                  const updateLocationField = (field: LocationField, value: string) => {
                                    updateProjectInfoSynced({ ...projectInfo, [field]: value });
                                  };

                                  const projectScopeRows = (info: ProjectInfo): [string, string, ProjectScopeFieldKey][] =>
                                    PROJECT_SCOPE_FIELDS.map(([label, field]) => [label, info[field] || "", field]);
                                  const updateProjectScopeField = (field: ProjectScopeFieldKey, value: string) => {
                                    updateProjectInfoSynced({ ...projectInfo, [field]: value });
                                  };
                                  const toggleProjectScopeRowHidden = (field: ProjectScopeFieldKey) => {
                                    const hidden = projectInfo.projectScopeHidden || [];
                                    const nextHidden = hidden.includes(field) ? hidden.filter((f) => f !== field) : [...hidden, field];
                                    updateProjectInfoSynced({ ...projectInfo, projectScopeHidden: nextHidden });
                                  };

                                  const updateTitleField = (field: "projectName" | "address" | "city" | "state" | "zip", value: string) => {
                                    updateProjectInfoSynced({ ...projectInfo, [field]: value });
                                  };

                                  const projectCec = projectInfo.codeStandard === "CEC";
                                  const editCec = notesEditCec ?? projectCec;
                                  const updateGenericText = (value: string) => {
                                    const updatedBlocks = [...blocks];
                                    updatedBlocks[bIdx] = editCec ? { ...b, textContentCec: value } : { ...b, textContent: value };
                                    const updatedLayouts = [...layouts];
                                    updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                    updateLayouts(updatedLayouts);
                                  };

                                  const updateCatalogRowTitle = (rowIdx: number, value: string) => {
                                    updateLayouts(layouts.map((l, i) => (i === rowIdx ? { ...l, title: value } : l)));
                                  };

                                  const isMapBlock = nameUpper.includes("LOCATION MAP") || nameUpper.includes("VICINITY MAP");
                                  const updateBlockImage = (dataUri: string | undefined) => {
                                    const updatedBlocks = [...blocks];
                                    updatedBlocks[bIdx] = { ...b, imageData: dataUri };
                                    const updatedLayouts = [...layouts];
                                    updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                    updateLayouts(updatedLayouts);
                                  };
                                  // Same Fade as the Map View tab — only fadeable targets (Location Map) get it.
                                  const isFadeableMap = isMapBlock && !!aerialViewConfig.targets.find(t => t.blockName === nameUpper)?.fadeable;
                                  const blockFade = isFadeableMap ? (b.imageFade ?? aerialViewConfig.defaultFade) : 0;
                                  const updateBlockFade = (fade: number) => {
                                    const updatedBlocks = [...blocks];
                                    updatedBlocks[bIdx] = { ...b, imageFade: fade };
                                    const updatedLayouts = [...layouts];
                                    updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                    updateLayouts(updatedLayouts, false); // saved once on release, not every drag tick
                                  };
                                  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      if (typeof reader.result === "string") updateBlockImage(reader.result);
                                    };
                                    reader.readAsDataURL(file);
                                    e.target.value = "";
                                  };
                                  const updateLeaderText = (value: string) => {
                                    const updatedBlocks = [...blocks];
                                    updatedBlocks[bIdx] = { ...b, leaderText: value };
                                    const updatedLayouts = [...layouts];
                                    updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                    updateLayouts(updatedLayouts);
                                  };

                                  const [l1, l2, l3] = composeTitleBlockText(projectInfo).split("\n");

                                  return (
                                    <div className="flex flex-col gap-3">
                                      <h4 className="text-xs font-mono font-bold text-accent uppercase tracking-wider">
                                        {displayBlockName(b.name)} ({layout.name})
                                      </h4>

                                      {isTitleBlock ? (
                                        <div
                                          onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY), kind: "title" }); }}
                                          title="Right-click to edit"
                                          className="w-full bg-surface-2/60 border border-border px-4 py-2.5 rounded-xl text-ink text-sm font-mono min-h-[54px] whitespace-pre-wrap select-none cursor-default"
                                        >
                                          {l1 || l3.trim().replace(/^,+|,+$/g, "") ? (
                                            <>{l1}{"\n"}{l2}{"\n"}{l3}</>
                                          ) : (
                                            <span className="text-ink-muted italic">Right-click to enter project details</span>
                                          )}
                                        </div>
                                      ) : isSheetCatalog ? (
                                        <div className="border border-border rounded-lg overflow-hidden bg-surface-2/20">
                                          <table className="w-full text-left font-sans text-xs">
                                            <thead>
                                              <tr className="bg-surface-2/50 border-b border-border text-[10px] uppercase font-mono font-bold text-ink-muted tracking-wider">
                                                <th className="py-2 px-3 w-28">Sheet #</th>
                                                <th className="py-2 px-3">Description</th>
                                              </tr>
                                            </thead>
                                            <tbody>
                                              {layouts.map((l, idx) => (
                                                <tr
                                                  key={idx}
                                                  onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY), kind: "catalog", catalogRowIdx: idx }); }}
                                                  title="Right-click to edit description"
                                                  className="border-b border-border/50 cursor-default hover:bg-surface-2/20 select-none"
                                                >
                                                  <td className="py-1.5 px-3 font-mono font-semibold text-accent">{l.name}</td>
                                                  <td className="py-1.5 px-3 text-ink font-mono uppercase">{l.title || "-"}</td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </table>
                                        </div>
                                      ) : isApplicableCodes ? (
                                        <div
                                          onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY), kind: "codes" }); }}
                                          title="Right-click to edit"
                                          className="w-full bg-surface-2/60 border border-border px-4 py-2.5 rounded-xl text-ink text-sm font-mono min-h-[54px] whitespace-pre-wrap select-none cursor-default"
                                        >
                                          {composeApplicableCodesText(projectInfo)}
                                        </div>
                                      ) : isLocationInfo ? (
                                        <div
                                          onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY), kind: "location" }); }}
                                          title="Right-click to edit"
                                          className="w-full bg-surface-2/60 border border-border rounded-xl overflow-hidden select-none cursor-default"
                                        >
                                          <table className="w-full text-left text-sm font-mono border-collapse">
                                            <tbody>
                                              {locationRows(projectInfo).map(([label, val]) => (
                                                <tr key={label}>
                                                  <td className="py-1.5 pl-4 pr-2 text-ink whitespace-nowrap">{label}</td>
                                                  <td className="py-1.5 px-1 text-ink-muted">:</td>
                                                  <td className="py-1.5 pr-4 text-ink uppercase">{val}</td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </table>
                                        </div>
                                      ) : isProjectScope ? (
                                        <div className="border border-border rounded-lg overflow-hidden bg-surface-2/20">
                                          <table className="w-full text-left font-sans text-xs">
                                            <thead>
                                              <tr className="bg-surface-2/50 border-b border-border text-[10px] uppercase font-mono font-bold text-ink-muted tracking-wider">
                                                <th className="py-2 px-3 w-48">Field</th>
                                                <th className="py-2 px-3">Value</th>
                                                <th className="py-2 px-3 w-16 text-center">Show</th>
                                              </tr>
                                            </thead>
                                            <tbody>
                                              {projectScopeRows(projectInfo).map(([label, val, field]) => {
                                                const hidden = (projectInfo.projectScopeHidden || []).includes(field);
                                                return (
                                                  <tr
                                                    key={field}
                                                    onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY), kind: "scope" }); }}
                                                    title="Right-click to edit"
                                                    className={`border-b border-border/50 cursor-default hover:bg-surface-2/20 select-none ${hidden ? "opacity-40" : ""}`}
                                                  >
                                                    <td className="py-1.5 px-3 font-mono font-semibold text-accent">{label}</td>
                                                    <td className={`py-1.5 px-3 text-ink font-mono uppercase ${hidden ? "line-through" : ""}`}>{val || "-"}</td>
                                                    <td className="py-1.5 px-3 text-center">
                                                      <button
                                                        type="button"
                                                        onClick={() => toggleProjectScopeRowHidden(field)}
                                                        className={`p-1 rounded transition-all ${hidden ? "text-danger hover:bg-danger/10" : "text-ok hover:bg-ok/10"}`}
                                                        title={hidden ? "Hidden from sheet (click to show)" : "Visible on sheet (click to hide)"}
                                                      >
                                                        {hidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                                      </button>
                                                    </td>
                                                  </tr>
                                                );
                                              })}
                                            </tbody>
                                          </table>
                                        </div>
                                      ) : isMapBlock ? (
                                        <div className="flex flex-col gap-3">
                                          <div className="bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                                            <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">Reference Image</label>
                                            {b.imageData ? (
                                              <div className="relative">
                                                <img src={b.imageData} alt={b.name} style={{ opacity: 1 - blockFade / 100 }} className="w-full max-h-64 object-contain rounded-lg border border-border bg-white" />
                                                <button
                                                  type="button"
                                                  onClick={() => updateBlockImage(undefined)}
                                                  className="absolute top-2 right-2 px-2 py-1 bg-surface-2/90 border border-border rounded text-[10px] text-danger hover:text-danger"
                                                >
                                                  Remove
                                                </button>
                                              </div>
                                            ) : (
                                              <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-border rounded-lg py-8 cursor-pointer hover:border-accent/50 text-ink-muted hover:text-ink transition-all">
                                                <ImagePlus className="w-6 h-6" />
                                                <span className="text-xs">Click to upload an image</span>
                                                <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
                                              </label>
                                            )}
                                            {isFadeableMap && b.imageData && (
                                              <label className="flex flex-col gap-1 text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">
                                                <span className="flex justify-between">Fade <span className="text-ink">{blockFade}</span></span>
                                                <input
                                                  type="range"
                                                  min={0}
                                                  max={100}
                                                  step={5}
                                                  value={blockFade}
                                                  onChange={(e) => updateBlockFade(Number(e.target.value))}
                                                  onPointerUp={() => saveLispToDisk(layouts)}
                                                  onKeyUp={() => saveLispToDisk(layouts)}
                                                  title="BricsCAD raster image Fade (0 = full color, 100 = white)"
                                                  className="accent-accent"
                                                />
                                              </label>
                                            )}
                                          </div>
                                          <div className="bg-surface-2/60 border border-border rounded-xl p-4 space-y-2 font-mono">
                                            <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">Leader Label (MLeader + MText)</label>
                                            <div
                                              onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY), kind: "leader" }); }}
                                              title="Right-click to edit"
                                              className="w-full bg-surface-2/60 border border-border px-3 py-2 rounded-lg text-ink text-sm font-mono cursor-default select-none"
                                            >
                                              {b.leaderText !== undefined ? b.leaderText : DEFAULT_LEADER_TEXT}
                                            </div>
                                            </div>

                                          {g01Popup && g01Popup.kind === "leader" && isMapBlock && (
                                            <>
                                              <div className="fixed inset-0 z-40" onClick={() => setG01Popup(null)} />
                                              <div
                                                className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-80 font-mono"
                                                style={{ top: g01Popup.y, left: g01Popup.x }}
                                              >
                                                <div className="flex items-center justify-between border-b border-border pb-1.5">
                                                  <span className="text-[10px] font-mono font-bold text-ok uppercase">Leader Label</span>
                                                  <button type="button" onClick={() => setG01Popup(null)} className="text-ink-muted hover:text-ink">
                                                    <X className="w-3.5 h-3.5" />
                                                  </button>
                                                </div>
                                                <input
                                                  type="text"
                                                  autoFocus
                                                  value={b.leaderText !== undefined ? b.leaderText : DEFAULT_LEADER_TEXT}
                                                  onChange={(e) => updateLeaderText(e.target.value.toUpperCase())}
                                                  className={titleInputCls}
                                                />
                                              </div>
                                            </>
                                          )}
                                        </div>
                                      ) : (
                                        <>
                                        <div className="mb-1.5">
                                          <NecCecTags cec={editCec} onChange={setNotesEditCec} projectCec={projectCec} hasNec={!!(b.textContent || "").trim()} hasCec={!!(b.textContentCec || "").trim()} />
                                        </div>
                                        <div
                                          onContextMenu={(e) => { e.preventDefault(); if (b.locked === true) return; setG01Popup({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY), kind: "generic" }); }}
                                          title={b.locked === true ? "Locked" : "Right-click to edit"}
                                          className={`w-full bg-surface-2/60 border border-border px-4 py-2.5 rounded-xl text-ink text-sm font-mono min-h-[54px] whitespace-pre-wrap select-none ${
                                            b.locked === true ? "opacity-60 cursor-not-allowed" : "cursor-default"
                                          }`}
                                        >
                                          {editCec
                                            ? (b.textContentCec || <span className="text-ink-muted italic">Empty CEC version — the NEC text prints. Right-click to edit</span>)
                                            : ((b.textContent !== undefined ? b.textContent : b.name.replace(/\s*\((Table|MText)\)/i, "")) || (
                                              <span className="text-ink-muted italic">Empty — right-click to edit</span>
                                            ))}
                                        </div>
                                        </>
                                      )}

                                      {g01Popup && g01Popup.kind === "title" && isTitleBlock && (
                                        <>
                                          <div className="fixed inset-0 z-40" onClick={() => setG01Popup(null)} />
                                          <div
                                            className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-72 font-mono"
                                            style={{ top: g01Popup.y, left: g01Popup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-border pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-ok uppercase">Title Block Info</span>
                                              <button type="button" onClick={() => setG01Popup(null)} className="text-ink-muted hover:text-ink">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <div>
                                              <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Project Name</label>
                                              <input
                                                type="text"
                                                autoFocus
                                                value={projectInfo.projectName || ""}
                                                onChange={(e) => updateTitleField("projectName", e.target.value.toUpperCase())}
                                                className={titleInputCls}
                                              />
                                            </div>
                                            <div>
                                              <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Address</label>
                                              <input
                                                type="text"
                                                value={projectInfo.address || ""}
                                                onChange={(e) => updateTitleField("address", e.target.value.toUpperCase())}
                                                className={titleInputCls}
                                              />
                                            </div>
                                            <div className="grid grid-cols-3 gap-2">
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">City</label>
                                                <input
                                                  type="text"
                                                  value={projectInfo.city || ""}
                                                  onChange={(e) => updateTitleField("city", e.target.value.toUpperCase())}
                                                  className={titleInputCls}
                                                />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">State</label>
                                                <input
                                                  type="text"
                                                  value={projectInfo.state || ""}
                                                  onChange={(e) => updateTitleField("state", e.target.value.toUpperCase())}
                                                  className={titleInputCls}
                                                />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Zip</label>
                                                <input
                                                  type="text"
                                                  value={projectInfo.zip || ""}
                                                  onChange={(e) => updateTitleField("zip", e.target.value)}
                                                  className={titleInputCls}
                                                />
                                              </div>
                                            </div>
                                          </div>
                                        </>
                                      )}

                                      {g01Popup && g01Popup.kind === "catalog" && isSheetCatalog && g01Popup.catalogRowIdx !== undefined && (() => {
                                        const rowIdx = g01Popup.catalogRowIdx as number;
                                        const row = layouts[rowIdx];
                                        if (!row) return null;
                                        return (
                                          <>
                                            <div className="fixed inset-0 z-40" onClick={() => setG01Popup(null)} />
                                            <div
                                              className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-72 font-mono"
                                              style={{ top: g01Popup.y, left: g01Popup.x }}
                                            >
                                              <div className="flex items-center justify-between border-b border-border pb-1.5">
                                                <span className="text-[10px] font-mono font-bold text-ok uppercase">{row.name}</span>
                                                <button type="button" onClick={() => setG01Popup(null)} className="text-ink-muted hover:text-ink">
                                                  <X className="w-3.5 h-3.5" />
                                                </button>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Description</label>
                                                <input
                                                  type="text"
                                                  autoFocus
                                                  value={row.title || ""}
                                                  onChange={(e) => updateCatalogRowTitle(rowIdx, e.target.value.toUpperCase())}
                                                  className={titleInputCls}
                                                />
                                              </div>
                                            </div>
                                          </>
                                        );
                                      })()}

                                      {g01Popup && g01Popup.kind === "codes" && isApplicableCodes && (
                                        <>
                                          <div className="fixed inset-0 z-40" onClick={() => setG01Popup(null)} />
                                          <div
                                            className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-64 font-mono"
                                            style={{ top: g01Popup.y, left: g01Popup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-border pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-ok uppercase">Applicable Codes</span>
                                              <button type="button" onClick={() => setG01Popup(null)} className="text-ink-muted hover:text-ink">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            {isCecStandard ? (
                                              <>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">CA Electrical Code Year</label>
                                                  <select autoFocus value={projectInfo.cecYear || 2025} onChange={(e) => updateCodeYear("cecYear", Number(e.target.value))} className={titleInputCls}>
                                                    {CA_CODE_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">CA Building Code Year</label>
                                                  <select value={projectInfo.cbcYear || 2025} onChange={(e) => updateCodeYear("cbcYear", Number(e.target.value))} className={titleInputCls}>
                                                    {CA_CODE_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">CA Fire Code Year</label>
                                                  <select value={projectInfo.cfcYear || 2025} onChange={(e) => updateCodeYear("cfcYear", Number(e.target.value))} className={titleInputCls}>
                                                    {CA_CODE_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                              </>
                                            ) : (
                                              <>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">NEC Edition</label>
                                                  <select autoFocus value={projectInfo.necYear || 2023} onChange={(e) => updateCodeYear("necYear", Number(e.target.value))} className={titleInputCls}>
                                                    {NEC_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">IBC Edition</label>
                                                  <select value={projectInfo.ibcYear || 2021} onChange={(e) => updateCodeYear("ibcYear", Number(e.target.value))} className={titleInputCls}>
                                                    {IBC_IFC_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">IFC Edition</label>
                                                  <select value={projectInfo.ifcYear || 2021} onChange={(e) => updateCodeYear("ifcYear", Number(e.target.value))} className={titleInputCls}>
                                                    {IBC_IFC_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                              </>
                                            )}
                                          </div>
                                        </>
                                      )}

                                      {g01Popup && g01Popup.kind === "location" && isLocationInfo && (
                                        <>
                                          <div className="fixed inset-0 z-40" onClick={() => setG01Popup(null)} />
                                          <div
                                            className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-96 font-mono"
                                            style={{ top: g01Popup.y, left: g01Popup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-border pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-ok uppercase">Location Information</span>
                                              <button type="button" onClick={() => setG01Popup(null)} className="text-ink-muted hover:text-ink">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <div className="grid grid-cols-2 gap-2">
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Site Coordinates</label>
                                                <input type="text" autoFocus value={projectInfo.siteCoordinates || ""} onChange={(e) => updateLocationField("siteCoordinates", formatSiteCoordinates(e.target.value.toUpperCase()))} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Address</label>
                                                <input type="text" value={projectInfo.address || ""} onChange={(e) => updateLocationField("address", e.target.value.toUpperCase())} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">City</label>
                                                <input type="text" value={projectInfo.city || ""} onChange={(e) => updateLocationField("city", e.target.value.toUpperCase())} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">State</label>
                                                <input type="text" value={projectInfo.state || ""} onChange={(e) => updateLocationField("state", e.target.value.toUpperCase())} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Zip</label>
                                                <input type="text" value={projectInfo.zip || ""} onChange={(e) => updateLocationField("zip", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">County</label>
                                                <input type="text" list="lib-county" value={projectInfo.county || ""} onChange={(e) => updateLocationField("county", e.target.value.toUpperCase())} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Permitting Authority</label>
                                                <input type="text" list="lib-permittingAuthority" value={projectInfo.permittingAuthority || ""} onChange={(e) => updateLocationField("permittingAuthority", e.target.value.toUpperCase())} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Utility</label>
                                                <input type="text" list="lib-utility" value={projectInfo.utility || ""} onChange={(e) => updateLocationField("utility", e.target.value.toUpperCase())} className={titleInputCls} />
                                              </div>
                                            </div>
                                          </div>
                                        </>
                                      )}

                                      {g01Popup && g01Popup.kind === "scope" && isProjectScope && (
                                        <>
                                          <div className="fixed inset-0 z-40" onClick={() => setG01Popup(null)} />
                                          <div
                                            className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-96 font-mono"
                                            style={{ top: g01Popup.y, left: g01Popup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-border pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-ok uppercase">Project Scope of Work</span>
                                              <button type="button" onClick={() => setG01Popup(null)} className="text-ink-muted hover:text-ink">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <div className="grid grid-cols-2 gap-2">
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">No. of EVCS</label>
                                                <input type="number" min={0} autoFocus value={projectInfo.numEvcs || ""} onChange={(e) => updateProjectScopeField("numEvcs", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">EVCS Mfg. &amp; Model</label>
                                                <input type="text" value={projectInfo.evcsMfgModel || ""} onChange={(e) => updateProjectScopeField("evcsMfgModel", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">EVCS Mounting</label>
                                                <select value={projectInfo.evcsMounting || ""} onChange={(e) => updateProjectScopeField("evcsMounting", e.target.value)} className={titleInputCls + " font-bold"}>
                                                  <option value="">Select…</option>
                                                  <option value="PEDESTAL MOUNTED">PEDESTAL MOUNTED</option>
                                                  <option value="WALL MOUNTED">WALL MOUNTED</option>
                                                  <option value="FLOOR MOUNTED">FLOOR MOUNTED</option>
                                                </select>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Electrical Service</label>
                                                <select value={projectInfo.electricalService || ""} onChange={(e) => updateProjectScopeField("electricalService", e.target.value)} className={titleInputCls + " font-bold"}>
                                                  <option value="">Select…</option>
                                                  {projectScopeConfig.electricalServiceOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                                                </select>
                                              </div>
                                              {(projectInfo.evcsMounting || "").toUpperCase() === "PEDESTAL MOUNTED" && (
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Pedestal Qty.</label>
                                                  <input type="number" min={0} value={projectInfo.pedestalQty || ""} onChange={(e) => updateProjectScopeField("pedestalQty", e.target.value)} className={titleInputCls} />
                                                </div>
                                              )}
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Bollard Qty</label>
                                                <input type="number" min={0} value={projectInfo.bollardQty || ""} onChange={(e) => updateProjectScopeField("bollardQty", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Wheelstop Qty</label>
                                                <input type="number" min={0} value={projectInfo.wheelstopQty || ""} onChange={(e) => updateProjectScopeField("wheelstopQty", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Signage Qty</label>
                                                <input type="number" min={0} value={projectInfo.signageQty || ""} onChange={(e) => updateProjectScopeField("signageQty", e.target.value)} className={titleInputCls} />
                                              </div>
                                              {(projectInfo.adaRequired || "No") === "Yes" && (
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">No. of Accessible EVCS</label>
                                                  <input type="text" value={projectInfo.numAccessibleEvcs || ""} onChange={(e) => updateProjectScopeField("numAccessibleEvcs", e.target.value)} className={titleInputCls} />
                                                </div>
                                              )}
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">
                                                  ASCE {(projectInfo.asceAuto !== false) && <span className="text-ok normal-case">(auto)</span>}
                                                </label>
                                                <select
                                                  value={projectInfo.asce || ""}
                                                  onChange={(e) => updateProjectInfoSynced({ ...projectInfo, asce: e.target.value, asceAuto: false })}
                                                  className={titleInputCls + " font-bold"}
                                                >
                                                  <option value="">Select…</option>
                                                  <option value="ASCE/SEI 7-22">ASCE/SEI 7-22</option>
                                                  <option value="ASCE/SEI 7-16">ASCE/SEI 7-16</option>
                                                  <option value="ASCE/SEI 7-10">ASCE/SEI 7-10</option>
                                                </select>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Wind Speed</label>
                                                <div className="relative">
                                                  <input
                                                    type="number"
                                                    min={0}
                                                    value={(projectInfo.windSpeed || "").match(/^[\d.]+/)?.[0] || ""}
                                                    onChange={(e) => updateProjectScopeField("windSpeed", e.target.value ? `${e.target.value}MPH` : "")}
                                                    className={titleInputCls + " pr-12"}
                                                  />
                                                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-ink-muted font-mono pointer-events-none">MPH</span>
                                                </div>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Snow Load</label>
                                                <div className="relative">
                                                  <input
                                                    type="number"
                                                    min={0}
                                                    value={(projectInfo.snowLoad || "").match(/^[\d.]+/)?.[0] || ""}
                                                    onChange={(e) => updateProjectScopeField("snowLoad", e.target.value ? `${e.target.value}PSF` : "")}
                                                    className={titleInputCls + " pr-12"}
                                                  />
                                                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-ink-muted font-mono pointer-events-none">PSF</span>
                                                </div>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Wind Exposure Cat.</label>
                                                <select value={projectInfo.windExposureCat || ""} onChange={(e) => updateProjectScopeField("windExposureCat", e.target.value)} className={titleInputCls + " font-bold"}>
                                                  <option value="">Select…</option>
                                                  <option value="B">B</option>
                                                  <option value="C">C</option>
                                                  <option value="D">D</option>
                                                </select>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Risk Category</label>
                                                <select value={projectInfo.riskCategory || ""} onChange={(e) => updateProjectScopeField("riskCategory", e.target.value)} className={titleInputCls + " font-bold"}>
                                                  <option value="">Select…</option>
                                                  <option value="I">I</option>
                                                  <option value="II">II</option>
                                                  <option value="III">III</option>
                                                  <option value="IV">IV</option>
                                                </select>
                                              </div>
                                            </div>
                                          </div>
                                        </>
                                      )}

                                      {g01Popup && g01Popup.kind === "generic" && !isTitleBlock && !isSheetCatalog && !isApplicableCodes && !isLocationInfo && !isProjectScope && !isMapBlock && (
                                        <>
                                          <div className="fixed inset-0 z-40" onClick={() => setG01Popup(null)} />
                                          <div
                                            className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-80 font-mono"
                                            style={{ top: g01Popup.y, left: g01Popup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-border pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-ok uppercase">{displayBlockName(b.name)}</span>
                                              <button type="button" onClick={() => setG01Popup(null)} className="text-ink-muted hover:text-ink">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <NecCecTags cec={editCec} onChange={setNotesEditCec} projectCec={projectCec} hasNec={!!(b.textContent || "").trim()} hasCec={!!(b.textContentCec || "").trim()} />
                                            <textarea
                                              autoFocus
                                              rows={4}
                                              disabled={b.locked === true}
                                              value={editCec ? (b.textContentCec || "") : (b.textContent !== undefined ? b.textContent : b.name.replace(/\s*\((Table|MText)\)/i, ""))}
                                              onChange={(e) => updateGenericText(e.target.value)}
                                              className="w-full bg-surface-2 border border-border focus:border-accent focus:outline-none px-2.5 py-2 rounded text-ink text-xs font-mono resize-y"
                                            />
                                          </div>
                                        </>
                                      )}
                                    </div>
                                  );
                                })()
                              ) : effectiveTablesCategory === "generalnotes" ? (
                                (() => {
                                  const columns = layout.generalNotesColumns || DEFAULT_G02_COLUMNS;
                                  const updateColumns = (nextColumns: GeneralNotesColumn[]) => {
                                    const updatedLayouts = [...layouts];
                                    updatedLayouts[selectedLayoutIndex] = { ...layout, generalNotesColumns: nextColumns };
                                    updateLayouts(updatedLayouts);
                                  };
                                  const updateSection = (colIdx: number, secIdx: number, patch: Partial<GeneralNotesSection>) => {
                                    updateColumns(columns.map((c, ci) => ci !== colIdx ? c : { ...c, sections: c.sections.map((s, si) => si !== secIdx ? s : { ...s, ...patch }) }));
                                  };
                                  const addSection = (colIdx: number) => {
                                    const newSection: GeneralNotesSection = { id: `sec-${Date.now()}`, title: "NEW SECTION", textContentCec: "", textContentNec: "" };
                                    updateColumns(columns.map((c, ci) => ci !== colIdx ? c : { ...c, sections: [...c.sections, newSection] }));
                                  };
                                  const deleteSection = (colIdx: number, secIdx: number) => {
                                    updateColumns(columns.map((c, ci) => ci !== colIdx ? c : { ...c, sections: c.sections.filter((_, si) => si !== secIdx) }));
                                  };

                                  const isCec = projectInfo.codeStandard === "CEC";
                                  const colIdx = Math.min(activeG02Column, columns.length - 1);
                                  const col = columns[colIdx];
                                  const popupSection = g02SectionPopup ? columns[g02SectionPopup.colIdx]?.sections[g02SectionPopup.secIdx] : undefined;

                                  return (
                                    <div className="flex gap-4">
                                      <div className="w-36 shrink-0 flex flex-col gap-1.5">
                                        {columns.map((c, ci) => (
                                          <button
                                            key={c.id}
                                            type="button"
                                            onClick={() => setActiveG02Column(ci)}
                                            className={`px-3 py-2 text-left text-xs font-mono font-bold rounded-lg border transition-all ${
                                              colIdx === ci
                                                ? "bg-accent-tint text-accent border-accent/25 shadow-md "
                                                : "bg-surface-2/40 border-border text-ink-muted hover:text-ink hover:bg-surface-2"
                                            }`}
                                          >
                                            COLUMN {ci + 1}
                                          </button>
                                        ))}
                                      </div>
                                      {col && (
                                        <div className="flex-1 min-w-0 flex flex-col gap-3">
                                          {col.sections.map((sec, secIdx) => {
                                            if (sec.condition === "ada" && projectInfo.adaRequired !== "Yes") return null;
                                            return (
                                              <div key={sec.id} className="bg-surface-2/60 border border-border rounded-xl p-3 space-y-2 font-mono">
                                                <div className="flex items-center justify-between border-b border-border pb-1.5 gap-2">
                                                  <input
                                                    type="text"
                                                    value={sec.title}
                                                    onChange={(e) => updateSection(colIdx, secIdx, { title: e.target.value.toUpperCase() })}
                                                    className="bg-transparent text-xs font-bold text-accent uppercase tracking-wider focus:outline-none focus:underline w-full"
                                                  />
                                                  <button type="button" onClick={() => deleteSection(colIdx, secIdx)} className="text-ink-muted hover:text-danger shrink-0">
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                  </button>
                                                </div>
                                                <div
                                                  onContextMenu={(e) => { e.preventDefault(); setG02SectionPopup({ x: clampPopupX(e.clientX), y: clampPopupY(e.clientY), colIdx, secIdx }); }}
                                                  title="Right-click to edit"
                                                  className="w-full bg-surface-2/60 border border-border px-3 py-2 rounded-lg text-ink text-xs font-mono min-h-[54px] whitespace-pre-wrap select-none cursor-default"
                                                >
                                                  {(isCec ? sec.textContentCec : sec.textContentNec) || <span className="text-ink-muted italic">Empty ({isCec ? "CEC" : "NEC"}) — right-click to edit</span>}
                                                </div>
                                              </div>
                                            );
                                          })}
                                          <button
                                            type="button"
                                            onClick={() => addSection(colIdx)}
                                            className="flex items-center justify-center gap-1 py-1.5 border border-dashed border-border text-ink-muted hover:bg-accent hover:text-white hover:border-accent rounded-lg text-[10px] font-mono font-bold transition-all"
                                          >
                                            <Plus className="w-3 h-3" /> Add Section
                                          </button>
                                        </div>
                                      )}

                                      {g02SectionPopup && popupSection && (
                                        <>
                                          <div className="fixed inset-0 z-40" onClick={() => setG02SectionPopup(null)} />
                                          <div
                                            className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-96 font-mono"
                                            style={{ top: g02SectionPopup.y, left: g02SectionPopup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-border pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-ok uppercase">{popupSection.title}</span>
                                              <button type="button" onClick={() => setG02SectionPopup(null)} className="text-ink-muted hover:text-ink">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <div>
                                              <label className="flex items-center gap-1.5 text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">
                                                NEC Version
                                                {!isCec && <span className="text-[8px] text-ok bg-ok/10 border border-ok/20 px-1 rounded">ACTIVE</span>}
                                              </label>
                                              <textarea
                                                autoFocus={!isCec}
                                                rows={4}
                                                value={popupSection.textContentNec || ""}
                                                onChange={(e) => updateSection(g02SectionPopup.colIdx, g02SectionPopup.secIdx, { textContentNec: e.target.value })}
                                                className={`w-full bg-surface-2 border focus:outline-none px-2.5 py-2 rounded text-ink text-xs font-mono resize-y ${!isCec ? "border-ok/60" : "border-border focus:border-accent"}`}
                                              />
                                            </div>
                                            <div>
                                              <label className="flex items-center gap-1.5 text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">
                                                CEC Version
                                                {isCec && <span className="text-[8px] text-ok bg-ok/10 border border-ok/20 px-1 rounded">ACTIVE</span>}
                                              </label>
                                              <textarea
                                                autoFocus={isCec}
                                                rows={4}
                                                value={popupSection.textContentCec || ""}
                                                onChange={(e) => updateSection(g02SectionPopup.colIdx, g02SectionPopup.secIdx, { textContentCec: e.target.value })}
                                                className={`w-full bg-surface-2 border focus:outline-none px-2.5 py-2 rounded text-ink text-xs font-mono resize-y ${isCec ? "border-ok/60" : "border-border focus:border-accent"}`}
                                              />
                                            </div>
                                          </div>
                                        </>
                                      )}
                                    </div>
                                  );
                                })()
                              ) : null}
                            </div>
                          </div>
                        </div>
                      )}
                      </div>
                    );
                  })()}
                </div>

              ) : activeWorkspaceTab === "general" ? (
                <div className="flex flex-col flex-1 min-h-0 overflow-y-auto">
                  {/* INPUT TAB SUB-NAVIGATION BAR */}
                  <div className="flex items-center gap-2 p-2 bg-surface-2/90 border-b border-border shrink-0">
                    {isSubTabVisible("general", "general") && (
                      <button
                        type="button"
                        onClick={() => setActiveInputSubTab("general")}
                        className={`subtab-btn ${activeInputSubTab === "general" ? "subtab-active-electrical" : ""}`}
                      >
                        <span>GENERAL INPUTS</span>
                      </button>
                    )}
                    {isSubTabVisible("general", "library") && (
                      <button
                        type="button"
                        onClick={() => setActiveInputSubTab("library")}
                        className={`subtab-btn ${activeInputSubTab === "library" ? "subtab-active-electrical" : ""}`}
                      >
                        <span>LIBRARY</span>
                      </button>
                    )}
                    {isSubTabVisible("general", "specs") && (
                      <button
                        type="button"
                        onClick={() => setActiveInputSubTab("specs")}
                        className={`subtab-btn ${activeInputSubTab === "specs" ? "subtab-active-electrical" : ""}`}
                      >
                        <span>SPEC SHEETS</span>
                      </button>
                    )}
                    {isSubTabVisible("general", "nectables") && (
                      <button
                        type="button"
                        onClick={() => setActiveInputSubTab("nectables")}
                        className={`subtab-btn ${activeInputSubTab === "nectables" ? "subtab-active-electrical" : ""}`}
                      >
                        <span>NEC CODE TABLES</span>
                      </button>
                    )}
                  </div>

                  {activeInputSubTab === "general" ? (
                    <div className="flex flex-1 min-h-0 overflow-hidden">
                      {/* GENERAL INPUTS vs NOTES SWITCHER — vertical nav */}
                      <div className="w-44 shrink-0 flex flex-col gap-1.5 p-3 border-r border-border/80 overflow-y-auto">
                        {([
                          ["template", "TEMPLATE DETAILS"],
                          ["inputs", "GENERAL INPUTS"],
                          ["notes", "NOTES"],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setActiveGeneralSection(key)}
                            className={`subtab-btn ${
                              activeGeneralSection === key
                                ? "subtab-active-electrical"
                                : ""
                            }`}
                          >
                            <span>{label}</span>
                          </button>
                        ))}
                      </div>

                      <div className="flex-1 min-h-0 overflow-y-auto">
                      {activeGeneralSection === "notes" ? (
                        /* NOTES — per sheet: pick predefined (Notes Library) or manual notes, with preview */
                        <SheetNotesTab
                          layouts={layouts}
                          updateLayouts={updateLayouts}
                          projectInfo={projectInfo}
                          library={resolvedNotesLibrary}
                          disabled={!notesEditable}
                        />
                      ) : activeGeneralSection === "template" ? (
                        /* TEMPLATE DETAILS — moved here from Template Manager so code standard/edition can be set without leaving Input Tab */
                        <div className="flex-1 p-5 overflow-y-auto flex flex-wrap gap-5 items-start">
                          <Card className="w-full max-w-xs space-y-3 font-mono">
                            <SectionTitle>Client Logo</SectionTitle>
                            {projectInfo.clientLogoImage ? (
                              <div className="relative">
                                <img src={projectInfo.clientLogoImage} alt="Client Logo" className="w-full max-h-40 object-contain rounded-lg border border-border bg-white p-2" />
                                <button
                                  type="button"
                                  onClick={() => updateProjectInfo({ ...projectInfo, clientLogoImage: undefined })}
                                  className="absolute top-1.5 right-1.5 px-2 py-1 bg-surface-2/90 border border-border rounded text-[10px] text-danger hover:text-danger"
                                >
                                  Remove
                                </button>
                              </div>
                            ) : (
                              <label className="flex flex-col items-center justify-center gap-1.5 border border-dashed border-border rounded-lg py-7 cursor-pointer hover:border-accent/50 text-ink-muted hover:text-ink transition-all">
                                <ImagePlus className="w-5 h-5" />
                                <span className="text-[10px]">Click to upload the client logo</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      if (typeof reader.result !== "string") return;
                                      const dataUri = reader.result;
                                      // Captured so the AutoLISP output (BricsCAD's -IMAGEATTACH only takes a
                                      // width, not a bounding box) can fit the logo inside its fixed-size box
                                      // the same way this preview and the PDF export already do — see
                                      // clientLogoAspectRatio in lispGenerator.ts.
                                      const img = new Image();
                                      img.onload = () => {
                                        const aspect = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : undefined;
                                        updateProjectInfo({ ...projectInfo, clientLogoImage: dataUri, clientLogoAspectRatio: aspect });
                                      };
                                      img.onerror = () => updateProjectInfo({ ...projectInfo, clientLogoImage: dataUri, clientLogoAspectRatio: undefined });
                                      img.src = dataUri;
                                    };
                                    reader.readAsDataURL(file);
                                    e.target.value = "";
                                  }}
                                />
                              </label>
                            )}
                            {renderLogoLibraryControls(
                              projectInfo.clientLogoImage,
                              projectInfo.clientLogoAspectRatio,
                              projectInfo.clientLogoLibrary,
                              newClientLogoName,
                              setNewClientLogoName,
                              (entry) => updateProjectInfo({ ...projectInfo, clientLogoImage: entry.image, clientLogoAspectRatio: entry.aspectRatio }),
                              (entry) => updateProjectInfo({ ...projectInfo, clientLogoLibrary: [...(projectInfo.clientLogoLibrary || []), entry] }),
                              (id) => updateProjectInfo({ ...projectInfo, clientLogoLibrary: (projectInfo.clientLogoLibrary || []).filter(e => e.id !== id) }),
                              "client-logo-lib"
                            )}
                          </Card>
                          <Card className="max-w-xl space-y-4 font-mono">
                            <SectionTitle>Electrical Code Standard</SectionTitle>
                            <div>
                              <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5 tracking-wider">
                                Code Reference
                              </label>
                              <select
                                value={projectInfo.codeStandard || "NEC"}
                                onChange={(e) => updateProjectInfoSynced({ ...projectInfo, codeStandard: e.target.value })}
                                className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded-lg text-ink focus:outline-none text-xs font-mono"
                              >
                                <option value="NEC">NEC — National Electrical Code</option>
                                <option value="CEC">CEC — California Electrical Code</option>
                              </select>
                            </div>
                            {(projectInfo.codeStandard || "NEC") === "NEC" && (
                              <div>
                                <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5 tracking-wider">
                                  NEC Edition
                                </label>
                                <select
                                  value={projectInfo.necYear || 2023}
                                  onChange={(e) => updateProjectInfo({ ...projectInfo, necYear: Number(e.target.value) as 2014 | 2017 | 2020 | 2023 })}
                                  className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded-lg text-ink focus:outline-none text-xs font-mono"
                                >
                                  <option value={2023}>2023 Edition</option>
                                  <option value={2020}>2020 Edition</option>
                                  <option value={2017}>2017 Edition</option>
                                  <option value={2014}>2014 Edition</option>
                                </select>
                              </div>
                            )}
                            <div>
                              <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5 tracking-wider">
                                ADA (Yes/No)
                              </label>
                              <select
                                value={projectInfo.adaRequired || "No"}
                                onChange={(e) => updateProjectInfo({ ...projectInfo, adaRequired: e.target.value as "Yes" | "No" })}
                                className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded-lg text-ink focus:outline-none text-xs font-mono"
                              >
                                <option value="No">No</option>
                                <option value="Yes">Yes</option>
                              </select>
                            </div>
                          </Card>
                        </div>
                      ) : (
                        /* GENERAL INPUTS — responsive grid so wide screens aren't wasted on a single narrow column */
                        <div className="flex-1 p-5 font-mono overflow-y-auto">
                          <div className="max-w-7xl grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-8 gap-y-0.5 items-start">
                            {(() => {
                              // Each row's ✕ clears its field through the field's own onChange (same as
                              // the user deleting the text), so every side effect — G-01 block text,
                              // auto flags, Site Coordinates re-lookup — runs exactly as for a manual edit.
                              // Rows whose control isn't a single field pass their own onClear.
                              const clearRowField = (rowEl: HTMLElement | null) => {
                                const el = rowEl?.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
                                  "input:not([type=file]):not([type=range]):not([type=checkbox]), textarea, select"
                                );
                                if (!el) return;
                                if (el instanceof HTMLSelectElement) {
                                  Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set?.call(el, "");
                                  el.dispatchEvent(new Event("change", { bubbles: true }));
                                } else {
                                  setReactControlledValue(el, "");
                                }
                              };
                              const row = (label: string, input: React.ReactNode, wide = false, onClear?: () => void) => (
                                <div key={label} className={`group flex flex-col gap-1.5 py-2.5 ${wide ? "sm:col-span-2 xl:col-span-3" : ""}`}>
                                  <div className="flex items-center justify-between gap-2">
                                    <label className="text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">{label}</label>
                                    <button
                                      type="button"
                                      onClick={(e) => (onClear ? onClear() : clearRowField((e.currentTarget as HTMLElement).closest(".group") as HTMLElement | null))}
                                      title={`Clear ${label}`}
                                      className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 text-ink-muted hover:text-danger transition-opacity"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                  {input}
                                </div>
                              );
                              const sectionHeader = (label: string) => (
                                <h5 key={label} className="col-span-full text-xs font-bold text-ok uppercase tracking-wider pt-6 pb-1 first:pt-0">{label}</h5>
                              );
                              const inputCls = "w-full bg-surface-2 border border-border focus:border-accent px-3 py-1.5 rounded-lg text-ink focus:outline-none text-xs font-mono";

                              return (
                                <>
                                  {sectionHeader("Site Conditions")}
                                  {row("Minimum Temperature (°C)",
                                    <input
                                      type="number"
                                      required
                                      value={projectInfo.minAmbientTemp ?? ''}
                                      onChange={(e) => updateProjectInfo({ ...projectInfo, minAmbientTemp: e.target.value === '' ? undefined : Number(e.target.value) })}
                                      className={inputCls}
                                    />
                                  )}
                                  {row("Maximum Temperature (°C)",
                                    <input
                                      id="input-max-ambient-temp"
                                      type="number"
                                      required
                                      value={projectInfo.maxAmbientTemp ?? ''}
                                      onChange={(e) => updateProjectInfo({ ...projectInfo, maxAmbientTemp: e.target.value === '' ? undefined : Number(e.target.value) })}
                                      className={inputCls}
                                    />
                                  )}

                                  {sectionHeader("Title Block (G-01)")}
                                  {row("Project Number",
                                    <input type="text" required value={projectInfo.projectNum || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, projectNum: e.target.value.toUpperCase() })} className={inputCls} />
                                  )}
                                  {row("Project Name",
                                    <input
                                      type="text"
                                      required
                                      value={projectInfo.projectName || ""}
                                      onChange={(e) => updateProjectInfoSynced({ ...projectInfo, projectName: e.target.value.toUpperCase() })}
                                      className={inputCls}
                                    />
                                  )}
                                  {row("EV Charger Name",
                                    <input type="text" list="lib-evChargerName" value={projectInfo.evChargerName || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, evChargerName: e.target.value.toUpperCase() })} className={inputCls} title="Printed in the title block's System Information and on the EV charger callouts." />
                                  )}
                                  {row("APN", (() => {
                                    const apnList = (projectInfo.apn || "").split(",").map(s => s.trim()).filter(Boolean);
                                    const displayList = apnList.length > 0 ? apnList : [""];
                                    const updateApnList = (next: string[]) => updateProjectInfo({ ...projectInfo, apn: next.map(s => s.trim()).filter(Boolean).join(", ") });
                                    return (
                                      <div className="flex flex-col gap-1.5">
                                        {displayList.map((val, i) => (
                                          <div key={i} className="flex items-center gap-1.5">
                                            <input
                                              type="text"
                                              value={val}
                                              onChange={(e) => {
                                                const next = [...displayList];
                                                next[i] = e.target.value.toUpperCase();
                                                updateApnList(next);
                                              }}
                                              className={inputCls}
                                            />
                                            {displayList.length > 1 && (
                                              <button
                                                type="button"
                                                onClick={() => updateApnList(displayList.filter((_, idx) => idx !== i))}
                                                className="text-ink-muted hover:text-danger shrink-0"
                                              >
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                          </div>
                                        ))}
                                        <button
                                          type="button"
                                          onClick={() => updateApnList([...displayList, ""])}
                                          className="flex items-center gap-1 text-[10px] text-ok hover:text-ok font-mono font-semibold w-fit"
                                        >
                                          <Plus className="w-3 h-3" /> Add APN
                                        </button>
                                      </div>
                                    );
                                  })(), true, () => updateProjectInfo({ ...projectInfo, apn: "" }))}

                                  {sectionHeader("Location Information (G-01)")}
                                  {row("Site Coordinates",
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="text"
                                        value={projectInfo.siteCoordinates || ""}
                                        placeholder={geocodeStatus === "looking" ? "Looking up address…" : ""}
                                        onChange={(e) => {
                                          const v = formatSiteCoordinates(e.target.value.toUpperCase());
                                          // Typed by hand = manual (never auto-overwritten); cleared = back to auto.
                                          updateProjectInfoSynced({ ...projectInfo, siteCoordinates: v, siteCoordinatesAuto: v.trim() === "" });
                                        }}
                                        className={inputCls}
                                        title={projectInfo.siteCoordinatesAuto === true
                                          ? "Auto-filled from the address (US Census geocoder). Type to override."
                                          : "Decimal lat, lng (e.g. 37.3151, -121.9711). Fills automatically from the address when empty."}
                                      />
                                      <button
                                        type="button"
                                        onClick={() => geocodeAddress && lookupSiteCoordinates(geocodeAddress, true)}
                                        disabled={!geocodeAddress || geocodeStatus === "looking"}
                                        title={geocodeStatus === "notfound" ? "Address not found by the US Census geocoder — enter lat, lng by hand" : "Fill from the address"}
                                        className={`shrink-0 p-1.5 rounded border transition-all disabled:opacity-40 ${geocodeStatus === "notfound" ? "border-danger text-danger" : "border-border text-ink-muted hover:text-accent hover:border-accent"}`}
                                      >
                                        <MapPin className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )}
                                  {row("Address",
                                    <input
                                      type="text"
                                      required
                                      value={projectInfo.address || ""}
                                      onChange={(e) => updateProjectInfoSynced({ ...projectInfo, address: e.target.value.toUpperCase() })}
                                      onPaste={(e) => {
                                        // A pasted full address splits into Address / City / State / Zip;
                                        // anything that doesn't parse as one pastes normally.
                                        const parsed = parseUsAddress(e.clipboardData.getData("text"));
                                        if (!parsed) return;
                                        e.preventDefault();
                                        updateProjectInfoSynced({
                                          ...projectInfo,
                                          address: parsed.street,
                                          city: parsed.city || projectInfo.city,
                                          state: parsed.state,
                                          zip: parsed.zip || projectInfo.zip,
                                        });
                                      }}
                                      title="Paste a full address (street, city, state zip) to fill City, State and Zip too."
                                      className={inputCls}
                                    />
                                  )}
                                  {row("City",
                                    <input type="text" required value={projectInfo.city || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, city: e.target.value.toUpperCase() })} className={inputCls} />
                                  )}
                                  {row("State",
                                    <input type="text" required value={projectInfo.state || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, state: e.target.value.toUpperCase() })} className={inputCls} />
                                  )}
                                  {row("Zip",
                                    <input type="text" required value={projectInfo.zip || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, zip: e.target.value })} className={inputCls} />
                                  )}
                                  {row("County",
                                    <input type="text" list="lib-county" value={projectInfo.county || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, county: e.target.value.toUpperCase() })} className={inputCls} />
                                  )}
                                  {row("Permitting Authority",
                                    <input type="text" list="lib-permittingAuthority" value={projectInfo.permittingAuthority || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, permittingAuthority: e.target.value.toUpperCase() })} className={inputCls} title="AHJ — Authority Having Jurisdiction" />
                                  )}
                                  {row("Utility",
                                    <input type="text" list="lib-utility" value={projectInfo.utility || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, utility: e.target.value.toUpperCase() })} className={inputCls} />
                                  )}

                                  {sectionHeader("Sheet Information")}
                                  {row("Designer Name",
                                    <>
                                      <input type="text" required list="designer-name-presets" value={projectInfo.designerName || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, designerName: e.target.value.toUpperCase() })} className={inputCls} />
                                      <datalist id="designer-name-presets">
                                        {(projectInfo.defaultsLibrary?.designerName || []).filter(v => v && !(projectInfo.defaultsLibraryHidden?.designerName || []).includes(v)).map(v => <option key={v} value={v} />)}
                                      </datalist>
                                    </>
                                  )}
                                  {row("Reviewer / QC Name",
                                    <>
                                      <input type="text" required list="reviewer-name-presets" value={projectInfo.reviewerName || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, reviewerName: e.target.value.toUpperCase() })} className={inputCls} />
                                      <datalist id="reviewer-name-presets">
                                        {(projectInfo.defaultsLibrary?.reviewerName || []).filter(v => v && !(projectInfo.defaultsLibraryHidden?.reviewerName || []).includes(v)).map(v => <option key={v} value={v} />)}
                                      </datalist>
                                    </>
                                  )}
                                  {row("Revision Type",
                                    <input type="text" required value={projectInfo.revType || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, revType: e.target.value.toUpperCase() })} className={inputCls} />
                                  )}

                                  {sectionHeader("Applicable Codes (G-01)")}
                                  {(projectInfo.codeStandard || "NEC") === "CEC" ? (
                                    <>
                                      {row("CA Electrical Code Year",
                                        <select value={projectInfo.cecYear || 2025} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, cecYear: Number(e.target.value) as 2016 | 2019 | 2022 | 2025 })} className={inputCls}>
                                          {[2025, 2022, 2019, 2016].map((y) => <option key={y} value={y}>{y}</option>)}
                                        </select>
                                      )}
                                      {row("CA Building Code Year",
                                        <select value={projectInfo.cbcYear || 2025} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, cbcYear: Number(e.target.value) as 2016 | 2019 | 2022 | 2025 })} className={inputCls}>
                                          {[2025, 2022, 2019, 2016].map((y) => <option key={y} value={y}>{y}</option>)}
                                        </select>
                                      )}
                                      {row("CA Fire Code Year",
                                        <select value={projectInfo.cfcYear || 2025} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, cfcYear: Number(e.target.value) as 2016 | 2019 | 2022 | 2025 })} className={inputCls}>
                                          {[2025, 2022, 2019, 2016].map((y) => <option key={y} value={y}>{y}</option>)}
                                        </select>
                                      )}
                                    </>
                                  ) : (
                                    <>
                                      {row("NEC Edition",
                                        <select value={projectInfo.necYear || 2023} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, necYear: Number(e.target.value) as 2014 | 2017 | 2020 | 2023 })} className={inputCls}>
                                          {[2023, 2020, 2017, 2014].map((y) => <option key={y} value={y}>{y}</option>)}
                                        </select>
                                      )}
                                      {row("IBC Edition",
                                        <select value={projectInfo.ibcYear || 2021} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, ibcYear: Number(e.target.value) as 2015 | 2018 | 2021 | 2024 })} className={inputCls}>
                                          {[2024, 2021, 2018, 2015].map((y) => <option key={y} value={y}>{y}</option>)}
                                        </select>
                                      )}
                                      {row("IFC Edition",
                                        <select value={projectInfo.ifcYear || 2021} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, ifcYear: Number(e.target.value) as 2015 | 2018 | 2021 | 2024 })} className={inputCls}>
                                          {[2024, 2021, 2018, 2015].map((y) => <option key={y} value={y}>{y}</option>)}
                                        </select>
                                      )}
                                    </>
                                  )}

                                  {row("Additional Code Notes",
                                    <textarea
                                      value={projectInfo.additionalCodeNotes ?? DEFAULT_ADDITIONAL_CODE_NOTES}
                                      onChange={(e) => updateProjectInfoSynced({ ...projectInfo, additionalCodeNotes: e.target.value.toUpperCase() })}
                                      rows={2}
                                      className={inputCls + " resize-y"}
                                    />, true
                                  )}

                                  {sectionHeader("Project Scope of Work (G-01)")}
                                  {row("No. of EVCS",
                                    <input type="number" min={0} value={projectInfo.numEvcs || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, numEvcs: e.target.value })} className={inputCls} />
                                  )}
                                  {row("EVCS Mfg. & Model",
                                    <input type="text" value={projectInfo.evcsMfgModel || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, evcsMfgModel: e.target.value.toUpperCase() })} className={inputCls} />
                                  )}
                                  {row("EVCS Mounting",
                                    <select value={projectInfo.evcsMounting || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, evcsMounting: e.target.value })} className={inputCls + " font-bold"}>
                                      <option value="">Select…</option>
                                      <option value="PEDESTAL MOUNTED">PEDESTAL MOUNTED</option>
                                      <option value="WALL MOUNTED">WALL MOUNTED</option>
                                      <option value="FLOOR MOUNTED">FLOOR MOUNTED</option>
                                    </select>
                                  )}
                                  {row("Electrical Service",
                                    <select value={projectInfo.electricalService || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, electricalService: e.target.value })} className={inputCls + " font-bold"}>
                                      <option value="">Select…</option>
                                      {projectScopeConfig.electricalServiceOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                                    </select>
                                  )}
                                  {(projectInfo.evcsMounting || "").toUpperCase() === "PEDESTAL MOUNTED" && row("Pedestal Qty.",
                                    <input type="number" min={0} value={projectInfo.pedestalQty || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, pedestalQty: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Bollard Qty",
                                    <input type="number" min={0} value={projectInfo.bollardQty || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, bollardQty: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Wheelstop Qty",
                                    <input type="number" min={0} value={projectInfo.wheelstopQty || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, wheelstopQty: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Signage Qty",
                                    <input type="number" min={0} value={projectInfo.signageQty || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, signageQty: e.target.value })} className={inputCls} />
                                  )}
                                  {(projectInfo.adaRequired || "No") === "Yes" && row("No. of Accessible EVCS",
                                    <input type="text" value={projectInfo.numAccessibleEvcs || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, numAccessibleEvcs: e.target.value })} className={inputCls} />
                                  )}
                                  {row(`ASCE${(projectInfo.asceAuto !== false) ? " (auto)" : ""}`,
                                    <select
                                      value={projectInfo.asce || ""}
                                      onChange={(e) => updateProjectInfoSynced({ ...projectInfo, asce: e.target.value, asceAuto: false })}
                                      className={inputCls + " font-bold"}
                                    >
                                      <option value="">Select…</option>
                                      <option value="ASCE/SEI 7-22">ASCE/SEI 7-22</option>
                                      <option value="ASCE/SEI 7-16">ASCE/SEI 7-16</option>
                                      <option value="ASCE/SEI 7-10">ASCE/SEI 7-10</option>
                                    </select>
                                  )}
                                  {row("Wind Speed",
                                    <div className="relative">
                                      <input
                                        type="number"
                                        min={0}
                                        value={(projectInfo.windSpeed || "").match(/^[\d.]+/)?.[0] || ""}
                                        onChange={(e) => updateProjectInfoSynced({ ...projectInfo, windSpeed: e.target.value ? `${e.target.value}MPH` : "" })}
                                        className={inputCls + " pr-12"}
                                      />
                                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-ink-muted font-mono pointer-events-none">MPH</span>
                                    </div>
                                  )}
                                  {row("Snow Load",
                                    <div className="relative">
                                      <input
                                        type="number"
                                        min={0}
                                        value={(projectInfo.snowLoad || "").match(/^[\d.]+/)?.[0] || ""}
                                        onChange={(e) => updateProjectInfoSynced({ ...projectInfo, snowLoad: e.target.value ? `${e.target.value}PSF` : "" })}
                                        className={inputCls + " pr-12"}
                                      />
                                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-ink-muted font-mono pointer-events-none">PSF</span>
                                    </div>
                                  )}
                                  {row("Wind Exposure Cat.",
                                    <select value={projectInfo.windExposureCat || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, windExposureCat: e.target.value })} className={inputCls + " font-bold"}>
                                      <option value="">Select…</option>
                                      <option value="B">B</option>
                                      <option value="C">C</option>
                                      <option value="D">D</option>
                                    </select>
                                  )}
                                  {row("Risk Category",
                                    <select value={projectInfo.riskCategory || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, riskCategory: e.target.value })} className={inputCls + " font-bold"}>
                                      <option value="">Select…</option>
                                      <option value="I">I</option>
                                      <option value="II">II</option>
                                      <option value="III">III</option>
                                      <option value="IV">IV</option>
                                    </select>
                                  )}

                                  {sectionHeader("Revision History (G-01)")}
                                  <div key="revision-history-table" className="col-span-full flex flex-col gap-2 pb-3">
                                    {renderRevisionHistoryEditor()}
                                  </div>
                                  {row("Default Revision Description",
                                    <input
                                      type="text"
                                      value={projectInfo.defaultRevisionDescription ?? ""}
                                      onChange={(e) => updateProjectInfo({ ...projectInfo, defaultRevisionDescription: e.target.value.toUpperCase() })}
                                      className={inputCls}
                                    />,
                                    true
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      )}
                      </div>
                    </div>
                  ) : activeInputSubTab === "library" ? (
                    <div className="flex flex-1 min-h-0 overflow-hidden">
                      {/* NOTES LIBRARY vs M-LEADERS LIBRARY vs DEFAULTS LIBRARY SWITCHER — vertical nav */}
                      <div className="w-44 shrink-0 flex flex-col gap-1.5 p-3 border-r border-border/80 overflow-y-auto">
                        {([
                          ["notes", "NOTES LIBRARY"],
                          ["mleaders", "M-LEADERS LIBRARY"],
                          ["defaults", "DEFAULTS LIBRARY"],
                          ["generalnotes", "GENERAL NOTES"],
                          ["mleaderlabels", "M-LEADERS"],
                          ["company", "COMPANY DETAILS"],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setActiveLibrarySection(key)}
                            className={`subtab-btn ${
                              activeLibrarySection === key
                                ? "subtab-active-electrical"
                                : ""
                            }`}
                          >
                            <span>{label}</span>
                          </button>
                        ))}
                      </div>

                      <div className="flex-1 min-h-0 overflow-y-auto">
                      {activeLibrarySection === "notes" ? (
                        /* NOTES LIBRARY — storage only for predefined note points; they're placed on sheets from General Inputs > NOTES */
                        <div className="flex-1 p-5 overflow-y-auto">
                          {(() => {
                            const libraryList = projectInfo.notesLibrary || [];
                            const filteredLibrary = libraryList
                              .map((text, idx) => ({ text, idx }))
                              .filter(({ text }) => !notesLibrarySearch.trim() || text.toLowerCase().includes(notesLibrarySearch.toLowerCase().trim()));
                            const updateLibrary = (nextList: string[]) => {
                              updateProjectInfo({ ...projectInfo, notesLibrary: nextList });
                            };
                            const handleEditLibraryPoint = (idx: number, newText: string) => {
                              const next = [...libraryList];
                              next[idx] = newText;
                              updateLibrary(next);
                            };
                            const handleDeleteLibraryPoint = (idx: number) => {
                              updateLibrary(libraryList.filter((_, i) => i !== idx));
                            };
                            const handleAddLibraryPoint = () => {
                              updateLibrary([...libraryList, ""]);
                            };

                            return (
                              <div className="bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                                {(
                                  <>
                                    {/* Search bar */}
                                    <div className="relative flex items-center">
                                      <Search className="w-3.5 h-3.5 text-ok absolute left-2.5 pointer-events-none" />
                                      <input
                                        type="text"
                                        value={notesLibrarySearch}
                                        onChange={(e) => setNotesLibrarySearch(e.target.value.toUpperCase())}
                                        className="w-full bg-surface-2 border border-border focus:border-accent/70 text-ink font-mono focus:outline-none transition-all placeholder-ink-muted text-[11px] pl-8 pr-7 py-1.5 rounded-lg"
                                      />
                                      {notesLibrarySearch && (
                                        <button
                                          type="button"
                                          onClick={() => setNotesLibrarySearch("")}
                                          className="absolute right-2.5 text-ink-muted hover:text-ink p-0.5 rounded transition-all"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>

                                    {/* Library rows */}
                                    <div className="space-y-1">
                                      {filteredLibrary.map(({ text, idx }) => {
                                        return (
                                          <div key={idx} className="flex items-start gap-1.5 p-1.5 rounded-xl border border-border bg-surface-2/60 hover:border-border transition-all">
                                            <span className="text-[10px] font-bold text-ink-muted w-6 text-right pt-1.5 shrink-0">{idx + 1}.</span>
                                            <textarea
                                              rows={1}
                                              value={text}
                                              onChange={(e) => handleEditLibraryPoint(idx, e.target.value.toUpperCase())}
                                              className="flex-1 bg-surface-2 border border-border focus:border-accent font-mono focus:outline-none transition-all resize-y text-[11px] p-1.5 rounded-lg min-h-[28px]"
                                            />
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteLibraryPoint(idx)}
                                              title="Delete from library"
                                              className="text-ink-muted hover:text-danger hover:bg-surface-2 rounded-lg transition-all shrink-0 p-1"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        );
                                      })}
                                      {filteredLibrary.length === 0 && (
                                        <div className="text-center text-ink-muted italic border border-dashed border-border rounded-xl p-3 text-[11px]">
                                          {libraryList.length === 0 ? "No library points yet." : `No library points match "${notesLibrarySearch}".`}
                                        </div>
                                      )}
                                    </div>

                                    <button
                                      type="button"
                                      onClick={handleAddLibraryPoint}
                                      className="flex items-center gap-1.5 bg-ok-tint hover:bg-ok/15 border border-ok/60 text-ok rounded-xl font-mono font-bold transition-all px-2.5 py-1 text-[11px]"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                      <span>Add Library Point</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      ) : activeLibrarySection === "generalnotes" ? (
                        <G02NotesEditor
                          layouts={layouts}
                          updateLayouts={updateLayouts}
                          projectInfo={projectInfo}
                          updateProjectInfo={updateProjectInfo}
                          readOnly={!notesEditable}
                        />
                      ) : activeLibrarySection === "mleaderlabels" ? (
                        /* M-LEADERS — every MLeader + MText label (Location Map / Vicinity Map "Leader Label") across all sheets, editable centrally instead of right-clicking each block */
                        <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto font-mono">
                          <div className="border-b border-border pb-2.5">
                            <h3 className="text-xs font-mono font-bold text-ok uppercase tracking-wider flex items-center gap-2">
                              <span>MLeader Labels (Location Map / Vicinity Map)</span>
                            </h3>
                          </div>
                          {(() => {
                            const mleaderTargets = layouts.flatMap((l, layoutIdx) =>
                              (l.blocks || []).flatMap((b, blockIdx) => {
                                const n = b.name.toUpperCase();
                                if (!n.includes("LOCATION MAP") && !n.includes("VICINITY MAP")) return [];
                                return [{ layoutIdx, layoutName: l.name, blockIdx, blockName: displayBlockName(b.name) }];
                              })
                            );
                            if (mleaderTargets.length === 0) {
                              return (
                                <div className="flex flex-col items-center justify-center text-ink-muted py-12 text-center bg-surface-2/20 border border-border rounded-lg">
                                  <p className="italic text-xs font-mono text-ink-muted">No Location Map / Vicinity Map block found on any sheet.</p>
                                </div>
                              );
                            }
                            return (
                              <div className="flex flex-col gap-2.5">
                                {mleaderTargets.map(({ layoutIdx, layoutName, blockIdx, blockName }) => {
                                  const targetLayout = layouts[layoutIdx];
                                  const block = (targetLayout.blocks || [])[blockIdx];
                                  const value = block.leaderText !== undefined ? block.leaderText : DEFAULT_LEADER_TEXT;
                                  return (
                                    <div key={`${layoutName}-${blockIdx}`} className="bg-surface-2/60 border border-border rounded-xl p-3 space-y-1.5">
                                      <div className="flex items-center gap-2 text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">
                                        <span className="text-accent">{layoutName}</span>
                                        <span className="text-ink-muted">—</span>
                                        <span>{blockName}</span>
                                      </div>
                                      <input
                                        type="text"
                                        value={value}
                                        onChange={(e) => {
                                          const updatedBlocks = [...(targetLayout.blocks || [])];
                                          updatedBlocks[blockIdx] = { ...block, leaderText: e.target.value.toUpperCase() };
                                          const updatedLayouts = [...layouts];
                                          updatedLayouts[layoutIdx] = { ...targetLayout, blocks: updatedBlocks };
                                          updateLayouts(updatedLayouts);
                                        }}
                                        className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-1.5 rounded-lg text-ink focus:outline-none text-xs font-mono"
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}
                        </div>
                      ) : activeLibrarySection === "company" ? (
                        /* COMPANY DETAILS — this firm's logo, company information and title block note (moved from Template Details) */
                        <div className="flex-1 p-5 overflow-y-auto flex flex-wrap gap-5 items-start">
                          <Card className="w-full max-w-xs space-y-3 font-mono">
                            <SectionTitle>Company Logo</SectionTitle>
                            {projectInfo.companyLogoImage ? (
                              <div className="relative">
                                <img src={projectInfo.companyLogoImage} alt="Company Logo" className="w-full max-h-40 object-contain rounded-lg border border-border bg-white p-2" />
                                <button
                                  type="button"
                                  onClick={() => updateProjectInfo({ ...projectInfo, companyLogoImage: undefined, companyLogoAspectRatio: undefined })}
                                  className="absolute top-1.5 right-1.5 px-2 py-1 bg-surface-2/90 border border-border rounded text-[10px] text-danger hover:text-danger"
                                >
                                  Remove
                                </button>
                              </div>
                            ) : (
                              <label className="flex flex-col items-center justify-center gap-1.5 border border-dashed border-border rounded-lg py-7 cursor-pointer hover:border-accent/50 text-ink-muted hover:text-ink transition-all">
                                <ImagePlus className="w-5 h-5" />
                                <span className="text-[10px]">Click to upload this firm's logo</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      if (typeof reader.result !== "string") return;
                                      const dataUri = reader.result;
                                      // Captured so the AutoLISP output (BricsCAD's -IMAGEATTACH only takes a
                                      // width, not a bounding box) can fit the logo inside its fixed-size box
                                      // the same way this preview and the PDF export already do — see
                                      // companyLogoAspectRatio in lispGenerator.ts.
                                      const img = new Image();
                                      img.onload = () => {
                                        const aspect = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : undefined;
                                        updateProjectInfo({ ...projectInfo, companyLogoImage: dataUri, companyLogoAspectRatio: aspect });
                                      };
                                      img.onerror = () => updateProjectInfo({ ...projectInfo, companyLogoImage: dataUri, companyLogoAspectRatio: undefined });
                                      img.src = dataUri;
                                    };
                                    reader.readAsDataURL(file);
                                    e.target.value = "";
                                  }}
                                />
                              </label>
                            )}
                            {renderLogoLibraryControls(
                              projectInfo.companyLogoImage,
                              projectInfo.companyLogoAspectRatio,
                              projectInfo.companyLogoLibrary,
                              newCompanyLogoName,
                              setNewCompanyLogoName,
                              (entry) => updateProjectInfo({ ...projectInfo, companyLogoImage: entry.image, companyLogoAspectRatio: entry.aspectRatio }),
                              (entry) => updateProjectInfo({ ...projectInfo, companyLogoLibrary: [...(projectInfo.companyLogoLibrary || []), entry] }),
                              (id) => updateProjectInfo({ ...projectInfo, companyLogoLibrary: (projectInfo.companyLogoLibrary || []).filter(e => e.id !== id) }),
                              "company-logo-lib"
                            )}
                            <div>
                              <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5 tracking-wider">
                                Company Information
                              </label>
                              {(projectInfo.defaultsLibrary?.companyInfoText?.length ?? 0) > 0 && (
                                <select
                                  value=""
                                  onChange={(e) => { if (e.target.value) updateProjectInfo({ ...projectInfo, companyInfoText: e.target.value }); }}
                                  className="w-full bg-surface-2 border border-border focus:border-accent px-2 py-1.5 rounded-lg text-ink focus:outline-none text-[11px] font-mono mb-1.5"
                                >
                                  <option value="">Load a saved company info block…</option>
                                  {(projectInfo.defaultsLibrary?.companyInfoText || []).filter(Boolean).map(v => (
                                    <option key={v} value={v}>{v.length > 50 ? `${v.slice(0, 50)}…` : v}</option>
                                  ))}
                                </select>
                              )}
                              <textarea
                                rows={4}
                                value={projectInfo.companyInfoText || ""}
                                onChange={(e) => updateProjectInfo({ ...projectInfo, companyInfoText: e.target.value })}
                                className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded-lg text-ink focus:outline-none text-xs font-mono resize-y"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const text = (projectInfo.companyInfoText || "").trim();
                                  if (!text) return;
                                  const existing = projectInfo.defaultsLibrary?.companyInfoText || [];
                                  if (existing.includes(text)) return;
                                  updateProjectInfo({ ...projectInfo, defaultsLibrary: { ...(projectInfo.defaultsLibrary || {}), companyInfoText: [...existing, text] } });
                                }}
                                className="mt-1.5 flex items-center gap-1.5 bg-ok-tint hover:bg-ok/15 border border-ok/60 text-ok rounded-xl font-mono font-bold transition-all px-2.5 py-1 text-[11px]"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Save as Preset</span>
                              </button>
                            </div>
                          </Card>
                          {/* Saved Company Information presets (defaultsLibrary.companyInfoText) — edit/delete. */}
                          <Card className="w-full max-w-md space-y-3 font-mono">
                            <SectionTitle>Saved Company Information</SectionTitle>
                            {(() => {
                              const presets = projectInfo.defaultsLibrary?.companyInfoText || [];
                              const setPresets = (next: string[]) => updateProjectInfo({ ...projectInfo, defaultsLibrary: { ...(projectInfo.defaultsLibrary || {}), companyInfoText: next } });
                              return (
                                <div className="space-y-1">
                                  {presets.map((text, idx) => {
                                    const key = `company-info-preset:${idx}`;
                                    return (
                                      <div key={idx} className="flex items-start gap-1.5 p-1.5 rounded-xl border border-border bg-surface-2/60">
                                        <textarea
                                          rows={2}
                                          value={text}
                                          onChange={(e) => setPresets(presets.map((t, i) => (i === idx ? e.target.value : t)))}
                                          className="flex-1 bg-surface-2 border border-border focus:border-accent font-mono focus:outline-none transition-all text-[11px] p-1.5 rounded-lg resize-y"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => requestDeleteConfirm(key, () => setPresets(presets.filter((_, i) => i !== idx)))}
                                          title={confirmDeleteKey === key ? "Click again to confirm" : "Delete preset"}
                                          className={`rounded-lg transition-all shrink-0 p-1 ${confirmDeleteKey === key ? "text-danger bg-danger-tint" : "text-ink-muted hover:text-danger hover:bg-surface-2"}`}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    );
                                  })}
                                  {presets.length === 0 && (
                                    <div className="text-center text-ink-muted italic border border-dashed border-border rounded-xl p-3 text-[11px]">
                                      No saved presets.
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </Card>
                          <Card className="w-full max-w-xs space-y-3 font-mono">
                            <SectionTitle>Note</SectionTitle>
                            <textarea
                              rows={4}
                              value={projectInfo.titleBlockNoteText || ""}
                              onChange={(e) => updateProjectInfo({ ...projectInfo, titleBlockNoteText: e.target.value })}
                              className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded-lg text-ink focus:outline-none text-xs font-mono resize-y"
                            />
                          </Card>
                        </div>
                      ) : activeLibrarySection === "mleaders" ? (
                        /* M-LEADERS LIBRARY — reusable predefined MLeader label texts, applied to a chosen Location Map / Vicinity Map block */
                        <div className="flex-1 p-5 overflow-y-auto">
                          <div className="bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                            {(() => {
                              const mleaderTargets = layouts.flatMap((l, layoutIdx) =>
                                (l.blocks || []).flatMap((b, blockIdx) => {
                                  const n = b.name.toUpperCase();
                                  if (!n.includes("LOCATION MAP") && !n.includes("VICINITY MAP")) return [];
                                  return [{ layoutIdx, layoutName: l.name, blockIdx, blockName: displayBlockName(b.name) }];
                                })
                              );
                              // Sheet dropdown first (mirrors Notes Library), then a Block dropdown scoped to
                              // that sheet — a sheet can have both a Location Map and a Vicinity Map block.
                              const eligibleSheetNames = Array.from(new Set(mleaderTargets.map(t => t.layoutName)));
                              const blocksOnSheet = mleaderTargets.filter(t => t.layoutName === selectedMleaderLibrarySheet);
                              const effectiveTarget = blocksOnSheet.find(t => t.blockName === selectedMleaderLibraryBlock) || blocksOnSheet[0];
                              const libraryList = projectInfo.mleaderLibrary || [];
                              const filteredLibrary = libraryList
                                .map((text, idx) => ({ text, idx }))
                                .filter(({ text }) => !mleaderLibrarySearch.trim() || text.toLowerCase().includes(mleaderLibrarySearch.toLowerCase().trim()));

                              const updateLibrary = (nextList: string[]) => {
                                updateProjectInfo({ ...projectInfo, mleaderLibrary: nextList });
                              };
                              const handleEditLibraryPoint = (idx: number, newText: string) => {
                                const next = [...libraryList];
                                next[idx] = newText;
                                updateLibrary(next);
                              };
                              const handleDeleteLibraryPoint = (idx: number) => {
                                updateLibrary(libraryList.filter((_, i) => i !== idx));
                              };
                              const handleAddLibraryPoint = () => {
                                updateLibrary([...libraryList, ""]);
                              };
                              const applyLibraryTextToTarget = (text: string) => {
                                if (!effectiveTarget) return;
                                const targetLayout = layouts[effectiveTarget.layoutIdx];
                                const updatedBlocks = [...(targetLayout.blocks || [])];
                                updatedBlocks[effectiveTarget.blockIdx] = { ...updatedBlocks[effectiveTarget.blockIdx], leaderText: text };
                                const updatedLayouts = [...layouts];
                                updatedLayouts[effectiveTarget.layoutIdx] = { ...targetLayout, blocks: updatedBlocks };
                                updateLayouts(updatedLayouts);
                              };

                              if (mleaderTargets.length === 0) {
                                return (
                                  <div className="flex flex-col items-center justify-center text-ink-muted py-12 text-center bg-surface-2/20 border border-border rounded-lg">
                                    <p className="italic text-xs font-mono text-ink-muted">No Location Map / Vicinity Map block found on any sheet.</p>
                                  </div>
                                );
                              }

                              const currentTargetValue = effectiveTarget
                                ? ((layouts[effectiveTarget.layoutIdx].blocks || [])[effectiveTarget.blockIdx]?.leaderText ?? DEFAULT_LEADER_TEXT)
                                : "";

                              return (
                                <>
                                  {/* Sheet + Block selectors — mirrors Notes Library's Sheet dropdown, plus a
                                      second Block dropdown since a sheet can have both a Location Map and a
                                      Vicinity Map block. */}
                                  <div className={`flex items-center gap-3 flex-wrap ${effectiveTarget ? "border-b border-border pb-2.5" : ""}`}>
                                    <div className="flex items-center gap-2">
                                      <label className="text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">Sheet</label>
                                      <select
                                        value={selectedMleaderLibrarySheet}
                                        onChange={(e) => {
                                          setSelectedMleaderLibrarySheet(e.target.value);
                                          setSelectedMleaderLibraryBlock("");
                                        }}
                                        className="bg-surface-2 border border-border focus:border-accent px-2.5 py-1 rounded-lg text-ink focus:outline-none text-xs font-mono font-bold"
                                      >
                                        <option value="">Select a sheet...</option>
                                        {eligibleSheetNames.map(name => <option key={name} value={name}>{name}</option>)}
                                      </select>
                                    </div>
                                    {selectedMleaderLibrarySheet && (
                                      <div className="flex items-center gap-2">
                                        <label className="text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">Block</label>
                                        <select
                                          value={effectiveTarget?.blockName || ""}
                                          onChange={(e) => setSelectedMleaderLibraryBlock(e.target.value)}
                                          className="bg-surface-2 border border-border focus:border-accent px-2.5 py-1 rounded-lg text-ink focus:outline-none text-xs font-mono font-bold"
                                        >
                                          {blocksOnSheet.map(t => <option key={t.blockName} value={t.blockName}>{t.blockName}</option>)}
                                        </select>
                                      </div>
                                    )}
                                  </div>

                                  {effectiveTarget && (
                                    <>
                                      {/* Search bar */}
                                      <div className="relative flex items-center">
                                        <Search className="w-3.5 h-3.5 text-ok absolute left-2.5 pointer-events-none" />
                                        <input
                                          type="text"
                                          value={mleaderLibrarySearch}
                                          onChange={(e) => setMleaderLibrarySearch(e.target.value.toUpperCase())}
                                          className="w-full bg-surface-2 border border-border focus:border-accent/70 text-ink font-mono focus:outline-none transition-all placeholder-ink-muted text-[11px] pl-8 pr-7 py-1.5 rounded-lg"
                                        />
                                        {mleaderLibrarySearch && (
                                          <button
                                            type="button"
                                            onClick={() => setMleaderLibrarySearch("")}
                                            className="absolute right-2.5 text-ink-muted hover:text-ink p-0.5 rounded transition-all"
                                          >
                                            <X className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>

                                      {/* Library rows */}
                                      <div className="space-y-1">
                                        {filteredLibrary.map(({ text, idx }) => {
                                          const isActive = currentTargetValue.trim() === text.trim();
                                          return (
                                            <div key={idx} className="flex items-start gap-1.5 p-1.5 rounded-xl border border-border bg-surface-2/60 hover:border-border transition-all">
                                              <button
                                                type="button"
                                                onClick={() => applyLibraryTextToTarget(text)}
                                                title={isActive ? "Currently applied" : `Apply to ${effectiveTarget.layoutName} — ${effectiveTarget.blockName}`}
                                                className={`pt-1 shrink-0 transition-all ${isActive ? "text-ok hover:text-ok" : "text-ink-muted hover:text-ink-muted"}`}
                                              >
                                                {isActive ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
                                              </button>
                                              <textarea
                                                rows={1}
                                                value={text}
                                                onChange={(e) => handleEditLibraryPoint(idx, e.target.value.toUpperCase())}
                                                className="flex-1 bg-surface-2 border border-border focus:border-accent font-mono focus:outline-none transition-all resize-y text-[11px] p-1.5 rounded-lg min-h-[28px]"
                                              />
                                              <button
                                                type="button"
                                                onClick={() => handleDeleteLibraryPoint(idx)}
                                                title="Delete from library"
                                                className="text-ink-muted hover:text-danger hover:bg-surface-2 rounded-lg transition-all shrink-0 p-1"
                                              >
                                                <Trash2 className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                          );
                                        })}
                                        {filteredLibrary.length === 0 && (
                                          <div className="text-center text-ink-muted italic border border-dashed border-border rounded-xl p-3 text-[11px]">
                                            {libraryList.length === 0 ? "No library labels yet." : `No library labels match "${mleaderLibrarySearch}".`}
                                          </div>
                                        )}
                                      </div>

                                      <button
                                        type="button"
                                        onClick={handleAddLibraryPoint}
                                        className="flex items-center gap-1.5 bg-ok-tint hover:bg-ok/15 border border-ok/60 text-ok rounded-xl font-mono font-bold transition-all px-2.5 py-1 text-[11px]"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Add Library Label</span>
                                      </button>
                                    </>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      ) : (
                        /* DEFAULTS LIBRARY — reusable preset values (Designer Name, Reviewer/QC Name, EVCS
                           Mounting, ...) for fields that may want a dropdown/datalist later. Categories come
                           from src/config/defaultsLibraryCategories.json — add a category there, no code
                           change needed here. One block per category, all shown together — no switcher. */
                        <div className="flex-1 p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
                          {defaultsLibraryCategoriesConfig.categories.filter(c => !(c as { section?: string }).section).map((category) => {
                            const library = projectInfo.defaultsLibrary || {};
                            // Falls back to the config's seed list at render time (not just via the
                            // one-time backfill effect) so values show up immediately even before that
                            // effect has run — e.g. a tab left open across a hot-reload. Editing/adding
                            // still persists a real entry into defaultsLibrary via updateValueList below.
                            const valueList = library[category.key]?.length ? library[category.key] : category.seed;
                            const hiddenLibrary = projectInfo.defaultsLibraryHidden || {};
                            const hiddenList = hiddenLibrary[category.key] || [];

                            const updateValueList = (nextList: string[]) => {
                              updateProjectInfo({ ...projectInfo, defaultsLibrary: { ...library, [category.key]: nextList } });
                            };
                            const handleEditValue = (idx: number, newText: string) => {
                              const next = [...valueList];
                              next[idx] = newText;
                              updateValueList(next);
                            };
                            const handleDeleteValue = (idx: number) => {
                              updateValueList(valueList.filter((_, i) => i !== idx));
                            };
                            const handleAddValue = () => {
                              updateValueList([...valueList, ""]);
                            };
                            const toggleValueHidden = (text: string) => {
                              const isHidden = hiddenList.includes(text);
                              const nextHidden = isHidden ? hiddenList.filter(t => t !== text) : [...hiddenList, text];
                              updateProjectInfo({ ...projectInfo, defaultsLibraryHidden: { ...hiddenLibrary, [category.key]: nextHidden } });
                            };

                            return (
                              <Card key={category.key} className="space-y-3 font-mono">
                                <SectionTitle>{category.label}</SectionTitle>

                                <div className="space-y-1">
                                  {valueList.map((text, idx) => {
                                    const isHidden = hiddenList.includes(text);
                                    return (
                                    <div key={idx} className={`flex items-start gap-1.5 p-1.5 rounded-xl border border-border bg-surface-2/60 hover:border-border transition-all ${isHidden ? "opacity-50" : ""}`}>
                                      <button
                                        type="button"
                                        onClick={() => toggleValueHidden(text)}
                                        title={isHidden ? "Hidden from dropdown (click to show)" : "Visible in dropdown (click to hide)"}
                                        className={`pt-1 shrink-0 transition-all ${isHidden ? "text-ink-muted hover:text-ink-muted" : "text-ok hover:text-ok"}`}
                                      >
                                        {isHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                      </button>
                                      <input
                                        type="text"
                                        value={text}
                                        onChange={(e) => handleEditValue(idx, e.target.value.toUpperCase())}
                                        className="flex-1 bg-surface-2 border border-border focus:border-accent font-mono focus:outline-none transition-all text-[11px] p-1.5 rounded-lg"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => requestDeleteConfirm(`library-value:${category.key}:${idx}`, () => handleDeleteValue(idx))}
                                        title={confirmDeleteKey === `library-value:${category.key}:${idx}` ? "Click again to confirm" : "Delete from library"}
                                        className={`rounded-lg transition-all shrink-0 p-1 ${confirmDeleteKey === `library-value:${category.key}:${idx}`
                                          ? "text-danger bg-danger-tint"
                                          : "text-ink-muted hover:text-danger hover:bg-surface-2"
                                        }`}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                    );
                                  })}
                                  {valueList.length === 0 && (
                                    <div className="text-center text-ink-muted italic border border-dashed border-border rounded-xl p-3 text-[11px]">
                                      No preset values yet.
                                    </div>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={handleAddValue}
                                  className="flex items-center gap-1.5 bg-ok-tint hover:bg-ok/15 border border-ok/60 text-ok rounded-xl font-mono font-bold transition-all px-2.5 py-1 text-[11px]"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>Add Preset Value</span>
                                </button>
                              </Card>
                            );
                          })}
                        </div>
                      )}
                      </div>
                    </div>
                  ) : activeInputSubTab === "nectables" ? (
                    <div className="flex-1 p-5 overflow-y-auto">
                      <LookupTables />
                    </div>
                  ) : (
                    /* SPEC SHEETS — intentionally blank for now (SpecSheetsManager kept, projectInfo.specSheets untouched) */
                    <div className="flex-1 p-5 overflow-y-auto flex flex-col" />
                  )}
                </div>
              ) : activeWorkspaceTab === "electrical" ? (() => {
                  const e03xLayouts = layouts.filter(l => /^E-03\.\d+$/.test(l.name) && getLoadSchedulePanels(l).length > 0);
                  const e03MainCandidate = e03xLayouts.find(l => l.name === "E-03.1");
                  const defaultE03xSheet = e03MainCandidate?.name || e03xLayouts[0]?.name || "";

                  // Equipment Details editor (Transformer/Panel/Sub Panel/EV Charger) always
                  // lives on E-03 — it's the one shared source of truth for the equipment graph,
                  // not per-sheet like the calc tabs below.
                  const equipmentLayout = layouts.find(l => l.name === "E-03");
                  const equipmentIdx = layouts.findIndex(l => l.name === "E-03");
                  // Blocks leaving the Inputs sub-tab (both the sub-nav bar and Prev/Next below)
                  // until every equipment node's mandatory Voltage-type/Poles field is filled —
                  // the same fields EquipmentTagList marks `required` (see equipmentDetailsIncomplete).
                  const equipmentIncomplete = activeElectricalCalcTab === "inputs"
                    && equipmentDetailsIncomplete(equipmentLayout?.sldEquipment?.nodes || []);

                  // ELECTRICAL CALCULATIONS — sheets these tools operate on (E-03 + any E-03.x continuation)
                  const calcSheetOptions = layouts.filter(l => /^E-03(\.\d+)?$/.test(l.name));
                  const resolveCalcSheet = (selected: string, fallback: string) =>
                    calcSheetOptions.some(l => l.name === selected)
                      ? selected
                      : calcSheetOptions.some(l => l.name === fallback)
                      ? fallback
                      : (calcSheetOptions[0]?.name || "");

                  const ocpdSheetName = resolveCalcSheet(activeOcpdCalcSheet, "E-03");
                  const ocpdLayout = layouts.find(l => l.name === ocpdSheetName);
                  const ocpdIdx = layouts.findIndex(l => l.name === ocpdSheetName);

                  const wiresizeSheetName = resolveCalcSheet(activeWiresizeCalcSheet, "E-03");
                  const wiresizeLayout = layouts.find(l => l.name === wiresizeSheetName);
                  const wiresizeIdx = layouts.findIndex(l => l.name === wiresizeSheetName);

                  const conduitSheetName = resolveCalcSheet(activeConduitCalcSheet, "E-03");
                  const conduitLayout = layouts.find(l => l.name === conduitSheetName);
                  const conduitIdx = layouts.findIndex(l => l.name === conduitSheetName);

                  // Load Schedule panels only exist on E-03.x continuation sheets (never on E-03 itself)
                  const loadScheduleSheetOptions = layouts.filter(l => /^E-03\.\d+$/.test(l.name));
                  const resolveLoadScheduleSheet = (selected: string) =>
                    loadScheduleSheetOptions.some(l => l.name === selected)
                      ? selected
                      : loadScheduleSheetOptions.some(l => l.name === defaultE03xSheet)
                      ? defaultE03xSheet
                      : (loadScheduleSheetOptions[0]?.name || "");
                  const loadScheduleSheetName = resolveLoadScheduleSheet(activeLoadScheduleCalcSheet);
                  const loadScheduleLayout = layouts.find(l => l.name === loadScheduleSheetName);
                  const loadScheduleIdx = layouts.findIndex(l => l.name === loadScheduleSheetName);

                  const voltageDropSheetName = resolveCalcSheet(activeVoltageDropCalcSheet, defaultE03xSheet);
                  const voltageDropLayout = layouts.find(l => l.name === voltageDropSheetName);
                  const voltageDropIdx = layouts.findIndex(l => l.name === voltageDropSheetName);

                  // OCPD and Wire Size are separate top-level tabs — each has its own sticky
                  // preview sidebar, so neither needs the other mounted to keep working.
                  const ELECTRICAL_CALC_TABS: [typeof activeElectricalCalcTab, string, typeof Cpu][] = [
                    ["inputs", "Inputs", ClipboardList],
                    ["ocpd", "OCPD", Cpu],
                    ["wiresize", "Wire Size", Cpu],
                    ["loadschedule", "Load Schedule", Table],
                    ["voltagedrop", "Voltage Drop", Cpu],
                  ];

                  // Consecutive Previous/Next nav — same pair of floating buttons on every
                  // Electrical Calculations tab, always stepping to the immediately adjacent tab
                  // in ELECTRICAL_CALC_TABS order (never an arbitrary jump), omitting whichever
                  // side doesn't exist (no Previous on Inputs, no Next on Voltage Drop). Filtered
                  // to the tester's visible sub-tabs first so Prev/Next never steps onto one
                  // that's hidden from them.
                  const visibleCalcTabs = ELECTRICAL_CALC_TABS.filter(([key]) => isSubTabVisible("electrical", key));
                  const calcTabIdx = visibleCalcTabs.findIndex(([key]) => key === activeElectricalCalcTab);
                  const prevCalcTab = calcTabIdx > 0 ? visibleCalcTabs[calcTabIdx - 1] : undefined;
                  const nextCalcTab = calcTabIdx >= 0 && calcTabIdx < visibleCalcTabs.length - 1
                    ? visibleCalcTabs[calcTabIdx + 1]
                    : undefined;
                  const renderCalcTabNav = () => (
                    <div className="absolute bottom-4 right-4 z-10 flex items-center gap-2">
                      {prevCalcTab && (
                        <button
                          type="button"
                          onClick={() => setActiveElectricalCalcTab(prevCalcTab[0])}
                          title={`Back to ${prevCalcTab[1]}`}
                          className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-mono font-bold border border-border bg-surface-2 text-ink hover:bg-surface hover:border-accent active:scale-95 transition-all shadow-lg"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>{prevCalcTab[1]}</span>
                        </button>
                      )}
                      {nextCalcTab && (
                        <button
                          type="button"
                          disabled={equipmentIncomplete}
                          onClick={() => { if (!equipmentIncomplete) setActiveElectricalCalcTab(nextCalcTab[0]); }}
                          title={equipmentIncomplete ? "Fill in the required Equipment Details fields (highlighted below) before continuing" : `Continue to ${nextCalcTab[1]}`}
                          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-mono font-bold border transition-all shadow-lg ${
                            equipmentIncomplete
                              ? "border-border bg-surface-2 text-ink-muted cursor-not-allowed"
                              : "border-accent bg-accent text-white hover:bg-accent-bright hover:border-accent-bright active:scale-95 shadow-accent/40"
                          }`}
                        >
                          <span>{nextCalcTab[1]}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );

                  const emptySheetState = (message: string) => (
                    <div className="flex flex-col items-center justify-center text-ink-muted py-10 text-center bg-surface-2/20 border border-border rounded-lg">
                      <Cpu className="w-8 h-8 opacity-20 mb-2 text-accent" />
                      <p className="italic text-xs font-mono text-ink-muted">{message}</p>
                    </div>
                  );

                  return (
                <div className="flex flex-col flex-1 min-h-0 bg-page overflow-hidden">
                  {/* HORIZONTAL SUB-NAV BAR: Electrical Calculations tabs */}
                  <div className="flex items-center gap-2 p-2 bg-surface-2/90 border-b border-border shrink-0 overflow-x-auto">
                    {visibleCalcTabs.map(([key, label]) => {
                      const blocked = equipmentIncomplete && key !== "inputs";
                      return (
                        <button
                          key={key}
                          type="button"
                          disabled={blocked}
                          onClick={() => { if (!blocked) setActiveElectricalCalcTab(key); }}
                          title={blocked ? "Fill in the required Equipment Details fields (highlighted below) before continuing" : undefined}
                          className={`subtab-btn ${
                            activeElectricalCalcTab === key
                              ? "subtab-active-electrical"
                              : ""
                          } ${blocked ? "opacity-40 cursor-not-allowed" : ""}`}
                        >
                          <span>{label}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={refreshCalcsFromEquipment}
                      title={`Force Wire Size, Conduit Schedule/Table, Voltage Drop, and Load Schedule to re-derive from Equipment Details right now — sync mode itself lives in Tools > Settings > User Interface Settings (currently ${(projectInfo.calcSyncMode || "auto").toUpperCase()})`}
                      className="flex items-center gap-1.5 px-2.5 py-1 border rounded-lg text-[10px] font-mono transition-all ml-auto shrink-0 bg-surface-2 border-border text-ink-muted hover:bg-accent-tint hover:border-accent/40 hover:text-accent"
                    >
                      <FolderSync className="w-3 h-3" />
                      <span>Refresh Now</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDeleteConfirm("reset-electrical-inputs", handleResetElectricalInputs)}
                      title={confirmDeleteKey === "reset-electrical-inputs"
                        ? "Click again to confirm — this can be undone with Ctrl+Z"
                        : "Clear Equipment Details and all derived OCPD, Wire Sizer, Conduit Schedule, Load Schedule, and Voltage Drop data"
                      }
                      className={`flex items-center gap-1.5 px-2.5 py-1 border rounded-lg text-[10px] font-mono transition-all shrink-0 ${
                        confirmDeleteKey === "reset-electrical-inputs"
                          ? "bg-danger text-white border-danger"
                          : "bg-surface-2 border-border text-ink-muted hover:bg-danger-tint hover:border-danger/40 hover:text-danger"
                      }`}
                    >
                      <RefreshCcw className="w-3 h-3" />
                      <span>{confirmDeleteKey === "reset-electrical-inputs" ? "Click again to confirm" : "Reset Inputs"}</span>
                    </button>
                  </div>

                  {/* CONTENT */}
                  <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                  {activeElectricalCalcTab === "inputs" ? (
                    <div className="flex-1 min-h-0 relative overflow-hidden">
                      <div className="h-full overflow-y-auto p-5 font-mono">
                        <Card className="w-full space-y-4">
                          <SectionTitle>
                            Equipment Details
                          </SectionTitle>
                          {equipmentIncomplete && (
                            <div className="flex items-center gap-2 px-3 py-2 bg-danger-tint text-danger border border-danger/20 rounded font-mono text-xs">
                              <AlertTriangle className="w-4 h-4 shrink-0" />
                              <span>Fill in every highlighted required field (Voltage, Poles) before continuing to OCPD, Wire Size, Load Schedule, or Voltage Drop.</span>
                            </div>
                          )}
                          {equipmentLayout && (
                            <EquipmentTagList
                              layout={equipmentLayout}
                              layouts={layouts}
                              selectedLayoutIndex={equipmentIdx}
                              updateLayouts={updateLayouts}
                              saveLispToDisk={saveLispToDisk}
                            />
                          )}
                        </Card>
                      </div>
                      {renderCalcTabNav()}
                    </div>
                  ) : activeElectricalCalcTab === "ocpd" ? (
                    // Left ~2/3: OCPD inputs, scrollable. Right 1/3: OCPD preview, sticky —
                    // read straight from the layout's saved ocpdCalculations (persisted data, not
                    // live component state), so no portal is needed for this tab.
                    <div className="flex-1 min-h-0 flex overflow-hidden">
                      <div className="flex-[2] min-w-0 overflow-y-auto p-4">
                        {ocpdLayout ? (
                          <OcpdSizer
                            layout={ocpdLayout}
                            layouts={layouts}
                            selectedLayoutIndex={ocpdIdx}
                            updateLayouts={updateLayouts}
                            saveLispToDisk={saveLispToDisk}
                            projectInfo={projectInfo}
                            updateProjectInfo={updateProjectInfo}
                            compact={true}
                            hideCombinedPreview={true}
                          />
                        ) : emptySheetState("No E-03 / E-03.x sheet available.")}
                      </div>

                      <div className="flex-1 min-w-[320px] max-w-[640px] shrink-0 border-l border-border bg-surface-2/40 flex flex-col overflow-hidden relative">
                        <div className="px-4 pt-4 pb-3 border-b border-border/60 shrink-0">
                          <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">OCPD Preview</span>
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4">
                          {ocpdLayout && (ocpdLayout.ocpdCalculations || []).length > 0 ? (
                            <div className="preview-card border rounded-xl flex flex-col gap-2 shadow-xl shrink-0 p-2.5">
                              <div className="bg-surface-2 border border-border rounded-xl font-mono text-xs text-ink leading-relaxed tracking-wide select-all p-2.5">
                                <pre className="whitespace-pre-wrap">{(ocpdLayout.ocpdCalculations || []).map(c => c.outputs.plainSummaryText).join('\n\n')}</pre>
                              </div>
                            </div>
                          ) : emptySheetState("No OCPD calculation applied yet.")}
                        </div>
                        {renderCalcTabNav()}
                      </div>
                    </div>
                  ) : activeElectricalCalcTab === "wiresize" ? (
                    // Left ~2/3: Wire Sizer inputs + Conduit Schedule, scrollable. Right 1/3: Wire
                    // Size preview, sticky (WireSizer portals its preview column into
                    // wireSizerPreviewEl below) so it stays visible no matter how far the left
                    // side is scrolled.
                    <div className="flex-1 min-h-0 flex overflow-hidden">
                      <div className="flex-[2] min-w-0 overflow-y-auto p-4 flex flex-col gap-4">
                        {wiresizeLayout ? (
                          <WireSizer
                            layout={wiresizeLayout}
                            layouts={layouts}
                            selectedLayoutIndex={wiresizeIdx}
                            updateLayouts={updateLayouts}
                            saveLispToDisk={saveLispToDisk}
                            codeStandard={projectInfo.codeStandard || "NEC"}
                            necYear={projectInfo.necYear || 2023}
                            maxAmbientTemp={projectInfo.maxAmbientTemp}
                            onNavigateToMaxAmbientTemp={navigateToMaxAmbientTemp}
                            onMaxAmbientTempChange={testerSlug ? (v => updateProjectInfo({ ...projectInfo, maxAmbientTemp: v })) : undefined}
                            ocpdCalculations={ocpdLayout?.ocpdCalculations}
                            previewPortalEl={wireSizerPreviewEl}
                            previewSection="wiresize"
                          />
                        ) : emptySheetState("No E-03 / E-03.x sheet available.")}

                        {conduitLayout && (
                          <div className="border-t border-border/60 pt-4">
                            <ConduitSchedule
                              layout={conduitLayout}
                              layouts={layouts}
                              selectedLayoutIndex={conduitIdx}
                              updateLayouts={updateLayouts}
                              saveLispToDisk={saveLispToDisk}
                            />
                          </div>
                        )}
                      </div>

                      {/* Sticky preview pane — flex-1 against the left's flex-[2] gives it exactly
                          1/3 of the tab width, own scrollbar, always visible regardless of how far
                          the left side is scrolled */}
                      <div className="flex-1 min-w-[320px] max-w-[640px] shrink-0 border-l border-border bg-surface-2/40 flex flex-col overflow-hidden relative">
                        <div className="px-4 pt-4 pb-3 border-b border-border/60 shrink-0">
                          <span className="text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">Wire Size Preview</span>
                        </div>
                        <div ref={setWireSizerPreviewEl} className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4">
                          {!wiresizeLayout && emptySheetState("No E-03 / E-03.x sheet available.")}
                        </div>
                        {renderCalcTabNav()}
                      </div>
                    </div>
                  ) : activeElectricalCalcTab === "conduit" ? (
                    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
                        {conduitLayout ? (
                          <>
                            <ConduitSchedule
                              layout={conduitLayout}
                              layouts={layouts}
                              selectedLayoutIndex={conduitIdx}
                              updateLayouts={updateLayouts}
                              saveLispToDisk={saveLispToDisk}
                            />
                            {ocpdLayout && (
                              <div className="border-t border-border/60 pt-4 mt-2">
                                <OcpdSizer
                                  layout={ocpdLayout}
                                  layouts={layouts}
                                  selectedLayoutIndex={ocpdIdx}
                                  updateLayouts={updateLayouts}
                                  saveLispToDisk={saveLispToDisk}
                                  projectInfo={projectInfo}
                                  updateProjectInfo={updateProjectInfo}
                                  compact={true}
                                />
                              </div>
                            )}
                          </>
                        ) : emptySheetState("No E-03 / E-03.x sheet available.")}
                      </div>
                    </div>
                  ) : activeElectricalCalcTab === "loadschedule" ? (
                    <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
                      <div className="flex-1 min-h-0 overflow-y-auto p-4">
                        {loadScheduleLayout ? (
                          <PanelLoadSchedule
                            layout={loadScheduleLayout}
                            layouts={layouts}
                            selectedLayoutIndex={loadScheduleIdx}
                            updateLayouts={updateLayouts}
                            saveLispToDisk={saveLispToDisk}
                            onNavigateToSheet={setActiveLoadScheduleCalcSheet}
                          />
                        ) : emptySheetState("No E-03.x sheet available.")}
                      </div>
                      {renderCalcTabNav()}
                    </div>
                  ) : activeElectricalCalcTab === "voltagedrop" ? (
                    <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
                      <div className="flex-1 min-h-0 overflow-y-auto p-4">
                        {voltageDropLayout ? (
                          <VoltageDropSchedule
                            layout={voltageDropLayout}
                            layouts={layouts}
                            selectedLayoutIndex={voltageDropIdx}
                            updateLayouts={updateLayouts}
                            saveLispToDisk={saveLispToDisk}
                            onNavigateToSheet={setActiveVoltageDropCalcSheet}
                          />
                        ) : emptySheetState("No E-03.x sheet available.")}
                      </div>
                      {renderCalcTabNav()}
                    </div>
                  ) : null}
                  </div>
                </div>
                  );
                })() : activeWorkspaceTab === "lisp" ? (
                <div className="flex flex-col flex-1 min-h-0 bg-surface-2">
                  {/* LISP / JSON sub-tab toggle */}
                  <div className="border-b border-border bg-surface-2/90 flex items-center gap-1.5 px-4 pt-2 shrink-0">
                    {isSubTabVisible("lisp", "lisp") && (
                      <button
                        onClick={() => setLispSubTab("lisp")}
                        className={`px-3 py-1.5 text-[11px] font-semibold rounded-t-lg font-mono tracking-wider flex items-center gap-1.5 transition-all ${
                          lispSubTab === "lisp"
                            ? "bg-surface-2 text-accent border border-b-0 border-border"
                            : "text-accent hover:bg-hover-tint hover:text-hover"
                        }`}
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                        LISP CODE
                      </button>
                    )}
                    {isSubTabVisible("lisp", "json") && (
                      <button
                        onClick={() => setLispSubTab("json")}
                        className={`px-3 py-1.5 text-[11px] font-semibold rounded-t-lg font-mono tracking-wider flex items-center gap-1.5 transition-all ${
                          lispSubTab === "json"
                            ? "bg-surface-2 text-accent border border-b-0 border-border"
                            : "text-accent hover:bg-hover-tint hover:text-hover"
                        }`}
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                        JSON CONFIG
                      </button>
                    )}
                  </div>

                  {lispSubTab === "json" ? (
                    <div className="flex flex-1 min-h-0">
                      {/* File list */}
                      <div className="w-48 shrink-0 border-r border-border bg-surface-2/60 overflow-y-auto">
                        {configFiles.map(f => (
                          <button
                            key={f}
                            onClick={() => setActiveConfigFile(f)}
                            className={`w-full text-left px-3 py-2 text-[11px] font-mono border-b border-border transition-all ${
                              activeConfigFile === f
                                ? "bg-ok-tint/40 text-ok"
                                : "text-ink-muted hover:bg-surface-2 hover:text-ink"
                            }`}
                          >
                            {f}
                          </button>
                        ))}
                        {configFiles.length === 0 && (
                          <div className="p-3 text-[10px] text-ink-muted font-mono">Loading config files…</div>
                        )}
                      </div>
                      {/* Raw JSON editor */}
                      <div className="flex flex-col flex-1 min-h-0">
                        <div className="border-b border-border bg-surface-2/90 flex items-center justify-between px-4 py-2.5 shrink-0">
                          <span className="text-[11px] font-mono font-semibold text-ink">{activeConfigFile || "—"}</span>
                          <div className="flex gap-2 items-center">
                            {configSaveStatus !== "idle" && (
                              <span className={`px-2 py-0.5 text-[9px] rounded font-mono ${
                                configSaveStatus === "saving" ? "bg-gold/10 text-gold border border-gold/20" :
                                configSaveStatus === "saved" ? "bg-ok/10 text-ok border border-ok/20" :
                                "bg-danger/10 text-danger border-danger/20"
                              }`}>
                                {configSaveStatus === "saving" ? "Saving..." : configSaveStatus === "saved" ? "Saved!" : "Failed"}
                              </span>
                            )}
                            <Button onClick={saveConfigFileToDisk} disabled={!activeConfigFile} className="inline-flex items-center gap-1.5">
                              <Save className="w-3.5 h-3.5" />
                              <span>Save to Disk</span>
                            </Button>
                          </div>
                        </div>
                        {configFileError && (
                          <div className="px-4 py-2 text-[11px] font-mono text-danger bg-danger-tint border-b border-danger/40">{configFileError}</div>
                        )}
                        <textarea
                          value={configFileContent}
                          onChange={e => setConfigFileContent(e.target.value)}
                          spellCheck={false}
                          className="flex-1 min-h-0 p-4 font-mono text-[11px] bg-page text-ink leading-relaxed resize-none focus:outline-none"
                        />
                      </div>
                    </div>
                  ) : (
                <div className="flex flex-col flex-1 min-h-0 bg-surface-2">
                  {/* Editor Header / File Static Header */}
                  <div className="border-b border-border bg-surface-2/90 flex items-center justify-between px-4 py-2.5 shrink-0">
                    <div className="flex gap-1.5 items-center text-[11px] font-mono font-semibold text-ink">
                      <FileCode2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>generate_sheets.lsp</span>
                      <span
                        className="px-2 py-0.5 text-[10px] bg-accent-tint text-accent border border-accent/20 rounded font-bold"
                        title="The command this project's .lsp registers in BricsCAD — type this (not a bare MAIN) once the file is loaded"
                      >
                        {projectMainCommand(projectInfo.projectName, appMode === "developer")}
                      </span>
                    </div>

                    <div className="flex gap-2 items-center">
                      {saveStatus !== "idle" && (
                        <span className={`px-2 py-0.5 text-[9px] rounded font-mono ${
                          saveStatus === "saving" ? "bg-gold/10 text-gold border border-gold/20" :
                          saveStatus === "saved" ? "bg-ok/10 text-ok border border-ok/20" :
                          "bg-danger/10 text-danger border-danger/20"
                        }`}>
                          {saveStatus === "saving" ? "Saving..." :
                           saveStatus === "saved" ? "Saved!" :
                           "Failed"}
                        </span>
                      )}
                      <Button
                        onClick={() => saveLispToDisk(layouts)}
                        className="inline-flex items-center gap-1.5"
                        title="Save changes directly to generate_sheets.lsp on disk"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>Save to Disk</span>
                      </Button>
                      <button
                        onClick={handleCopyCode}
                        className="flex items-center gap-1.5 px-3 py-1 bg-surface-2 hover:bg-surface-2 text-ink rounded border border-border/40 font-medium text-xs font-mono transition-all active:scale-95"
                      >
                        {copied ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-ok" />
                            <span className="text-ok font-bold">Copied!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy Code</span>
                          </>
                        )}
                      </button>
                      <button
                        onClick={handleDownloadLisp}
                        className="flex items-center gap-1.5 px-3 py-1 bg-surface-2 hover:bg-surface-2 text-ink rounded border border-border/40 font-medium text-xs font-mono transition-all active:scale-95"
                        title="Download generate_sheets.lsp"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                      <button
                        onClick={handleDownloadPythonController}
                        className="flex items-center gap-1.5 px-3 py-1 bg-surface-2 hover:bg-surface-2 text-ink rounded border border-border/40 font-medium text-xs font-mono transition-all active:scale-95"
                        title="Download a Python (pywin32) script that drives a locally installed desktop BricsCAD to load this .lsp and save a real .dwg + PDF. Run it on the machine that has BricsCAD installed, in the same folder as the downloaded .lsp file."
                      >
                        <Cpu className="w-3.5 h-3.5" />
                        <span>DWG Script</span>
                      </button>
                    </div>
                  </div>

                  {/* Code Editor Body */}
                  <div ref={codeEditorRef} className="flex-1 p-4 font-mono text-[11px] overflow-y-auto bg-page text-ink leading-relaxed scrollbar-thin scrollbar-thumb-border select-text selection:bg-surface-2 min-h-0">
                    <div className="space-y-1">
                      {activeCode.split("\n").map((line, idx) => (
                        <div key={idx} className="flex hover:bg-surface-2/40 px-1 rounded">
                          <span className="w-8 opacity-25 select-none shrink-0 text-right pr-3 text-[10px] border-r border-border mr-3">{idx + 1}</span>
                          <span className="whitespace-pre">{line}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Helpful Command Instructions Block */}
                  <div className="p-3.5 bg-surface border-t border-border text-[11px] text-ink-muted shrink-0">
                    <div>
                      <p className="font-semibold text-ink mb-1">To load this layout manager directly in BricsCAD:</p>
                      <ol className="list-decimal list-inside pl-1 space-y-1">
                        <li>Make sure the sheet sequence is correct in the panel.</li>
                        <li>Click <span className="text-ok font-semibold">Save to Disk</span> (writes to generate_sheets.lsp).</li>
                        <li>In BricsCAD, type <code className="text-indigo-600 dark:text-indigo-400 font-mono">{projectReloadCommand(projectInfo.projectName, appMode === "developer")}</code> to reload the file.</li>
                        <li>Type <code className="text-indigo-600 dark:text-indigo-400 font-mono">{projectMainCommand(projectInfo.projectName, appMode === "developer")}</code> to execute the drawings layout preparation.</li>
                      </ol>
                    </div>
                  </div>
                </div>
                  )}
                </div>
              ) : activeWorkspaceTab === "aerial" ? (
                <AerialViewTab
                  projectInfo={projectInfo}
                  layouts={layouts}
                  updateLayouts={updateLayouts}
                  sheets={["G-01"]}
                  title="Map View"
                />
              ) : activeWorkspaceTab === "sld" ? (
                /* SLD — E-03 equipment drawn with the sldSymbols.json blocks, exportable as DXF */
                <SldGeneratorTab layouts={layouts} projectInfo={projectInfo} />
              ) : activeWorkspaceTab === "siteplan" ? (
                /* SITE PLAN — A-01's aerial site plan image + markups (aerialView.json SITE PLAN MAP target) */
                <AerialViewTab
                  key="siteplan"
                  projectInfo={projectInfo}
                  layouts={layouts}
                  updateLayouts={updateLayouts}
                  sheets={["A-01"]}
                  title="Site Plan"
                />
              ) : activeWorkspaceTab === "settings" ? (
                <div className="flex flex-col flex-1 min-h-0 bg-surface-2 overflow-y-auto">
                  {/* SETTINGS SUB-NAVIGATION BAR — gold pill (nested/secondary tier, vs. maroon on the main tab bar) */}
                  <div className="flex items-center gap-2 p-3 bg-surface-2/90 border-b border-border shrink-0 overflow-x-auto">
                    {/* Users / Modules / UAT Report / Manage Admins are Developer Mode only — UAT
                        access management stays exclusive to the root "/" instance, never exposed
                        to a regular logged-in Admin (see appMode/isRoleAdmin above). */}
                    {appMode === "developer" && (
                      <>
                    <button
                      type="button"
                      onClick={() => setActiveSettingsSubTab("links")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all cursor-pointer active:scale-95 flex items-center gap-1.5 ${activeSettingsSubTab === "links"
                        ? "option-block-opened"
                        : "bg-surface-2 text-ink-muted border border-border option-block-hovered"
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      Users
                      {managedUsers.length > 0 && (
                        <span className="text-[9px] bg-[var(--tab-accent)] text-white rounded-full px-1.5 min-w-[16px] text-center font-bold">{managedUsers.length}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSettingsSubTab("modules")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all cursor-pointer active:scale-95 flex items-center gap-1.5 ${activeSettingsSubTab === "modules"
                        ? "option-block-opened"
                        : "bg-surface-2 text-ink-muted border border-border option-block-hovered"
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Modules
                      <span className="text-[9px] bg-[var(--tab-accent)] text-white rounded-full px-1.5 min-w-[16px] text-center font-bold">{uatModules.length}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSettingsSubTab("projectinfo")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all cursor-pointer active:scale-95 flex items-center gap-1.5 ${activeSettingsSubTab === "projectinfo"
                        ? "option-block-opened"
                        : "bg-surface-2 text-ink-muted border border-border option-block-hovered"
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      UAT Report
                    </button>
                    <button
                      type="button"
                      onClick={() => { setManageAdminsError(null); setEditingAdminId(null); setActiveSettingsSubTab("admins"); }}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all cursor-pointer active:scale-95 flex items-center gap-1.5 ${activeSettingsSubTab === "admins"
                        ? "option-block-opened"
                        : "bg-surface-2 text-ink-muted border border-border option-block-hovered"
                      }`}
                    >
                      <Shield className="w-3.5 h-3.5" />
                      Manage Admins
                      {adminAccounts.length > 0 && (
                        <span className="text-[9px] bg-[var(--tab-accent)] text-white rounded-full px-1.5 min-w-[16px] text-center font-bold">{adminAccounts.length}</span>
                      )}
                    </button>
                    </>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveSettingsSubTab("themes")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all cursor-pointer active:scale-95 flex items-center gap-1.5 ${activeSettingsSubTab === "themes"
                        ? "option-block-opened"
                        : "bg-surface-2 text-ink-muted border border-border option-block-hovered"
                      }`}
                    >
                      <Palette className="w-3.5 h-3.5" />
                      Theme Color Presets (8 Variants)
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSettingsSubTab("ui")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all cursor-pointer active:scale-95 flex items-center gap-1.5 ${activeSettingsSubTab === "ui"
                        ? "option-block-opened"
                        : "bg-surface-2 text-ink-muted border border-border option-block-hovered"
                      }`}
                    >
                      <Settings className="w-3.5 h-3.5" />
                      User Interface Settings
                    </button>
                  </div>

                  {activeSettingsSubTab === "links" ? (
                    /* SUB-SECTION: USERS — each user gets a generated link (yoursite.com/p/<slug>)
                       that opens straight into their own workspace, scoped to whichever UAT
                       module was picked at creation time (see src/config/uatModules.json and
                       testerVisibleTabs above). Role (Admin/Designer/Engineer/QC/...) is mostly a
                       descriptive label, EXCEPT Role="Admin" specifically — that bypasses the
                       assigned Module's tab restriction entirely (see isRoleAdmin). One user's
                       link can hold multiple named projects. Server-side list here is separate
                       from the localStorage-only Saved Projects in the Tools sidebar — this one
                       is shared across whoever opens this same deployment, and only reloads on
                       mount or after an add/edit/delete here — click Refresh to pick up changes
                       made elsewhere (e.g. a tester actively working in their own tab). */
                    <div className="p-6 space-y-6">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-mono font-bold text-ink uppercase flex items-center gap-2">
                          <Users className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                          Users
                        </h3>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={loadServerProjects}
                            disabled={serverProjectsLoading}
                            className="flex items-center gap-1.5 text-[10px] text-ink-muted hover:text-ink font-mono font-bold disabled:opacity-50"
                            title="Reload this table from the server"
                          >
                            <RefreshCcw className={`w-3 h-3 ${serverProjectsLoading ? "animate-spin" : ""}`} />
                            Refresh
                          </button>
                          {editingTesterSlug && (
                            <button
                              type="button"
                              onClick={handleCancelTesterEdit}
                              className="text-[10px] text-ink-muted hover:text-ink font-mono font-bold"
                            >
                              Cancel Edit
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Add User Form — repurposed into an edit form (see editingTesterSlug) when
                          the Users table's Edit/pencil button is clicked. */}
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!newTesterName.trim()) return;
                          if (editingTesterSlug) {
                            await handleUpdateTester(editingTesterSlug, {
                              ownerName: newTesterName.trim(),
                              role: newTesterRole,
                              moduleId: newTesterModuleId
                            });
                            handleCancelTesterEdit();
                            return;
                          }
                          const link = await generateTesterLink(newTesterName, newTesterModuleId, newTesterRole);
                          if (!link) { window.alert("Couldn't add this user — try a different name."); return; }
                          await copyTextToClipboard(link);
                          window.alert(`Link for ${newTesterName.trim()} (copied to clipboard):\n${link}`);
                          setNewTesterName("");
                        }}
                        className="bg-surface-2/60 p-4 rounded-xl border border-border flex gap-3 items-end"
                      >
                        <div className="flex-1">
                          <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1">Name</label>
                          <input
                            type="text"
                            value={newTesterName}
                            onChange={(e) => setNewTesterName(e.target.value)}
                            className="w-full bg-surface-2 border border-border px-3 py-2 rounded-lg text-ink font-mono text-xs focus:border-purple-500 focus:outline-none"
                          />
                        </div>
                        <div className="w-36">
                          <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1">Role</label>
                          <select
                            value={newTesterRole}
                            onChange={(e) => setNewTesterRole(e.target.value)}
                            title="Admin bypasses the Module's tab restriction entirely and unlocks every tab — every other role is a descriptive label only, and stays restricted to whatever Module allows"
                            className="w-full bg-surface-2 border border-border px-3 py-2 rounded-lg text-ink font-mono text-xs focus:border-purple-500 focus:outline-none"
                          >
                            {USER_ROLE_OPTIONS.map(r => (
                              <option key={r} value={r}>{r}</option>
                            ))}
                          </select>
                        </div>
                        <div className="w-56">
                          <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1">Module</label>
                          <select
                            value={newTesterModuleId}
                            onChange={(e) => setNewTesterModuleId(e.target.value)}
                            title={uatModules.find(m => m.id === newTesterModuleId)?.description || ""}
                            className="w-full bg-surface-2 border border-border px-3 py-2 rounded-lg text-ink font-mono text-xs focus:border-purple-500 focus:outline-none"
                          >
                            {uatModules.map(m => (
                              <option key={m.id} value={m.id}>{m.name}</option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="submit"
                          className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-mono font-bold flex items-center gap-1.5 shadow-md shadow-purple-600/20"
                        >
                          {editingTesterSlug ? <Check className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                          {editingTesterSlug ? "Save Changes" : "Add User"}
                        </button>
                      </form>

                      {/* Users Table */}
                      <div className="border border-border rounded-xl overflow-hidden bg-surface-2/40">
                        <table className="w-full text-left font-mono text-xs">
                          <thead>
                            <tr className="bg-surface-2 border-b border-border text-[10px] text-ink-muted uppercase font-bold">
                              <th className="py-2.5 px-4">User</th>
                              <th className="py-2.5 px-4">Role</th>
                              <th className="py-2.5 px-4">Module</th>
                              <th className="py-2.5 px-4">Projects (Inputs + LISP)</th>
                              <th className="py-2.5 px-4">Last Updated</th>
                              <th className="py-2.5 px-4 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {managedUsers.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="py-4 px-4 text-ink-muted italic text-center">
                                  No users yet — fill in a name above and click "Add User".
                                </td>
                              </tr>
                            ) : (
                              managedUsers.map(p => {
                                const mod = uatModules.find(m => m.id === p.moduleId);
                                return (
                                  <tr key={p.slug} className="border-b border-border/60 hover:bg-surface-2/40 align-top">
                                    <td className="py-2.5 px-4 text-ink">{p.ownerName || p.slug}</td>
                                    <td className="py-2.5 px-4 text-purple-600 dark:text-purple-400 font-bold">{p.role || "—"}</td>
                                    <td className="py-2.5 px-4">
                                      <span className="px-2 py-0.5 text-[9px] bg-accent-tint text-accent border border-accent/20 rounded" title={mod?.description || p.moduleId}>
                                        {mod?.name || p.moduleId || "—"}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-4">
                                      <div className="flex flex-wrap gap-1">
                                        {p.projects.length === 0 ? (
                                          <span className="text-ink-muted italic">none yet</span>
                                        ) : (
                                          p.projects.map(proj => {
                                            const deleteKey = `user-project:${p.slug}:${proj.id}`;
                                            return (
                                              <span key={proj.id} className="inline-flex items-center rounded border border-border bg-surface-2 overflow-hidden">
                                                <button
                                                  type="button"
                                                  onClick={() => handleLoadServerProject(p.slug, proj.id, p.moduleId)}
                                                  className="px-2 py-0.5 text-[10px] hover:text-accent"
                                                  title={`Open "${proj.name || "Untitled Project"}" here to review its Inputs and LISP Code tabs`}
                                                >
                                                  {proj.name || "Untitled Project"}
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => requestDeleteConfirm(deleteKey, () => handleDeleteUserProject(p.slug, proj.id))}
                                                  title={confirmDeleteKey === deleteKey ? "Click again to confirm — this cannot be undone" : `Delete "${proj.name || "Untitled Project"}" (e.g. a leftover duplicate)`}
                                                  className={`px-1 py-0.5 border-l border-border transition-all ${
                                                    confirmDeleteKey === deleteKey ? "bg-danger text-white" : "text-ink-muted hover:text-danger hover:bg-danger/10"
                                                  }`}
                                                >
                                                  <X className="w-2.5 h-2.5" />
                                                </button>
                                              </span>
                                            );
                                          })
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-4 text-ink-muted">{p.updatedAt ? new Date(p.updatedAt).toLocaleString() : "—"}</td>
                                    <td className="py-2.5 px-4 text-right">
                                      <div className="flex items-center justify-end gap-1">
                                        <button
                                          onClick={() => handleStartEditTester(p)}
                                          className={`p-1 rounded transition-all ${editingTesterSlug === p.slug
                                            ? "bg-accent text-white"
                                            : "text-ink-muted hover:text-accent"
                                          }`}
                                          title={`Edit ${p.ownerName || p.slug}`}
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          onClick={async () => {
                                            const link = `${await resolveShareOrigin()}/p/${p.slug}`;
                                            await copyTextToClipboard(link);
                                            window.alert(`Link (copied to clipboard):\n${link}`);
                                          }}
                                          className="p-1 text-ink-muted hover:text-accent rounded"
                                          title="Copy this user's link again"
                                        >
                                          <Copy className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          onClick={() => requestDeleteConfirm(`tester:${p.slug}`, () => handleDeleteServerProject(p.slug, p.ownerName || p.slug))}
                                          className={`p-1 rounded transition-all ${confirmDeleteKey === `tester:${p.slug}`
                                            ? "bg-danger text-white"
                                            : "text-ink-muted hover:text-danger"
                                          }`}
                                          title={confirmDeleteKey === `tester:${p.slug}`
                                            ? "Click again to confirm — this cannot be undone"
                                            : "Delete this user and all their project data"
                                          }
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : activeSettingsSubTab === "modules" ? (
                    /* SUB-SECTION: MODULES — the UAT module catalog (name, detail, which tabs/
                       sub-tabs it exposes, how many users currently use it) with edit/delete per
                       module, plus the form to add a new one (or edit an existing one — see
                       editingModuleId/handleStartEditModule) below. Reads/writes
                       src/config/uatModules.json via the app's existing generic config-file API
                       (see handleSaveModule / handleDeleteModule). */
                    <div className="p-6 space-y-6">
                      <div>
                        <h3 className="text-sm font-mono font-bold text-ink uppercase flex items-center gap-2">
                          <Layers className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                          Modules
                        </h3>
                      </div>

                      <div className="space-y-2">
                        <label className="block text-[10px] font-mono text-ink-muted uppercase">Existing Modules</label>
                        {uatModules.map(m => {
                          const usedByCount = managedUsers.filter(p => p.moduleId === m.id).length;
                          return (
                            <div key={m.id} className="flex items-start justify-between gap-3 p-2.5 rounded-lg border border-border bg-surface-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-mono font-bold text-ink">{m.name}</span>
                                  <span className="text-[9px] text-ink-muted">({usedByCount} user{usedByCount === 1 ? "" : "s"})</span>
                                </div>
                                {m.description && (
                                  <p className="text-[10px] text-ink-muted mt-0.5">{m.description}</p>
                                )}
                                <div className="flex flex-wrap gap-1 mt-1.5">
                                  {m.visibleTabs.map(t => {
                                    const restrictedSubs = m.visibleSubTabs?.[t];
                                    const subLabels = restrictedSubs?.map(s => UAT_MODULE_SUB_TAB_OPTIONS[t]?.find(o => o.id === s)?.label || s);
                                    return (
                                      <span
                                        key={t}
                                        className="px-1.5 py-0.5 text-[9px] bg-accent-tint text-accent border border-accent/20 rounded"
                                        title={subLabels ? `Sub-tabs: ${subLabels.join(", ")}` : undefined}
                                      >
                                        {UAT_MODULE_TAB_OPTIONS.find(o => o.id === t)?.label || t}
                                        {subLabels ? ` (${subLabels.length}/${UAT_MODULE_SUB_TAB_OPTIONS[t]?.length})` : ""}
                                      </span>
                                    );
                                  })}
                                </div>
                                {(m.bricscadEntities?.length || (m.requiredSections && m.requiredSections.length < m.visibleTabs.length)) ? (
                                  <div className="flex flex-wrap gap-1 mt-1.5 pt-1.5 border-t border-border/40">
                                    {m.requiredSections && m.requiredSections.length < m.visibleTabs.length && (
                                      <span className="px-1.5 py-0.5 text-[9px] bg-gold/10 text-gold border border-gold/20 rounded" title={m.requiredSections.map(t => UAT_MODULE_TAB_OPTIONS.find(o => o.id === t)?.label || t).join(", ")}>
                                        {m.requiredSections.length}/{m.visibleTabs.length} required
                                      </span>
                                    )}
                                    {m.bricscadEntities?.map(entity => (
                                      <span key={entity} className="px-1.5 py-0.5 text-[9px] bg-ok/10 text-ok border border-ok/20 rounded">
                                        {entity}
                                      </span>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {confirmDeleteKey === `module:${m.id}` && (
                                  <span className="text-[9px] text-danger font-bold whitespace-nowrap">
                                    {usedByCount > 0 ? `${usedByCount} user${usedByCount === 1 ? "" : "s"} affected — click again` : "Click again to confirm"}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handlePreviewModule(m)}
                                  className="p-1.5 rounded transition-all text-ink-muted hover:text-ok"
                                  title={`Preview this module's tester experience — opens in a new tab (reuses the same preview tester each time)`}
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleStartEditModule(m)}
                                  className={`p-1.5 rounded transition-all ${editingModuleId === m.id
                                    ? "bg-accent text-white"
                                    : "text-ink-muted hover:text-accent"
                                  }`}
                                  title={`Edit "${m.name}"`}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => requestDeleteConfirm(`module:${m.id}`, () => handleDeleteModule(m.id))}
                                  className={`p-1.5 rounded transition-all ${confirmDeleteKey === `module:${m.id}`
                                    ? "bg-danger text-white"
                                    : "text-ink-muted hover:text-danger"
                                  }`}
                                  title={confirmDeleteKey === `module:${m.id}` ? "Click again to confirm — this cannot be undone" : `Delete "${m.name}"`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="bg-surface-2/60 p-4 rounded-xl border border-border space-y-3">
                        <div className="flex items-center justify-between">
                          <label className="block text-[10px] font-mono text-ink-muted uppercase">
                            {editingModuleId ? `Editing "${uatModules.find(m => m.id === editingModuleId)?.name || ""}"` : "Add New Module"}
                          </label>
                          {editingModuleId && (
                            <button
                              type="button"
                              onClick={handleCancelModuleForm}
                              className="text-[10px] text-ink-muted hover:text-ink font-mono font-bold"
                            >
                              Cancel Edit
                            </button>
                          )}
                        </div>
                        <div className="flex gap-3">
                          <div className="flex-1">
                            <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1">Module Name</label>
                            <input
                              type="text"
                              value={newModuleName}
                              onChange={(e) => setNewModuleName(e.target.value)}
                              placeholder="e.g. Sheet Manager Review"
                              className="w-full bg-surface-2 border border-border px-3 py-2 rounded-lg text-ink font-mono text-xs focus:border-purple-500 focus:outline-none"
                            />
                          </div>
                          <div className="flex-[2]">
                            <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1">Module Detail</label>
                            <input
                              type="text"
                              value={newModuleDescription}
                              onChange={(e) => setNewModuleDescription(e.target.value)}
                              placeholder="What this module is for, shown to the admin when picking it"
                              className="w-full bg-surface-2 border border-border px-3 py-2 rounded-lg text-ink font-mono text-xs focus:border-purple-500 focus:outline-none"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1.5">Tabs Visible To This Module</label>
                          <div className="flex flex-col gap-2">
                            {UAT_MODULE_TAB_OPTIONS.map(opt => {
                              const subOptions = UAT_MODULE_SUB_TAB_OPTIONS[opt.id];
                              const tabChecked = newModuleTabs.includes(opt.id);
                              const checkedSubTabs = subOptions ? (newModuleSubTabs[opt.id] ?? subOptions.map(s => s.id)) : null;
                              return (
                                <div key={opt.id}>
                                  <label className="flex items-center gap-1.5 text-[11px] text-ink font-mono cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={tabChecked}
                                      onChange={(e) => {
                                        setNewModuleTabs(prev => e.target.checked ? [...prev, opt.id] : prev.filter(t => t !== opt.id));
                                      }}
                                    />
                                    {opt.label}
                                  </label>
                                  {tabChecked && subOptions && (
                                    <div className="flex flex-wrap gap-3 mt-1.5 ml-5 pl-2.5 border-l border-border/60">
                                      {subOptions.map(sub => (
                                        <label key={sub.id} className="flex items-center gap-1.5 text-[10px] text-ink-muted font-mono cursor-pointer">
                                          <input
                                            type="checkbox"
                                            checked={checkedSubTabs!.includes(sub.id)}
                                            onChange={(e) => toggleModuleSubTab(opt.id, sub.id, e.target.checked)}
                                          />
                                          {sub.label}
                                        </label>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1.5" title="Which of the tabs checked above actually need UAT sign-off in the Feedback tab — a tab can be visible to browse without requiring formal verification. Defaults to all of them.">
                            Required For Verification (Feedback Tab)
                          </label>
                          <div className="flex flex-wrap gap-3">
                            {/* Feedback excluded — it reviewing its own sign-off status doesn't
                                mean anything (see the same exclusion in FeedbackTab.tsx). */}
                            {UAT_MODULE_TAB_OPTIONS.filter(opt => opt.id !== "feedback" && newModuleTabs.includes(opt.id)).map(opt => (
                              <label key={opt.id} className="flex items-center gap-1.5 text-[11px] text-ink font-mono cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={newModuleRequiredSections.includes(opt.id)}
                                  onChange={(e) => {
                                    setNewModuleRequiredSections(prev => e.target.checked ? [...prev, opt.id] : prev.filter(t => t !== opt.id));
                                  }}
                                />
                                {opt.label}
                              </label>
                            ))}
                            {newModuleTabs.length === 0 && (
                              <span className="text-[10px] text-ink-muted italic">Check at least one tab above first.</span>
                            )}
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1.5" title="Free-text checklist of BricsCAD drawing elements a tester verifies directly in the CAD file (e.g. Title Block, SLD Diagram, Panel Schedule Table) — shown as its own table in the Feedback tab, independent of what the app actually generates.">
                            BricsCAD Entities To Verify
                          </label>
                          <div className="flex gap-2 mb-2">
                            <input
                              type="text"
                              value={newEntityDraft}
                              onChange={(e) => setNewEntityDraft(e.target.value)}
                              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addModuleEntity(); } }}
                              placeholder="e.g. Title Block"
                              className="flex-1 bg-surface-2 border border-border px-3 py-1.5 rounded-lg text-ink font-mono text-xs focus:border-purple-500 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={addModuleEntity}
                              disabled={!newEntityDraft.trim()}
                              className="px-3 py-1.5 bg-surface-2 hover:bg-surface-2 disabled:opacity-40 disabled:cursor-not-allowed text-ink rounded-lg border border-border/40 font-mono font-bold text-xs transition-all"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {newModuleEntities.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {newModuleEntities.map(entity => (
                                <span key={entity} className="flex items-center gap-1 px-2 py-1 text-[10px] bg-accent-tint text-accent border border-accent/20 rounded font-mono">
                                  {entity}
                                  <button type="button" onClick={() => removeModuleEntity(entity)} title={`Remove "${entity}"`} className="hover:text-danger">
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={handleSaveModule}
                          className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-mono font-bold flex items-center gap-1.5 shadow-md shadow-purple-600/20"
                        >
                          {editingModuleId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                          {editingModuleId ? "Update Module" : "Save Module"}
                        </button>
                      </div>
                    </div>
                  ) : activeSettingsSubTab === "projectinfo" ? (
                    /* SUB-SECTION: UAT REPORT — one row per (tester, project), one column per
                       checklist item the developer picked for that project's UAT module (Settings
                       > Modules' Required Web Sections + BricsCAD Entities). Sign-off is that
                       project's own Feedback tab data (tabFeedback/entityFeedback), not raw Sheet
                       Manager block data — see projectInfoChecklistColumns above. */
                    <div className="p-6 space-y-6">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-mono font-bold text-ink uppercase flex items-center gap-2">
                          <MessageSquare className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                          UAT Report
                        </h3>
                        <button
                          type="button"
                          onClick={() => handleExportEntityReportCsv(filteredProjectInfoRows, projectInfoChecklistColumns)}
                          disabled={filteredProjectInfoRows.length === 0}
                          title="Export the rows currently shown (after filters) as a CSV file"
                          className="px-4 py-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-xs font-mono font-bold flex items-center gap-1.5 shadow-md shadow-purple-600/20"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Export CSV
                        </button>
                      </div>

                      {/* Filters */}
                      <div className="bg-surface-2/60 p-4 rounded-xl border border-border flex gap-3 items-end flex-wrap">
                        <div className="flex-1 min-w-[160px]">
                          <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1 flex items-center gap-1">
                            <Filter className="w-3 h-3" /> User
                          </label>
                          <input
                            type="text"
                            value={projectInfoFilterUser}
                            onChange={(e) => setProjectInfoFilterUser(e.target.value)}
                            placeholder="Filter by user..."
                            className="w-full bg-surface-2 border border-border px-3 py-2 rounded-lg text-ink font-mono text-xs focus:border-purple-500 focus:outline-none"
                          />
                        </div>
                        <div className="flex-1 min-w-[160px]">
                          <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1 flex items-center gap-1">
                            <Filter className="w-3 h-3" /> Project Name
                          </label>
                          <input
                            type="text"
                            value={projectInfoFilterProject}
                            onChange={(e) => setProjectInfoFilterProject(e.target.value)}
                            placeholder="Filter by project name..."
                            className="w-full bg-surface-2 border border-border px-3 py-2 rounded-lg text-ink font-mono text-xs focus:border-purple-500 focus:outline-none"
                          />
                        </div>
                        {(projectInfoFilterUser || projectInfoFilterProject) && (
                          <button
                            type="button"
                            onClick={() => { setProjectInfoFilterUser(""); setProjectInfoFilterProject(""); }}
                            className="px-3 py-2 bg-surface-2 border border-border hover:border-danger hover:text-danger text-ink-muted rounded-lg text-xs font-mono font-bold transition-all"
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      {/* Table — wide (one column per checklist item), so it scrolls horizontally
                          inside its own container rather than the page. */}
                      <div className="border border-border rounded-xl overflow-x-auto bg-surface-2/40">
                        <table className="text-left font-mono text-xs" style={{ minWidth: "100%" }}>
                          <thead>
                            <tr className="bg-surface-2 border-b border-border text-[10px] text-ink-muted uppercase font-bold">
                              <th className="py-2.5 px-4 whitespace-nowrap sticky left-0 bg-surface-2 z-10">User</th>
                              <th className="py-2.5 px-4 whitespace-nowrap">Project Name</th>
                              {projectInfoChecklistColumns.map(c => (
                                <th key={c.key} className="py-2 px-2.5 whitespace-nowrap text-center" title={c.kind === "tab" ? "Web Section" : "BricsCAD Entity"}>
                                  <div className="text-[9px] text-ink-muted normal-case">{c.kind === "tab" ? "Web Section" : "BricsCAD Entity"}</div>
                                  <div>{c.label}</div>
                                </th>
                              ))}
                              <th className="py-2.5 px-4 whitespace-nowrap">Last Updated</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredProjectInfoRows.length === 0 ? (
                              <tr>
                                <td colSpan={3 + projectInfoChecklistColumns.length} className="py-4 px-4 text-ink-muted italic text-center">
                                  {projectInfoRows.length === 0 ? "No projects yet." : "No rows match these filters."}
                                </td>
                              </tr>
                            ) : (
                              filteredProjectInfoRows.map(r => (
                                <tr key={r.key} className="border-b border-border/60 hover:bg-surface-2/40 align-top">
                                  <td className="py-2.5 px-4 text-ink whitespace-nowrap sticky left-0 bg-[var(--surface)] z-10">{r.user}</td>
                                  <td className="py-2.5 px-4 text-ink whitespace-nowrap">{r.projectName}</td>
                                  {projectInfoChecklistColumns.map(c => {
                                    const status = c.kind === "tab" ? r.tabFeedback[c.id]?.status : r.entityFeedback[c.id]?.status;
                                    return (
                                      <td key={c.key} className="py-2.5 px-2.5 text-center">
                                        {status === "pass" ? <Check className="w-3.5 h-3.5 text-ok inline-block" />
                                          : status === "fail" ? <X className="w-3.5 h-3.5 text-danger inline-block" />
                                          : <span className="text-ink-muted">—</span>}
                                      </td>
                                    );
                                  })}
                                  <td className="py-2.5 px-4 text-ink-muted whitespace-nowrap">{r.updatedAt ? new Date(r.updatedAt).toLocaleString() : "—"}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : activeSettingsSubTab === "ui" ? (
                    /* SUB-SECTION: USER INTERFACE SETTINGS — app-wide UI/workflow preferences
                       that aren't theme colors or UAT access management. Currently just the
                       Electrical Calculations sync mode (moved here from that tab's own sub-nav
                       so it reads as a project setting, not an in-the-moment action button like
                       Refresh Now next to it there) — a natural home for more of these later. */
                    <div className="p-6 space-y-6">
                      <div>
                        <h3 className="text-sm font-mono font-bold text-ink uppercase flex items-center gap-2">
                          <Settings className="w-4 h-4 text-accent" />
                          User Interface Settings
                        </h3>
                        <p className="text-xs text-ink-muted mt-1 font-mono">
                          App-wide interface preferences for this project.
                        </p>
                      </div>

                      <div className="max-w-md">
                        <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider mb-1.5">
                          Electrical Calculations Sync Mode
                        </label>
                        <div
                          className="flex items-center gap-0.5 bg-surface-2 border border-border rounded-lg p-0.5 w-fit"
                          title="Auto: Wire Size, Conduit Schedule/Table, Voltage Drop, and Load Schedule re-derive from Equipment Details as it changes. Manual: they only update when you click Refresh Now (Electrical Calculations tab)."
                        >
                          {(["auto", "manual"] as const).map(mode => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => updateProjectInfo({ ...projectInfo, calcSyncMode: mode })}
                              className={`px-4 py-1.5 rounded font-mono font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${
                                (projectInfo.calcSyncMode || "auto") === mode
                                  ? "option-block-opened"
                                  : "text-ink-muted option-block-hovered"
                              }`}
                            >
                              {mode}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : activeSettingsSubTab === "admins" ? (
                    /* SUB-SECTION: MANAGE ADMINS — Developer Mode / root "/" instance only.
                       Create/rename/reset-password/delete Admin Accounts and copy each one's own
                       /a/<slug> login link (see generateAdminLink/handleCopyAdminLink and the
                       adminSlug login screen this app renders at that route). */
                    <div className="p-6 space-y-6">
                      <div>
                        <h3 className="text-sm font-mono font-bold text-ink uppercase flex items-center gap-2">
                          <Shield className="w-4 h-4 text-accent" />
                          Manage Admins
                        </h3>
                        <p className="text-xs text-ink-muted mt-1 font-mono">
                          Create Admin Accounts and copy each one's own login link.
                        </p>
                      </div>

                      <form
                        onSubmit={e => { e.preventDefault(); handleAddAdmin(); }}
                        className="bg-surface-2/60 border border-border rounded-xl p-3 space-y-2 max-w-md"
                      >
                        <div>
                          <label className="block text-[10px] text-ink-muted uppercase mb-1">Name</label>
                          <input
                            type="text"
                            value={newAdminName}
                            onChange={e => setNewAdminName(e.target.value)}
                            className="w-full bg-surface-2 border border-border focus:border-accent px-2.5 py-1.5 rounded text-ink"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-ink-muted uppercase mb-1">Password (min. 4 characters)</label>
                          <input
                            type="password"
                            value={newAdminPassword}
                            onChange={e => setNewAdminPassword(e.target.value)}
                            className="w-full bg-surface-2 border border-border focus:border-accent px-2.5 py-1.5 rounded text-ink"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-ink-muted uppercase mb-1">Module Access</label>
                          <select
                            value={newAdminModuleId}
                            onChange={e => setNewAdminModuleId(e.target.value)}
                            title={newAdminModuleId ? uatModules.find(m => m.id === newAdminModuleId)?.description || "" : "Unrestricted — sees every tab"}
                            className="w-full bg-surface-2 border border-border focus:border-accent px-2.5 py-1.5 rounded text-ink"
                          >
                            <option value="">Full Access</option>
                            {uatModules.map(m => (
                              <option key={m.id} value={m.id}>{m.name}</option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="submit"
                          className="w-full px-3 py-2 bg-accent hover:bg-accent-bright text-white rounded-lg text-xs font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Add Admin
                        </button>
                      </form>

                      {manageAdminsError && <p className="text-danger px-1">{manageAdminsError}</p>}

                      <div className="space-y-1.5 max-w-md">
                        {adminAccounts.length === 0 ? (
                          <p className="text-ink-muted italic px-1">No admin accounts yet.</p>
                        ) : (
                          adminAccounts.map(a => (
                            <div key={a.id} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface border border-border">
                              {editingAdminId === a.id ? (
                                <div className="flex-1 space-y-1.5">
                                  <input
                                    type="text"
                                    autoFocus
                                    value={editAdminName}
                                    onChange={e => setEditAdminName(e.target.value)}
                                    className="w-full bg-surface-2 border border-accent px-2 py-1 rounded text-ink"
                                    placeholder="Name"
                                  />
                                  <input
                                    type="password"
                                    value={editAdminPassword}
                                    onChange={e => setEditAdminPassword(e.target.value)}
                                    className="w-full bg-surface-2 border border-border px-2 py-1 rounded text-ink"
                                    placeholder="New password (leave blank to keep current)"
                                  />
                                  <select
                                    value={editAdminModuleId}
                                    onChange={e => setEditAdminModuleId(e.target.value)}
                                    title={editAdminModuleId ? uatModules.find(m => m.id === editAdminModuleId)?.description || "" : "Unrestricted — sees every tab"}
                                    className="w-full bg-surface-2 border border-border px-2 py-1 rounded text-ink"
                                  >
                                    <option value="">Full Access</option>
                                    {uatModules.map(m => (
                                      <option key={m.id} value={m.id}>{m.name}</option>
                                    ))}
                                  </select>
                                  <div className="flex justify-end gap-1.5">
                                    <button type="button" onClick={() => setEditingAdminId(null)} className="text-ink-muted hover:text-ink px-2 py-1">
                                      Cancel
                                    </button>
                                    <button type="button" onClick={handleSaveEditAdmin} className="flex items-center gap-1 text-ok font-bold px-2 py-1">
                                      <Check className="w-3.5 h-3.5" /> Save
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div className="flex-1 min-w-0">
                                    <span className="block truncate text-ink font-semibold">{a.name}</span>
                                    <span
                                      className="inline-block mt-0.5 px-1.5 py-0.5 text-[9px] bg-accent-tint text-accent border border-accent/20 rounded"
                                      title={a.moduleId ? uatModules.find(m => m.id === a.moduleId)?.description || a.moduleId : "Unrestricted — sees every tab"}
                                    >
                                      {a.moduleId ? (uatModules.find(m => m.id === a.moduleId)?.name || a.moduleId) : "Full Access"}
                                    </span>
                                  </div>
                                  <button type="button" onClick={() => handleCopyAdminLink(a)} className="text-ink-muted hover:text-accent shrink-0" title="Copy this admin's login link">
                                    <LinkIcon className="w-3.5 h-3.5" />
                                  </button>
                                  <button type="button" onClick={() => handleStartEditAdmin(a)} className="text-ink-muted hover:text-accent shrink-0" title="Rename / reset password / edit access">
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => requestDeleteConfirm(`admin-account:${a.id}`, () => handleDeleteAdmin(a.id))}
                                    className={`shrink-0 transition-all ${confirmDeleteKey === `admin-account:${a.id}` ? "text-danger" : "text-ink-muted hover:text-danger"}`}
                                    title={confirmDeleteKey === `admin-account:${a.id}` ? "Click again to confirm — this cannot be undone" : "Delete this admin account"}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  ) : (
                    /* SUB-SECTION: THEME COLOR PRESETS & CUSTOMIZER */
                    <div className="p-6 space-y-6">
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-sm font-mono font-bold text-ink uppercase flex items-center gap-2">
                            <Palette className="w-4 h-4 text-accent" />
                            Workspace Theme Color Presets & Customizer
                          </h3>
                          <p className="text-xs text-ink-muted mt-1 font-mono">
                            Select one of the 8 curated theme variants or fine-tune your custom color scheme.
                          </p>
                        </div>
                      </div>

                      {/* Presets Grid */}
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                        {THEME_VARIANTS.map(v => {
                          const isActive = themeVariant === v.id;
                          return (
                            <div
                              key={v.id}
                              onClick={() => setThemeVariant(v.id)}
                              className={`p-4 rounded-xl border transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                                isActive
                                  ? "bg-surface-2 border-accent shadow-lg ring-2 ring-accent/30"
                                  : "bg-surface-2/60 border-border hover:border-accent/50 hover:bg-surface-2/80"
                              }`}
                            >
                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-mono font-bold text-ink">{v.name}</span>
                                  {isActive && (
                                    <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-accent text-white uppercase">
                                      Active
                                    </span>
                                  )}
                                </div>
                                <p className="text-[10px] font-mono text-ink-muted leading-tight">{v.description}</p>
                              </div>

                              {/* Color Swatch Bar */}
                              <div className="space-y-1.5 pt-1">
                                <div className="text-[9px] font-mono uppercase text-ink-muted">Color Swatches:</div>
                                <div className="flex items-center gap-1.5">
                                  <div
                                    className="h-6 flex-1 rounded border border-border flex items-center justify-center text-[8px] font-mono font-bold text-white shadow-inner"
                                    style={{ backgroundColor: v.active }}
                                    title={`Active: ${v.active}`}
                                  >
                                    Active
                                  </div>
                                  <div
                                    className="h-6 flex-1 rounded border border-border flex items-center justify-center text-[8px] font-mono font-bold text-white shadow-inner"
                                    style={{ backgroundColor: v.hover }}
                                    title={`Hover: ${v.hover}`}
                                  >
                                    Hover
                                  </div>
                                  <div
                                    className="h-6 flex-1 rounded border border-border flex items-center justify-center text-[8px] font-mono text-white shadow-inner"
                                    style={{ backgroundColor: v.previewBg }}
                                    title={`Preview BG: ${v.previewBg}`}
                                  >
                                    Preview
                                  </div>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setThemeVariant(v.id);
                                }}
                                className={`w-full py-1.5 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer ${
                                  isActive
                                    ? "bg-accent text-white shadow-md"
                                    : "bg-surface-2 text-ink-muted border border-border hover:text-ink hover:border-accent"
                                }`}
                              >
                                {isActive ? "Active Theme" : "Apply Theme"}
                              </button>
                            </div>
                          );
                        })}
                      </div>

                      {/* Custom Color Editor */}
                      <div className="p-5 bg-surface-2/70 border border-border rounded-xl space-y-4">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-mono font-bold text-ink uppercase flex items-center gap-2">
                            <Settings className="w-3.5 h-3.5 text-gold" />
                            Custom Theme Color Fine-Tuning
                          </h4>
                          {themeVariant === "custom" && (
                            <span className="px-2 py-0.5 rounded text-[9px] font-mono font-bold bg-gold text-black uppercase">
                              Custom Mode Active
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono text-ink-muted uppercase">Active Button / Tab Color</label>
                            <div className="flex items-center gap-2">
                              <input
                                type="color"
                                value={themeVariant === "custom" ? customTheme.active : (THEME_VARIANTS.find(v => v.id === themeVariant)?.active || "#4a0700")}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustomTheme(c => ({ ...c, active: val }));
                                  setThemeVariant("custom");
                                }}
                                className="w-9 h-9 rounded cursor-pointer border border-border bg-transparent p-0"
                              />
                              <input
                                type="text"
                                value={themeVariant === "custom" ? customTheme.active : (THEME_VARIANTS.find(v => v.id === themeVariant)?.active || "#4a0700")}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustomTheme(c => ({ ...c, active: val }));
                                  setThemeVariant("custom");
                                }}
                                className="w-full bg-surface-2 border border-border px-2 py-1.5 rounded text-xs font-mono text-ink"
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono text-ink-muted uppercase">Hover Color</label>
                            <div className="flex items-center gap-2">
                              <input
                                type="color"
                                value={themeVariant === "custom" ? customTheme.hover : (THEME_VARIANTS.find(v => v.id === themeVariant)?.hover || "#660e03")}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustomTheme(c => ({ ...c, hover: val }));
                                  setThemeVariant("custom");
                                }}
                                className="w-9 h-9 rounded cursor-pointer border border-border bg-transparent p-0"
                              />
                              <input
                                type="text"
                                value={themeVariant === "custom" ? customTheme.hover : (THEME_VARIANTS.find(v => v.id === themeVariant)?.hover || "#660e03")}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustomTheme(c => ({ ...c, hover: val }));
                                  setThemeVariant("custom");
                                }}
                                className="w-full bg-surface-2 border border-border px-2 py-1.5 rounded text-xs font-mono text-ink"
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono text-ink-muted uppercase">Border Accent Color</label>
                            <div className="flex items-center gap-2">
                              <input
                                type="color"
                                value={themeVariant === "custom" ? customTheme.border : (THEME_VARIANTS.find(v => v.id === themeVariant)?.border || "#000000")}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustomTheme(c => ({ ...c, border: val }));
                                  setThemeVariant("custom");
                                }}
                                className="w-9 h-9 rounded cursor-pointer border border-border bg-transparent p-0"
                              />
                              <input
                                type="text"
                                value={themeVariant === "custom" ? customTheme.border : (THEME_VARIANTS.find(v => v.id === themeVariant)?.border || "#000000")}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustomTheme(c => ({ ...c, border: val }));
                                  setThemeVariant("custom");
                                }}
                                className="w-full bg-surface-2 border border-border px-2 py-1.5 rounded text-xs font-mono text-ink"
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[10px] font-mono text-ink-muted uppercase">Preview Background Color</label>
                            <div className="flex items-center gap-2">
                              <input
                                type="color"
                                value={themeVariant === "custom" ? customTheme.previewBg : (THEME_VARIANTS.find(v => v.id === themeVariant)?.previewBg || "#220b0e")}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustomTheme(c => ({ ...c, previewBg: val }));
                                  setThemeVariant("custom");
                                }}
                                className="w-9 h-9 rounded cursor-pointer border border-border bg-transparent p-0"
                              />
                              <input
                                type="text"
                                value={themeVariant === "custom" ? customTheme.previewBg : (THEME_VARIANTS.find(v => v.id === themeVariant)?.previewBg || "#220b0e")}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCustomTheme(c => ({ ...c, previewBg: val }));
                                  setThemeVariant("custom");
                                }}
                                className="w-full bg-surface-2 border border-border px-2 py-1.5 rounded text-xs font-mono text-ink"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : activeWorkspaceTab === "projects" ? (
                <div className="flex flex-col flex-1 min-h-0 bg-surface-2 overflow-y-auto p-4 md:p-6">
                  <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
                    <h2 className="text-sm font-mono font-bold uppercase tracking-wider text-ink">Projects</h2>
                    <div className="flex items-center gap-2">
                      {projectSaveStatus === "saved" && (
                        <span className="px-2 py-0.5 text-[9px] rounded font-mono bg-ok/10 text-ok border border-ok/20">Saved!</span>
                      )}
                      <Button
                        variant="primary"
                        onClick={handleSaveProject}
                        className="inline-flex items-center gap-1.5"
                        title="Saves this project's current data into this list right now"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>Save Project</span>
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => { setNewProjectNameDraft(""); setShowNewProjectModal(true); }}
                        className="inline-flex items-center gap-1.5"
                      >
                        <FilePlus className="w-3.5 h-3.5" />
                        <span>New Project</span>
                      </Button>
                    </div>
                  </div>

                  {/* CURRENT — the live project; can only be renamed here, not archived/deleted
                      (switch away first, same restriction the Tools sidebar dropdown already has). */}
                  <div className="mb-5">
                    <p className="text-[10px] uppercase tracking-wider text-ink-muted font-bold mb-2">Current</p>
                    <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-accent-tint border border-accent/40">
                      {renamingProjectId === "current" ? (
                        <input
                          type="text"
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value.toUpperCase())}
                          onBlur={() => { handleRenameProject("current", renameDraft); setRenamingProjectId(null); }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") { handleRenameProject("current", renameDraft); setRenamingProjectId(null); }
                            if (e.key === "Escape") setRenamingProjectId(null);
                          }}
                          className="flex-1 min-w-0 px-2 py-1 rounded bg-surface border border-accent text-ink font-semibold text-sm focus:outline-none"
                        />
                      ) : (
                        <span className="flex-1 min-w-0 truncate text-accent font-bold text-sm" title={projectInfo.projectName?.trim() || "Untitled Project"}>
                          {projectInfo.projectName?.trim() || "Untitled Project"}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => { setRenamingProjectId("current"); setRenameDraft(projectInfo.projectName?.trim() || ""); }}
                        className="text-accent hover:text-accent-bright transition-all shrink-0"
                        title="Rename this project"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* OTHER PROJECTS — every saved snapshot except the live one and any archived ones. */}
                  {(() => {
                    const otherProjects = savedProjects.filter(p => p.id !== activeProjectId && !p.archived);
                    const archivedProjects = savedProjects.filter(p => p.id !== activeProjectId && p.archived);
                    return (
                      <>
                        <div className="mb-5">
                          <p className="text-[10px] uppercase tracking-wider text-ink-muted font-bold mb-2">
                            Other Projects{otherProjects.length > 0 ? ` (${otherProjects.length})` : ""}
                          </p>
                          {otherProjects.length === 0 ? (
                            <p className="text-xs text-ink-muted italic px-1">No other saved projects yet.</p>
                          ) : (
                            <div className="flex flex-col gap-1.5">
                              {otherProjects.map(p => (
                                <div key={p.id} className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-surface border border-border hover:border-accent/40 transition-all group">
                                  {renamingProjectId === p.id ? (
                                    <input
                                      type="text"
                                      autoFocus
                                      value={renameDraft}
                                      onChange={(e) => setRenameDraft(e.target.value.toUpperCase())}
                                      onBlur={() => { handleRenameProject(p.id, renameDraft); setRenamingProjectId(null); }}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") { handleRenameProject(p.id, renameDraft); setRenamingProjectId(null); }
                                        if (e.key === "Escape") setRenamingProjectId(null);
                                      }}
                                      className="flex-1 min-w-0 px-2 py-1 rounded bg-surface-2 border border-accent text-ink focus:outline-none"
                                    />
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleLoadProject(p)}
                                      className="flex-1 min-w-0 text-left truncate text-ink hover:text-accent font-semibold text-sm"
                                      title={`Open ${p.name}`}
                                    >
                                      {p.name}
                                    </button>
                                  )}
                                  <span className="text-[10px] text-ink-muted font-mono shrink-0 hidden md:inline">
                                    {new Date(p.updatedAt).toLocaleDateString()}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => { setRenamingProjectId(p.id); setRenameDraft(p.name); }}
                                    className="opacity-0 group-hover:opacity-100 text-ink-muted hover:text-accent transition-all shrink-0"
                                    title="Rename this project"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleArchiveProject(p.id, true)}
                                    className="opacity-0 group-hover:opacity-100 text-ink-muted hover:text-gold transition-all shrink-0"
                                    title="Archive this project"
                                  >
                                    <Archive className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => requestDeleteConfirm(`saved-project:${p.id}`, () => handleDeleteProject(p.id))}
                                    className={`shrink-0 transition-all ${confirmDeleteKey === `saved-project:${p.id}`
                                      ? "text-danger"
                                      : "opacity-0 group-hover:opacity-100 text-ink-muted hover:text-danger"
                                    }`}
                                    title={confirmDeleteKey === `saved-project:${p.id}` ? "Click again to confirm — this cannot be undone" : "Delete this saved project"}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* ARCHIVED — collapsed by default so it stays out of the way day-to-day. */}
                        <div>
                          <button
                            type="button"
                            onClick={() => setShowArchivedProjects(v => !v)}
                            className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-ink-muted font-bold mb-2 hover:text-ink transition-all cursor-pointer"
                          >
                            {showArchivedProjects ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                            Archived{archivedProjects.length > 0 ? ` (${archivedProjects.length})` : ""}
                          </button>
                          {showArchivedProjects && (
                            archivedProjects.length === 0 ? (
                              <p className="text-xs text-ink-muted italic px-1">No archived projects.</p>
                            ) : (
                              <div className="flex flex-col gap-1.5">
                                {archivedProjects.map(p => (
                                  <div key={p.id} className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-surface-2 border border-border opacity-70 hover:opacity-100 transition-all group">
                                    <span className="flex-1 min-w-0 truncate text-ink-muted text-sm" title={p.name}>{p.name}</span>
                                    <span className="text-[10px] text-ink-muted font-mono shrink-0 hidden md:inline">
                                      {new Date(p.updatedAt).toLocaleDateString()}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleArchiveProject(p.id, false)}
                                      className="text-ink-muted hover:text-accent transition-all shrink-0"
                                      title="Unarchive this project"
                                    >
                                      <ArchiveRestore className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => requestDeleteConfirm(`saved-project:${p.id}`, () => handleDeleteProject(p.id))}
                                      className={`shrink-0 transition-all ${confirmDeleteKey === `saved-project:${p.id}`
                                        ? "text-danger"
                                        : "text-ink-muted hover:text-danger"
                                      }`}
                                      title={confirmDeleteKey === `saved-project:${p.id}` ? "Click again to confirm — this cannot be undone" : "Delete this saved project"}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )
                          )}
                        </div>
                      </>
                    );
                  })()}
                </div>
              ) : (
                null
              )}

            </section>
      </main>


      {/* Tester Settings — the tester's own display prefs: theme (same global setTheme/theme the
          header toggle already uses) and which of their allowed tabs to show (isTabShown/
          toggleTesterHiddenTab above). Purely personal/client-side — never changes what the
          developer's module actually grants them, only what shows in their own tab bar. */}
      {showTesterSettingsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) setShowTesterSettingsModal(false); }}
        >
          <div className="bg-surface-2 border border-border/80 rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden font-mono text-xs">
            <div className="flex items-center justify-between p-4 border-b border-border bg-surface-2/60">
              <div className="flex items-center gap-2 text-accent font-bold">
                <Settings className="w-5 h-5" />
                <span className="text-sm">Settings</span>
              </div>
              <button type="button" onClick={() => setShowTesterSettingsModal(false)} className="text-ink-muted hover:text-white p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-[10px] text-ink-muted uppercase mb-1.5">Theme</label>
                <div className="flex items-center gap-1 rounded-lg p-1 bg-surface-2 border-2 border-[var(--tab-accent)] backdrop-blur-xs w-fit">
                  <button
                    type="button"
                    onClick={() => setTheme("light")}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer ${
                      theme === "light" ? "bg-[var(--tab-accent)] text-white shadow-md" : "text-[var(--tab-accent)] dark:text-white hover:bg-[var(--tab-accent)]/10"
                    }`}
                  >
                    Default
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme("dark")}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer ${
                      theme === "dark" ? "bg-[var(--tab-accent)] text-white shadow-md" : "text-[var(--tab-accent)] dark:text-white hover:bg-[var(--tab-accent)]/10"
                    }`}
                  >
                    Dark
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-ink-muted uppercase mb-1.5">Show These Tabs</label>
                <div className="flex flex-col gap-1.5">
                  {(testerVisibleTabs || workspaceTabsConfig.map(t => t.id)).map(id => {
                    const label = workspaceTabsConfig.find(t => t.id === id)?.label || id;
                    return (
                      <label key={id} className="flex items-center gap-1.5 text-ink font-mono cursor-pointer">
                        <input
                          type="checkbox"
                          checked={!testerHiddenTabs.includes(id)}
                          onChange={e => toggleTesterHiddenTab(id, !e.target.checked)}
                        />
                        {label}
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-border bg-surface-2 flex justify-end">
              <button
                type="button"
                onClick={() => setShowTesterSettingsModal(false)}
                className="px-4 py-2 bg-accent hover:bg-accent-bright text-white rounded-lg font-semibold text-xs"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Project name entry — styled modal instead of window.prompt(), which some embedded
          hosts (e.g. a VSCode webview) block outright rather than showing anything. */}
      {showNewProjectModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) setShowNewProjectModal(false); }}
        >
          <form
            onSubmit={e => {
              e.preventDefault();
              if (testerSlug) handleTesterNewProject(newProjectNameDraft);
              else handleNewProject(newProjectNameDraft);
              setShowNewProjectModal(false);
            }}
            className="bg-surface-2 border border-border/80 rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden font-mono text-xs"
          >
            <div className="flex items-center justify-between p-4 border-b border-border bg-surface-2/60">
              <div className="flex items-center gap-2 text-ok font-bold">
                <FilePlus className="w-5 h-5" />
                <span className="text-sm">New Project</span>
              </div>
              <button type="button" onClick={() => setShowNewProjectModal(false)} className="text-ink-muted hover:text-white p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5">
              <label className="block text-[10px] text-ink-muted uppercase mb-1">Project Name</label>
              <input
                type="text"
                autoFocus
                value={newProjectNameDraft}
                onChange={e => setNewProjectNameDraft(e.target.value.toUpperCase())}
                placeholder="UNTITLED PROJECT"
                className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink"
              />
            </div>

            <div className="p-4 border-t border-border bg-surface-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewProjectModal(false)}
                className="px-4 py-2 bg-surface-2 hover:bg-surface-2 text-ink rounded font-semibold text-xs"
              >
                Cancel
              </button>
              <Button variant="ok" type="submit" className="inline-flex items-center gap-1.5 shadow-md">
                <Plus className="w-4 h-4" />
                Create Project
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Import from .lsp — reconstructs a project from a previously generated .lsp file. Two
          steps in one modal: paste/upload -> Parse, then review recovered fields/warnings ->
          Create Project. See src/utils/lispParser.ts for what is/isn't recoverable and why. */}
      {showImportLispModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) setShowImportLispModal(false); }}
        >
          <div className="bg-surface-2 border border-border/80 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden font-mono text-xs max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-border bg-surface-2/60 shrink-0">
              <div className="flex items-center gap-2 text-ok font-bold">
                <Upload className="w-5 h-5" />
                <span className="text-sm">Import from .lsp</span>
              </div>
              <button type="button" onClick={() => setShowImportLispModal(false)} className="text-ink-muted hover:text-white p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            {!importResult ? (
              <>
                <div className="p-5 space-y-3 overflow-y-auto">
                  <div>
                    <label className="block text-[10px] text-ink-muted uppercase mb-1">Upload .lsp File</label>
                    <input
                      type="file"
                      accept=".lsp,text/plain"
                      onChange={e => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          if (typeof reader.result === "string") setImportLspText(reader.result);
                        };
                        reader.readAsText(file);
                        e.target.value = "";
                      }}
                      className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-ink-muted uppercase mb-1">Or Paste .lsp Contents</label>
                    <textarea
                      value={importLspText}
                      onChange={e => setImportLspText(e.target.value)}
                      rows={8}
                      placeholder=";; BricsCAD AutoLISP Layout Automation Engine..."
                      className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink font-mono text-[11px] resize-y"
                    />
                  </div>
                  {importParseError && (
                    <div className="flex items-center gap-2 px-3 py-2 bg-danger-tint text-danger border border-danger/20 rounded">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{importParseError}</span>
                    </div>
                  )}
                </div>
                <div className="p-4 border-t border-border bg-surface-2 flex justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowImportLispModal(false)}
                    className="px-4 py-2 bg-surface-2 hover:bg-surface-2 text-ink rounded font-semibold text-xs"
                  >
                    Cancel
                  </button>
                  <Button
                    variant="ok"
                    type="button"
                    className="inline-flex items-center gap-1.5 shadow-md"
                    onClick={() => {
                      if (!importLspText.trim()) { setImportParseError("Paste or upload a .lsp file first."); return; }
                      try {
                        const result = parseLispProject(importLspText);
                        setImportResult(result);
                        setImportProjectNameDraft(result.projectInfo.projectName || "");
                        setImportParseError(null);
                      } catch {
                        setImportParseError("Could not parse this file — make sure it's a .lsp file generated by this app.");
                      }
                    }}
                  >
                    <Upload className="w-4 h-4" />
                    Parse
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="p-5 space-y-3 overflow-y-auto">
                  <div>
                    <label className="block text-[10px] text-ink-muted uppercase mb-1">Project Name</label>
                    <input
                      type="text"
                      autoFocus
                      value={importProjectNameDraft}
                      onChange={e => setImportProjectNameDraft(e.target.value.toUpperCase())}
                      placeholder="UNTITLED PROJECT"
                      className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-ink-muted uppercase mb-1">
                      Sheets Recovered ({importResult.layouts.length})
                    </label>
                    <p className="text-ink-muted">{importResult.layouts.map(l => l.name).join(", ") || "None"}</p>
                  </div>
                  {importResult.warnings.length > 0 && (
                    <div>
                      <label className="flex items-center gap-1.5 text-[10px] text-gold uppercase mb-1">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        What Wasn't Fully Recovered
                      </label>
                      <ul className="space-y-1.5 bg-gold-tint border border-gold/20 rounded p-3 max-h-48 overflow-y-auto">
                        {importResult.warnings.map((w, i) => (
                          <li key={i} className="text-gold leading-snug list-disc ml-3">{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
                <div className="p-4 border-t border-border bg-surface-2 flex justify-between gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setImportResult(null)}
                    className="px-4 py-2 bg-surface-2 hover:bg-surface-2 text-ink rounded font-semibold text-xs"
                  >
                    Back
                  </button>
                  <Button
                    variant="ok"
                    type="button"
                    className="inline-flex items-center gap-1.5 shadow-md"
                    onClick={() => {
                      if (testerSlug) handleTesterImportedProject(importProjectNameDraft, importResult);
                      else handleImportedProject(importProjectNameDraft, importResult);
                      setShowImportLispModal(false);
                    }}
                  >
                    <Plus className="w-4 h-4" />
                    Create Project
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Create Custom CAD Table Modal Dialog */}
      {isCreateTableModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-2 border border-border/80 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden font-mono text-xs">
            <div className="flex items-center justify-between p-4 border-b border-border bg-surface-2/60">
              <div className="flex items-center gap-2 text-ok font-bold">
                <Table className="w-5 h-5" />
                <span className="text-sm">Create Custom CAD Table</span>
              </div>
              <button onClick={() => setIsCreateTableModalOpen(false)} className="text-ink-muted hover:text-white p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-[10px] text-ink-muted uppercase mb-1">Table Title</label>
                <input
                  type="text"
                  value={newTableName}
                  onChange={(e) => setNewTableName(e.target.value.toUpperCase())}
                  className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">X Coordinate (in)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={newTableX}
                    onChange={(e) => setNewTableX(parseFloat(e.target.value) || 0)}
                    className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">Y Coordinate (in)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={newTableY}
                    onChange={(e) => setNewTableY(parseFloat(e.target.value) || 0)}
                    className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">Number of Rows</label>
                  <input
                    type="number"
                    value={newTableRows}
                    onChange={(e) => setNewTableRows(parseInt(e.target.value) || 2)}
                    className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">Number of Columns</label>
                  <input
                    type="number"
                    value={newTableCols}
                    onChange={(e) => setNewTableCols(parseInt(e.target.value) || 1)}
                    className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-ink-muted uppercase mb-1">Headers (Comma-separated)</label>
                <input
                  type="text"
                  value={newTableHeaders}
                  onChange={(e) => setNewTableHeaders(e.target.value.toUpperCase())}
                  className="w-full bg-surface-2 border border-border focus:border-accent px-3 py-2 rounded text-ink"
                />
              </div>
            </div>

            <div className="p-4 border-t border-border bg-surface-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsCreateTableModalOpen(false)}
                className="px-4 py-2 bg-surface-2 hover:bg-surface-2 text-ink rounded font-semibold text-xs"
              >
                Cancel
              </button>
              <Button
                variant="ok"
                onClick={() => {
                  if (!newTableName.trim()) return;
                  const headersArr = newTableHeaders.split(",").map(h => h.trim());
                  const colWidthsArr = headersArr.map(() => 2.5);
                  const newCustomBlock = {
                    name: newTableName,
                    x: newTableX,
                    y: newTableY,
                    scale: 1.0,
                    visible: true,
                    isCustomTable: true,
                    customTableProps: {
                      numRows: newTableRows,
                      numCols: headersArr.length || newTableCols,
                      colWidths: colWidthsArr,
                      headers: headersArr
                    }
                  };
                  const updatedLayouts = [...layouts];
                  const selIdx = layouts.findIndex(l => l.name === activeTab);
                  if (selIdx !== -1) {
                    updatedLayouts[selIdx] = {
                      ...layouts[selIdx],
                      blocks: [...(layouts[selIdx].blocks || []), newCustomBlock]
                    };
                    updateLayouts(updatedLayouts);
                  }
                  setIsCreateTableModalOpen(false);
                }}
                className="inline-flex items-center gap-1.5 shadow-md"
              >
                <Plus className="w-4 h-4" />
                Create Table in CAD
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Right-click context menu for editing default template text blocks */}
      {blockContextMenu && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setBlockContextMenu(null)}
            onContextMenu={(e) => { e.preventDefault(); setBlockContextMenu(null); }}
          />
          <div
            className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl py-1 min-w-[120px] font-mono"
            style={{ top: blockContextMenu.y, left: blockContextMenu.x }}
          >
            <button
              type="button"
              onClick={() => {
                setEditingBlockKey(blockContextMenu.key);
                setBlockContextMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 text-xs text-ink hover:bg-surface-2 flex items-center gap-2"
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit
            </button>
          </div>
        </>
      )}
    </div>
  );
}

