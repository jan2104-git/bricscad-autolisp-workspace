import React, { useState, useRef, useEffect } from "react";
import {
  DEFAULT_LAYOUTS_CONFIG,
  LayoutConfig,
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
  applyAutoSheetTitles
} from "./utils/lispGenerator";
import { PanelHeaderInfo, PanelPhaseConfig, SavedPanel } from "./types/nec";
import { SldEquipmentKind } from "./types/sld";
import { generateMultiSheetPdf, downloadPdf } from "./utils/pdfGenerator";
import WireSizer from "./components/WireSizer";
import OcpdSizer from "./components/OcpdSizer";
import EquipmentTagList from "./components/EquipmentTagList";
import SldMiniPreview from "./components/SldMiniPreview";
import ConduitSchedule from "./components/ConduitSchedule";
import VoltageDropSchedule from "./components/VoltageDropSchedule";
import PanelLoadSchedule from "./components/PanelLoadSchedule";
import LookupTables from "./components/LookupTables";
import TemplateBlockPreview from "./components/TemplateBlockPreview";
import SheetPdfPreview from "./components/SheetPdfPreview";
import NotesEditor, { parseNotesItems, formatNotesContent } from "./components/NotesEditor";
import revisionReasonsConfig from "./config/revisionReasons.json";
import labelsConfig from "./config/labels.json";
import defaultsLibraryCategoriesConfig from "./config/defaultsLibraryCategories.json";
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
  ArrowUp,
  ArrowDown,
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
  Key,
  Users,
  ImagePlus,
  Search,
  CheckSquare,
  Square,
  GitBranch,
  Zap,
  RefreshCcw
} from "lucide-react";

// Default MLeader + MText label for G-01's Location Map / Vicinity Map blocks — applies until
// the user right-clicks and overrides it, so the common case needs no manual entry.
const DEFAULT_LEADER_TEXT = "PROPOSED EVCS LOCATION";

// Wrapping next/previous lookup for the arrow-key tab navigation (Up/Down/Left/Right,
// Ctrl+Left/Right) — shared by every tab row it cycles through.
function cycleValue<T>(order: readonly T[], current: T, dir: 1 | -1): T {
  const idx = order.indexOf(current);
  const nextIdx = idx === -1 ? 0 : (idx + dir + order.length) % order.length;
  return order[nextIdx];
}

// A brand-new project's blank ProjectInfo — shared between the initial useState fallback and the
// "Reset Inputs" button so both produce the exact same blank slate.
const BLANK_PROJECT_INFO: ProjectInfo = {
  projectName: "",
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

// Strips the "(Table)"/"(MText)" suffix for display — the block name itself ("TEMPLATE BLOCK")
// already matches the real dynamic block name inside the .dwg, so no aliasing is needed.
const displayBlockName = (name: string) => name.replace(/\s*\((Table|MText)\)/i, "");

// Template Manager > Template Block sub-nav categories. Display order and sheet coordinates are
// per-project (projectInfo.templateBlockOrder / templateBlockCoords), set via right-click on a
// category — this array is just the fixed catalog (key, label, icon).
const TEMPLATE_BLOCK_CATEGORIES: [string, string, typeof Table][] = [
  ["logo", "Client Logo", ImagePlus],
  ["system", "System Information", Cpu],
  ["projectinfo", "Project Info", ClipboardList],
  ["revhistory", "Revision History", Table],
  ["companyinfo", "Company Information", ClipboardList],
  ["sheetinfo", "Sheet Information", BookOpen],
];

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

function composeLocationInfoText(info: ProjectInfo): string {
  const rows: [string, string][] = [
    ["SITE COORDINATES", info.siteCoordinates || ""],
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

type ProjectScopeFieldKey = "numEvcs" | "evcsMfgModel" | "evcsMounting" | "pedestalQty" | "bollardQty" | "signageQty" | "numAccessibleEvcs" | "asce" | "windSpeed" | "snowLoad" | "windExposureCat" | "riskCategory";
const PROJECT_SCOPE_FIELDS: [string, ProjectScopeFieldKey][] = [
  ["NO OF EVCS", "numEvcs"],
  ["EVCS MFG. & MODEL", "evcsMfgModel"],
  ["EVCS MOUNTING", "evcsMounting"],
  ["PEDESTAL QTY.", "pedestalQty"],
  ["BOLLARD QTY", "bollardQty"],
  ["SIGNAGE QTY", "signageQty"],
  ["NO OF ACCESSIBLE EVCS", "numAccessibleEvcs"],
  ["ASCE", "asce"],
  ["WIND SPEED", "windSpeed"],
  ["SNOW LOAD", "snowLoad"],
  ["WIND EXPOSURE CAT.", "windExposureCat"],
  ["RISK CATEGORY", "riskCategory"],
];

function composeProjectScopeText(info: ProjectInfo): string {
  const hidden = info.projectScopeHidden || [];
  return PROJECT_SCOPE_FIELDS
    .filter(([, field]) => !hidden.includes(field))
    .map(([label, field]) => `${label} : ${info[field] || ""}`.toUpperCase())
    .join("\n");
}

export default function App() {
  const [layouts, setLayouts] = useState<LayoutConfig[]>(() => {
    try {
      const saved = localStorage.getItem("bricscad_layouts_config");
      if (saved) {
        const parsed = JSON.parse(saved) as LayoutConfig[];
        // Only fill in default blocks for a layout that has none saved yet — never overwrite existing edits
        return parsed.map(layout => {
          let currentBlocks = layout.blocks || [];
          if (currentBlocks.length === 0) {
            const defaultConfig = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === layout.name);
            if (defaultConfig?.blocks) {
              currentBlocks = defaultConfig.blocks;
            }
          }

          // Rename pre-existing "RIGHT SIDE TITLE BLOCK"/"RIGHT TITLE BLOCK" blocks (old internal
          // name) to the real BricsCAD dynamic block name "TEMPLATE BLOCK" — pure rename, no data loss.
          currentBlocks = currentBlocks.map(b =>
            /RIGHT SIDE TITLE BLOCK|RIGHT TITLE BLOCK/i.test(b.name)
              ? { ...b, name: b.name.replace(/RIGHT SIDE TITLE BLOCK|RIGHT TITLE BLOCK/i, "TEMPLATE BLOCK") }
              : b
          );

          // Ensure TEMPLATE BLOCK is registered on all layouts
          if (!currentBlocks.some(b => b.name.toUpperCase().includes("TEMPLATE BLOCK") || b.name.toUpperCase().includes("RIGHT TITLE BLOCK"))) {
            currentBlocks = [
              { name: "TEMPLATE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
              ...currentBlocks
            ];
          }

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

          // Ensure E-03.1 has BOTH title blocks registered — "Sheet Title" (LOAD CALCULATIONS,
          // above the Load Schedule table) and "Voltage Drop Title" (above the Voltage Drop
          // table) — backfill for prior saves made before either existed or before they were
          // split into two separate titles.
          if (layout.name === "E-03.1" && !currentBlocks.some(b => b.name.toUpperCase().includes("SHEET TITLE"))) {
            const titleDefault = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === "E-03.1")?.blocks.find(b => b.name.toUpperCase().includes("SHEET TITLE"));
            if (titleDefault) currentBlocks = [titleDefault, ...currentBlocks];
          }
          if (layout.name === "E-03.1" && !currentBlocks.some(b => b.name.toUpperCase().includes("VOLTAGE DROP TITLE"))) {
            const vdTitleDefault = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === "E-03.1")?.blocks.find(b => b.name.toUpperCase().includes("VOLTAGE DROP TITLE"));
            if (vdTitleDefault) currentBlocks = [vdTitleDefault, ...currentBlocks];
          }

          // Re-header any pre-existing "CONDUIT SCHEDULE" block from before the Conduit Schedule
          // tab's data shape was finalized — its real conduitTableData rows were still pouring in
          // correctly, just under old mismatched column labels ("CONDUIT ID"/"FROM"/"TO"/etc.
          // instead of TAG ID/PARALLEL RUNS/CONDUCTOR/NEUTRAL/GROUND), which read as "hardcoded."
          currentBlocks = currentBlocks.map(b => {
            if (!b.isCustomTable || !b.customTableProps || !b.name.toUpperCase().includes("CONDUIT")) return b;
            const correctHeaders = ["TAG ID", "PARALLEL RUNS", "CONDUIT SIZE", "CONDUCTOR", "NEUTRAL", "GROUND"];
            // Total width 1'-4 9/16" (16.5625") — same proportions as the old 11.2" total.
            const correctColWidths = [2.2183, 2.6620, 2.6620, 3.2535, 3.2535, 2.5133];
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

          // Re-header any pre-existing "VOLTAGE DROP" block created before Source/Termination/
          // Circuit Type/Conduit Type/Parallel Sets/Ambient Temp were added as their own columns
          // — the underlying voltageDropRows data already has these fields, they just weren't
          // being shown in the actual generated table.
          currentBlocks = currentBlocks.map(b => {
            if (!b.isCustomTable || !b.customTableProps || !b.name.toUpperCase().includes("VOLTAGE DROP")) return b;
            const correctHeaders = ["CIRCUIT TAG", "SOURCE", "TERMINATION", "CONDUIT TYPE", "CIRCUIT LENGTH", "PARALLEL SETS", "LOAD CURRENT", "CONDUCTOR SIZE & MAT", "VOLTAGE DROP (V)", "VOLTAGE DROP (%)"];
            // Total width kept at 2'-5 11/16" (29.6875") after dropping Circuit Type + Ambient Temp.
            const correctColWidths = [2.6473, 3.4035, 3.4035, 2.6473, 2.6473, 2.4581, 2.6473, 3.7818, 3.0253, 3.0253];
            if (JSON.stringify(b.customTableProps.headers) === JSON.stringify(correctHeaders)
                && JSON.stringify(b.customTableProps.colWidths) === JSON.stringify(correctColWidths)) return b;
            return {
              ...b,
              customTableProps: {
                ...b.customTableProps,
                numCols: 10,
                headers: correctHeaders,
                colWidths: correctColWidths,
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
          // not added by the user, so until they add real blocks these sheets show only TEMPLATE BLOCK.
          if (layout.name === "E-01" || layout.name === "E-02") {
            currentBlocks = currentBlocks.filter(b => b.name.toUpperCase().includes("TEMPLATE BLOCK"));
          }

          return { ...layout, blocks: currentBlocks };
        });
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
  const [activeTab, setActiveTab] = useState<string>("E-03");
  const [activeEditorFile, setActiveEditorFile] = useState<"lsp">("lsp");
  const [copied, setCopied] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [editingNames, setEditingNames] = useState<Record<number, string>>({});
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<"sequence" | "blocks" | "general" | "electrical" | "lisp" | "settings">("blocks");
  const [lispSubTab, setLispSubTab] = useState<"lisp" | "json">("lisp");
  const [configFiles, setConfigFiles] = useState<string[]>([]);
  const [activeConfigFile, setActiveConfigFile] = useState<string>("");
  const [configFileContent, setConfigFileContent] = useState<string>("");
  const [configFileError, setConfigFileError] = useState<string>("");
  const [configSaveStatus, setConfigSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [activeElectricalCalcTab, setActiveElectricalCalcTab] = useState<
    "inputs" | "ocpd" | "wiresize" | "conduit" | "loadschedule" | "voltagedrop"
  >("inputs");
  const [activeOcpdCalcSheet, setActiveOcpdCalcSheet] = useState<string>("");
  const [activeWiresizeCalcSheet, setActiveWiresizeCalcSheet] = useState<string>("");
  const [activeConduitCalcSheet, setActiveConduitCalcSheet] = useState<string>("");
  const [activeLoadScheduleCalcSheet, setActiveLoadScheduleCalcSheet] = useState<string>("");
  const [activeVoltageDropCalcSheet, setActiveVoltageDropCalcSheet] = useState<string>("");
  const [activeSettingsSubTab, setActiveSettingsSubTab] = useState<"users" | "permissions">("users");

  // User Access Control List state
  interface UserEntry {
    id: string;
    username: string;
    role: "Admin" | "CAD Designer" | "Engineer" | "Viewer";
    status: "Active" | "Inactive";
    lastAccess: string;
  }
  const [userList, setUserList] = useState<UserEntry[]>(() => {
    try {
      const saved = localStorage.getItem("bricscad_user_entries");
      if (saved) return JSON.parse(saved);
    } catch {}
    return [
      { id: "1", username: "admin@example.com", role: "Admin", status: "Active", lastAccess: "Today" },
      { id: "2", username: "engineer@example.com", role: "Engineer", status: "Active", lastAccess: "Yesterday" },
      { id: "3", username: "cad_designer@example.com", role: "CAD Designer", status: "Active", lastAccess: "3 days ago" }
    ];
  });
  const [newUsername, setNewUsername] = useState<string>("");
  const [newUserRole, setNewUserRole] = useState<"Admin" | "CAD Designer" | "Engineer" | "Viewer">("CAD Designer");
  const [activeInputSubTab, setActiveInputSubTab] = useState<"general" | "specs" | "nectables" | "library">("general");
  const [activeLibrarySection, setActiveLibrarySection] = useState<"notes" | "mleaders" | "defaults">("notes");
  const [selectedMleaderLibrarySheet, setSelectedMleaderLibrarySheet] = useState("");
  const [selectedMleaderLibraryBlock, setSelectedMleaderLibraryBlock] = useState("");
  const [mleaderLibrarySearch, setMleaderLibrarySearch] = useState("");
  const [activeGeneralSection, setActiveGeneralSection] = useState<"inputs" | "notes" | "template" | "mleaders">("inputs");
  const [selectedNotesLibrarySheet, setSelectedNotesLibrarySheet] = useState("");
  const [notesLibrarySearch, setNotesLibrarySearch] = useState("");
  const [activeSheetSlide, setActiveSheetSlide] = useState<"inputs" | "tables" | "layout">("inputs");
  const [activeTablesCategory, setActiveTablesCategory] = useState<string>("details");
  const [activeTemplateCategory, setActiveTemplateCategory] = useState<
    "logo" | "system" | "projectinfo" | "revhistory" | "companyinfo" | "sheetinfo"
  >("logo");
  const [showMapper, setShowMapper] = useState(false);
  const [hiddenTabs, setHiddenTabs] = useState<string[]>([]);
  const [exportPdfMenu, setExportPdfMenu] = useState<{ x: number; y: number } | null>(null);
  const [selectedPdfSheets, setSelectedPdfSheets] = useState<string[] | null>(null); // null = not yet touched, defaults to "all"
  const [showTabVisibilityDropdown, setShowTabVisibilityDropdown] = useState(false);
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

  // Default template text blocks are edited via right-click > Edit, not direct typing
  const [editingBlockKey, setEditingBlockKey] = useState<string | null>(null);
  const [g01Popup, setG01Popup] = useState<{ x: number; y: number; kind: "title" | "generic" | "catalog" | "codes" | "location" | "scope" | "leader"; catalogRowIdx?: number } | null>(null);
  const [templateBlockPopup, setTemplateBlockPopup] = useState<{ x: number; y: number; key: string } | null>(null);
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
        return parsed;
      }
    } catch {}
    return BLANK_PROJECT_INFO;
  });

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
  const hiddenTabsRef = useRef(hiddenTabs);
  hiddenTabsRef.current = hiddenTabs;
  const activeInputSubTabRef = useRef(activeInputSubTab);
  activeInputSubTabRef.current = activeInputSubTab;
  const activeElectricalCalcTabRef = useRef(activeElectricalCalcTab);
  activeElectricalCalcTabRef.current = activeElectricalCalcTab;
  const activeTemplateCategoryRef = useRef(activeTemplateCategory);
  activeTemplateCategoryRef.current = activeTemplateCategory;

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

      // Tab navigation — Up/Down cycles the current "vertical" sidebar nav (if any), Left/Right
      // cycles the current "internal" horizontal tab row, Ctrl/Cmd+Left/Right cycles the
      // outermost "external" workspace tab row. Skipped entirely while typing in a field so
      // normal text-cursor movement (including Ctrl+Left/Right word-jump) keeps working.
      const isArrow = e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight";
      if (!isArrow || isTypingTarget(document.activeElement)) return;

      const workspaceOrder = (["sequence", "blocks", "general", "electrical", "lisp"] as const)
        .filter(t => !hiddenTabsRef.current.includes(t));

      if (ctrlOrCmd && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        setActiveWorkspaceTab(cycleValue(workspaceOrder, activeWorkspaceTabRef.current, e.key === "ArrowRight" ? 1 : -1));
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const dir = e.key === "ArrowRight" ? 1 : -1;
        if (activeWorkspaceTabRef.current === "blocks") {
          e.preventDefault();
          const sheetOrder = ["__TEMPLATE__", ...layoutsRef.current.map(l => l.name)];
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
      } else if (activeWorkspaceTabRef.current === "blocks" && activeTabRef.current === "__TEMPLATE__") {
        e.preventDefault();
        const categoryOrder = ["logo", "system", "projectinfo", "revhistory", "companyinfo", "sheetinfo"] as const;
        setActiveTemplateCategory(cycleValue([...categoryOrder], activeTemplateCategoryRef.current, dir));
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
    saveLispWithProject(layouts, updated);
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

  // Clears every user-entered General Input back to a blank project (goes through
  // updateProjectInfoSynced so the G-01 blocks derived from these fields — Title Block, Applicable
  // Codes, Location Information, Project Scope of Work — refresh too, not just the input fields).
  // Routes through the normal undo stack, so an accidental reset is one Ctrl+Z away from recovering.
  const handleResetInputs = () => {
    if (!window.confirm("Clear all project inputs? This can be undone with Ctrl+Z.")) return;
    updateProjectInfoSynced({ ...BLANK_PROJECT_INFO });
  };

  // Clears the E-03 Equipment Details list (transformer/meter/panel/subPanel/EV charger nodes) —
  // the source data for every Electrical Calculations tab (OCPD, Wiresize, Conduit, Load
  // Schedule, Voltage Drop all derive from these nodes). Goes through updateLayouts, so it's on
  // the same undo stack as everything else — one Ctrl+Z away from recovering.
  const handleResetElectricalInputs = () => {
    if (!window.confirm("Clear all Equipment Details (electrical inputs)? This can be undone with Ctrl+Z.")) return;
    const idx = layouts.findIndex(l => l.name === "E-03");
    if (idx === -1) return;
    const updated = [...layouts];
    updated[idx] = { ...updated[idx], sldEquipment: { nodes: [], connections: [] } };
    updateLayouts(updated, false);
  };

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
                        next[idx] = { ...next[idx], [field]: e.target.value };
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
                        next[idx] = { ...next[idx], description: e.target.value };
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
      const code = generateAutoLispCode(updatedLayouts, info);
      const response = await fetch("/api/save-lisp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code })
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

  // Generate codes on the fly
  const generatedLisp = generateAutoLispCode(layouts, projectInfo);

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

  const updateLayouts = (updated: LayoutConfig[], shouldSaveToDisk = true) => {
    pushUndoSnapshot(layouts, projectInfo);
    const adjusted = applyAutoSheetTitles(adjustLayoutNames(updated));
    setLayouts(adjusted);
    try { localStorage.setItem("bricscad_layouts_config", JSON.stringify(adjusted)); } catch {}
    if (shouldSaveToDisk) {
      saveLispToDisk(adjusted);
    }
  };

  const saveLispToDisk = async (updatedLayouts: LayoutConfig[]) => {
    setSaveStatus("saving");
    try {
      const code = generateAutoLispCode(updatedLayouts, projectInfo);
      const images = collectProjectImages(updatedLayouts);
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
    } catch (err) {
      console.error("Error saving LISP code to disk:", err);
      setSaveStatus("error");
    }
  };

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
    a.download = "generate_sheets.lsp";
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

  return (
    <div className="h-screen bg-page text-ink font-sans flex flex-col selection:bg-accent/30 selection:text-white overflow-hidden">

      {/* Sleek Top Header */}
      <header className="flex flex-col md:flex-row items-start md:items-center justify-between border-b border-border p-4 md:px-6 bg-surface gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-gradient-to-tr from-accent to-accent-bright rounded flex items-center justify-center font-bold text-white text-xl shadow-lg select-none">
            B
          </div>
          <div>
            <h1 className="text-lg font-display font-semibold text-ink tracking-tight">AutoLISP Generator</h1>
          </div>

        </div>
        
        {/* Header Actions */}
        <div className="flex items-center gap-3 w-full md:w-auto">

          {/* Light/Dark mode toggle */}
          <div className="flex gap-1 bg-surface-2 border border-border rounded-[10px] p-1">
            <button
              type="button"
              onClick={() => setTheme("light")}
              className={`px-3 py-1.5 rounded-[7px] text-xs font-semibold transition-all ${
                theme === "light" ? "bg-accent text-white" : "text-ink-muted hover:text-ink"
              }`}
            >
              ☀ Default
            </button>
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={`px-3 py-1.5 rounded-[7px] text-xs font-semibold transition-all ${
                theme === "dark" ? "bg-accent text-white" : "text-ink-muted hover:text-ink"
              }`}
            >
              🌙 Dark
            </button>
          </div>

          {/* Reset Inputs — clears General Inputs back to blank (Undo/Ctrl+Z recovers it) */}
          <button
            type="button"
            onClick={handleResetInputs}
            title="Clear all project inputs"
            className="flex items-center gap-1.5 px-3 py-2 border rounded-lg text-xs font-mono transition-all bg-surface-2 border-border text-ink-muted hover:bg-danger-tint hover:border-danger/40 hover:text-danger"
          >
            <RefreshCcw className="w-3.5 h-3.5" />
            <span>Reset Inputs</span>
          </button>

          {/* Status indicator */}
          {saveStatus !== "idle" && (
            <div className={`flex items-center gap-2 px-3 py-2 border rounded-lg text-xs transition-all ${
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

          {/* TOP SECTION SETTINGS TOOL BUTTON */}
          <button
            onClick={() => setActiveWorkspaceTab("settings")}
            className={`flex items-center gap-1.5 px-3 py-2 border rounded-lg text-xs font-mono transition-all ${
              activeWorkspaceTab === "settings"
                ? "bg-purple-600 text-white border-purple-500 shadow-lg shadow-purple-600/30"
                : "bg-surface-2 border-border text-ink-muted hover:bg-surface hover:text-ink"
            }`}
            title="Open Tool Settings & Access Management"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Settings</span>
          </button>

          {/* TAB VISIBILITY MANAGER BUTTON */}
          <div className="relative">
            <button
              onClick={() => setShowTabVisibilityDropdown(!showTabVisibilityDropdown)}
              className="flex items-center gap-1.5 px-3 py-2 bg-surface-2 border border-border hover:bg-surface rounded-lg text-xs font-mono text-ink-muted transition-all"
              title="Hide / Unhide Workspace Tabs"
            >
              <Eye className="w-3.5 h-3.5 text-accent" />
              <span>Tabs</span>
            </button>
            {showTabVisibilityDropdown && (
              <div className="absolute right-0 mt-2 w-48 bg-surface border border-border rounded-lg shadow-xl z-50 p-2 font-mono text-xs">
                <p className="text-[10px] text-ink-muted uppercase px-2 py-1 font-bold">Toggle Tab Visibility</p>
                {["sequence", "blocks", "general", "electrical", "lisp"].map((tabKey) => {
                  const labelMap: Record<string, string> = {
                    sequence: "LAYOUTS",
                    blocks: "SHEET MANAGER",
                    general: "GENERAL INPUTS",
                    electrical: "ELECTRICAL INPUTS",
                    lisp: "LISP CODE"
                  };
                  const isHidden = hiddenTabs.includes(tabKey);
                  return (
                    <label key={tabKey} className="flex items-center gap-2 px-2 py-1.5 hover:bg-surface-2 rounded cursor-pointer text-ink-muted">
                      <input
                        type="checkbox"
                        checked={!isHidden}
                        onChange={() => {
                          if (isHidden) setHiddenTabs(hiddenTabs.filter(t => t !== tabKey));
                          else setHiddenTabs([...hiddenTabs, tabKey]);
                        }}
                        className="rounded border-border bg-surface-2 text-accent focus:ring-0"
                      />
                      <span>{labelMap[tabKey]}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* EXPORT PDF button — left-click publishes every sheet as one combined multi-page
              PDF (the common case for a permit set); right-click opens sheet selection to
              publish a deliberate subset instead */}
          <button
            onClick={async () => {
              if (layouts.length === 0) return;
              const bytes = await generateMultiSheetPdf(layouts, projectInfo, layouts);
              downloadPdf(bytes, `${projectInfo.projectName || "Project"}-Sheets.pdf`);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setExportPdfMenu({ x: e.clientX, y: e.clientY });
            }}
            className="flex items-center gap-2 px-4 py-2 bg-surface-2 hover:bg-surface border border-border text-ink rounded-lg text-xs font-bold font-mono tracking-wider transition-all active:scale-95"
            title="Click: publish all sheets as one PDF. Right-click: select specific sheets to publish."
          >
            <FileCode2 className="w-3.5 h-3.5" />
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

          {/* UPDATE LISP button */}
          <button
            onClick={() => saveLispToDisk(layouts)}
            className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-accent to-accent-bright hover:opacity-90 text-white rounded-lg text-xs font-bold font-mono tracking-wider shadow-lg transition-all active:scale-95"
            title="Regenerate generate_sheets.lsp with all current layouts, blocks and project info"
          >
            <Save className="w-3.5 h-3.5" />
            UPDATE LISP
          </button>
        </div>
      </header>

      {/* Main Content Workspace Layout */}
      <main className="flex-1 p-4 md:p-6 flex flex-col overflow-hidden min-h-0">
        {/* Full Width Primary Interface Column */}
        <section className="flex-1 bg-surface border border-border rounded-xl flex flex-col overflow-hidden shadow-xl min-h-0">

              {/* Tab Header Selector — each tab keeps its own identity color (unified maroon
                  branding is reserved for the primary accent elsewhere), retuned with light/dark
                  pairs so the tint reads correctly against both warm-paper and warm-near-black */}
              <div className="flex border-b border-border bg-surface-2 p-1.5 gap-1.5 shrink-0">
                {!hiddenTabs.includes("sequence") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("sequence")}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                      activeWorkspaceTab === "sequence"
                        ? "bg-accent-tint text-accent border border-accent/30 shadow-md"
                        : "hover:bg-surface text-ink-muted hover:text-ink"
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    LAYOUTS
                  </button>
                )}
                {!hiddenTabs.includes("blocks") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("blocks")}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                      activeWorkspaceTab === "blocks"
                        ? "bg-accent-tint text-accent border border-accent/30 shadow-md"
                        : "hover:bg-surface text-ink-muted hover:text-ink"
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    SHEET MANAGER
                  </button>
                )}
                {!hiddenTabs.includes("general") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("general")}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                      activeWorkspaceTab === "general"
                        ? "bg-accent-tint text-accent border border-accent/30 shadow-md"
                        : "hover:bg-surface text-ink-muted hover:text-ink"
                    }`}
                  >
                    <ClipboardList className="w-3.5 h-3.5" />
                    GENERAL INPUTS
                  </button>
                )}
                {!hiddenTabs.includes("electrical") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("electrical")}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                      activeWorkspaceTab === "electrical"
                        ? "bg-accent-tint text-accent border border-accent/30 shadow-md"
                        : "hover:bg-surface text-ink-muted hover:text-ink"
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    ELECTRICAL INPUTS
                  </button>
                )}
                {!hiddenTabs.includes("lisp") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("lisp")}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                      activeWorkspaceTab === "lisp"
                        ? "bg-accent-tint text-accent border border-accent/30 shadow-md"
                        : "hover:bg-surface text-ink-muted hover:text-ink"
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    LISP CODE
                  </button>
                )}
              </div>

              {/* Conditional Panel Rendering */}
              {activeWorkspaceTab === "sequence" ? (
                <div className="flex flex-col flex-1 min-h-0">
                  {/* Sequence Header & Controls */}
                  <div className="p-4 border-b border-border/60 bg-surface-2/10 flex items-center justify-end shrink-0">
                    <div className="flex items-center gap-3">
                      <button
                        onClick={syncFromDisk}
                        className="text-[10px] text-gold hover:opacity-70 font-mono flex items-center gap-1"
                        title="Load layout list from generate_sheets.lsp on disk"
                      >
                        <FolderSync className="w-3.5 h-3.5" />
                        Sync
                      </button>
                      <button
                        onClick={resetToDefaultLayouts}
                        className="text-[10px] text-accent hover:text-accent font-mono"
                        title="Restore default sequence"
                      >
                        Reset
                      </button>
                    </div>
                  </div>

                  {/* Add Layout Inline Form */}
                  <form onSubmit={handleAddLayout} className="p-3 border-b border-border/60 bg-surface-2/20 flex gap-1.5 shrink-0">
                    <input
                      type="text"
                      value={newLayoutName}
                      onChange={(e) => setNewLayoutName(e.target.value)}
                      className="flex-1 bg-surface-2 hover:bg-surface-2 focus:bg-surface-2 text-xs text-ink placeholder-ink-muted rounded border border-border px-2.5 py-1.5 focus:outline-none focus:border-accent transition-all font-mono uppercase"
                    />
                    <button
                      type="submit"
                      className="px-2.5 py-1.5 bg-accent hover:bg-accent-bright text-white rounded transition-all text-xs font-semibold flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </form>

                  {/* Layout Sequence Table */}
                  <div className="flex-1 overflow-auto p-4 scrollbar-thin scrollbar-thumb-border">
                    <div className="w-full min-w-[500px]">
                      <table className="w-full border-collapse text-left font-sans text-xs">
                        <thead>
                          <tr className="border-b border-border/80 text-[10px] uppercase font-mono font-bold text-ink-muted tracking-wider">
                            <th className="py-2.5 px-3 w-16 text-center">Tab Order</th>
                            <th className="py-2.5 px-3 w-28">Layout Name</th>
                            <th className="py-2.5 px-3">Sheet Title</th>
                            <th className="py-2.5 px-3 w-20 text-center">Reorder</th>
                            <th className="py-2.5 px-3 w-16 text-center">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {/* Fixed Model Row (Always first) */}
                          <tr 
                            onClick={() => setActiveTab("Model")}
                            className={`group border-b border-border transition-all hover:bg-surface-2/20 cursor-pointer ${
                              activeTab === "Model" 
                                ? "bg-surface-2/60 text-accent font-semibold" 
                                : "text-ink-muted"
                            }`}
                          >
                            <td className="py-3 px-3 text-center font-mono text-[10px] text-ink-muted">TAB 00</td>
                            <td className="py-3 px-3 font-mono font-bold">Model</td>
                            <td className="py-3 px-3 italic text-ink-muted">Primary Model Space Workspace</td>
                            <td className="py-3 px-3 text-center">-</td>
                            <td className="py-3 px-3 text-center">
                              <span className="text-[10px] uppercase px-2 py-0.5 rounded-full bg-gold-tint text-gold font-mono font-bold">
                                Protected
                              </span>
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
                                className={`group border-b border-border transition-all hover:bg-surface-2/30 cursor-pointer ${
                                  isSelected
                                    ? "bg-accent-tint text-accent font-semibold"
                                    : "text-ink"
                                }`}
                              >
                                {/* Tab Order */}
                                <td className="py-3 px-3 text-center font-mono text-[10px] text-ink-muted">
                                  TAB {String(index + 1).padStart(2, '0')}
                                </td>
                                
                                {/* Layout Name Input */}
                                <td className="py-2 px-2" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="text"
                                    value={inputValue}
                                    onChange={(e) => {
                                      setEditingNames(prev => ({ ...prev, [index]: e.target.value }));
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
                                    className="w-full bg-surface-2/60 hover:bg-surface-2 focus:bg-surface-2 text-xs text-accent font-bold placeholder-ink-muted rounded border border-border focus:border-accent/50 px-2 py-1 focus:outline-none transition-all font-mono uppercase"
                                  />
                                </td>
                                
                                {/* Sheet Title Input */}
                                <td className="py-2 px-2" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="text"
                                    value={layout.title}
                                    onChange={(e) => {
                                      const updated = [...layouts];
                                      updated[index] = {
                                        ...updated[index],
                                        title: e.target.value,
                                        titleAuto: false
                                      };
                                      updateLayouts(updated, false);
                                    }}
                                    onBlur={() => saveLispToDisk(layouts)}
                                    className="w-full bg-surface-2/60 hover:bg-surface-2 focus:bg-surface-2 text-xs text-ink placeholder-ink-muted rounded border border-border focus:border-accent/50 px-2.5 py-1 focus:outline-none transition-all"
                                  />
                                </td>
                                
                                {/* Reorder Up/Down arrows */}
                                <td className="py-2 px-2" onClick={(e) => e.stopPropagation()}>
                                  <div className="flex items-center justify-center gap-1">
                                    <button
                                      type="button"
                                      disabled={index === 0}
                                      onClick={() => moveLayout(index, -1)}
                                      className={`p-1 rounded transition-all ${
                                        index === 0 
                                          ? "text-ink cursor-not-allowed" 
                                          : "text-ink-muted hover:text-accent hover:bg-surface-2"
                                      }`}
                                      title="Move Up"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={index === layouts.length - 1}
                                      onClick={() => moveLayout(index, 1)}
                                      className={`p-1 rounded transition-all ${
                                        index === layouts.length - 1 
                                          ? "text-ink cursor-not-allowed" 
                                          : "text-ink-muted hover:text-accent hover:bg-surface-2"
                                      }`}
                                      title="Move Down"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                                
                                {/* Delete Layout Action */}
                                <td className="py-2 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveLayout(index)}
                                    className="text-ink-muted hover:text-danger p-1.5 rounded hover:bg-surface-2/55 transition-all"
                                    title={`Remove layout ${layout.name}`}
                                  >
                                    <X className="w-3.5 h-3.5" />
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
                    <button
                      key="__TEMPLATE__"
                      onClick={() => setActiveTab("__TEMPLATE__")}
                      className={`px-3 py-1.5 text-[11px] font-mono rounded-t-lg border-t border-x transition-all shrink-0 flex items-center gap-1.5 ${
                        activeTab === "__TEMPLATE__"
                          ? "bg-surface border-border text-ok font-semibold"
                          : "bg-transparent border-transparent hover:bg-surface-2 text-ink-muted hover:text-ink"
                      }`}
                    >
                      <FileCode2 className="w-3 h-3" />
                      Template
                    </button>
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
                  {activeTab === "__TEMPLATE__" ? (
                    <div className="flex gap-4 flex-1 min-h-0 p-5">
                      {/* Vertical category nav */}
                      {(() => {
                        const storedOrder = projectInfo.templateBlockOrder || [];
                        const orderedKeys = [
                          ...storedOrder.filter(k => TEMPLATE_BLOCK_CATEGORIES.some(([key]) => key === k)),
                          ...TEMPLATE_BLOCK_CATEGORIES.map(([key]) => key).filter(k => !storedOrder.includes(k)),
                        ];
                        const orderedCategories = orderedKeys.map(key => TEMPLATE_BLOCK_CATEGORIES.find(([k]) => k === key)!);

                        const moveCategory = (key: string, direction: -1 | 1) => {
                          const idx = orderedKeys.indexOf(key);
                          const targetIdx = idx + direction;
                          if (targetIdx < 0 || targetIdx >= orderedKeys.length) return;
                          const next = [...orderedKeys];
                          [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
                          updateProjectInfo({ ...projectInfo, templateBlockOrder: next });
                        };
                        const updateCoord = (key: string, axis: "x" | "y", value: number) => {
                          const coords = { ...(projectInfo.templateBlockCoords || {}) };
                          coords[key] = { x: 0, y: 0, ...coords[key], [axis]: value };
                          updateProjectInfo({ ...projectInfo, templateBlockCoords: coords });
                        };

                        return (
                          <>
                            <div className="w-40 shrink-0 flex flex-col gap-1.5">
                              {orderedCategories.map(([key, label, Icon]) => (
                                <button
                                  key={key}
                                  type="button"
                                  onClick={() => setActiveTemplateCategory(key as typeof activeTemplateCategory)}
                                  onContextMenu={(e) => { e.preventDefault(); setTemplateBlockPopup({ x: e.clientX, y: e.clientY, key }); }}
                                  title="Right-click to reorder / set coordinates"
                                  className={`px-3 py-2 text-left text-xs font-mono font-bold rounded-lg border transition-all flex items-center gap-2 ${
                                    activeTemplateCategory === key
                                      ? "bg-accent-tint text-accent border-accent/25 shadow-md "
                                      : "bg-surface-2/40 border-border text-ink-muted hover:text-ink hover:bg-surface-2"
                                  }`}
                                >
                                  <Icon className="w-3.5 h-3.5 shrink-0" />
                                  {label}
                                </button>
                              ))}
                            </div>

                            {templateBlockPopup && (() => {
                              const entry = TEMPLATE_BLOCK_CATEGORIES.find(([k]) => k === templateBlockPopup.key);
                              if (!entry) return null;
                              const [key, label] = entry;
                              const coord = projectInfo.templateBlockCoords?.[key] || { x: 0, y: 0 };
                              const idx = orderedKeys.indexOf(key);
                              return (
                                <>
                                  <div className="fixed inset-0 z-40" onClick={() => setTemplateBlockPopup(null)} />
                                  <div
                                    className="fixed z-50 bg-surface-2 border border-border rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-56 font-mono"
                                    style={{ top: templateBlockPopup.y, left: templateBlockPopup.x }}
                                  >
                                    <div className="flex items-center justify-between border-b border-border pb-1.5">
                                      <span className="text-[10px] font-mono font-bold text-ok uppercase">{label}</span>
                                      <button type="button" onClick={() => setTemplateBlockPopup(null)} className="text-ink-muted hover:text-ink">
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={idx === 0}
                                        onClick={() => moveCategory(key, -1)}
                                        className="flex-1 flex items-center justify-center gap-1 py-1 bg-surface-2 hover:bg-surface-2 disabled:opacity-30 disabled:cursor-not-allowed text-ink rounded text-[10px] font-mono font-bold"
                                      >
                                        <ArrowUp className="w-3 h-3" /> Up
                                      </button>
                                      <button
                                        type="button"
                                        disabled={idx === orderedKeys.length - 1}
                                        onClick={() => moveCategory(key, 1)}
                                        className="flex-1 flex items-center justify-center gap-1 py-1 bg-surface-2 hover:bg-surface-2 disabled:opacity-30 disabled:cursor-not-allowed text-ink rounded text-[10px] font-mono font-bold"
                                      >
                                        <ArrowDown className="w-3 h-3" /> Down
                                      </button>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                      <div>
                                        <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">X Coord</label>
                                        <input
                                          type="number"
                                          step="0.0001"
                                          value={coord.x}
                                          onChange={(e) => updateCoord(key, "x", e.target.value === "" ? 0 : Number(e.target.value))}
                                          className="w-full bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Y Coord</label>
                                        <input
                                          type="number"
                                          step="0.0001"
                                          value={coord.y}
                                          onChange={(e) => updateCoord(key, "y", e.target.value === "" ? 0 : Number(e.target.value))}
                                          className="w-full bg-surface-2 border border-border/80 px-2 py-1 rounded text-ink focus:outline-none focus:border-ok text-xs font-mono"
                                        />
                                      </div>
                                    </div>
                                  </div>
                                </>
                              );
                            })()}
                          </>
                        );
                      })()}

                      {/* Category content */}
                      <div className="flex-1 min-w-0 overflow-y-auto">
                        {activeTemplateCategory === "logo" ? (
                          <div className="max-w-xl bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-accent uppercase tracking-wider border-b border-border pb-2">Client Logo</h5>
                            {projectInfo.clientLogoImage ? (
                              <div className="relative">
                                <img src={projectInfo.clientLogoImage} alt="Client Logo" className="w-full max-h-48 object-contain rounded-lg border border-border bg-white p-2" />
                                <button
                                  type="button"
                                  onClick={() => updateProjectInfo({ ...projectInfo, clientLogoImage: undefined })}
                                  className="absolute top-2 right-2 px-2 py-1 bg-surface-2/90 border border-border rounded text-[10px] text-danger hover:text-danger"
                                >
                                  Remove
                                </button>
                              </div>
                            ) : (
                              <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-border rounded-lg py-8 cursor-pointer hover:border-accent/50 text-ink-muted hover:text-ink transition-all">
                                <ImagePlus className="w-6 h-6" />
                                <span className="text-xs">Click to upload the client logo</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      if (typeof reader.result === "string") updateProjectInfo({ ...projectInfo, clientLogoImage: reader.result });
                                    };
                                    reader.readAsDataURL(file);
                                    e.target.value = "";
                                  }}
                                />
                              </label>
                            )}
                          </div>
                        ) : activeTemplateCategory === "system" ? (
                          <div className="max-w-xl bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-accent uppercase tracking-wider border-b border-border pb-2">System Information</h5>
                            {([
                              ["EV Charger", projectInfo.evcsMfgModel],
                              ["No. of EVCS", projectInfo.numEvcs],
                              ["Wind Speed", projectInfo.windSpeed],
                              ["Snow Load", projectInfo.snowLoad],
                              ["AHJ", projectInfo.permittingAuthority],
                              ["Utility", projectInfo.utility],
                              ["Min. Temp (°C)", projectInfo.minAmbientTemp],
                              ["Max. Temp (°C)", projectInfo.maxAmbientTemp],
                              ["Exposure Cat.", projectInfo.windExposureCat],
                            ] as const).map(([label, value]) => (
                              <div key={label} className="flex items-center justify-between bg-surface-2 px-2.5 py-1.5 rounded border border-border text-xs font-mono">
                                <span className="text-ink-muted uppercase">{label}</span>
                                <span className="text-ink font-bold">{value || "—"}</span>
                              </div>
                            ))}
                            <p className="text-[10px] text-ink-muted leading-relaxed">Edit these values in Input Tab &gt; General Inputs.</p>
                          </div>
                        ) : activeTemplateCategory === "projectinfo" ? (
                          <div className="max-w-xl bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-accent uppercase tracking-wider border-b border-border pb-2">Project Info</h5>
                            {([
                              ["Project #", projectInfo.projectNum],
                              ["Project Name", projectInfo.projectName],
                              ["Address", projectInfo.address],
                              ["City", projectInfo.city],
                              ["State", projectInfo.state],
                              ["Zip", projectInfo.zip],
                              ["Coordinates", projectInfo.siteCoordinates],
                              ["APN", projectInfo.apn],
                            ] as const).map(([label, value]) => (
                              <div key={label} className="flex items-center justify-between bg-surface-2 px-2.5 py-1.5 rounded border border-border text-xs font-mono">
                                <span className="text-ink-muted uppercase">{label}</span>
                                <span className="text-ink font-bold">{value || "—"}</span>
                              </div>
                            ))}
                            <p className="text-[10px] text-ink-muted leading-relaxed">Edit these values in Input Tab &gt; General Inputs.</p>
                          </div>
                        ) : activeTemplateCategory === "revhistory" ? (
                          <div className="max-w-2xl bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-accent uppercase tracking-wider border-b border-border pb-2">Revision History</h5>
                            {renderRevisionHistoryEditor()}
                          </div>
                        ) : activeTemplateCategory === "companyinfo" ? (
                          <div className="max-w-xl bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-accent uppercase tracking-wider border-b border-border pb-2">Company Information</h5>
                            {projectInfo.companyLogoImage ? (
                              <div className="relative">
                                <img src={projectInfo.companyLogoImage} alt="Company Logo" className="w-full max-h-32 object-contain rounded-lg border border-border bg-white p-2" />
                                <button
                                  type="button"
                                  onClick={() => updateProjectInfo({ ...projectInfo, companyLogoImage: undefined })}
                                  className="absolute top-2 right-2 px-2 py-1 bg-surface-2/90 border border-border rounded text-[10px] text-danger hover:text-danger"
                                >
                                  Remove
                                </button>
                              </div>
                            ) : (
                              <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-border rounded-lg py-6 cursor-pointer hover:border-accent/50 text-ink-muted hover:text-ink transition-all">
                                <ImagePlus className="w-6 h-6" />
                                <span className="text-xs">Click to upload this firm's logo (shown above the company details)</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      if (typeof reader.result === "string") updateProjectInfo({ ...projectInfo, companyLogoImage: reader.result });
                                    };
                                    reader.readAsDataURL(file);
                                    e.target.value = "";
                                  }}
                                />
                              </label>
                            )}
                            <textarea
                              rows={6}
                              value={projectInfo.companyInfoText || ""}
                              onChange={(e) => updateProjectInfo({ ...projectInfo, companyInfoText: e.target.value })}
                              className="w-full bg-surface-2/60 border border-border focus:border-accent px-3 py-2 rounded-lg text-ink focus:outline-none text-xs font-mono resize-y"
                            />
                          </div>
                        ) : (
                          <div className="max-w-xl bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-accent uppercase tracking-wider border-b border-border pb-2">Sheet Information</h5>
                            <div className="flex items-center justify-between bg-surface-2 px-2.5 py-1.5 rounded border border-border text-xs font-mono">
                              <span className="text-ink-muted uppercase">Date</span>
                              <span className="text-ok font-bold">{new Date().toLocaleDateString()}</span>
                            </div>
                            {([
                              ["Designer Name", projectInfo.designerName],
                              ["Reviewer / QC Name", projectInfo.reviewerName],
                              ["Revision Type", projectInfo.revType],
                            ] as const).map(([label, value]) => (
                              <div key={label} className="flex items-center justify-between bg-surface-2 px-2.5 py-1.5 rounded border border-border text-xs font-mono">
                                <span className="text-ink-muted uppercase">{label}</span>
                                <span className="text-ink font-bold">{value || "—"}</span>
                              </div>
                            ))}
                            <p className="text-[10px] text-ink-muted leading-relaxed">Date auto-updates. Other values edit in Input Tab &gt; General Inputs.</p>
                          </div>
                        )}
                      </div>

                      {(() => {
                        const storedOrder = projectInfo.templateBlockOrder || [];
                        const orderedKeys = [
                          ...storedOrder.filter(k => TEMPLATE_BLOCK_CATEGORIES.some(([key]) => key === k)),
                          ...TEMPLATE_BLOCK_CATEGORIES.map(([key]) => key).filter(k => !storedOrder.includes(k)),
                        ];
                        return (
                          <TemplateBlockPreview
                            projectInfo={projectInfo}
                            layout={layouts.find(l => l.name === "G-01")}
                            orderedKeys={orderedKeys}
                          />
                        );
                      })()}
                    </div>
                  ) : (() => {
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
                                  updatedBlocks[bIdx] = { ...b, textContent: e.target.value };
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
                                  setBlockContextMenu({ key: blockKey, x: e.clientX, y: e.clientY });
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
                                          updatedBlocks[bIdx] = { ...block, name: e.target.value };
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
                                  </tr>
                                ))}
                                {blocks.length === 0 && (
                                  <tr>
                                    <td colSpan={4} className="py-6 text-center text-ink-muted italic text-[11px]">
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
                                      textContent: b.name.toUpperCase().includes("TEMPLATE BLOCK") ? b.textContent : undefined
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
                                  className="mt-2 px-3 py-2 text-left text-xs font-mono font-bold rounded-lg border border-dashed border-border text-ink-muted hover:text-ok hover:border-ok/50 transition-all flex items-center gap-2"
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
                                    <button
                                      type="button"
                                      onClick={() => setIsCreateTableModalOpen(true)}
                                      className="px-3 py-1 bg-ok hover:bg-ok text-white rounded text-xs font-semibold font-mono flex items-center gap-1 transition-all"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                      Create Custom CAD Table
                                    </button>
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
                                        disabled={noteBlock.locked === true}
                                        library={projectInfo.notesLibrary}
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
                                    ["SITE COORDINATES", info.siteCoordinates || ""],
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

                                  const updateGenericText = (value: string) => {
                                    const updatedBlocks = [...blocks];
                                    updatedBlocks[bIdx] = { ...b, textContent: value };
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
                                          onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: e.clientX, y: e.clientY, kind: "title" }); }}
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
                                                  onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: e.clientX, y: e.clientY, kind: "catalog", catalogRowIdx: idx }); }}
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
                                          onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: e.clientX, y: e.clientY, kind: "codes" }); }}
                                          title="Right-click to edit"
                                          className="w-full bg-surface-2/60 border border-border px-4 py-2.5 rounded-xl text-ink text-sm font-mono min-h-[54px] whitespace-pre-wrap select-none cursor-default"
                                        >
                                          {composeApplicableCodesText(projectInfo)}
                                        </div>
                                      ) : isLocationInfo ? (
                                        <div
                                          onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: e.clientX, y: e.clientY, kind: "location" }); }}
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
                                                    onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: e.clientX, y: e.clientY, kind: "scope" }); }}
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
                                                <img src={b.imageData} alt={b.name} className="w-full max-h-64 object-contain rounded-lg border border-border bg-surface-2" />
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
                                          </div>
                                          <div className="bg-surface-2/60 border border-border rounded-xl p-4 space-y-2 font-mono">
                                            <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">Leader Label (MLeader + MText)</label>
                                            <div
                                              onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: e.clientX, y: e.clientY, kind: "leader" }); }}
                                              title="Right-click to edit"
                                              className="w-full bg-surface-2/60 border border-border px-3 py-2 rounded-lg text-ink text-sm font-mono cursor-default select-none"
                                            >
                                              {b.leaderText !== undefined ? b.leaderText : DEFAULT_LEADER_TEXT}
                                            </div>
                                            <p className="text-[9px] text-ink-muted">Placed on the sheet as an MLeader pointing into the image, with this text as its MText label. The default usually works as-is — right-click to edit if required.</p>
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
                                                  onChange={(e) => updateLeaderText(e.target.value)}
                                                  className={titleInputCls}
                                                />
                                              </div>
                                            </>
                                          )}
                                        </div>
                                      ) : (
                                        <div
                                          onContextMenu={(e) => { e.preventDefault(); if (b.locked === true) return; setG01Popup({ x: e.clientX, y: e.clientY, kind: "generic" }); }}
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
                                                onChange={(e) => updateTitleField("projectName", e.target.value)}
                                                className={titleInputCls}
                                              />
                                            </div>
                                            <div>
                                              <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Address</label>
                                              <input
                                                type="text"
                                                value={projectInfo.address || ""}
                                                onChange={(e) => updateTitleField("address", e.target.value)}
                                                className={titleInputCls}
                                              />
                                            </div>
                                            <div className="grid grid-cols-3 gap-2">
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">City</label>
                                                <input
                                                  type="text"
                                                  value={projectInfo.city || ""}
                                                  onChange={(e) => updateTitleField("city", e.target.value)}
                                                  className={titleInputCls}
                                                />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">State</label>
                                                <input
                                                  type="text"
                                                  value={projectInfo.state || ""}
                                                  onChange={(e) => updateTitleField("state", e.target.value)}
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
                                                  onChange={(e) => updateCatalogRowTitle(rowIdx, e.target.value)}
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
                                                <input type="text" autoFocus value={projectInfo.siteCoordinates || ""} onChange={(e) => updateLocationField("siteCoordinates", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Address</label>
                                                <input type="text" value={projectInfo.address || ""} onChange={(e) => updateLocationField("address", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">City</label>
                                                <input type="text" value={projectInfo.city || ""} onChange={(e) => updateLocationField("city", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">State</label>
                                                <input type="text" value={projectInfo.state || ""} onChange={(e) => updateLocationField("state", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Zip</label>
                                                <input type="text" value={projectInfo.zip || ""} onChange={(e) => updateLocationField("zip", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">County</label>
                                                <input type="text" value={projectInfo.county || ""} onChange={(e) => updateLocationField("county", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Permitting Authority</label>
                                                <input type="text" value={projectInfo.permittingAuthority || ""} onChange={(e) => updateLocationField("permittingAuthority", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-ink-muted mb-1">Utility</label>
                                                <input type="text" value={projectInfo.utility || ""} onChange={(e) => updateLocationField("utility", e.target.value)} className={titleInputCls} />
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
                                            <textarea
                                              autoFocus
                                              rows={4}
                                              disabled={b.locked === true}
                                              value={b.textContent !== undefined ? b.textContent : b.name.replace(/\s*\((Table|MText)\)/i, "")}
                                              onChange={(e) => updateGenericText(e.target.value)}
                                              className="w-full bg-surface-2 border border-border focus:border-ok focus:outline-none px-2.5 py-2 rounded text-ink text-xs font-mono resize-y"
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
                                                  onContextMenu={(e) => { e.preventDefault(); setG02SectionPopup({ x: e.clientX, y: e.clientY, colIdx, secIdx }); }}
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
                                            className="flex items-center justify-center gap-1 py-1.5 border border-dashed border-border text-ink-muted hover:text-ok hover:border-ok/50 rounded-lg text-[10px] font-mono font-bold transition-all"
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
                                                className={`w-full bg-surface-2 border focus:outline-none px-2.5 py-2 rounded text-ink text-xs font-mono resize-y ${!isCec ? "border-ok/60" : "border-border focus:border-ok"}`}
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
                                                className={`w-full bg-surface-2 border focus:outline-none px-2.5 py-2 rounded text-ink text-xs font-mono resize-y ${isCec ? "border-ok/60" : "border-border focus:border-ok"}`}
                                              />
                                            </div>
                                            <p className="text-[9px] text-ink-muted leading-relaxed">Active version is set by Template Details &gt; Code Reference.</p>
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
                    <button
                      type="button"
                      onClick={() => setActiveInputSubTab("general")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeInputSubTab === "general"
                        ? "bg-ok text-white shadow-sm "
                        : "bg-surface-2 text-ink-muted hover:text-ink border border-border"
                      }`}
                    >
                      <ClipboardList className="w-3.5 h-3.5" />
                      GENERAL INPUTS
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveInputSubTab("library")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeInputSubTab === "library"
                        ? "bg-ok text-white shadow-sm "
                        : "bg-surface-2 text-ink-muted hover:text-ink border border-border"
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      LIBRARY
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveInputSubTab("specs")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeInputSubTab === "specs"
                        ? "bg-ok text-white shadow-sm "
                        : "bg-surface-2 text-ink-muted hover:text-ink border border-border"
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      SPEC SHEETS
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveInputSubTab("nectables")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeInputSubTab === "nectables"
                        ? "bg-ok text-white shadow-sm "
                        : "bg-surface-2 text-ink-muted hover:text-ink border border-border"
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      NEC CODE TABLES
                    </button>
                  </div>

                  {activeInputSubTab === "general" ? (
                    <div className="flex flex-1 min-h-0 overflow-hidden">
                      {/* GENERAL INPUTS vs NOTES SWITCHER — vertical nav */}
                      <div className="w-40 shrink-0 flex flex-col gap-1.5 p-3 border-r border-border overflow-y-auto">
                        {([
                          ["template", "TEMPLATE DETAILS"],
                          ["inputs", "GENERAL INPUTS"],
                          ["mleaders", "M-LEADERS"],
                          ["notes", "NOTES"],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setActiveGeneralSection(key)}
                            className={`px-2.5 py-1.5 pl-2 text-left text-[11px] font-mono font-bold rounded transition-all flex items-center gap-1 border border-border ${activeGeneralSection === key
                              ? "bg-accent-tint text-accent"
                              : "bg-surface-2 text-ink-muted hover:text-ink"
                            }`}
                            style={{ borderLeft: activeGeneralSection === key ? "3px solid var(--accent)" : undefined }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="flex-1 min-h-0 overflow-y-auto">
                      {activeGeneralSection === "notes" ? (
                        /* GENERAL & SHEET NOTES */
                        <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto font-mono">
                          <div className="flex items-center justify-between border-b border-border pb-2.5">
                            <div>
                              <h3 className="text-xs font-mono font-bold text-ok uppercase tracking-wider flex items-center gap-2">
                                <span>General & Sheet Notes (G-01, E-01, E-03)</span>
                              </h3>
                              <p className="text-[11px] text-ink-muted mt-1 font-mono">
                                Select predefined notes or add custom notes. Only checked points populate into BricsCAD AutoLISP output.
                              </p>
                            </div>
                            <span className="text-[10px] text-ok bg-ok/10 border border-ok/20 px-2.5 py-1 rounded font-mono shrink-0">
                              ✓ Live Synced to LISP Output
                            </span>
                          </div>

                          {(() => {
                            const targetNoteLayout = layouts.find(l => l.name === "G-01") || layouts.find(l => l.name === "E-01") || layouts.find(l => l.name === "E-03") || layouts[0];
                            const targetBlocks = targetNoteLayout?.blocks || [];
                            const noteBlock = targetBlocks.find(b => b.name.toUpperCase().includes("NOTE")) || {
                              name: "NOTES (MText)",
                              textContent: `[x] SCOPE OF WORK SHALL COMPLY WITH THE 2025 CEC ART. 625 – ELECTRIC VEHICLE POWER TRANSFER SYSTEM.\n[x] ALL EQUIPMENT AND TERMINALS MUST BE MINIMUM 75°C RATED.\n[x] THE INSTALLATION OF TWO 600-AMPERE EV DISTRIBUTION PANEL BREAKERS MEETS THE COMPLIANCE REQUIREMENTS SPECIFIED IN CEC SECTION 625.43.\n[x] LOAD MANAGEMENT (SOFTWARE BASED) FOR EV CHARGER WILL LIMIT TOTAL CURRENT ON EACH PHASE TO NOT EXCEED 960A CONTINUOUS (1200A PANEL/OCPD RATING) ON THE EVCS DISTRIBUTION PANEL.`
                            };

                            return (
                              <NotesEditor
                                textContent={noteBlock.textContent || ""}
                                library={projectInfo.notesLibrary}
                                onUpdateContent={(newContent) => {
                                  const updatedLayouts = layouts.map(l => {
                                    const blocks = l.blocks || [];
                                    const noteIdx = blocks.findIndex(b => b.name.toUpperCase().includes("NOTE"));
                                    if (noteIdx !== -1) {
                                      const updatedBlocks = [...blocks];
                                      updatedBlocks[noteIdx] = { ...updatedBlocks[noteIdx], textContent: newContent };
                                      return { ...l, blocks: updatedBlocks };
                                    }
                                    return l;
                                  });
                                  updateLayouts(updatedLayouts);
                                }}
                              />
                            );
                          })()}
                        </div>
                      ) : activeGeneralSection === "mleaders" ? (
                        /* M-LEADERS — every MLeader + MText label (Location Map / Vicinity Map "Leader Label") across all sheets, editable centrally instead of right-clicking each block */
                        <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto font-mono">
                          <div className="border-b border-border pb-2.5">
                            <h3 className="text-xs font-mono font-bold text-ok uppercase tracking-wider flex items-center gap-2">
                              <span>MLeader Labels (Location Map / Vicinity Map)</span>
                            </h3>
                            <p className="text-[11px] text-ink-muted mt-1 font-mono">
                              Edit every MLeader + MText label placed on a map detail image, across all sheets, from one place.
                            </p>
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
                                          updatedBlocks[blockIdx] = { ...block, leaderText: e.target.value };
                                          const updatedLayouts = [...layouts];
                                          updatedLayouts[layoutIdx] = { ...targetLayout, blocks: updatedBlocks };
                                          updateLayouts(updatedLayouts);
                                        }}
                                        className="w-full bg-surface-2 border border-border focus:border-ok px-3 py-1.5 rounded-lg text-ink focus:outline-none text-xs font-mono"
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}
                        </div>
                      ) : activeGeneralSection === "template" ? (
                        /* TEMPLATE DETAILS — moved here from Template Manager so code standard/edition can be set without leaving Input Tab */
                        <div className="flex-1 p-5 overflow-y-auto flex flex-wrap gap-5 items-start">
                          <div className="w-full max-w-xs bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-accent uppercase tracking-wider border-b border-border pb-2">Client Logo</h5>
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
                                      if (typeof reader.result === "string") updateProjectInfo({ ...projectInfo, clientLogoImage: reader.result });
                                    };
                                    reader.readAsDataURL(file);
                                    e.target.value = "";
                                  }}
                                />
                              </label>
                            )}
                          </div>
                          <div className="max-w-xl bg-surface-2/60 border border-border rounded-xl p-4 space-y-4 font-mono">
                            <h5 className="text-xs font-bold text-accent uppercase tracking-wider border-b border-border pb-2">
                              Electrical Code Standard
                            </h5>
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
                            <p className="text-[10px] text-ink-muted leading-relaxed">
                              Determines which code standard and table references are used across all wire/OCPD calculations project-wide.
                            </p>
                          </div>
                        </div>
                      ) : (
                        /* GENERAL INPUTS — responsive grid so wide screens aren't wasted on a single narrow column */
                        <div className="flex-1 p-5 font-mono overflow-y-auto">
                          <div className="max-w-7xl grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-8 gap-y-0.5 items-start">
                            {(() => {
                              const row = (label: string, input: React.ReactNode, wide = false) => (
                                <div key={label} className={`flex flex-col gap-1.5 py-2.5 border-b border-border/60 ${wide ? "sm:col-span-2 xl:col-span-3" : ""}`}>
                                  <label className="text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">{label}</label>
                                  {input}
                                </div>
                              );
                              const sectionHeader = (label: string) => (
                                <h5 key={label} className="col-span-full text-xs font-bold text-ok uppercase tracking-wider pt-6 pb-1 first:pt-0">{label}</h5>
                              );
                              const inputCls = "w-full bg-surface-2 border border-border focus:border-ok px-3 py-1.5 rounded-lg text-ink focus:outline-none text-xs font-mono";

                              return (
                                <>
                                  {sectionHeader("Site Conditions")}
                                  {row("Minimum Temperature (°C)",
                                    <input
                                      type="number"
                                      value={projectInfo.minAmbientTemp ?? ''}
                                      onChange={(e) => updateProjectInfo({ ...projectInfo, minAmbientTemp: e.target.value === '' ? undefined : Number(e.target.value) })}
                                      className={inputCls}
                                    />
                                  )}
                                  {row("Maximum Temperature (°C)",
                                    <input
                                      type="number"
                                      value={projectInfo.maxAmbientTemp ?? ''}
                                      onChange={(e) => updateProjectInfo({ ...projectInfo, maxAmbientTemp: e.target.value === '' ? undefined : Number(e.target.value) })}
                                      className={inputCls}
                                    />
                                  )}

                                  {sectionHeader("Title Block (G-01)")}
                                  {row("Project Number",
                                    <input type="text" value={projectInfo.projectNum || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, projectNum: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Project Name",
                                    <input type="text" value={projectInfo.projectName || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, projectName: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Address",
                                    <input type="text" value={projectInfo.address || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, address: e.target.value })} className={inputCls} />
                                  )}
                                  {row("City",
                                    <input type="text" value={projectInfo.city || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, city: e.target.value })} className={inputCls} />
                                  )}
                                  {row("State",
                                    <input type="text" value={projectInfo.state || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, state: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Zip",
                                    <input type="text" value={projectInfo.zip || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, zip: e.target.value })} className={inputCls} />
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
                                                next[i] = e.target.value;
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
                                  })(), true)}

                                  {sectionHeader("Sheet Information")}
                                  {row("Designer Name",
                                    <>
                                      <input type="text" list="designer-name-presets" value={projectInfo.designerName || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, designerName: e.target.value })} className={inputCls} />
                                      <datalist id="designer-name-presets">
                                        {(projectInfo.defaultsLibrary?.designerName || []).filter(v => v && !(projectInfo.defaultsLibraryHidden?.designerName || []).includes(v)).map(v => <option key={v} value={v} />)}
                                      </datalist>
                                    </>
                                  )}
                                  {row("Reviewer / QC Name",
                                    <>
                                      <input type="text" list="reviewer-name-presets" value={projectInfo.reviewerName || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, reviewerName: e.target.value })} className={inputCls} />
                                      <datalist id="reviewer-name-presets">
                                        {(projectInfo.defaultsLibrary?.reviewerName || []).filter(v => v && !(projectInfo.defaultsLibraryHidden?.reviewerName || []).includes(v)).map(v => <option key={v} value={v} />)}
                                      </datalist>
                                    </>
                                  )}
                                  {row("Revision Type",
                                    <input type="text" value={projectInfo.revType || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, revType: e.target.value })} className={inputCls} />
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
                                      onChange={(e) => updateProjectInfoSynced({ ...projectInfo, additionalCodeNotes: e.target.value })}
                                      rows={2}
                                      className={inputCls + " resize-y"}
                                    />, true
                                  )}

                                  {sectionHeader("Project Scope of Work (G-01)")}
                                  {row("No. of EVCS",
                                    <input type="number" min={0} value={projectInfo.numEvcs || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, numEvcs: e.target.value })} className={inputCls} />
                                  )}
                                  {row("EVCS Mfg. & Model",
                                    <input type="text" value={projectInfo.evcsMfgModel || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, evcsMfgModel: e.target.value })} className={inputCls} />
                                  )}
                                  {row("EVCS Mounting",
                                    <select value={projectInfo.evcsMounting || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, evcsMounting: e.target.value })} className={inputCls + " font-bold"}>
                                      <option value="">Select…</option>
                                      <option value="PEDESTAL MOUNTED">PEDESTAL MOUNTED</option>
                                      <option value="WALL MOUNTED">WALL MOUNTED</option>
                                      <option value="FLOOR MOUNTED">FLOOR MOUNTED</option>
                                    </select>
                                  )}
                                  {(projectInfo.evcsMounting || "").toUpperCase() === "PEDESTAL MOUNTED" && row("Pedestal Qty.",
                                    <input type="number" min={0} value={projectInfo.pedestalQty || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, pedestalQty: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Bollard Qty",
                                    <input type="number" min={0} value={projectInfo.bollardQty || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, bollardQty: e.target.value })} className={inputCls} />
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
                                      onChange={(e) => updateProjectInfo({ ...projectInfo, defaultRevisionDescription: e.target.value })}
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
                      <div className="w-40 shrink-0 flex flex-col gap-1.5 p-3 border-r border-border overflow-y-auto">
                        {([
                          ["notes", "NOTES LIBRARY"],
                          ["mleaders", "M-LEADERS LIBRARY"],
                          ["defaults", "DEFAULTS LIBRARY"],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setActiveLibrarySection(key)}
                            className={`px-2.5 py-1.5 pl-2 text-left text-[11px] font-mono font-bold rounded transition-all flex items-center gap-1 border border-border ${activeLibrarySection === key
                              ? "bg-accent-tint text-accent"
                              : "bg-surface-2 text-ink-muted hover:text-ink"
                            }`}
                            style={{ borderLeft: activeLibrarySection === key ? "3px solid var(--accent)" : undefined }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="flex-1 min-h-0 overflow-y-auto">
                      {activeLibrarySection === "notes" ? (
                        /* NOTES LIBRARY — reusable predefined note points, managed here and toggled per sheet without leaving Input Tab */
                        <div className="flex-1 p-5 overflow-y-auto">
                          {(() => {
                            const eligibleLayouts = layouts.filter(l => (l.blocks || []).some(b => b.name.toUpperCase().includes("NOTE")));
                            const effectiveSheet = selectedNotesLibrarySheet;
                            const activeLayoutIdx = layouts.findIndex(l => l.name === effectiveSheet);
                            const activeLayout = activeLayoutIdx !== -1 ? layouts[activeLayoutIdx] : undefined;
                            const noteBlockIdx = activeLayout ? (activeLayout.blocks || []).findIndex(b => b.name.toUpperCase().includes("NOTE")) : -1;
                            const noteBlock = activeLayout && noteBlockIdx !== -1 ? activeLayout.blocks![noteBlockIdx] : undefined;
                            const sheetItems = parseNotesItems(noteBlock?.textContent || "");
                            const libraryList = projectInfo.notesLibrary || [];
                            const filteredLibrary = libraryList
                              .map((text, idx) => ({ text, idx }))
                              .filter(({ text }) => !notesLibrarySearch.trim() || text.toLowerCase().includes(notesLibrarySearch.toLowerCase().trim()));
                            const activeCountOnSheet = libraryList.filter(t => sheetItems.some(i => i.enabled && i.text.trim() === t.trim())).length;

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
                            const toggleLibraryPointOnSheet = (text: string) => {
                              if (!activeLayout || !noteBlock || noteBlockIdx === -1) return;
                              const items = parseNotesItems(noteBlock.textContent || "");
                              const matchIdx = items.findIndex(i => i.text.trim() === text.trim());
                              const updatedItems = matchIdx !== -1
                                ? items.map((it, i) => (i === matchIdx ? { ...it, enabled: !it.enabled } : it))
                                : [...items, { id: `note_${Date.now()}`, text, enabled: true }];
                              const updatedBlocks = [...(activeLayout.blocks || [])];
                              updatedBlocks[noteBlockIdx] = { ...noteBlock, textContent: formatNotesContent(updatedItems) };
                              const updatedLayouts = [...layouts];
                              updatedLayouts[activeLayoutIdx] = { ...activeLayout, blocks: updatedBlocks };
                              updateLayouts(updatedLayouts);
                            };

                            if (eligibleLayouts.length === 0) {
                              return (
                                <div className="flex flex-col items-center justify-center text-ink-muted py-12 text-center bg-surface-2/20 border border-border rounded-lg">
                                  <p className="italic text-xs font-mono text-ink-muted">No sheet with a Notes block found.</p>
                                </div>
                              );
                            }

                            return (
                              <div className="bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                                {/* Sheet selector */}
                                <div className={`flex items-center justify-between gap-3 ${effectiveSheet ? "border-b border-border pb-2.5" : ""}`}>
                                  <div className="flex items-center gap-2">
                                    <label className="text-[10px] uppercase font-mono font-semibold text-ink-muted tracking-wider">Sheet</label>
                                    <select
                                      value={effectiveSheet}
                                      onChange={(e) => setSelectedNotesLibrarySheet(e.target.value)}
                                      className="bg-surface-2 border border-border focus:border-accent px-2.5 py-1 rounded-lg text-ink focus:outline-none text-xs font-mono font-bold"
                                    >
                                      <option value="">Select a sheet...</option>
                                      {eligibleLayouts.map(l => <option key={l.name} value={l.name}>{l.name}</option>)}
                                    </select>
                                  </div>
                                  {effectiveSheet && (
                                    <span className="text-[10px] text-ok bg-ok/10 border border-ok/20 px-2 py-0.5 rounded font-mono shrink-0">
                                      {activeCountOnSheet} of {libraryList.length} active here
                                    </span>
                                  )}
                                </div>

                                {effectiveSheet && (
                                  <>
                                    {/* Search bar */}
                                    <div className="relative flex items-center">
                                      <Search className="w-3.5 h-3.5 text-ok absolute left-2.5 pointer-events-none" />
                                      <input
                                        type="text"
                                        value={notesLibrarySearch}
                                        onChange={(e) => setNotesLibrarySearch(e.target.value)}
                                        className="w-full bg-surface-2 border border-border focus:border-ok/70 text-ink font-mono focus:outline-none transition-all placeholder-ink-muted text-[11px] pl-8 pr-7 py-1.5 rounded-lg"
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
                                        const isActiveOnSheet = sheetItems.some(i => i.enabled && i.text.trim() === text.trim());
                                        return (
                                          <div key={idx} className="flex items-start gap-1.5 p-1.5 rounded-xl border border-border bg-surface-2/60 hover:border-border transition-all">
                                            <button
                                              type="button"
                                              onClick={() => toggleLibraryPointOnSheet(text)}
                                              title={isActiveOnSheet ? `Remove from ${effectiveSheet}'s Notes` : `Add to ${effectiveSheet}'s Notes`}
                                              className={`pt-1 shrink-0 transition-all ${isActiveOnSheet ? "text-ok hover:text-ok" : "text-ink-muted hover:text-ink-muted"}`}
                                            >
                                              {isActiveOnSheet ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
                                            </button>
                                            <textarea
                                              rows={1}
                                              value={text}
                                              onChange={(e) => handleEditLibraryPoint(idx, e.target.value)}
                                              className="flex-1 bg-surface-2 border border-border focus:border-ok font-mono focus:outline-none transition-all resize-y text-[11px] p-1.5 rounded-lg min-h-[28px]"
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
                                          onChange={(e) => setMleaderLibrarySearch(e.target.value)}
                                          className="w-full bg-surface-2 border border-border focus:border-ok/70 text-ink font-mono focus:outline-none transition-all placeholder-ink-muted text-[11px] pl-8 pr-7 py-1.5 rounded-lg"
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
                                                onChange={(e) => handleEditLibraryPoint(idx, e.target.value)}
                                                className="flex-1 bg-surface-2 border border-border focus:border-ok font-mono focus:outline-none transition-all resize-y text-[11px] p-1.5 rounded-lg min-h-[28px]"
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
                          {defaultsLibraryCategoriesConfig.categories.map((category) => {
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
                              if (!window.confirm("Delete this preset value?")) return;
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
                              <div key={category.key} className="bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 font-mono">
                                <h5 className="text-xs font-bold text-accent uppercase tracking-wider border-b border-border pb-2">{category.label}</h5>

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
                                        onChange={(e) => handleEditValue(idx, e.target.value)}
                                        className="flex-1 bg-surface-2 border border-border focus:border-ok font-mono focus:outline-none transition-all text-[11px] p-1.5 rounded-lg"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteValue(idx)}
                                        title="Delete from library"
                                        className="text-ink-muted hover:text-danger hover:bg-surface-2 rounded-lg transition-all shrink-0 p-1"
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
                              </div>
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
                    <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto">
                      <h3 className="text-xs font-mono font-bold text-ok uppercase tracking-wider">Specification Sheets & Documents</h3>
                      <p className="text-xs text-ink-muted font-mono">Spec sheet cutsheets & EVSE technical documentation manager.</p>
                    </div>
                  )}
                </div>
              ) : activeWorkspaceTab === "electrical" ? (() => {
                  const e03xLayouts = layouts.filter(l => /^E-03\.\d+$/.test(l.name) && getLoadSchedulePanels(l).length > 0);
                  const e03MainCandidate = e03xLayouts.find(l => l.name === "E-03.1");
                  const defaultE03xSheet = e03MainCandidate?.name || e03xLayouts[0]?.name || "";

                  // Equipment Details editor (Transformer/Meter/Panel/Sub Panel/EV Charger + the
                  // Single-Line Preview) always lives on E-03 — it's the one shared source of
                  // truth for the equipment graph, not per-sheet like the calc tabs below.
                  const equipmentLayout = layouts.find(l => l.name === "E-03");
                  const equipmentIdx = layouts.findIndex(l => l.name === "E-03");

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

                  const ELECTRICAL_CALC_TABS: [typeof activeElectricalCalcTab, string, typeof Cpu][] = [
                    ["inputs", "Inputs", ClipboardList],
                    ["ocpd", "OCPD", Cpu],
                    ["wiresize", "Wiresize", Cpu],
                    ["conduit", "Conduit Schedule", Table],
                    ["loadschedule", "Load Schedule", Table],
                    ["voltagedrop", "Voltage Drop", Cpu],
                  ];

                  const renderCalcSheetPicker = (value: string, onChange: (v: string) => void, options: LayoutConfig[] = calcSheetOptions) =>
                    options.length > 0 && (
                      <div className="px-4 pt-4 pb-3 border-b border-border/60 shrink-0">
                        <label className="block text-[10px] uppercase font-mono font-semibold text-ink-muted mb-1.5 tracking-wider">Sheet</label>
                        <div className="flex flex-wrap gap-1.5">
                          {options.map(l => (
                            <button
                              key={l.name}
                              type="button"
                              onClick={() => {
                                onChange(l.name);
                                setActiveTab(l.name);
                              }}
                              className={`px-3.5 py-1.5 rounded-lg text-xs font-mono font-bold border transition-all ${
                                value === l.name
                                  ? "bg-gold-tint/40 text-gold border-gold/40 shadow-md "
                                  : "bg-surface-2/50 border-border text-ink-muted hover:text-ink hover:bg-surface-2"
                              }`}
                            >
                              {l.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    );

                  const emptySheetState = (message: string) => (
                    <div className="flex flex-col items-center justify-center text-ink-muted py-10 text-center bg-surface-2/20 border border-border rounded-lg">
                      <Cpu className="w-8 h-8 opacity-20 mb-2 text-accent" />
                      <p className="italic text-xs font-mono text-ink-muted">{message}</p>
                    </div>
                  );

                  return (
                <div className="flex flex-1 min-h-0 bg-page overflow-hidden">
                  {/* OUTER VERTICAL TABS: Electrical Calculations sub-tabs */}
                  <div className="w-48 shrink-0 flex flex-col gap-1.5 p-3 border-r border-border overflow-y-auto">
                    <div className="px-3 py-2 text-left text-xs font-mono font-bold rounded-lg border bg-accent-tint text-accent border-accent/30 shadow-md flex items-center gap-2">
                      <Cpu className="w-3.5 h-3.5 shrink-0" />
                      Electrical Calculations
                    </div>

                    <div className="ml-2 mt-1 flex flex-col gap-1 border-l border-border pl-2">
                      {ELECTRICAL_CALC_TABS.map(([key, label, Icon]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setActiveElectricalCalcTab(key)}
                          className={`px-2.5 py-1.5 pl-2 text-left text-[11px] font-mono font-semibold rounded-lg border border-border transition-all flex items-center gap-1.5 ${
                            activeElectricalCalcTab === key
                              ? "bg-accent-tint text-accent"
                              : "bg-surface-2 text-ink-muted hover:text-ink hover:bg-surface"
                          }`}
                          style={{ borderLeft: activeElectricalCalcTab === key ? "3px solid var(--accent)" : undefined }}
                        >
                          <Icon className="w-3 h-3 shrink-0" />
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* CONTENT */}
                  <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                  {activeElectricalCalcTab === "inputs" ? (
                    <div className="flex-1 min-h-0 overflow-y-auto p-5 font-mono flex gap-6">
                      <div className="flex flex-col gap-6 flex-1 min-w-[420px]">
                      <div className="w-full bg-surface-2/60 border border-border rounded-xl p-4 space-y-4 shrink-0">
                        <div className="flex items-center justify-between border-b border-border pb-2">
                          <h5 className="text-xs font-bold text-accent uppercase tracking-wider">
                            Equipment Details
                          </h5>
                          <button
                            type="button"
                            onClick={handleResetElectricalInputs}
                            title="Clear all Equipment Details (electrical inputs)"
                            className="flex items-center gap-1.5 px-2.5 py-1 border rounded-lg text-[10px] font-mono transition-all bg-surface-2 border-border text-ink-muted hover:bg-danger-tint hover:border-danger/40 hover:text-danger"
                          >
                            <RefreshCcw className="w-3 h-3" />
                            <span>Reset Inputs</span>
                          </button>
                        </div>
                        {equipmentLayout && (
                          <EquipmentTagList
                            layout={equipmentLayout}
                            layouts={layouts}
                            selectedLayoutIndex={equipmentIdx}
                            updateLayouts={updateLayouts}
                            saveLispToDisk={saveLispToDisk}
                          />
                        )}
                        <p className="text-[10px] text-ink-muted -mt-2 pt-2 border-t border-border">
                          Charger current/count come from the EV Charger entries above. Voltage for OCPD comes from the Panel entry's Voltage setting above — no separate entry.
                        </p>
                      </div>
                      </div>

                      <div className="w-[420px] shrink-0 bg-surface-2/60 border border-border rounded-xl p-4 space-y-3 self-start sticky top-0">
                        <h5 className="text-xs font-bold text-accent uppercase tracking-wider border-b border-border pb-2">
                          Single-Line Preview
                        </h5>
                        <SldMiniPreview nodes={equipmentLayout?.sldEquipment?.nodes || []} />
                      </div>
                    </div>
                  ) : activeElectricalCalcTab === "ocpd" ? (
                    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                      {renderCalcSheetPicker(ocpdSheetName, setActiveOcpdCalcSheet)}
                      <div className="flex-1 min-h-0 overflow-y-auto p-4">
                        {ocpdLayout ? (
                          <OcpdSizer
                            layout={ocpdLayout}
                            layouts={layouts}
                            selectedLayoutIndex={ocpdIdx}
                            updateLayouts={updateLayouts}
                            saveLispToDisk={saveLispToDisk}
                            projectInfo={projectInfo}
                            updateProjectInfo={updateProjectInfo}
                          />
                        ) : emptySheetState("No E-03 / E-03.x sheet available.")}
                      </div>
                    </div>
                  ) : activeElectricalCalcTab === "wiresize" ? (
                    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                      {renderCalcSheetPicker(wiresizeSheetName, setActiveWiresizeCalcSheet)}
                      <div className="flex-1 min-h-0 overflow-y-auto p-4">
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
                          />
                        ) : emptySheetState("No E-03 / E-03.x sheet available.")}
                      </div>
                    </div>
                  ) : activeElectricalCalcTab === "conduit" ? (
                    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                      {renderCalcSheetPicker(conduitSheetName, setActiveConduitCalcSheet)}
                      <div className="flex-1 min-h-0 overflow-y-auto p-4">
                        {conduitLayout ? (
                          <ConduitSchedule
                            layout={conduitLayout}
                            layouts={layouts}
                            selectedLayoutIndex={conduitIdx}
                            updateLayouts={updateLayouts}
                            saveLispToDisk={saveLispToDisk}
                          />
                        ) : emptySheetState("No E-03 / E-03.x sheet available.")}
                      </div>
                    </div>
                  ) : activeElectricalCalcTab === "loadschedule" ? (
                    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                      {renderCalcSheetPicker(loadScheduleSheetName, setActiveLoadScheduleCalcSheet, loadScheduleSheetOptions)}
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
                    </div>
                  ) : activeElectricalCalcTab === "voltagedrop" ? (
                    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                      {renderCalcSheetPicker(voltageDropSheetName, setActiveVoltageDropCalcSheet)}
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
                    </div>
                  ) : null}
                  </div>
                </div>
                  );
                })() : activeWorkspaceTab === "lisp" ? (
                <div className="flex flex-col flex-1 min-h-0 bg-surface-2">
                  {/* LISP / JSON sub-tab toggle */}
                  <div className="border-b border-border bg-surface-2/90 flex items-center gap-1.5 px-4 pt-2 shrink-0">
                    <button
                      onClick={() => setLispSubTab("lisp")}
                      className={`px-3 py-1.5 text-[11px] font-semibold rounded-t-lg font-mono tracking-wider flex items-center gap-1.5 transition-all ${
                        lispSubTab === "lisp"
                          ? "bg-surface-2 text-accent border border-b-0 border-border"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      LISP CODE
                    </button>
                    <button
                      onClick={() => setLispSubTab("json")}
                      className={`px-3 py-1.5 text-[11px] font-semibold rounded-t-lg font-mono tracking-wider flex items-center gap-1.5 transition-all ${
                        lispSubTab === "json"
                          ? "bg-surface-2 text-accent border border-b-0 border-border"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      JSON CONFIG
                    </button>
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
                            <button
                              onClick={saveConfigFileToDisk}
                              disabled={!activeConfigFile}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-accent hover:bg-accent-bright text-white rounded-lg font-medium text-xs font-mono transition-all active:scale-95 disabled:opacity-40"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>Save to Disk</span>
                            </button>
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
                      <button
                        onClick={() => saveLispToDisk(layouts)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-accent hover:bg-accent-bright text-white rounded-lg font-medium text-xs font-mono transition-all active:scale-95"
                        title="Save changes directly to generate_sheets.lsp on disk"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>Save to Disk</span>
                      </button>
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
                        <li>In BricsCAD, type <code className="text-indigo-600 dark:text-indigo-400 font-mono">RL</code> to reload the file.</li>
                        <li>Type <code className="text-indigo-600 dark:text-indigo-400 font-mono">MAIN</code> to execute the drawings layout preparation.</li>
                      </ol>
                    </div>
                  </div>
                </div>
                  )}
                </div>
              ) : activeWorkspaceTab === "settings" ? (
                <div className="flex flex-col flex-1 min-h-0 bg-surface-2 overflow-y-auto">
                  {/* SETTINGS SUB-NAVIGATION BAR */}
                  <div className="flex items-center gap-2 p-3 bg-surface-2/90 border-b border-border shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveSettingsSubTab("users")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeSettingsSubTab === "users"
                        ? "bg-accent text-white shadow-sm shadow-accent/30"
                        : "bg-surface-2 text-ink-muted hover:text-ink border border-border"
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      User Access Control List
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSettingsSubTab("permissions")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeSettingsSubTab === "permissions"
                        ? "bg-accent text-white shadow-sm shadow-accent/30"
                        : "bg-surface-2 text-ink-muted hover:text-ink border border-border"
                      }`}
                    >
                      <Key className="w-3.5 h-3.5" />
                      Role Permissions
                    </button>
                  </div>

                  {activeSettingsSubTab === "users" ? (
                    /* SUB-SECTION 2: USER ACCESS CONTROL LIST */
                    <div className="p-6 space-y-6">
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-sm font-mono font-bold text-ink uppercase flex items-center gap-2">
                            <UserPlus className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                            User Access Directory
                          </h3>
                          <p className="text-[11px] text-ink-muted font-sans">Configure authorized team members and user roles.</p>
                        </div>
                      </div>

                      {/* Add User Form */}
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!newUsername.trim()) return;
                          const newUser: UserEntry = {
                            id: String(Date.now()),
                            username: newUsername.trim(),
                            role: newUserRole,
                            status: "Active",
                            lastAccess: "Just created"
                          };
                          const updated = [...userList, newUser];
                          setUserList(updated);
                          localStorage.setItem("bricscad_user_entries", JSON.stringify(updated));
                          setNewUsername("");
                        }}
                        className="bg-surface-2/60 p-4 rounded-xl border border-border flex gap-3 items-end"
                      >
                        <div className="flex-1">
                          <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1">User Email / Username</label>
                          <input
                            type="text"
                            value={newUsername}
                            onChange={(e) => setNewUsername(e.target.value)}
                            className="w-full bg-surface-2 border border-border px-3 py-2 rounded-lg text-ink font-mono text-xs focus:border-purple-500 focus:outline-none"
                          />
                        </div>
                        <div className="w-40">
                          <label className="block text-[10px] font-mono text-ink-muted uppercase mb-1">Assigned Role</label>
                          <select
                            value={newUserRole}
                            onChange={(e) => setNewUserRole(e.target.value as any)}
                            className="w-full bg-surface-2 border border-border px-3 py-2 rounded-lg text-ink font-mono text-xs focus:border-purple-500 focus:outline-none"
                          >
                            <option value="CAD Designer">CAD Designer</option>
                            <option value="Engineer">Engineer</option>
                            <option value="Admin">Admin</option>
                            <option value="Viewer">Viewer</option>
                          </select>
                        </div>
                        <button
                          type="submit"
                          className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-mono font-bold flex items-center gap-1.5 shadow-md shadow-purple-600/20"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Add User
                        </button>
                      </form>

                      {/* User List Table */}
                      <div className="border border-border rounded-xl overflow-hidden bg-surface-2/40">
                        <table className="w-full text-left font-mono text-xs">
                          <thead>
                            <tr className="bg-surface-2 border-b border-border text-[10px] text-ink-muted uppercase font-bold">
                              <th className="py-2.5 px-4">User</th>
                              <th className="py-2.5 px-4">Role</th>
                              <th className="py-2.5 px-4">Status</th>
                              <th className="py-2.5 px-4 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {userList.map((user) => (
                              <tr key={user.id} className="border-b border-border/60 hover:bg-surface-2/40">
                                <td className="py-2.5 px-4 text-ink">{user.username}</td>
                                <td className="py-2.5 px-4 text-purple-600 dark:text-purple-400 font-bold">{user.role}</td>
                                <td className="py-2.5 px-4">
                                  <span className="px-2 py-0.5 text-[9px] bg-ok/10 text-ok border border-ok/20 rounded">
                                    {user.status}
                                  </span>
                                </td>
                                <td className="py-2.5 px-4 text-right">
                                  <button
                                    onClick={() => {
                                      const updated = userList.filter(u => u.id !== user.id);
                                      setUserList(updated);
                                      localStorage.setItem("bricscad_user_entries", JSON.stringify(updated));
                                    }}
                                    className="p-1 text-ink-muted hover:text-danger rounded"
                                    title="Remove User"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    /* SUB-SECTION 3: ROLE PERMISSIONS */
                    <div className="p-6 space-y-4">
                      <h3 className="text-sm font-mono font-bold text-ink uppercase flex items-center gap-2">
                        <Key className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                        Role-Based Access Matrix
                      </h3>
                      <div className="border border-border rounded-xl overflow-hidden bg-surface-2/40 p-4 font-mono text-xs space-y-3">
                        <div className="flex justify-between items-center py-2 border-b border-border">
                          <span className="text-ink">Admin Role</span>
                          <span className="text-ok">Full Template Manager & Settings Control</span>
                        </div>
                        <div className="flex justify-between items-center py-2 border-b border-border">
                          <span className="text-ink">CAD Designer Role</span>
                          <span className="text-accent">Standard User Interface & Sheet Generator</span>
                        </div>
                        <div className="flex justify-between items-center py-2">
                          <span className="text-ink">Viewer Role</span>
                          <span className="text-ink-muted">Read-Only Layout Preview</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                null
              )}

            </section>
      </main>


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
                  onChange={(e) => setNewTableName(e.target.value)}
                  className="w-full bg-surface-2 border border-border focus:border-ok px-3 py-2 rounded text-ink"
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
                    className="w-full bg-surface-2 border border-border focus:border-ok px-3 py-2 rounded text-ink"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">Y Coordinate (in)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={newTableY}
                    onChange={(e) => setNewTableY(parseFloat(e.target.value) || 0)}
                    className="w-full bg-surface-2 border border-border focus:border-ok px-3 py-2 rounded text-ink"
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
                    className="w-full bg-surface-2 border border-border focus:border-ok px-3 py-2 rounded text-ink"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-ink-muted uppercase mb-1">Number of Columns</label>
                  <input
                    type="number"
                    value={newTableCols}
                    onChange={(e) => setNewTableCols(parseInt(e.target.value) || 1)}
                    className="w-full bg-surface-2 border border-border focus:border-ok px-3 py-2 rounded text-ink"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-ink-muted uppercase mb-1">Headers (Comma-separated)</label>
                <input
                  type="text"
                  value={newTableHeaders}
                  onChange={(e) => setNewTableHeaders(e.target.value)}
                  className="w-full bg-surface-2 border border-border focus:border-ok px-3 py-2 rounded text-ink"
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
              <button
                type="button"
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
                className="px-4 py-2 bg-ok hover:bg-ok text-white rounded font-semibold text-xs flex items-center gap-1.5 shadow-md "
              >
                <Plus className="w-4 h-4" />
                Create Table in CAD
              </button>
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

