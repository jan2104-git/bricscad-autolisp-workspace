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
  SldBlockMapping,
  SldBlockMappingEntry
} from "./utils/lispGenerator";
import { buildSldTree } from "./utils/sldTopology";
import { PanelHeaderInfo, PanelPhaseConfig, SavedPanel } from "./types/nec";
import { generateMultiSheetPdf, downloadPdf } from "./utils/pdfGenerator";
import WireSizer from "./components/WireSizer";
import OcpdSizer from "./components/OcpdSizer";
import ConduitSchedule from "./components/ConduitSchedule";
import VoltageDropSchedule from "./components/VoltageDropSchedule";
import PanelLoadSchedule from "./components/PanelLoadSchedule";
import SldDiagram from "./components/SldDiagram";
import LookupTables from "./components/LookupTables";
import NotesEditor, { parseNotesItems, formatNotesContent } from "./components/NotesEditor";
import { 
  Copy, 
  Check, 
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
  Zap
} from "lucide-react";

// Default MLeader + MText label for G-01's Location Map / Vicinity Map blocks — applies until
// the user right-clicks and overrides it, so the common case needs no manual entry.
const DEFAULT_LEADER_TEXT = "PROPOSED EVCS LOCATION";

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
  return [
    "NFPA 70E - STANDARD FOR ELECTRICAL SAFETY IN THE WORKFORCE",
    ...codeLines,
    "ADDITIONALLY, CONFORM TO ALL LOCAL ORDINANCES AND REQUIREMENTS",
  ].join("\n");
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
          
          // Ensure RIGHT SIDE TITLE BLOCK is registered on all layouts
          if (!currentBlocks.some(b => b.name.toUpperCase().includes("RIGHT SIDE TITLE BLOCK") || b.name.toUpperCase().includes("RIGHT TITLE BLOCK"))) {
            currentBlocks = [
              { name: "RIGHT SIDE TITLE BLOCK (Table)", x: 32.125, y: 23.625, scale: 1.0, visible: true, locked: true },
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
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<"sequence" | "blocks" | "general" | "sld" | "lisp" | "settings">("blocks");
  const [activeSldPreviewSheet, setActiveSldPreviewSheet] = useState<string>("");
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
  const [activeInputSubTab, setActiveInputSubTab] = useState<"general" | "electrical" | "specs" | "nectables">("general");
  const [activeElectricalTool, setActiveElectricalTool] = useState<"ocpd" | "wiresize" | "conduit" | "equipment">("ocpd");
  const [selectedEquipmentPanelSheet, setSelectedEquipmentPanelSheet] = useState<string>("");
  const [newSubPanelName, setNewSubPanelName] = useState<string>("");
  const [revealedElectricalPreviews, setRevealedElectricalPreviews] = useState<Record<string, boolean>>({});
  const [activeGeneralSection, setActiveGeneralSection] = useState<"inputs" | "notes" | "template" | "library">("inputs");
  const [selectedNotesLibrarySheet, setSelectedNotesLibrarySheet] = useState("");
  const [notesLibrarySearch, setNotesLibrarySearch] = useState("");
  const [activeSheetSlide, setActiveSheetSlide] = useState<"inputs" | "tables">("inputs");
  const [activeTablesCategory, setActiveTablesCategory] = useState<string>("details");
  const [activeTemplateCategory, setActiveTemplateCategory] = useState<
    "logo" | "system" | "projectinfo" | "revhistory" | "companyinfo" | "sheetinfo"
  >("logo");
  const [newRevRow, setNewRevRow] = useState({ rev: "", date: "", description: "", by: "" });
  const [showMapper, setShowMapper] = useState(false);
  const [hiddenTabs, setHiddenTabs] = useState<string[]>([]);
  const [exportPdfMenu, setExportPdfMenu] = useState<{ x: number; y: number } | null>(null);
  const [selectedPdfSheets, setSelectedPdfSheets] = useState<string[] | null>(null); // null = not yet touched, defaults to "all"
  const [showTabVisibilityDropdown, setShowTabVisibilityDropdown] = useState(false);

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
    return { 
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
  });

  const updateProjectInfo = (updated: ProjectInfo) => {
    setProjectInfo(updated);
    try { localStorage.setItem("bricscad_project_info", JSON.stringify(updated)); } catch {};
    saveLispWithProject(layouts, updated);
  };

  // Updates ProjectInfo and re-syncs every G-01 block whose text is derived from it (Title
  // Block, Applicable Codes, Location Information, Project Scope of Work) — used by both the
  // Input Tab's General Inputs fields and G-01's own right-click popups so edits from either
  // surface stay consistent.
  const updateProjectInfoSynced = (updated: ProjectInfo) => {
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

  // When a sheet family has more than one continuation sheet (E-03.1/E-03.2, SS-01/SS-02...),
  // append a "-01"/"-02" sequence suffix to each member's title so they're distinguishable in
  // the Sheet Catalog / tab list — stripping any prior suffix first. A lone member (no siblings
  // yet, or siblings since removed) keeps its plain title, no suffix.
  const renumberFamilyTitles = (list: LayoutConfig[]): LayoutConfig[] => {
    const familyPatterns: RegExp[] = [
      /^SS(-\d+)?$/,     // SS, SS-01, SS-02...
      /^E-03\.\d+$/,     // E-03.1, E-03.2... (bare "E-03" is a different sheet, excluded)
    ];
    let result = list;
    for (const pattern of familyPatterns) {
      const members = result.filter(l => pattern.test(l.name));
      if (members.length <= 1) {
        result = result.map(l => (pattern.test(l.name) ? { ...l, title: l.title.replace(/-\d{2}$/, "") } : l));
        continue;
      }
      let seq = 1;
      result = result.map(l => {
        if (!pattern.test(l.name)) return l;
        const baseTitle = l.title.replace(/-\d{2}$/, "");
        return { ...l, title: `${baseTitle}-${String(seq++).padStart(2, "0")}` };
      });
    }
    return result;
  };

  const updateLayouts = (updated: LayoutConfig[], shouldSaveToDisk = true) => {
    const adjusted = renumberFamilyTitles(adjustLayoutNames(updated));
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
    <div className="h-screen bg-[#0a0a0c] text-slate-300 font-sans flex flex-col selection:bg-sky-500/30 selection:text-white overflow-hidden">
      
      {/* Sleek Top Header */}
      <header className="flex flex-col md:flex-row items-start md:items-center justify-between border-b border-slate-800 p-4 md:px-6 bg-[#0a0a0c] gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-gradient-to-tr from-sky-600 to-indigo-600 rounded flex items-center justify-center font-bold text-white text-xl shadow-lg shadow-sky-500/15 select-none">
            B
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white tracking-tight">AutoLISP Generator</h1>
          </div>

        </div>
        
        {/* Header Actions */}
        <div className="flex items-center gap-3 w-full md:w-auto">

          {/* Status indicator */}
          {saveStatus !== "idle" && (
            <div className={`flex items-center gap-2 px-3 py-2 border rounded-lg text-xs transition-all ${
              saveStatus === "saving" ? "bg-amber-500/10 text-amber-400 border-amber-500/20" :
              saveStatus === "saved" ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" :
              "bg-red-500/10 text-red-400 border-red-500/20"
            }`}>
              <span className={`w-2 h-2 rounded-full ${
                saveStatus === "saving" ? "bg-amber-400 animate-pulse" :
                saveStatus === "saved" ? "bg-emerald-400" :
                "bg-red-400"
              }`}></span>
              <span className="font-mono text-[11px]">
                {saveStatus === "saving" ? "Generating LISP..." :
                 saveStatus === "saved" ? "LISP updated!" :
                 "Update failed"}
              </span>
            </div>
          )}

          {saveStatus === "idle" && (
            <div className="flex items-center gap-2 px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <span className="font-mono text-slate-400 text-[11px]">CAD_ENGINE_READY</span>
            </div>
          )}

          {/* TOP SECTION SETTINGS TOOL BUTTON */}
          <button
            onClick={() => setActiveWorkspaceTab("settings")}
            className={`flex items-center gap-1.5 px-3 py-2 border rounded-lg text-xs font-mono transition-all ${
              activeWorkspaceTab === "settings"
                ? "bg-purple-600 text-white border-purple-500 shadow-lg shadow-purple-600/30"
                : "bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-850 hover:text-white"
            }`}
            title="Open Tool Settings & Access Management"
          >
            <Settings className="w-3.5 h-3.5 text-purple-400" />
            <span>Settings</span>
          </button>

          {/* TAB VISIBILITY MANAGER BUTTON */}
          <div className="relative">
            <button
              onClick={() => setShowTabVisibilityDropdown(!showTabVisibilityDropdown)}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-900 border border-slate-800 hover:bg-slate-800 rounded-lg text-xs font-mono text-slate-300 transition-all"
              title="Hide / Unhide Workspace Tabs"
            >
              <Eye className="w-3.5 h-3.5 text-sky-400" />
              <span>Tabs</span>
            </button>
            {showTabVisibilityDropdown && (
              <div className="absolute right-0 mt-2 w-48 bg-slate-950 border border-slate-800 rounded-lg shadow-xl z-50 p-2 font-mono text-xs">
                <p className="text-[10px] text-slate-500 uppercase px-2 py-1 font-bold">Toggle Tab Visibility</p>
                {["sequence", "general", "sld", "blocks", "lisp"].map((tabKey) => {
                  const labelMap: Record<string, string> = {
                    sequence: "LAYOUTS",
                    general: "INPUT TAB",
                    sld: "SLD AUTOMATION",
                    blocks: "TEMPLATE MANAGER",
                    lisp: "LISP CODE"
                  };
                  const isHidden = hiddenTabs.includes(tabKey);
                  return (
                    <label key={tabKey} className="flex items-center gap-2 px-2 py-1.5 hover:bg-slate-900 rounded cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={!isHidden}
                        onChange={() => {
                          if (isHidden) setHiddenTabs(hiddenTabs.filter(t => t !== tabKey));
                          else setHiddenTabs([...hiddenTabs, tabKey]);
                        }}
                        className="rounded border-slate-700 bg-slate-900 text-sky-500 focus:ring-0"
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
            className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-lg text-xs font-bold font-mono tracking-wider transition-all active:scale-95"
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
                  className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2 w-64"
                  style={{ top: exportPdfMenu.y, left: exportPdfMenu.x }}
                >
                  <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                    <span className="text-[10px] font-mono font-bold text-sky-400 uppercase">Publish Sheets</span>
                    <button type="button" onClick={() => setExportPdfMenu(null)} className="text-slate-500 hover:text-slate-200">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-mono">
                    <button type="button" onClick={() => setSelectedPdfSheets(layouts.map(l => l.name))} className="text-emerald-400 hover:underline">All</button>
                    <span className="text-slate-700">|</span>
                    <button type="button" onClick={() => setSelectedPdfSheets([])} className="text-slate-400 hover:underline">None</button>
                  </div>
                  <div className="flex flex-col gap-1 max-h-64 overflow-y-auto">
                    {layouts.map(l => (
                      <label key={l.name} className="flex items-center gap-2 text-xs font-mono text-slate-200 hover:bg-slate-850/50 px-1.5 py-1 rounded cursor-pointer">
                        <input
                          type="checkbox"
                          checked={effectivePdfSheets.includes(l.name)}
                          onChange={() => toggleSheet(l.name)}
                          className="rounded bg-slate-950 border-slate-800 text-sky-500 focus:ring-0"
                        />
                        <span className="font-bold">{l.name}</span>
                        <span className="text-slate-500 truncate">{l.title}</span>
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
                    className="mt-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded-lg font-mono font-bold text-[11px] uppercase tracking-wider transition-all"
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
            className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-500 hover:to-indigo-500 text-white rounded-lg text-xs font-bold font-mono tracking-wider shadow-lg shadow-sky-500/20 transition-all active:scale-95"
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
        <section className="flex-1 bg-[#111114] border border-slate-800/80 rounded-xl flex flex-col overflow-hidden shadow-xl min-h-0">

              {/* Tab Header Selector */}
              <div className="flex border-b border-slate-800 bg-slate-950/45 p-1.5 gap-1.5 shrink-0">
                {!hiddenTabs.includes("sequence") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("sequence")}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                      activeWorkspaceTab === "sequence"
                        ? "bg-sky-950/40 text-sky-400 border border-sky-500/25 shadow-md shadow-sky-500/5"
                        : "hover:bg-slate-900 text-slate-500 hover:text-slate-350"
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    LAYOUTS
                  </button>
                )}
                {!hiddenTabs.includes("general") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("general")}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                      activeWorkspaceTab === "general"
                        ? "bg-emerald-950/40 text-emerald-400 border border-emerald-500/25 shadow-md shadow-emerald-500/5"
                        : "hover:bg-slate-900 text-slate-500 hover:text-slate-350"
                    }`}
                  >
                    <ClipboardList className="w-3.5 h-3.5" />
                    INPUT TAB
                  </button>
                )}
                {!hiddenTabs.includes("sld") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("sld")}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                      activeWorkspaceTab === "sld"
                        ? "bg-amber-950/40 text-amber-400 border border-amber-500/25 shadow-md shadow-amber-500/5"
                        : "hover:bg-slate-900 text-slate-500 hover:text-slate-350"
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    SLD AUTOMATION
                  </button>
                )}
                {!hiddenTabs.includes("blocks") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("blocks")}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                      activeWorkspaceTab === "blocks"
                        ? "bg-sky-950/40 text-sky-400 border border-sky-500/25 shadow-md shadow-sky-500/5"
                        : "hover:bg-slate-900 text-slate-500 hover:text-slate-350"
                    }`}
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    TEMPLATE MANAGER
                  </button>
                )}
                {!hiddenTabs.includes("lisp") && (
                  <button
                    onClick={() => setActiveWorkspaceTab("lisp")}
                    className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                      activeWorkspaceTab === "lisp"
                        ? "bg-indigo-950/40 text-indigo-400 border border-indigo-500/25 shadow-md shadow-indigo-500/5"
                        : "hover:bg-slate-900 text-slate-500 hover:text-slate-350"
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
                  <div className="p-4 border-b border-slate-800/60 bg-slate-900/10 flex items-center justify-end shrink-0">
                    <div className="flex items-center gap-3">
                      <button
                        onClick={syncFromDisk}
                        className="text-[10px] text-amber-400 hover:text-amber-300 font-mono flex items-center gap-1"
                        title="Load layout list from generate_sheets.lsp on disk"
                      >
                        <FolderSync className="w-3.5 h-3.5" />
                        Sync
                      </button>
                      <button
                        onClick={resetToDefaultLayouts}
                        className="text-[10px] text-sky-400 hover:text-sky-300 font-mono"
                        title="Restore default sequence"
                      >
                        Reset
                      </button>
                    </div>
                  </div>

                  {/* Add Layout Inline Form */}
                  <form onSubmit={handleAddLayout} className="p-3 border-b border-slate-800/60 bg-slate-950/20 flex gap-1.5 shrink-0">
                    <input
                      type="text"
                      value={newLayoutName}
                      onChange={(e) => setNewLayoutName(e.target.value)}
                      placeholder="e.g. A-02, S-01, SS"
                      className="flex-1 bg-slate-900 hover:bg-slate-850 focus:bg-slate-850 text-xs text-slate-200 placeholder-slate-500 rounded border border-slate-800 px-2.5 py-1.5 focus:outline-none focus:border-sky-500 transition-all font-mono uppercase"
                    />
                    <button
                      type="submit"
                      className="px-2.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded transition-all text-xs font-semibold flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </form>

                  {/* Layout Sequence Table */}
                  <div className="flex-1 overflow-auto p-4 scrollbar-thin scrollbar-thumb-slate-800">
                    <div className="w-full min-w-[500px]">
                      <table className="w-full border-collapse text-left font-sans text-xs">
                        <thead>
                          <tr className="border-b border-slate-800/80 text-[10px] uppercase font-mono font-bold text-slate-500 tracking-wider">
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
                            className={`group border-b border-slate-900 transition-all hover:bg-slate-900/20 cursor-pointer ${
                              activeTab === "Model" 
                                ? "bg-slate-900/60 text-sky-400 font-semibold" 
                                : "text-slate-400"
                            }`}
                          >
                            <td className="py-3 px-3 text-center font-mono text-[10px] text-slate-600">TAB 00</td>
                            <td className="py-3 px-3 font-mono font-bold">Model</td>
                            <td className="py-3 px-3 italic text-slate-500">Primary Model Space Workspace</td>
                            <td className="py-3 px-3 text-center">-</td>
                            <td className="py-3 px-3 text-center">
                              <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-slate-850 text-amber-500/80 border border-amber-500/10 font-mono">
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
                                className={`group border-b border-slate-900 transition-all hover:bg-slate-900/30 cursor-pointer ${
                                  isSelected 
                                    ? "bg-sky-950/15 text-white" 
                                    : "text-slate-300"
                                }`}
                              >
                                {/* Tab Order */}
                                <td className="py-3 px-3 text-center font-mono text-[10px] text-slate-500">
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
                                    className="w-full bg-slate-900/60 hover:bg-slate-850 focus:bg-slate-850 text-xs text-slate-200 placeholder-slate-650 rounded border border-slate-800 focus:border-sky-500/50 px-2 py-1 focus:outline-none transition-all font-mono uppercase"
                                    placeholder="e.g. G-01"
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
                                        title: e.target.value
                                      };
                                      updateLayouts(updated, false);
                                    }}
                                    onBlur={() => saveLispToDisk(layouts)}
                                    className="w-full bg-slate-900/60 hover:bg-slate-850 focus:bg-slate-850 text-xs text-slate-200 placeholder-slate-650 rounded border border-slate-800 focus:border-sky-500/50 px-2.5 py-1 focus:outline-none transition-all"
                                    placeholder="e.g. STRUCTURAL PLAN"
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
                                          ? "text-slate-800 cursor-not-allowed" 
                                          : "text-slate-400 hover:text-sky-400 hover:bg-slate-850"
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
                                          ? "text-slate-800 cursor-not-allowed" 
                                          : "text-slate-400 hover:text-sky-400 hover:bg-slate-850"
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
                                    className="text-slate-500 hover:text-red-400 p-1.5 rounded hover:bg-slate-850/55 transition-all"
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
                              <td colSpan={5} className="p-8 text-center text-slate-500 italic">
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
                <div className="flex flex-col flex-1 min-h-0 bg-[#0f0f11]">
                  {/* Horizontal Tab Bar */}
                  <div className="flex border-b border-slate-800 bg-slate-950/40 px-4 pt-2 gap-1.5 overflow-x-auto scrollbar-none shrink-0">
                    <button
                      key="__TEMPLATE__"
                      onClick={() => setActiveTab("__TEMPLATE__")}
                      className={`px-3 py-1.5 text-[11px] font-mono rounded-t-lg border-t border-x transition-all shrink-0 flex items-center gap-1.5 ${
                        activeTab === "__TEMPLATE__"
                          ? "bg-[#111114] border-slate-800 text-emerald-400 font-semibold"
                          : "bg-transparent border-transparent hover:bg-slate-900 text-slate-500 hover:text-slate-350"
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
                          className={`px-3 py-1.5 text-[11px] font-mono rounded-t-lg border-t border-x transition-all shrink-0 ${
                            isSelected
                              ? "bg-[#111114] border-slate-800 text-sky-400 font-semibold"
                              : "bg-transparent border-transparent hover:bg-slate-900 text-slate-500 hover:text-slate-350"
                          }`}
                        >
                          {layout.name}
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
                                      ? "bg-sky-950/40 text-sky-400 border-sky-500/25 shadow-md shadow-sky-500/5"
                                      : "bg-slate-950/40 border-slate-850 text-slate-500 hover:text-slate-300 hover:bg-slate-900"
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
                                    className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-56 font-mono"
                                    style={{ top: templateBlockPopup.y, left: templateBlockPopup.x }}
                                  >
                                    <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                                      <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">{label}</span>
                                      <button type="button" onClick={() => setTemplateBlockPopup(null)} className="text-slate-500 hover:text-slate-200">
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={idx === 0}
                                        onClick={() => moveCategory(key, -1)}
                                        className="flex-1 flex items-center justify-center gap-1 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-slate-200 rounded text-[10px] font-mono font-bold"
                                      >
                                        <ArrowUp className="w-3 h-3" /> Up
                                      </button>
                                      <button
                                        type="button"
                                        disabled={idx === orderedKeys.length - 1}
                                        onClick={() => moveCategory(key, 1)}
                                        className="flex-1 flex items-center justify-center gap-1 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-slate-200 rounded text-[10px] font-mono font-bold"
                                      >
                                        <ArrowDown className="w-3 h-3" /> Down
                                      </button>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                      <div>
                                        <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">X Coord</label>
                                        <input
                                          type="number"
                                          step="0.0001"
                                          value={coord.x}
                                          onChange={(e) => updateCoord(key, "x", e.target.value === "" ? 0 : Number(e.target.value))}
                                          className="w-full bg-slate-950 border border-slate-800/80 px-2 py-1 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Y Coord</label>
                                        <input
                                          type="number"
                                          step="0.0001"
                                          value={coord.y}
                                          onChange={(e) => updateCoord(key, "y", e.target.value === "" ? 0 : Number(e.target.value))}
                                          className="w-full bg-slate-950 border border-slate-800/80 px-2 py-1 rounded text-slate-200 focus:outline-none focus:border-emerald-500 text-xs font-mono"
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
                          <div className="max-w-xl bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-sky-400 uppercase tracking-wider border-b border-slate-850 pb-2">Client Logo</h5>
                            {projectInfo.clientLogoImage ? (
                              <div className="relative">
                                <img src={projectInfo.clientLogoImage} alt="Client Logo" className="w-full max-h-48 object-contain rounded-lg border border-slate-800 bg-white p-2" />
                                <button
                                  type="button"
                                  onClick={() => updateProjectInfo({ ...projectInfo, clientLogoImage: undefined })}
                                  className="absolute top-2 right-2 px-2 py-1 bg-slate-900/90 border border-slate-700 rounded text-[10px] text-rose-400 hover:text-rose-300"
                                >
                                  Remove
                                </button>
                              </div>
                            ) : (
                              <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-slate-700 rounded-lg py-8 cursor-pointer hover:border-sky-500/50 text-slate-500 hover:text-slate-300 transition-all">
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
                          <div className="max-w-xl bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-sky-400 uppercase tracking-wider border-b border-slate-850 pb-2">System Information</h5>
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
                              <div key={label} className="flex items-center justify-between bg-slate-900 px-2.5 py-1.5 rounded border border-slate-800 text-xs font-mono">
                                <span className="text-slate-400 uppercase">{label}</span>
                                <span className="text-slate-200 font-bold">{value || "—"}</span>
                              </div>
                            ))}
                            <p className="text-[10px] text-slate-500 leading-relaxed">Edit these values in Input Tab &gt; General Inputs.</p>
                          </div>
                        ) : activeTemplateCategory === "projectinfo" ? (
                          <div className="max-w-xl bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-sky-400 uppercase tracking-wider border-b border-slate-850 pb-2">Project Info</h5>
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
                              <div key={label} className="flex items-center justify-between bg-slate-900 px-2.5 py-1.5 rounded border border-slate-800 text-xs font-mono">
                                <span className="text-slate-400 uppercase">{label}</span>
                                <span className="text-slate-200 font-bold">{value || "—"}</span>
                              </div>
                            ))}
                            <p className="text-[10px] text-slate-500 leading-relaxed">Edit these values in Input Tab &gt; General Inputs.</p>
                          </div>
                        ) : activeTemplateCategory === "revhistory" ? (
                          <div className="max-w-2xl bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-sky-400 uppercase tracking-wider border-b border-slate-850 pb-2">Revision History</h5>
                            <div className="border border-slate-850 rounded-lg overflow-hidden">
                              <table className="w-full text-left text-xs font-mono">
                                <thead>
                                  <tr className="bg-slate-950/50 border-b border-slate-850 text-[10px] uppercase font-mono font-bold text-slate-500 tracking-wider">
                                    <th className="py-2 px-2.5 w-16">Rev</th>
                                    <th className="py-2 px-2.5 w-28">Date</th>
                                    <th className="py-2 px-2.5">Description</th>
                                    <th className="py-2 px-2.5 w-20">By</th>
                                    <th className="py-2 px-2.5 w-8"></th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {(projectInfo.revisionHistory || []).map((row, idx) => (
                                    <tr key={row.id} className="border-b border-slate-900/50">
                                      {(["rev", "date", "description", "by"] as const).map((field) => (
                                        <td key={field} className="py-1 px-2.5">
                                          <input
                                            type="text"
                                            value={row[field]}
                                            onChange={(e) => {
                                              const next = [...(projectInfo.revisionHistory || [])];
                                              next[idx] = { ...next[idx], [field]: e.target.value };
                                              updateProjectInfo({ ...projectInfo, revisionHistory: next });
                                            }}
                                            className="w-full bg-slate-900/60 border border-slate-800 focus:border-sky-500 px-1.5 py-1 rounded text-slate-200 focus:outline-none text-xs font-mono"
                                          />
                                        </td>
                                      ))}
                                      <td className="py-1 px-2.5 text-center">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const next = (projectInfo.revisionHistory || []).filter((_, i) => i !== idx);
                                            updateProjectInfo({ ...projectInfo, revisionHistory: next });
                                          }}
                                          className="text-slate-500 hover:text-rose-400"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      </td>
                                    </tr>
                                  ))}
                                  {(projectInfo.revisionHistory || []).length === 0 && (
                                    <tr>
                                      <td colSpan={5} className="py-4 text-center text-slate-600 italic text-[11px]">No revisions yet.</td>
                                    </tr>
                                  )}
                                </tbody>
                              </table>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const next = [...(projectInfo.revisionHistory || []), { id: `rev-${Date.now()}`, ...newRevRow }];
                                updateProjectInfo({ ...projectInfo, revisionHistory: next });
                                setNewRevRow({ rev: "", date: "", description: "", by: "" });
                              }}
                              className="flex items-center gap-1.5 bg-emerald-950 hover:bg-emerald-900 border border-emerald-800/60 text-emerald-300 rounded-xl font-mono font-bold transition-all px-2.5 py-1 text-[11px]"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add Revision Row</span>
                            </button>
                          </div>
                        ) : activeTemplateCategory === "companyinfo" ? (
                          <div className="max-w-xl bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-sky-400 uppercase tracking-wider border-b border-slate-850 pb-2">Company Information</h5>
                            <textarea
                              rows={6}
                              value={projectInfo.companyInfoText || ""}
                              onChange={(e) => updateProjectInfo({ ...projectInfo, companyInfoText: e.target.value })}
                              placeholder="e.g. ACME ENGINEERING, INC.&#10;123 MAIN ST, SUITE 100&#10;ANYTOWN, CA 90210&#10;LICENSE #C10-123456"
                              className="w-full bg-slate-900/60 border border-slate-800 focus:border-sky-500 px-3 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono resize-y"
                            />
                          </div>
                        ) : (
                          <div className="max-w-xl bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3 font-mono">
                            <h5 className="text-xs font-bold text-sky-400 uppercase tracking-wider border-b border-slate-850 pb-2">Sheet Information</h5>
                            <div className="flex items-center justify-between bg-slate-900 px-2.5 py-1.5 rounded border border-slate-800 text-xs font-mono">
                              <span className="text-slate-400 uppercase">Date</span>
                              <span className="text-emerald-400 font-bold">{new Date().toLocaleDateString()}</span>
                            </div>
                            {([
                              ["Designer Name", projectInfo.designerName],
                              ["Reviewer / QC Name", projectInfo.reviewerName],
                              ["Revision Type", projectInfo.revType],
                            ] as const).map(([label, value]) => (
                              <div key={label} className="flex items-center justify-between bg-slate-900 px-2.5 py-1.5 rounded border border-slate-800 text-xs font-mono">
                                <span className="text-slate-400 uppercase">{label}</span>
                                <span className="text-slate-200 font-bold">{value || "—"}</span>
                              </div>
                            ))}
                            <p className="text-[10px] text-slate-500 leading-relaxed">Date auto-updates. Other values edit in Input Tab &gt; General Inputs.</p>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (() => {
                    const selectedLayoutIndex = layouts.findIndex(l => l.name === activeTab);
                    if (selectedLayoutIndex === -1) {
                      return (
                        <div className="flex-1 flex flex-col items-center justify-center text-slate-500 py-8 text-center">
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
                    const tablesNavItems: [string, string, typeof FileCode2][] =
                      layout.name === "E-03"
                        ? [
                            ["details", "Details", FileCode2],
                            ["notes", "Notes", ClipboardList],
                            ["ocpd", "OCPD", Cpu],
                            ["wiresize", "Wire Size", Cpu],
                            ["conduit", "Conduit Schedule", Table],
                          ]
                        : /^E-03\.\d+$/.test(layout.name)
                        ? [
                            ["details", "Details", FileCode2],
                            ["notes", "Notes", ClipboardList],
                            ["voltagedrop", "Voltage Drop", Cpu],
                            ["loadschedule", "Load Schedule", Table],
                            ["sld", "Single Line Diagram", GitBranch],
                          ]
                        : layout.name === "G-01"
                        ? blocks
                            .map((b, bIdx) => ({ b, bIdx }))
                            .filter(({ b }) => !b.name.toUpperCase().includes("RIGHT SIDE TITLE BLOCK"))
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
                        <div key={bIdx} className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3 font-mono">
                          <div className="flex items-center justify-between border-b border-slate-850 pb-2">
                            <div className="flex items-center gap-2">
                              <span className={`px-2 py-0.5 text-[9px] font-bold rounded uppercase ${
                                isMtext ? "bg-amber-500/10 text-amber-400 border border-amber-500/20" : "bg-sky-500/10 text-sky-400 border border-sky-500/20"
                              }`}>
                                {isMtext ? "MTEXT FIELD" : "TABLE BLOCK"}
                              </span>
                              <h5 className="text-xs font-bold text-slate-200">{b.name}</h5>
                            </div>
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
                                className={`w-full bg-slate-900 border border-emerald-500 focus:ring-1 focus:ring-emerald-500/50 px-4 py-2.5 rounded-xl text-slate-100 text-sm font-mono transition-all resize-y min-h-[54px] ${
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
                                className={`w-full bg-slate-900/60 border border-slate-800 px-4 py-2.5 rounded-xl text-slate-300 text-sm font-mono min-h-[54px] whitespace-pre-wrap select-none ${
                                  b.locked === true ? "opacity-60 cursor-not-allowed" : "cursor-default"
                                }`}
                              >
                                {(b.textContent !== undefined ? b.textContent : b.name.replace(/\s*\((Table|MText)\)/i, "")) || (
                                  <span className="text-slate-600 italic">Empty — right-click to edit</span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    };

                    return (
                      <div className="flex flex-col flex-1 min-h-0 overflow-hidden pt-3">
                        {/* Sub-slide navigation (Inputs vs. Tables vs. Notes) */}
                        <div className="flex border-b border-slate-900 bg-slate-950/20 px-4 py-1.5 gap-2 shrink-0">
                          <button
                            onClick={() => setActiveSheetSlide("inputs")}
                            className={`px-4 py-1.5 text-xs font-mono rounded-lg border font-semibold transition-all ${
                              activeSheetSlide === "inputs"
                                ? "bg-sky-950/40 text-sky-400 border-sky-500/20 shadow-md shadow-sky-500/5 font-bold"
                                : "bg-transparent border-transparent hover:bg-slate-900 text-slate-500 hover:text-slate-350"
                            }`}
                          >
                            Inputs (Blocks)
                          </button>
                          <button
                            onClick={() => setActiveSheetSlide("tables")}
                            className={`px-4 py-1.5 text-xs font-mono rounded-lg border font-semibold transition-all ${
                              activeSheetSlide === "tables"
                                ? "bg-sky-950/40 text-sky-400 border-sky-500/20 shadow-md shadow-sky-500/5 font-bold"
                                : "bg-transparent border-transparent hover:bg-slate-900 text-slate-500 hover:text-slate-350"
                            }`}
                          >
                            Tables
                          </button>
                        </div>

                        {activeSheetSlide === "inputs" ? (
                          <div className="flex-1 px-4 pb-4 flex flex-col gap-3 overflow-y-auto scrollbar-thin scrollbar-thumb-slate-850 min-h-0">

                          {/* Header row */}
                          <div className="flex items-center justify-between pt-1 shrink-0">
                            <p className="text-[9px] uppercase font-mono font-semibold text-slate-500 tracking-wider">
                              Registered Blocks
                            </p>
                          </div>

                          {/* Table */}
                          <div className="border border-slate-850 rounded-lg overflow-hidden bg-slate-950/20 shrink-0">
                            <table className="w-full text-left font-sans text-xs">
                              <thead>
                                <tr className="bg-slate-950/50 border-b border-slate-850 text-[10px] uppercase font-mono font-bold text-slate-500 tracking-wider">
                                  <th className="py-2 px-3 w-8">#</th>
                                  <th className="py-2 px-3">Block / Element Name</th>
                                  <th className="py-2 px-3 w-20 text-center">Visible</th>
                                  <th className="py-2 px-3 w-20 text-center">Locked</th>
                                </tr>
                              </thead>
                              <tbody>
                                {blocks.map((block, bIdx) => (
                                  <tr key={bIdx} className="border-b border-slate-900/50 hover:bg-slate-900/10">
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
                                        className={`w-full bg-slate-900/55 border border-slate-850 focus:border-sky-500 px-2.5 py-1 rounded text-slate-200 focus:outline-none font-mono text-xs ${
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
                                          block.visible !== false ? "text-emerald-400 hover:bg-emerald-500/10" : "text-red-400 hover:bg-red-500/10"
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
                                          block.locked === true ? "text-amber-400 hover:bg-amber-500/10" : "text-slate-500 hover:text-slate-300 hover:bg-slate-850/50"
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
                                    <td colSpan={4} className="py-6 text-center text-slate-600 italic text-[11px]">
                                      No blocks registered on this sheet.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>

                        </div>
                      ) : (
                        <div className="flex-1 px-4 pb-4 flex flex-col gap-4 overflow-y-auto scrollbar-thin scrollbar-thumb-slate-850 min-h-0">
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
                                  className={`px-3 py-2 text-left text-xs font-mono font-bold rounded-lg border transition-all flex items-center gap-2 ${
                                    effectiveTablesCategory === key
                                      ? "bg-sky-950/40 text-sky-400 border-sky-500/25 shadow-md shadow-sky-500/5"
                                      : "bg-slate-950/40 border-slate-850 text-slate-500 hover:text-slate-300 hover:bg-slate-900"
                                  }`}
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
                                      textContent: b.name.toUpperCase().includes("RIGHT SIDE TITLE BLOCK") ? b.textContent : undefined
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
                                  className="mt-2 px-3 py-2 text-left text-xs font-mono font-bold rounded-lg border border-dashed border-slate-700 text-slate-400 hover:text-emerald-400 hover:border-emerald-500/50 transition-all flex items-center gap-2"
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
                                    <h4 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider">
                                      Details ({layout.name})
                                    </h4>
                                    <button
                                      type="button"
                                      onClick={() => setIsCreateTableModalOpen(true)}
                                      className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-semibold font-mono flex items-center gap-1 transition-all"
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
                                        return !(n.includes("NOTE") || n.includes("WIRE") || n.includes("CONDUCTOR") || n.includes("OCPD") || n.includes("OVERCURRENT") || n.includes("CONDUIT") || n.includes("RIGHT SIDE TITLE BLOCK") || n.includes("RIGHT TITLE BLOCK"));
                                      });
                                    if (detailBlocks.length === 0) {
                                      return (
                                        <div className="flex flex-col items-center justify-center text-slate-500 py-12 text-center bg-slate-950/20 border border-slate-850 rounded-lg">
                                          <Cpu className="w-8 h-8 opacity-20 mb-2 animate-pulse text-sky-400" />
                                          <p className="italic text-xs font-mono text-slate-400">No elements configured on sheet {layout.name}.</p>
                                        </div>
                                      );
                                    }
                                    return (
                                      <div className="space-y-3">
                                        {detailBlocks.map(({ b, bIdx }) => renderBlockCard(b, bIdx))}
                                      </div>
                                    );
                                  })()}
                                </div>
                              ) : effectiveTablesCategory === "notes" ? (
                                <div className="flex flex-col gap-2">
                                  <h4 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider">
                                    Notes ({layout.name})
                                  </h4>
                                  {(() => {
                                    const noteIdx = blocks.findIndex(bl => bl.name.toUpperCase().includes("NOTE"));
                                    const noteBlock = noteIdx !== -1 ? blocks[noteIdx] : null;
                                    if (!noteBlock) {
                                      return (
                                        <div className="flex flex-col items-center justify-center text-slate-500 py-6 text-center bg-slate-950/20 border border-slate-850 rounded-lg">
                                          <p className="italic text-[11px] font-mono text-slate-400">No Notes block registered on sheet {layout.name}.</p>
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
                              ) : effectiveTablesCategory === "ocpd" ? (
                                <OcpdSizer
                                  layout={layout}
                                  layouts={layouts}
                                  selectedLayoutIndex={selectedLayoutIndex}
                                  updateLayouts={updateLayouts}
                                  saveLispToDisk={saveLispToDisk}
                                  projectInfo={projectInfo}
                                  updateProjectInfo={updateProjectInfo}
                                  compact
                                />
                              ) : effectiveTablesCategory === "wiresize" ? (
                                <WireSizer
                                  layout={layout}
                                  layouts={layouts}
                                  selectedLayoutIndex={selectedLayoutIndex}
                                  updateLayouts={updateLayouts}
                                  saveLispToDisk={saveLispToDisk}
                                  codeStandard={projectInfo.codeStandard || "NEC"}
                                  necYear={projectInfo.necYear || 2023}
                                  maxAmbientTemp={projectInfo.maxAmbientTemp}
                                  compact
                                />
                              ) : effectiveTablesCategory === "conduit" ? (
                                <ConduitSchedule
                                  layout={layout}
                                  layouts={layouts}
                                  selectedLayoutIndex={selectedLayoutIndex}
                                  updateLayouts={updateLayouts}
                                  saveLispToDisk={saveLispToDisk}
                                  compact
                                />
                              ) : effectiveTablesCategory === "voltagedrop" ? (
                                <VoltageDropSchedule
                                  layout={layout}
                                  layouts={layouts}
                                  selectedLayoutIndex={selectedLayoutIndex}
                                  updateLayouts={updateLayouts}
                                  saveLispToDisk={saveLispToDisk}
                                />
                              ) : effectiveTablesCategory === "loadschedule" ? (
                                <PanelLoadSchedule
                                  layout={layout}
                                  layouts={layouts}
                                  selectedLayoutIndex={selectedLayoutIndex}
                                  updateLayouts={updateLayouts}
                                  saveLispToDisk={saveLispToDisk}
                                />
                              ) : effectiveTablesCategory === "sld" ? (
                                <SldDiagram
                                  layout={layout}
                                  layouts={layouts}
                                  selectedLayoutIndex={selectedLayoutIndex}
                                  updateLayouts={updateLayouts}
                                  saveLispToDisk={saveLispToDisk}
                                />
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
                                  const titleInputCls = "w-full bg-slate-900/60 border border-slate-800 focus:border-sky-500 px-3 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono";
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
                                      <h4 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider">
                                        {b.name.replace(/\s*\((Table|MText)\)/i, "")} ({layout.name})
                                      </h4>

                                      {isTitleBlock ? (
                                        <div
                                          onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: e.clientX, y: e.clientY, kind: "title" }); }}
                                          title="Right-click to edit"
                                          className="w-full bg-slate-900/60 border border-slate-800 px-4 py-2.5 rounded-xl text-slate-300 text-sm font-mono min-h-[54px] whitespace-pre-wrap select-none cursor-default"
                                        >
                                          {l1 || l3.trim().replace(/^,+|,+$/g, "") ? (
                                            <>{l1}{"\n"}{l2}{"\n"}{l3}</>
                                          ) : (
                                            <span className="text-slate-600 italic">Right-click to enter project details</span>
                                          )}
                                        </div>
                                      ) : isSheetCatalog ? (
                                        <div className="border border-slate-850 rounded-lg overflow-hidden bg-slate-950/20">
                                          <table className="w-full text-left font-sans text-xs">
                                            <thead>
                                              <tr className="bg-slate-950/50 border-b border-slate-850 text-[10px] uppercase font-mono font-bold text-slate-500 tracking-wider">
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
                                                  className="border-b border-slate-900/50 cursor-default hover:bg-slate-900/20 select-none"
                                                >
                                                  <td className="py-1.5 px-3 font-mono font-semibold text-sky-400">{l.name}</td>
                                                  <td className="py-1.5 px-3 text-slate-300 font-mono uppercase">{l.title || "-"}</td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </table>
                                        </div>
                                      ) : isApplicableCodes ? (
                                        <div
                                          onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: e.clientX, y: e.clientY, kind: "codes" }); }}
                                          title="Right-click to edit"
                                          className="w-full bg-slate-900/60 border border-slate-800 px-4 py-2.5 rounded-xl text-slate-300 text-sm font-mono min-h-[54px] whitespace-pre-wrap select-none cursor-default"
                                        >
                                          {composeApplicableCodesText(projectInfo)}
                                        </div>
                                      ) : isLocationInfo ? (
                                        <div
                                          onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: e.clientX, y: e.clientY, kind: "location" }); }}
                                          title="Right-click to edit"
                                          className="w-full bg-slate-900/60 border border-slate-800 px-4 py-2.5 rounded-xl text-slate-300 text-sm font-mono min-h-[54px] whitespace-pre-wrap select-none cursor-default"
                                        >
                                          {locationRows(projectInfo).map(([label, val]) => `${label} : ${val}`.toUpperCase()).join("\n")}
                                        </div>
                                      ) : isProjectScope ? (
                                        <div className="border border-slate-850 rounded-lg overflow-hidden bg-slate-950/20">
                                          <table className="w-full text-left font-sans text-xs">
                                            <thead>
                                              <tr className="bg-slate-950/50 border-b border-slate-850 text-[10px] uppercase font-mono font-bold text-slate-500 tracking-wider">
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
                                                    className={`border-b border-slate-900/50 cursor-default hover:bg-slate-900/20 select-none ${hidden ? "opacity-40" : ""}`}
                                                  >
                                                    <td className="py-1.5 px-3 font-mono font-semibold text-sky-400">{label}</td>
                                                    <td className={`py-1.5 px-3 text-slate-300 font-mono uppercase ${hidden ? "line-through" : ""}`}>{val || "-"}</td>
                                                    <td className="py-1.5 px-3 text-center">
                                                      <button
                                                        type="button"
                                                        onClick={() => toggleProjectScopeRowHidden(field)}
                                                        className={`p-1 rounded transition-all ${hidden ? "text-red-400 hover:bg-red-500/10" : "text-emerald-400 hover:bg-emerald-500/10"}`}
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
                                          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3 font-mono">
                                            <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 tracking-wider">Reference Image</label>
                                            {b.imageData ? (
                                              <div className="relative">
                                                <img src={b.imageData} alt={b.name} className="w-full max-h-64 object-contain rounded-lg border border-slate-800 bg-slate-950" />
                                                <button
                                                  type="button"
                                                  onClick={() => updateBlockImage(undefined)}
                                                  className="absolute top-2 right-2 px-2 py-1 bg-slate-900/90 border border-slate-700 rounded text-[10px] text-rose-400 hover:text-rose-300"
                                                >
                                                  Remove
                                                </button>
                                              </div>
                                            ) : (
                                              <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-slate-700 rounded-lg py-8 cursor-pointer hover:border-sky-500/50 text-slate-500 hover:text-slate-300 transition-all">
                                                <ImagePlus className="w-6 h-6" />
                                                <span className="text-xs">Click to upload an image</span>
                                                <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
                                              </label>
                                            )}
                                          </div>
                                          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-2 font-mono">
                                            <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 tracking-wider">Leader Label (MLeader + MText)</label>
                                            <div
                                              onContextMenu={(e) => { e.preventDefault(); setG01Popup({ x: e.clientX, y: e.clientY, kind: "leader" }); }}
                                              title="Right-click to edit"
                                              className="w-full bg-slate-900/60 border border-slate-800 px-3 py-2 rounded-lg text-slate-200 text-sm font-mono cursor-default select-none"
                                            >
                                              {b.leaderText !== undefined ? b.leaderText : DEFAULT_LEADER_TEXT}
                                            </div>
                                            <p className="text-[9px] text-slate-500">Placed on the sheet as an MLeader pointing into the image, with this text as its MText label. The default usually works as-is — right-click to edit if required.</p>
                                          </div>

                                          {g01Popup && g01Popup.kind === "leader" && isMapBlock && (
                                            <>
                                              <div className="fixed inset-0 z-40" onClick={() => setG01Popup(null)} />
                                              <div
                                                className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-80 font-mono"
                                                style={{ top: g01Popup.y, left: g01Popup.x }}
                                              >
                                                <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                                                  <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">Leader Label</span>
                                                  <button type="button" onClick={() => setG01Popup(null)} className="text-slate-500 hover:text-slate-200">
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
                                          className={`w-full bg-slate-900/60 border border-slate-800 px-4 py-2.5 rounded-xl text-slate-300 text-sm font-mono min-h-[54px] whitespace-pre-wrap select-none ${
                                            b.locked === true ? "opacity-60 cursor-not-allowed" : "cursor-default"
                                          }`}
                                        >
                                          {(b.textContent !== undefined ? b.textContent : b.name.replace(/\s*\((Table|MText)\)/i, "")) || (
                                            <span className="text-slate-600 italic">Empty — right-click to edit</span>
                                          )}
                                        </div>
                                      )}

                                      {g01Popup && g01Popup.kind === "title" && isTitleBlock && (
                                        <>
                                          <div className="fixed inset-0 z-40" onClick={() => setG01Popup(null)} />
                                          <div
                                            className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-72 font-mono"
                                            style={{ top: g01Popup.y, left: g01Popup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">Title Block Info</span>
                                              <button type="button" onClick={() => setG01Popup(null)} className="text-slate-500 hover:text-slate-200">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <div>
                                              <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Project Name</label>
                                              <input
                                                type="text"
                                                autoFocus
                                                value={projectInfo.projectName || ""}
                                                onChange={(e) => updateTitleField("projectName", e.target.value)}
                                                placeholder="e.g. ACME LOGISTICS DEPOT"
                                                className={titleInputCls}
                                              />
                                            </div>
                                            <div>
                                              <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Address</label>
                                              <input
                                                type="text"
                                                value={projectInfo.address || ""}
                                                onChange={(e) => updateTitleField("address", e.target.value)}
                                                placeholder="e.g. 123 MAIN ST"
                                                className={titleInputCls}
                                              />
                                            </div>
                                            <div className="grid grid-cols-3 gap-2">
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">City</label>
                                                <input
                                                  type="text"
                                                  value={projectInfo.city || ""}
                                                  onChange={(e) => updateTitleField("city", e.target.value)}
                                                  className={titleInputCls}
                                                />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">State</label>
                                                <input
                                                  type="text"
                                                  value={projectInfo.state || ""}
                                                  onChange={(e) => updateTitleField("state", e.target.value)}
                                                  className={titleInputCls}
                                                />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Zip</label>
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
                                              className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-72 font-mono"
                                              style={{ top: g01Popup.y, left: g01Popup.x }}
                                            >
                                              <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                                                <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">{row.name}</span>
                                                <button type="button" onClick={() => setG01Popup(null)} className="text-slate-500 hover:text-slate-200">
                                                  <X className="w-3.5 h-3.5" />
                                                </button>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Description</label>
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
                                            className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-64 font-mono"
                                            style={{ top: g01Popup.y, left: g01Popup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">Applicable Codes</span>
                                              <button type="button" onClick={() => setG01Popup(null)} className="text-slate-500 hover:text-slate-200">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            {isCecStandard ? (
                                              <>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">CA Electrical Code Year</label>
                                                  <select autoFocus value={projectInfo.cecYear || 2025} onChange={(e) => updateCodeYear("cecYear", Number(e.target.value))} className={titleInputCls}>
                                                    {CA_CODE_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">CA Building Code Year</label>
                                                  <select value={projectInfo.cbcYear || 2025} onChange={(e) => updateCodeYear("cbcYear", Number(e.target.value))} className={titleInputCls}>
                                                    {CA_CODE_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">CA Fire Code Year</label>
                                                  <select value={projectInfo.cfcYear || 2025} onChange={(e) => updateCodeYear("cfcYear", Number(e.target.value))} className={titleInputCls}>
                                                    {CA_CODE_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                              </>
                                            ) : (
                                              <>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">NEC Edition</label>
                                                  <select autoFocus value={projectInfo.necYear || 2023} onChange={(e) => updateCodeYear("necYear", Number(e.target.value))} className={titleInputCls}>
                                                    {NEC_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">IBC Edition</label>
                                                  <select value={projectInfo.ibcYear || 2021} onChange={(e) => updateCodeYear("ibcYear", Number(e.target.value))} className={titleInputCls}>
                                                    {IBC_IFC_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                                                  </select>
                                                </div>
                                                <div>
                                                  <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">IFC Edition</label>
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
                                            className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-96 font-mono"
                                            style={{ top: g01Popup.y, left: g01Popup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">Location Information</span>
                                              <button type="button" onClick={() => setG01Popup(null)} className="text-slate-500 hover:text-slate-200">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <div className="grid grid-cols-2 gap-2">
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Site Coordinates</label>
                                                <input type="text" autoFocus value={projectInfo.siteCoordinates || ""} onChange={(e) => updateLocationField("siteCoordinates", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Address</label>
                                                <input type="text" value={projectInfo.address || ""} onChange={(e) => updateLocationField("address", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">City</label>
                                                <input type="text" value={projectInfo.city || ""} onChange={(e) => updateLocationField("city", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">State</label>
                                                <input type="text" value={projectInfo.state || ""} onChange={(e) => updateLocationField("state", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Zip</label>
                                                <input type="text" value={projectInfo.zip || ""} onChange={(e) => updateLocationField("zip", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">County</label>
                                                <input type="text" value={projectInfo.county || ""} onChange={(e) => updateLocationField("county", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Permitting Authority</label>
                                                <input type="text" value={projectInfo.permittingAuthority || ""} onChange={(e) => updateLocationField("permittingAuthority", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Utility</label>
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
                                            className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-96 font-mono"
                                            style={{ top: g01Popup.y, left: g01Popup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">Project Scope of Work</span>
                                              <button type="button" onClick={() => setG01Popup(null)} className="text-slate-500 hover:text-slate-200">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <div className="grid grid-cols-2 gap-2">
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">No. of EVCS</label>
                                                <input type="number" min={0} autoFocus placeholder="20" value={projectInfo.numEvcs || ""} onChange={(e) => updateProjectScopeField("numEvcs", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">EVCS Mfg. &amp; Model</label>
                                                <input type="text" placeholder="e.g. LOOP EV-FLEX LITE" value={projectInfo.evcsMfgModel || ""} onChange={(e) => updateProjectScopeField("evcsMfgModel", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">EVCS Mounting</label>
                                                <input type="text" list="evcs-mounting-options" placeholder="e.g. PEDESTAL MOUNTED" value={projectInfo.evcsMounting || ""} onChange={(e) => updateProjectScopeField("evcsMounting", e.target.value)} className={titleInputCls} />
                                                <datalist id="evcs-mounting-options">
                                                  <option value="PEDESTAL MOUNTED" />
                                                  <option value="WALL MOUNTED" />
                                                  <option value="PAD MOUNTED" />
                                                  <option value="CEILING MOUNTED" />
                                                </datalist>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Pedestal Qty.</label>
                                                <input type="number" min={0} placeholder="10" value={projectInfo.pedestalQty || ""} onChange={(e) => updateProjectScopeField("pedestalQty", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Bollard Qty</label>
                                                <input type="number" min={0} placeholder="20" value={projectInfo.bollardQty || ""} onChange={(e) => updateProjectScopeField("bollardQty", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Signage Qty</label>
                                                <input type="number" min={0} placeholder="20" value={projectInfo.signageQty || ""} onChange={(e) => updateProjectScopeField("signageQty", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">No. of Accessible EVCS</label>
                                                <input type="text" placeholder="e.g. 2 or -" value={projectInfo.numAccessibleEvcs || ""} onChange={(e) => updateProjectScopeField("numAccessibleEvcs", e.target.value)} className={titleInputCls} />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">ASCE</label>
                                                <select value={projectInfo.asce || ""} onChange={(e) => updateProjectScopeField("asce", e.target.value)} className={titleInputCls + " font-bold"}>
                                                  <option value="">Select…</option>
                                                  <option value="ASCE/SEI 7-22">ASCE/SEI 7-22</option>
                                                  <option value="ASCE/SEI 7-16">ASCE/SEI 7-16</option>
                                                  <option value="ASCE/SEI 7-10">ASCE/SEI 7-10</option>
                                                </select>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Wind Speed</label>
                                                <div className="relative">
                                                  <input
                                                    type="number"
                                                    min={0}
                                                    placeholder="96"
                                                    value={(projectInfo.windSpeed || "").match(/^[\d.]+/)?.[0] || ""}
                                                    onChange={(e) => updateProjectScopeField("windSpeed", e.target.value ? `${e.target.value}MPH` : "")}
                                                    className={titleInputCls + " pr-12"}
                                                  />
                                                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-500 font-mono pointer-events-none">MPH</span>
                                                </div>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Snow Load</label>
                                                <div className="relative">
                                                  <input
                                                    type="number"
                                                    min={0}
                                                    placeholder="8"
                                                    value={(projectInfo.snowLoad || "").match(/^[\d.]+/)?.[0] || ""}
                                                    onChange={(e) => updateProjectScopeField("snowLoad", e.target.value ? `${e.target.value}PSF` : "")}
                                                    className={titleInputCls + " pr-12"}
                                                  />
                                                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-500 font-mono pointer-events-none">PSF</span>
                                                </div>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Wind Exposure Cat.</label>
                                                <select value={projectInfo.windExposureCat || ""} onChange={(e) => updateProjectScopeField("windExposureCat", e.target.value)} className={titleInputCls + " font-bold"}>
                                                  <option value="">Select…</option>
                                                  <option value="B">B</option>
                                                  <option value="C">C</option>
                                                  <option value="D">D</option>
                                                </select>
                                              </div>
                                              <div>
                                                <label className="block text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">Risk Category</label>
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
                                            className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-80 font-mono"
                                            style={{ top: g01Popup.y, left: g01Popup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">{b.name.replace(/\s*\((Table|MText)\)/i, "")}</span>
                                              <button type="button" onClick={() => setG01Popup(null)} className="text-slate-500 hover:text-slate-200">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <textarea
                                              autoFocus
                                              rows={4}
                                              disabled={b.locked === true}
                                              value={b.textContent !== undefined ? b.textContent : b.name.replace(/\s*\((Table|MText)\)/i, "")}
                                              onChange={(e) => updateGenericText(e.target.value)}
                                              className="w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 focus:outline-none px-2.5 py-2 rounded text-slate-100 text-xs font-mono resize-y"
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
                                                ? "bg-sky-950/40 text-sky-400 border-sky-500/25 shadow-md shadow-sky-500/5"
                                                : "bg-slate-950/40 border-slate-850 text-slate-500 hover:text-slate-300 hover:bg-slate-900"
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
                                              <div key={sec.id} className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2 font-mono">
                                                <div className="flex items-center justify-between border-b border-slate-850 pb-1.5 gap-2">
                                                  <input
                                                    type="text"
                                                    value={sec.title}
                                                    onChange={(e) => updateSection(colIdx, secIdx, { title: e.target.value.toUpperCase() })}
                                                    className="bg-transparent text-xs font-bold text-sky-400 uppercase tracking-wider focus:outline-none focus:underline w-full"
                                                  />
                                                  <button type="button" onClick={() => deleteSection(colIdx, secIdx)} className="text-slate-600 hover:text-rose-400 shrink-0">
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                  </button>
                                                </div>
                                                <div
                                                  onContextMenu={(e) => { e.preventDefault(); setG02SectionPopup({ x: e.clientX, y: e.clientY, colIdx, secIdx }); }}
                                                  title="Right-click to edit"
                                                  className="w-full bg-slate-900/60 border border-slate-800 px-3 py-2 rounded-lg text-slate-300 text-xs font-mono min-h-[54px] whitespace-pre-wrap select-none cursor-default"
                                                >
                                                  {(isCec ? sec.textContentCec : sec.textContentNec) || <span className="text-slate-600 italic">Empty ({isCec ? "CEC" : "NEC"}) — right-click to edit</span>}
                                                </div>
                                              </div>
                                            );
                                          })}
                                          <button
                                            type="button"
                                            onClick={() => addSection(colIdx)}
                                            className="flex items-center justify-center gap-1 py-1.5 border border-dashed border-slate-700 text-slate-400 hover:text-emerald-400 hover:border-emerald-500/50 rounded-lg text-[10px] font-mono font-bold transition-all"
                                          >
                                            <Plus className="w-3 h-3" /> Add Section
                                          </button>
                                        </div>
                                      )}

                                      {g02SectionPopup && popupSection && (
                                        <>
                                          <div className="fixed inset-0 z-40" onClick={() => setG02SectionPopup(null)} />
                                          <div
                                            className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-3 flex flex-col gap-2.5 w-96 font-mono"
                                            style={{ top: g02SectionPopup.y, left: g02SectionPopup.x }}
                                          >
                                            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                                              <span className="text-[10px] font-mono font-bold text-emerald-400 uppercase">{popupSection.title}</span>
                                              <button type="button" onClick={() => setG02SectionPopup(null)} className="text-slate-500 hover:text-slate-200">
                                                <X className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <div>
                                              <label className="flex items-center gap-1.5 text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">
                                                NEC Version
                                                {!isCec && <span className="text-[8px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1 rounded">ACTIVE</span>}
                                              </label>
                                              <textarea
                                                autoFocus={!isCec}
                                                rows={4}
                                                value={popupSection.textContentNec || ""}
                                                onChange={(e) => updateSection(g02SectionPopup.colIdx, g02SectionPopup.secIdx, { textContentNec: e.target.value })}
                                                className={`w-full bg-slate-950 border focus:outline-none px-2.5 py-2 rounded text-slate-100 text-xs font-mono resize-y ${!isCec ? "border-emerald-500/60" : "border-slate-800 focus:border-emerald-500"}`}
                                              />
                                            </div>
                                            <div>
                                              <label className="flex items-center gap-1.5 text-[9px] uppercase font-mono font-semibold text-slate-400 mb-1">
                                                CEC Version
                                                {isCec && <span className="text-[8px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1 rounded">ACTIVE</span>}
                                              </label>
                                              <textarea
                                                autoFocus={isCec}
                                                rows={4}
                                                value={popupSection.textContentCec || ""}
                                                onChange={(e) => updateSection(g02SectionPopup.colIdx, g02SectionPopup.secIdx, { textContentCec: e.target.value })}
                                                className={`w-full bg-slate-950 border focus:outline-none px-2.5 py-2 rounded text-slate-100 text-xs font-mono resize-y ${isCec ? "border-emerald-500/60" : "border-slate-800 focus:border-emerald-500"}`}
                                              />
                                            </div>
                                            <p className="text-[9px] text-slate-500 leading-relaxed">Active version is set by Template Details &gt; Code Reference.</p>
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
                  <div className="flex items-center gap-2 p-2 bg-slate-950/90 border-b border-slate-800 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveInputSubTab("general")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeInputSubTab === "general"
                        ? "bg-emerald-600 text-white shadow-sm shadow-emerald-600/30"
                        : "bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800"
                      }`}
                    >
                      <ClipboardList className="w-3.5 h-3.5" />
                      GENERAL INPUTS
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveInputSubTab("electrical")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeInputSubTab === "electrical"
                        ? "bg-emerald-600 text-white shadow-sm shadow-emerald-600/30"
                        : "bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800"
                      }`}
                    >
                      <Cpu className="w-3.5 h-3.5" />
                      ELECTRICAL INPUTS
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveInputSubTab("specs")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeInputSubTab === "specs"
                        ? "bg-emerald-600 text-white shadow-sm shadow-emerald-600/30"
                        : "bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800"
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      SPEC SHEETS
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveInputSubTab("nectables")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeInputSubTab === "nectables"
                        ? "bg-emerald-600 text-white shadow-sm shadow-emerald-600/30"
                        : "bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800"
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      NEC CODE TABLES
                    </button>
                  </div>

                  {activeInputSubTab === "general" ? (
                    <div className="flex flex-col flex-1 min-h-0 overflow-y-auto">
                      {/* GENERAL INPUTS vs NOTES SWITCHER */}
                      <div className="flex items-center gap-1.5 px-4 py-2 bg-slate-900/40 border-b border-slate-800/60 shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveGeneralSection("template")}
                          className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded transition-all flex items-center gap-1 ${activeGeneralSection === "template"
                            ? "bg-emerald-600 text-white shadow-sm shadow-emerald-600/30"
                            : "bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800"
                          }`}
                        >
                          TEMPLATE DETAILS
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveGeneralSection("inputs")}
                          className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded transition-all flex items-center gap-1 ${activeGeneralSection === "inputs"
                            ? "bg-emerald-600 text-white shadow-sm shadow-emerald-600/30"
                            : "bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800"
                          }`}
                        >
                          GENERAL INPUTS
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveGeneralSection("library")}
                          className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded transition-all flex items-center gap-1 ${activeGeneralSection === "library"
                            ? "bg-emerald-600 text-white shadow-sm shadow-emerald-600/30"
                            : "bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800"
                          }`}
                        >
                          NOTES LIBRARY
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveGeneralSection("notes")}
                          className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded transition-all flex items-center gap-1 ${activeGeneralSection === "notes"
                            ? "bg-emerald-600 text-white shadow-sm shadow-emerald-600/30"
                            : "bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800"
                          }`}
                        >
                          NOTES
                        </button>
                      </div>

                      {activeGeneralSection === "notes" ? (
                        /* GENERAL & SHEET NOTES */
                        <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto font-mono">
                          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                            <div>
                              <h3 className="text-xs font-mono font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-2">
                                <span>General & Sheet Notes (G-01, E-01, E-03)</span>
                              </h3>
                              <p className="text-[11px] text-slate-400 mt-1 font-mono">
                                Select predefined notes or add custom notes. Only checked points populate into BricsCAD AutoLISP output.
                              </p>
                            </div>
                            <span className="text-[10px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded font-mono shrink-0">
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
                      ) : activeGeneralSection === "library" ? (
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
                                <div className="flex flex-col items-center justify-center text-slate-500 py-12 text-center bg-slate-950/20 border border-slate-850 rounded-lg">
                                  <p className="italic text-xs font-mono text-slate-400">No sheet with a Notes block found.</p>
                                </div>
                              );
                            }

                            return (
                              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3 font-mono">
                                {/* Sheet selector */}
                                <div className={`flex items-center justify-between gap-3 ${effectiveSheet ? "border-b border-slate-850 pb-2.5" : ""}`}>
                                  <div className="flex items-center gap-2">
                                    <label className="text-[10px] uppercase font-mono font-semibold text-slate-400 tracking-wider">Sheet</label>
                                    <select
                                      value={effectiveSheet}
                                      onChange={(e) => setSelectedNotesLibrarySheet(e.target.value)}
                                      className="bg-slate-900 border border-slate-800 focus:border-sky-500 px-2.5 py-1 rounded-lg text-slate-100 focus:outline-none text-xs font-mono font-bold"
                                    >
                                      <option value="">Select a sheet...</option>
                                      {eligibleLayouts.map(l => <option key={l.name} value={l.name}>{l.name}</option>)}
                                    </select>
                                  </div>
                                  {effectiveSheet && (
                                    <span className="text-[10px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded font-mono shrink-0">
                                      {activeCountOnSheet} of {libraryList.length} active here
                                    </span>
                                  )}
                                </div>

                                {effectiveSheet && (
                                  <>
                                    {/* Search bar */}
                                    <div className="relative flex items-center">
                                      <Search className="w-3.5 h-3.5 text-emerald-400 absolute left-2.5 pointer-events-none" />
                                      <input
                                        type="text"
                                        value={notesLibrarySearch}
                                        onChange={(e) => setNotesLibrarySearch(e.target.value)}
                                        placeholder="Search library points..."
                                        className="w-full bg-slate-950 border border-slate-800 focus:border-emerald-500/70 text-slate-100 font-mono focus:outline-none transition-all placeholder-slate-500 text-[11px] pl-8 pr-7 py-1.5 rounded-lg"
                                      />
                                      {notesLibrarySearch && (
                                        <button
                                          type="button"
                                          onClick={() => setNotesLibrarySearch("")}
                                          className="absolute right-2.5 text-slate-500 hover:text-slate-200 p-0.5 rounded transition-all"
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
                                          <div key={idx} className="flex items-start gap-1.5 p-1.5 rounded-xl border border-slate-800 bg-slate-900/60 hover:border-slate-750 transition-all">
                                            <button
                                              type="button"
                                              onClick={() => toggleLibraryPointOnSheet(text)}
                                              title={isActiveOnSheet ? `Remove from ${effectiveSheet}'s Notes` : `Add to ${effectiveSheet}'s Notes`}
                                              className={`pt-1 shrink-0 transition-all ${isActiveOnSheet ? "text-emerald-400 hover:text-emerald-300" : "text-slate-600 hover:text-slate-400"}`}
                                            >
                                              {isActiveOnSheet ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
                                            </button>
                                            <textarea
                                              rows={1}
                                              value={text}
                                              onChange={(e) => handleEditLibraryPoint(idx, e.target.value)}
                                              placeholder="Type note point..."
                                              className="flex-1 bg-slate-950 border border-slate-800 focus:border-emerald-500 font-mono focus:outline-none transition-all resize-y text-[11px] p-1.5 rounded-lg min-h-[28px]"
                                            />
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteLibraryPoint(idx)}
                                              title="Delete from library"
                                              className="text-slate-500 hover:text-red-400 hover:bg-slate-850 rounded-lg transition-all shrink-0 p-1"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        );
                                      })}
                                      {filteredLibrary.length === 0 && (
                                        <div className="text-center text-slate-400 italic border border-dashed border-slate-800 rounded-xl p-3 text-[11px]">
                                          {libraryList.length === 0 ? "No library points yet." : `No library points match "${notesLibrarySearch}".`}
                                        </div>
                                      )}
                                    </div>

                                    <button
                                      type="button"
                                      onClick={handleAddLibraryPoint}
                                      className="flex items-center gap-1.5 bg-emerald-950 hover:bg-emerald-900 border border-emerald-800/60 text-emerald-300 rounded-xl font-mono font-bold transition-all px-2.5 py-1 text-[11px]"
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
                      ) : activeGeneralSection === "template" ? (
                        /* TEMPLATE DETAILS — moved here from Template Manager so code standard/edition can be set without leaving Input Tab */
                        <div className="flex-1 p-5 overflow-y-auto">
                          <div className="max-w-xl bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-4 font-mono">
                            <h5 className="text-xs font-bold text-sky-400 uppercase tracking-wider border-b border-slate-850 pb-2">
                              Electrical Code Standard
                            </h5>
                            <div>
                              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5 tracking-wider">
                                Code Reference
                              </label>
                              <select
                                value={projectInfo.codeStandard || "NEC"}
                                onChange={(e) => updateProjectInfo({ ...projectInfo, codeStandard: e.target.value })}
                                className="w-full bg-slate-900 border border-slate-800 focus:border-sky-500 px-3 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono"
                              >
                                <option value="NEC">NEC — National Electrical Code</option>
                                <option value="CEC">CEC — California Electrical Code</option>
                              </select>
                            </div>
                            {(projectInfo.codeStandard || "NEC") === "NEC" && (
                              <div>
                                <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5 tracking-wider">
                                  NEC Edition
                                </label>
                                <select
                                  value={projectInfo.necYear || 2023}
                                  onChange={(e) => updateProjectInfo({ ...projectInfo, necYear: Number(e.target.value) as 2014 | 2017 | 2020 | 2023 })}
                                  className="w-full bg-slate-900 border border-slate-800 focus:border-sky-500 px-3 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono"
                                >
                                  <option value={2023}>2023 Edition</option>
                                  <option value={2020}>2020 Edition</option>
                                  <option value={2017}>2017 Edition</option>
                                  <option value={2014}>2014 Edition</option>
                                </select>
                              </div>
                            )}
                            <div>
                              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5 tracking-wider">
                                ADA (Yes/No)
                              </label>
                              <select
                                value={projectInfo.adaRequired || "No"}
                                onChange={(e) => updateProjectInfo({ ...projectInfo, adaRequired: e.target.value as "Yes" | "No" })}
                                className="w-full bg-slate-900 border border-slate-800 focus:border-sky-500 px-3 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono"
                              >
                                <option value="No">No</option>
                                <option value="Yes">Yes</option>
                              </select>
                            </div>
                            <p className="text-[10px] text-slate-500 leading-relaxed">
                              Determines which code standard and table references are used across all wire/OCPD calculations project-wide.
                            </p>
                          </div>
                        </div>
                      ) : (
                        /* GENERAL INPUTS — single flowing list, not separate cards */
                        <div className="flex-1 p-5 font-mono overflow-y-auto">
                          <div className="max-w-2xl flex flex-col">
                            {(() => {
                              const row = (label: string, input: React.ReactNode) => (
                                <div key={label} className="flex items-center gap-4 py-2 border-b border-slate-900/60">
                                  <label className="w-56 shrink-0 text-[10px] uppercase font-mono font-semibold text-slate-400 tracking-wider">{label}</label>
                                  <div className="flex-1">{input}</div>
                                </div>
                              );
                              const sectionHeader = (label: string) => (
                                <h5 key={label} className="text-xs font-bold text-emerald-400 uppercase tracking-wider pt-6 pb-1 first:pt-0">{label}</h5>
                              );
                              const inputCls = "w-full bg-slate-900 border border-slate-800 focus:border-emerald-500 px-3 py-1.5 rounded-lg text-slate-100 focus:outline-none text-xs font-mono";

                              return (
                                <>
                                  {sectionHeader("Site Conditions")}
                                  {row("Minimum Temperature (°C)",
                                    <input
                                      type="number"
                                      value={projectInfo.minAmbientTemp ?? ''}
                                      onChange={(e) => updateProjectInfo({ ...projectInfo, minAmbientTemp: e.target.value === '' ? undefined : Number(e.target.value) })}
                                      placeholder="-5"
                                      className={inputCls}
                                    />
                                  )}
                                  {row("Maximum Temperature (°C)",
                                    <input
                                      type="number"
                                      value={projectInfo.maxAmbientTemp ?? ''}
                                      onChange={(e) => updateProjectInfo({ ...projectInfo, maxAmbientTemp: e.target.value === '' ? undefined : Number(e.target.value) })}
                                      placeholder="40"
                                      className={inputCls}
                                    />
                                  )}

                                  {sectionHeader("Title Block (G-01)")}
                                  {row("Project Number",
                                    <input type="text" value={projectInfo.projectNum || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, projectNum: e.target.value })} placeholder="e.g. 2026-0142" className={inputCls} />
                                  )}
                                  {row("Project Name",
                                    <input type="text" value={projectInfo.projectName || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, projectName: e.target.value })} placeholder="e.g. ACME LOGISTICS DEPOT" className={inputCls} />
                                  )}
                                  {row("Address",
                                    <input type="text" value={projectInfo.address || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, address: e.target.value })} placeholder="e.g. 123 MAIN ST" className={inputCls} />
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
                                  {row("APN",
                                    <input type="text" value={projectInfo.apn || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, apn: e.target.value })} placeholder="e.g. 123-456-789" className={inputCls} />
                                  )}

                                  {sectionHeader("Sheet Information")}
                                  {row("Designer Name",
                                    <input type="text" value={projectInfo.designerName || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, designerName: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Reviewer / QC Name",
                                    <input type="text" value={projectInfo.reviewerName || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, reviewerName: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Revision Type",
                                    <input type="text" value={projectInfo.revType || ""} onChange={(e) => updateProjectInfo({ ...projectInfo, revType: e.target.value })} placeholder="e.g. Issued for Permit" className={inputCls} />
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

                                  {sectionHeader("Project Scope of Work (G-01)")}
                                  {row("No. of EVCS",
                                    <input type="number" min={0} placeholder="20" value={projectInfo.numEvcs || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, numEvcs: e.target.value })} className={inputCls} />
                                  )}
                                  {row("EVCS Mfg. & Model",
                                    <input type="text" placeholder="e.g. LOOP EV-FLEX LITE" value={projectInfo.evcsMfgModel || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, evcsMfgModel: e.target.value })} className={inputCls} />
                                  )}
                                  {row("EVCS Mounting",
                                    <>
                                      <input type="text" list="general-evcs-mounting-options" placeholder="e.g. PEDESTAL MOUNTED" value={projectInfo.evcsMounting || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, evcsMounting: e.target.value })} className={inputCls} />
                                      <datalist id="general-evcs-mounting-options">
                                        <option value="PEDESTAL MOUNTED" />
                                        <option value="WALL MOUNTED" />
                                        <option value="PAD MOUNTED" />
                                        <option value="CEILING MOUNTED" />
                                      </datalist>
                                    </>
                                  )}
                                  {row("Pedestal Qty.",
                                    <input type="number" min={0} placeholder="10" value={projectInfo.pedestalQty || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, pedestalQty: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Bollard Qty",
                                    <input type="number" min={0} placeholder="20" value={projectInfo.bollardQty || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, bollardQty: e.target.value })} className={inputCls} />
                                  )}
                                  {row("Signage Qty",
                                    <input type="number" min={0} placeholder="20" value={projectInfo.signageQty || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, signageQty: e.target.value })} className={inputCls} />
                                  )}
                                  {row("No. of Accessible EVCS",
                                    <input type="text" placeholder="e.g. 2 or -" value={projectInfo.numAccessibleEvcs || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, numAccessibleEvcs: e.target.value })} className={inputCls} />
                                  )}
                                  {row("ASCE",
                                    <select value={projectInfo.asce || ""} onChange={(e) => updateProjectInfoSynced({ ...projectInfo, asce: e.target.value })} className={inputCls + " font-bold"}>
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
                                        placeholder="96"
                                        value={(projectInfo.windSpeed || "").match(/^[\d.]+/)?.[0] || ""}
                                        onChange={(e) => updateProjectInfoSynced({ ...projectInfo, windSpeed: e.target.value ? `${e.target.value}MPH` : "" })}
                                        className={inputCls + " pr-12"}
                                      />
                                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-500 font-mono pointer-events-none">MPH</span>
                                    </div>
                                  )}
                                  {row("Snow Load",
                                    <div className="relative">
                                      <input
                                        type="number"
                                        min={0}
                                        placeholder="8"
                                        value={(projectInfo.snowLoad || "").match(/^[\d.]+/)?.[0] || ""}
                                        onChange={(e) => updateProjectInfoSynced({ ...projectInfo, snowLoad: e.target.value ? `${e.target.value}PSF` : "" })}
                                        className={inputCls + " pr-12"}
                                      />
                                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-500 font-mono pointer-events-none">PSF</span>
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
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : activeInputSubTab === "electrical" ? (
                    <div className="flex-1 p-4 flex flex-col gap-3 overflow-y-auto">
                      {(() => {
                        const e03Idx = layouts.findIndex(l => l.name === "E-03");
                        const targetIdx = e03Idx !== -1 ? e03Idx : 0;
                        const e03Layout = layouts[targetIdx] || layouts[0];

                        const TOOLS: [typeof activeElectricalTool, string, typeof Cpu][] = [
                          ["ocpd", "OCPD", Cpu],
                          ["wiresize", "Wire Size", FileCode2],
                          ["conduit", "Conduit Schedule", Table],
                          ["equipment", "Equipment", Zap],
                        ];

                        return (
                          <>
                            <div className="flex items-center gap-2 shrink-0">
                              {TOOLS.map(([key, label, Icon]) => (
                                <button
                                  key={key}
                                  type="button"
                                  onClick={() => setActiveElectricalTool(key)}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    setRevealedElectricalPreviews(prev => ({ ...prev, [key]: !prev[key] }));
                                  }}
                                  title="Right-click to preview"
                                  className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg border transition-all flex items-center gap-1.5 ${
                                    activeElectricalTool === key
                                      ? "bg-sky-950/40 text-sky-400 border-sky-500/25 shadow-md shadow-sky-500/5"
                                      : "bg-slate-950/40 border-slate-850 text-slate-500 hover:text-slate-300 hover:bg-slate-900"
                                  }`}
                                >
                                  <Icon className="w-3.5 h-3.5" />
                                  {label}
                                  {revealedElectricalPreviews[key] && <Eye className="w-3 h-3 text-emerald-400 ml-0.5" />}
                                </button>
                              ))}
                            </div>

                            {activeElectricalTool === "ocpd" ? (
                              <OcpdSizer
                                layout={e03Layout}
                                layouts={layouts}
                                selectedLayoutIndex={targetIdx}
                                updateLayouts={updateLayouts}
                                saveLispToDisk={saveLispToDisk}
                                projectInfo={projectInfo}
                                updateProjectInfo={updateProjectInfo}
                                compact
                                hidePreview={!revealedElectricalPreviews.ocpd}
                              />
                            ) : activeElectricalTool === "wiresize" ? (
                              <WireSizer
                                layout={e03Layout}
                                layouts={layouts}
                                selectedLayoutIndex={targetIdx}
                                updateLayouts={updateLayouts}
                                saveLispToDisk={saveLispToDisk}
                                codeStandard={projectInfo.codeStandard || "NEC"}
                                necYear={projectInfo.necYear || 2023}
                                maxAmbientTemp={projectInfo.maxAmbientTemp}
                                compact
                                hidePreview={!revealedElectricalPreviews.wiresize}
                              />
                            ) : activeElectricalTool === "conduit" ? (
                              <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-3 shadow-2xl">
                                <ConduitSchedule
                                  layout={e03Layout}
                                  layouts={layouts}
                                  selectedLayoutIndex={targetIdx}
                                  updateLayouts={updateLayouts}
                                  saveLispToDisk={saveLispToDisk}
                                  compact
                                  hidePreview={!revealedElectricalPreviews.conduit}
                                />
                              </div>
                            ) : (() => {
                              const e03xAll = layouts.filter(l => /^E-03\.\d+$/.test(l.name));
                              const panelSheets = e03xAll.filter(l => l.loadSchedulePanel);
                              const rootPanelSheet = panelSheets.find(l => buildSldTree(l, layouts).isRootSheet);
                              const defaultPanelSheet = rootPanelSheet?.name || panelSheets[0]?.name || "";
                              const effectivePanelSheet = panelSheets.some(l => l.name === selectedEquipmentPanelSheet) ? selectedEquipmentPanelSheet : defaultPanelSheet;
                              const panelIdx = layouts.findIndex(l => l.name === effectivePanelSheet);
                              const panelLayout = layouts[panelIdx];
                              const panel = panelLayout?.loadSchedulePanel;

                              const patchPanelHeader = (patch: Partial<PanelHeaderInfo>) => {
                                if (!panel || panelIdx === -1) return;
                                const updatedLayouts = [...layouts];
                                updatedLayouts[panelIdx] = { ...panelLayout, loadSchedulePanel: { ...panel, header: { ...panel.header, ...patch } } };
                                updateLayouts(updatedLayouts, false);
                                saveLispToDisk(updatedLayouts);
                              };

                              const handleAddSubPanel = () => {
                                const suffixes = layouts
                                  .map(l => l.name.match(/^E-03\.(\d+)$/))
                                  .filter((m): m is RegExpMatchArray => m !== null)
                                  .map(m => parseInt(m[1], 10));
                                const nextNum = suffixes.length > 0 ? Math.max(...suffixes) + 1 : 1;
                                const newName = `E-03.${nextNum}`;
                                const sourceLayout = panelSheets[0] || e03xAll[0];
                                const clonedBlocks = (sourceLayout?.blocks || []).map(b => ({
                                  ...b,
                                  textContent: b.name.toUpperCase().includes("RIGHT SIDE TITLE BLOCK") ? b.textContent : undefined
                                }));
                                const newPanel: SavedPanel = {
                                  id: `panel-${Date.now()}`,
                                  header: {
                                    panelName: newSubPanelName.trim() || "SUB PANEL",
                                    isNew: true,
                                    ratingAmps: 400,
                                    voltageLL: 208,
                                    voltageLN: 120,
                                    phaseConfig: "3PH 4W",
                                    enclosureType: "NEMA 3R",
                                    continuousFactor: 1.25
                                  },
                                  circuits: [],
                                  createdAt: new Date().toISOString()
                                };
                                const newLayout: LayoutConfig = {
                                  name: newName,
                                  title: sourceLayout?.title || "LOAD SCHEDULE AND VOLTAGE DROP CALCULATIONS",
                                  scale: sourceLayout?.scale || "N.T.S.",
                                  blocks: clonedBlocks,
                                  loadSchedulePanel: newPanel
                                };
                                const insertAt = sourceLayout ? layouts.findIndex(l => l.name === sourceLayout.name) + 1 : layouts.length;
                                const updated = [...layouts];
                                updated.splice(insertAt, 0, newLayout);
                                updateLayouts(updated);
                                setSelectedEquipmentPanelSheet(newName);
                                setNewSubPanelName("");
                              };

                              const equipInputCls = "w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-lg text-slate-100 text-xs font-mono px-2.5 py-1.5";
                              const statusToggle = (status: "New" | "Existing" | undefined, onSet: (s: "New" | "Existing") => void) => (
                                <div className="grid grid-cols-2 gap-1.5 bg-slate-950 p-1 rounded-lg border border-slate-800">
                                  {(["New", "Existing"] as const).map(s => (
                                    <button
                                      key={s}
                                      type="button"
                                      onClick={() => onSet(s)}
                                      className={`py-1 rounded font-mono font-bold text-[11px] transition-all ${
                                        (status || "New") === s ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-slate-200"
                                      }`}
                                    >
                                      {s}
                                    </button>
                                  ))}
                                </div>
                              );
                              const PHASE_OPTIONS: ("1PH" | "3PH")[] = ["1PH", "3PH"];
                              const VOLTAGE_OPTIONS = ["120/208V", "120/240V", "277/480V", "347/600V"];
                              const PANEL_PHASE_CONFIGS: PanelPhaseConfig[] = ["1PH 2W", "1PH 3W", "3PH 3W", "3PH 4W"];
                              const PANEL_VOLTAGE_PRESETS: [string, number, number][] = [
                                ["120/208V", 208, 120],
                                ["120/240V", 240, 120],
                                ["277/480V", 480, 277],
                                ["347/600V", 600, 347],
                              ];
                              const panelVoltageLabel = panel ? `${panel.header.voltageLL || ""}/${panel.header.voltageLN || ""}V` : "";

                              return (
                                <div className="flex flex-col gap-3 overflow-y-auto">
                                  {/* TRANSFORMER */}
                                  <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-3 shadow-2xl flex flex-col gap-2.5">
                                    <h4 className="text-xs font-mono font-bold text-emerald-400 uppercase tracking-wider">Transformer</h4>
                                    {statusToggle(projectInfo.transformerStatus, (s) => updateProjectInfo({ ...projectInfo, transformerStatus: s }))}
                                    <div className="grid grid-cols-3 gap-2">
                                      <div>
                                        <label className="block text-[10px] font-mono text-slate-400 mb-1">RATING</label>
                                        <input type="text" value={projectInfo.transformerRating || ""} onChange={e => updateProjectInfo({ ...projectInfo, transformerRating: e.target.value })} placeholder="e.g. 1000 KVA" className={equipInputCls} />
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-mono text-slate-400 mb-1">PHASE</label>
                                        <select value={projectInfo.transformerPhase || "3PH"} onChange={e => updateProjectInfo({ ...projectInfo, transformerPhase: e.target.value as "1PH" | "3PH" })} className={equipInputCls + " font-bold"}>
                                          {PHASE_OPTIONS.map(p => <option key={p} value={p}>{p}</option>)}
                                        </select>
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-mono text-slate-400 mb-1">VOLTAGE</label>
                                        <select value={projectInfo.transformerVoltage || VOLTAGE_OPTIONS[2]} onChange={e => updateProjectInfo({ ...projectInfo, transformerVoltage: e.target.value })} className={equipInputCls + " font-bold"}>
                                          {VOLTAGE_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)}
                                        </select>
                                      </div>
                                    </div>
                                  </div>

                                  {/* UTILITY METER */}
                                  <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-3 shadow-2xl flex flex-col gap-2.5">
                                    <h4 className="text-xs font-mono font-bold text-emerald-400 uppercase tracking-wider">Utility Meter</h4>
                                    {statusToggle(projectInfo.meterStatus, (s) => updateProjectInfo({ ...projectInfo, meterStatus: s }))}
                                    <div className="grid grid-cols-3 gap-2">
                                      <div>
                                        <label className="block text-[10px] font-mono text-slate-400 mb-1">RATING</label>
                                        <input type="text" value={projectInfo.meterRating || ""} onChange={e => updateProjectInfo({ ...projectInfo, meterRating: e.target.value })} placeholder="e.g. 800A" className={equipInputCls} />
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-mono text-slate-400 mb-1">PHASE</label>
                                        <select value={projectInfo.meterPhase || "3PH"} onChange={e => updateProjectInfo({ ...projectInfo, meterPhase: e.target.value as "1PH" | "3PH" })} className={equipInputCls + " font-bold"}>
                                          {PHASE_OPTIONS.map(p => <option key={p} value={p}>{p}</option>)}
                                        </select>
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-mono text-slate-400 mb-1">VOLTAGE</label>
                                        <select value={projectInfo.meterVoltage || VOLTAGE_OPTIONS[2]} onChange={e => updateProjectInfo({ ...projectInfo, meterVoltage: e.target.value })} className={equipInputCls + " font-bold"}>
                                          {VOLTAGE_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)}
                                        </select>
                                      </div>
                                    </div>
                                  </div>

                                  {/* PANEL */}
                                  <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-3 shadow-2xl flex flex-col gap-2.5">
                                    <div className="flex items-center justify-between">
                                      <h4 className="text-xs font-mono font-bold text-emerald-400 uppercase tracking-wider">Panel</h4>
                                      {panelSheets.length > 0 && (
                                        <select
                                          value={effectivePanelSheet}
                                          onChange={e => setSelectedEquipmentPanelSheet(e.target.value)}
                                          className="bg-slate-950 border border-slate-800 rounded-lg text-slate-200 text-[11px] font-mono px-2 py-1"
                                        >
                                          {panelSheets.map(l => (
                                            <option key={l.name} value={l.name}>{l.loadSchedulePanel?.header.panelName || l.name} ({l.name})</option>
                                          ))}
                                        </select>
                                      )}
                                    </div>

                                    {!panel ? (
                                      <div className="flex flex-col items-center justify-center text-slate-500 py-6 text-center gap-2">
                                        <p className="italic text-xs font-mono text-slate-400">No panel yet — Add Sub Panel below creates the first one.</p>
                                      </div>
                                    ) : (
                                      <>
                                        {statusToggle(panel.header.isNew ? "New" : "Existing", (s) => patchPanelHeader({ isNew: s === "New" }))}
                                        <div>
                                          <label className="block text-[10px] font-mono text-slate-400 mb-1">NAME</label>
                                          <input type="text" value={panel.header.panelName} onChange={e => patchPanelHeader({ panelName: e.target.value })} className={equipInputCls} />
                                        </div>
                                        <div className="grid grid-cols-3 gap-2">
                                          <div>
                                            <label className="block text-[10px] font-mono text-slate-400 mb-1">PHASE</label>
                                            <select value={panel.header.phaseConfig || "3PH 4W"} onChange={e => patchPanelHeader({ phaseConfig: e.target.value as PanelPhaseConfig })} className={equipInputCls + " font-bold"}>
                                              {PANEL_PHASE_CONFIGS.map(p => <option key={p} value={p}>{p}</option>)}
                                            </select>
                                          </div>
                                          <div>
                                            <label className="block text-[10px] font-mono text-slate-400 mb-1">VOLTAGE</label>
                                            <select
                                              value={panelVoltageLabel}
                                              onChange={e => {
                                                const preset = PANEL_VOLTAGE_PRESETS.find(([label]) => label === e.target.value);
                                                if (preset) patchPanelHeader({ voltageLL: preset[1], voltageLN: preset[2] });
                                              }}
                                              className={equipInputCls + " font-bold"}
                                            >
                                              {PANEL_VOLTAGE_PRESETS.map(([label]) => <option key={label} value={label}>{label}</option>)}
                                            </select>
                                          </div>
                                          <div>
                                            <label className="block text-[10px] font-mono text-slate-400 mb-1">RATING (A)</label>
                                            <input type="number" value={panel.header.ratingAmps ?? ""} onChange={e => patchPanelHeader({ ratingAmps: e.target.value === "" ? undefined : Number(e.target.value) })} className={equipInputCls} />
                                          </div>
                                        </div>
                                      </>
                                    )}

                                    <div className="flex items-center gap-2 pt-2 border-t border-slate-800/60">
                                      <input
                                        type="text"
                                        value={newSubPanelName}
                                        onChange={e => setNewSubPanelName(e.target.value)}
                                        placeholder="Sub panel name"
                                        className={equipInputCls + " flex-1"}
                                      />
                                      <button
                                        type="button"
                                        onClick={handleAddSubPanel}
                                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-mono font-bold text-[11px] uppercase tracking-wider flex items-center gap-1.5 transition-all shrink-0"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        Add Sub Panel
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}
                          </>
                        );
                      })()}
                    </div>
                  ) : activeInputSubTab === "nectables" ? (
                    <div className="flex-1 p-5 overflow-y-auto">
                      <LookupTables />
                    </div>
                  ) : (
                    <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto">
                      <h3 className="text-xs font-mono font-bold text-emerald-400 uppercase tracking-wider">Specification Sheets & Documents</h3>
                      <p className="text-xs text-slate-400 font-mono">Spec sheet cutsheets & EVSE technical documentation manager.</p>
                    </div>
                  )}
                </div>
              ) : activeWorkspaceTab === "sld" ? (() => {
                  const e03xLayouts = layouts.filter(l => /^E-03\.\d+$/.test(l.name) && l.loadSchedulePanel);
                  const rootCandidate = e03xLayouts.find(l => buildSldTree(l, layouts).isRootSheet);
                  const defaultSldSheet = rootCandidate?.name || e03xLayouts[0]?.name || "";
                  const effectiveSldPreviewSheet = e03xLayouts.some(l => l.name === activeSldPreviewSheet) ? activeSldPreviewSheet : defaultSldSheet;
                  const sldPreviewLayout = layouts.find(l => l.name === effectiveSldPreviewSheet);
                  const sldPreviewIdx = layouts.findIndex(l => l.name === effectiveSldPreviewSheet);

                  const mapping = projectInfo.sldBlockMapping || {};
                  const updateMappingEntry = (key: keyof SldBlockMapping, patch: Partial<SldBlockMappingEntry>) => {
                    updateProjectInfo({ ...projectInfo, sldBlockMapping: { ...mapping, [key]: { ...mapping[key], ...patch } } });
                  };
                  const MAPPING_ROWS: [keyof SldBlockMapping, string, string][] = [
                    ["transformer", "Utility Transformer", projectInfo.sldTransformerType || "STOP UP TRANSFORMER 120_208-480V"],
                    ["meter", "Utility Meter", projectInfo.sldMeterType || "3P METER"],
                    ["panel", "Distribution Panel", projectInfo.sldPanelType || "120/240V PANEL"],
                    ["evseCharger", "EV Charger", projectInfo.sldChargerType || "LEVEL 2 CHARGER"],
                    ["genericLoad", "Generic Load", "N/A — non-EV loads"],
                  ];

                  return (
                <div className="flex flex-1 min-h-0 bg-[#0d0d10] divide-x divide-slate-800/60 overflow-hidden">
                  {/* LEFT COLUMN: SLD Configuration Controls */}
                  <div className="w-1/2 flex flex-col min-h-0 p-5 overflow-y-auto">
                    <div className="flex items-center justify-between mb-5 border-b border-slate-850 pb-3 shrink-0">
                      <div>
                        <h2 className="text-xs font-bold font-mono text-amber-500 uppercase tracking-wider flex items-center gap-2">
                          <Cpu className="w-4 h-4" />
                          Single Line Diagram Automation
                        </h2>
                        <p className="text-[10px] text-slate-500 mt-1">
                          Dynamic property values, template block names, and a live preview driven by real project data.
                        </p>
                      </div>
                    </div>

                    {e03xLayouts.length > 0 && (
                      <div className="mb-4">
                        <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5 tracking-wider">Preview Sheet</label>
                        <select
                          value={effectiveSldPreviewSheet}
                          onChange={(e) => setActiveSldPreviewSheet(e.target.value)}
                          className="w-full bg-slate-950/50 border border-slate-850 focus:border-amber-500/50 px-3.5 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono transition-all"
                        >
                          {e03xLayouts.map(l => (
                            <option key={l.name} value={l.name}>{l.name} — {l.loadSchedulePanel?.header.panelName || "Untitled Panel"}</option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="space-y-4">
                      {/* UTILITY TRANSFORMER */}
                      <div>
                        <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5 tracking-wider">Utility Transformer Type</label>
                        <select
                          value={projectInfo.sldTransformerType || "STOP UP TRANSFORMER 120_208-480V"}
                          onChange={(e) => updateProjectInfo({ ...projectInfo, sldTransformerType: e.target.value })}
                          className="w-full bg-slate-950/50 border border-slate-850 focus:border-amber-500/50 px-3.5 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono transition-all"
                        >
                          <option value="STOP UP TRANSFORMER 120_208-480V">STOP UP TRANSFORMER 120_208-480V</option>
                          <option value="120/240V Transformer">120/240V Transformer</option>
                          <option value="120/208V Transformer">120/208V Transformer</option>
                          <option value="277/480V Transformer">277/480V Transformer</option>
                        </select>
                      </div>

                      {/* UTILITY METER */}
                      <div>
                        <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5 tracking-wider">Utility Meter Type</label>
                        <select
                          value={projectInfo.sldMeterType || "3P METER"}
                          onChange={(e) => updateProjectInfo({ ...projectInfo, sldMeterType: e.target.value })}
                          className="w-full bg-slate-950/50 border border-slate-850 focus:border-amber-500/50 px-3.5 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono transition-all"
                        >
                          <option value="3P METER">3P METER (120/208V 3-Phase)</option>
                          <option value="UTILITY METER 240V">UTILITY METER 240V (120/240V Single Phase)</option>
                          <option value="3P 480V METER">3P 480V METER (277/480V 3-Phase)</option>
                        </select>
                      </div>

                      {/* MAIN DISTRIBUTION PANEL */}
                      <div>
                        <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5 tracking-wider">Main Distribution Panel Type</label>
                        <select
                          value={projectInfo.sldPanelType || "120/240V PANEL"}
                          onChange={(e) => updateProjectInfo({ ...projectInfo, sldPanelType: e.target.value })}
                          className="w-full bg-slate-950/50 border border-slate-850 focus:border-amber-500/50 px-3.5 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono transition-all"
                        >
                          <option value="120/208V PANEL">120/208V PANEL</option>
                          <option value="120/240V PANEL">120/240V PANEL</option>
                          <option value="277/480V PANEL">277/480V PANEL</option>
                        </select>
                      </div>

                      {/* EV CHARGER */}
                      <div>
                        <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5 tracking-wider">EV Charger Type</label>
                        <select
                          value={projectInfo.sldChargerType || "LEVEL 2 CHARGER"}
                          onChange={(e) => updateProjectInfo({ ...projectInfo, sldChargerType: e.target.value })}
                          className="w-full bg-slate-950/50 border border-slate-850 focus:border-amber-500/50 px-3.5 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono transition-all"
                        >
                          <option value="LEVEL 2 CHARGER">LEVEL 2 CHARGER</option>
                          <option value="DC FAST CHARGER">DC FAST CHARGER</option>
                          <option value="EV CHARGER 240V">EV CHARGER 240V</option>
                        </select>
                      </div>
                    </div>

                    <div className="mt-6 pt-4 border-t border-slate-800/60">
                      <h3 className="text-[10px] uppercase font-mono font-bold text-slate-400 tracking-wider mb-1">Block Library File Path</h3>
                      <p className="text-[9px] font-mono text-slate-500 mb-2">
                        Shared symbol-library .dwg (local or network path). Any block missing from the current drawing is auto-imported from here on generation — no need to start every project from a hand-kept master template.
                      </p>
                      <input
                        type="text"
                        value={projectInfo.sldBlockLibraryPath || ""}
                        onChange={(e) => updateProjectInfo({ ...projectInfo, sldBlockLibraryPath: e.target.value })}
                        placeholder={"e.g. \\\\SERVER\\CAD\\Standards\\SLD_Symbols.dwg"}
                        className="w-full bg-slate-950/50 border border-slate-850 focus:border-amber-500/50 px-3.5 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono transition-all placeholder:text-slate-600"
                      />
                    </div>

                    <div className="mt-6 pt-4 border-t border-slate-800/60">
                      <h3 className="text-[10px] uppercase font-mono font-bold text-slate-400 tracking-wider mb-1">Template Block Names</h3>
                      <p className="text-[9px] font-mono text-amber-500 mb-3">
                        Enter the exact block name as saved in the block definition. Scale is a plain multiplier — direct paper-space inserts have no viewport to zoom them, so tune this once per symbol until it reads correctly on the sheet (same lever your title block insert already uses).
                      </p>
                      <div className="space-y-3">
                        {MAPPING_ROWS.map(([key, label, typeHint]) => (
                          <div key={key} className="flex gap-2 items-end">
                            <div className="flex-1">
                              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5 tracking-wider">{label} Block Name</label>
                              <input
                                type="text"
                                value={mapping[key]?.blockName || ""}
                                onChange={(e) => updateMappingEntry(key, { blockName: e.target.value })}
                                placeholder={`Block name (type value: ${typeHint})`}
                                className="w-full bg-slate-950/50 border border-slate-850 focus:border-amber-500/50 px-3.5 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono transition-all placeholder:text-slate-600"
                              />
                            </div>
                            <div className="w-20 shrink-0">
                              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1.5 tracking-wider">Scale</label>
                              <input
                                type="number"
                                step="0.1"
                                value={mapping[key]?.scale ?? 1}
                                onChange={(e) => updateMappingEntry(key, { scale: e.target.value === "" ? undefined : Number(e.target.value) })}
                                className="w-full bg-slate-950/50 border border-slate-850 focus:border-amber-500/50 px-3 py-2 rounded-lg text-slate-100 focus:outline-none text-xs font-mono transition-all"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="shrink-0 mt-6 pt-3 border-t border-slate-800/60 flex items-center justify-center gap-2 text-[10px] font-mono text-slate-500">
                      <Save className="w-3 h-3" />
                      Changes save to generate_sheets.lsp automatically
                    </div>
                  </div>

                  {/* RIGHT COLUMN: Live diagram preview, driven by real Load Schedule data */}
                  <div className="w-1/2 flex flex-col min-h-0 p-5 bg-[#0a0a0c] overflow-hidden">
                    <div className="flex items-center justify-between mb-4 border-b border-slate-850 pb-3 shrink-0">
                      <div>
                        <h2 className="text-xs font-bold font-mono text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                          <Cpu className="w-3.5 h-3.5 text-amber-500" />
                          Live Diagram Preview{sldPreviewLayout ? ` (${sldPreviewLayout.name})` : ""}
                        </h2>
                        <p className="text-[10px] text-slate-500 mt-1">
                          Reflects the selected sheet's real Load Schedule panel/circuits — same tree used everywhere else.
                        </p>
                      </div>
                    </div>

                    <div className="flex-1 overflow-auto">
                      {sldPreviewLayout ? (
                        <SldDiagram
                          layout={sldPreviewLayout}
                          layouts={layouts}
                          selectedLayoutIndex={sldPreviewIdx}
                          updateLayouts={updateLayouts}
                          saveLispToDisk={saveLispToDisk}
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center text-slate-500 py-12 text-center bg-slate-950/20 border border-slate-850 rounded-lg h-full">
                          <Cpu className="w-8 h-8 opacity-20 mb-2 text-sky-400" />
                          <p className="italic text-xs font-mono text-slate-400">No E-03.x sheet with a Load Schedule panel yet.</p>
                          <p className="text-[10px] text-slate-500 mt-1">Add a panel in any E-03.x sheet's Load Schedule tab and it'll appear here.</p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                  );
                })() : activeWorkspaceTab === "lisp" ? (
                <div className="flex flex-col flex-1 min-h-0 bg-[#0f0f11]">
                  {/* Editor Header / File Static Header */}
                  <div className="border-b border-slate-800 bg-slate-950/90 flex items-center justify-between px-4 py-2.5 shrink-0">
                    <div className="flex gap-1.5 items-center text-[11px] font-mono font-semibold text-slate-350">
                      <FileCode2 className="w-4 h-4 text-indigo-400" />
                      <span>generate_sheets.lsp</span>
                    </div>
                    
                    <div className="flex gap-2 items-center">
                      {saveStatus !== "idle" && (
                        <span className={`px-2 py-0.5 text-[9px] rounded font-mono ${
                          saveStatus === "saving" ? "bg-amber-500/10 text-amber-400 border border-amber-500/20" :
                          saveStatus === "saved" ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20" :
                          "bg-red-500/10 text-red-400 border-red-500/20"
                        }`}>
                          {saveStatus === "saving" ? "Saving..." :
                           saveStatus === "saved" ? "Saved!" :
                           "Failed"}
                        </span>
                      )}
                      <button
                        onClick={() => saveLispToDisk(layouts)}
                        className="flex items-center gap-1.5 px-3 py-1 bg-slate-850 hover:bg-slate-800 text-slate-300 rounded border border-slate-700/35 font-medium text-xs font-mono transition-all active:scale-95"
                        title="Save changes directly to generate_sheets.lsp on disk"
                      >
                        <Save className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Save to Disk</span>
                      </button>
                      <button
                        onClick={handleCopyCode}
                        className="flex items-center gap-1.5 px-3 py-1 bg-slate-800 hover:bg-slate-750 text-slate-300 rounded border border-slate-700/40 font-medium text-xs font-mono transition-all active:scale-95"
                      >
                        {copied ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-450" />
                            <span className="text-emerald-450 font-bold">Copied!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy Code</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Code Editor Body */}
                  <div ref={codeEditorRef} className="flex-1 p-4 font-mono text-[11px] overflow-y-auto bg-black text-slate-300 leading-relaxed scrollbar-thin scrollbar-thumb-slate-800 select-text selection:bg-slate-800 min-h-0">
                    <div className="space-y-1">
                      {activeCode.split("\n").map((line, idx) => (
                        <div key={idx} className="flex hover:bg-slate-900/40 px-1 rounded">
                          <span className="w-8 opacity-25 select-none shrink-0 text-right pr-3 text-[10px] border-r border-slate-900 mr-3">{idx + 1}</span>
                          <span className="whitespace-pre">{line}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Helpful Command Instructions Block */}
                  <div className="p-3.5 bg-[#111114] border-t border-slate-800 text-[11px] text-slate-400 shrink-0">
                    <div>
                      <p className="font-semibold text-slate-300 mb-1">To load this layout manager directly in BricsCAD:</p>
                      <ol className="list-decimal list-inside pl-1 space-y-1">
                        <li>Make sure the sheet sequence is correct in the panel.</li>
                        <li>Click <span className="text-emerald-400 font-semibold">Save to Disk</span> (writes to generate_sheets.lsp).</li>
                        <li>In BricsCAD, type <code className="text-indigo-400 font-mono">RL</code> to reload the file.</li>
                        <li>Type <code className="text-indigo-400 font-mono">MAIN</code> to execute the drawings layout preparation.</li>
                      </ol>
                    </div>
                  </div>
                </div>
              ) : activeWorkspaceTab === "settings" ? (
                <div className="flex flex-col flex-1 min-h-0 bg-[#0f0f12] overflow-y-auto">
                  {/* SETTINGS SUB-NAVIGATION BAR */}
                  <div className="flex items-center gap-2 p-3 bg-slate-950/90 border-b border-slate-800 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveSettingsSubTab("users")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeSettingsSubTab === "users"
                        ? "bg-purple-600 text-white shadow-sm shadow-purple-600/30"
                        : "bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800"
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      User Access Control List
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSettingsSubTab("permissions")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeSettingsSubTab === "permissions"
                        ? "bg-purple-600 text-white shadow-sm shadow-purple-600/30"
                        : "bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800"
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
                          <h3 className="text-sm font-mono font-bold text-slate-200 uppercase flex items-center gap-2">
                            <UserPlus className="w-4 h-4 text-purple-400" />
                            User Access Directory
                          </h3>
                          <p className="text-[11px] text-slate-500 font-sans">Configure authorized team members and user roles.</p>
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
                        className="bg-slate-900/60 p-4 rounded-xl border border-slate-800 flex gap-3 items-end"
                      >
                        <div className="flex-1">
                          <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">User Email / Username</label>
                          <input
                            type="text"
                            value={newUsername}
                            onChange={(e) => setNewUsername(e.target.value)}
                            placeholder="e.g. designer@company.com"
                            className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-lg text-slate-100 font-mono text-xs focus:border-purple-500 focus:outline-none"
                          />
                        </div>
                        <div className="w-40">
                          <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">Assigned Role</label>
                          <select
                            value={newUserRole}
                            onChange={(e) => setNewUserRole(e.target.value as any)}
                            className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-lg text-slate-100 font-mono text-xs focus:border-purple-500 focus:outline-none"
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
                      <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950/40">
                        <table className="w-full text-left font-mono text-xs">
                          <thead>
                            <tr className="bg-slate-900 border-b border-slate-800 text-[10px] text-slate-500 uppercase font-bold">
                              <th className="py-2.5 px-4">User</th>
                              <th className="py-2.5 px-4">Role</th>
                              <th className="py-2.5 px-4">Status</th>
                              <th className="py-2.5 px-4 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {userList.map((user) => (
                              <tr key={user.id} className="border-b border-slate-900/60 hover:bg-slate-900/40">
                                <td className="py-2.5 px-4 text-slate-200">{user.username}</td>
                                <td className="py-2.5 px-4 text-purple-400 font-bold">{user.role}</td>
                                <td className="py-2.5 px-4">
                                  <span className="px-2 py-0.5 text-[9px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded">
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
                                    className="p-1 text-slate-500 hover:text-red-400 rounded"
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
                      <h3 className="text-sm font-mono font-bold text-slate-200 uppercase flex items-center gap-2">
                        <Key className="w-4 h-4 text-purple-400" />
                        Role-Based Access Matrix
                      </h3>
                      <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950/40 p-4 font-mono text-xs space-y-3">
                        <div className="flex justify-between items-center py-2 border-b border-slate-900">
                          <span className="text-slate-300">Admin Role</span>
                          <span className="text-emerald-400">Full Template Manager & Settings Control</span>
                        </div>
                        <div className="flex justify-between items-center py-2 border-b border-slate-900">
                          <span className="text-slate-300">CAD Designer Role</span>
                          <span className="text-sky-400">Standard User Interface & Sheet Generator</span>
                        </div>
                        <div className="flex justify-between items-center py-2">
                          <span className="text-slate-300">Viewer Role</span>
                          <span className="text-slate-500">Read-Only Layout Preview</span>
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
          <div className="bg-[#111219] border border-slate-700/80 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden font-mono text-xs">
            <div className="flex items-center justify-between p-4 border-b border-slate-800 bg-slate-900/60">
              <div className="flex items-center gap-2 text-emerald-400 font-bold">
                <Table className="w-5 h-5" />
                <span className="text-sm">Create Custom CAD Table</span>
              </div>
              <button onClick={() => setIsCreateTableModalOpen(false)} className="text-slate-400 hover:text-white p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-[10px] text-slate-400 uppercase mb-1">Table Title</label>
                <input
                  type="text"
                  value={newTableName}
                  onChange={(e) => setNewTableName(e.target.value)}
                  placeholder="e.g. PANEL SCHEDULE A, CONDUIT SCHEDULE"
                  className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500 px-3 py-2 rounded text-slate-200"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-slate-400 uppercase mb-1">X Coordinate (in)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={newTableX}
                    onChange={(e) => setNewTableX(parseFloat(e.target.value) || 0)}
                    className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500 px-3 py-2 rounded text-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 uppercase mb-1">Y Coordinate (in)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={newTableY}
                    onChange={(e) => setNewTableY(parseFloat(e.target.value) || 0)}
                    className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500 px-3 py-2 rounded text-slate-200"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-slate-400 uppercase mb-1">Number of Rows</label>
                  <input
                    type="number"
                    value={newTableRows}
                    onChange={(e) => setNewTableRows(parseInt(e.target.value) || 2)}
                    className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500 px-3 py-2 rounded text-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 uppercase mb-1">Number of Columns</label>
                  <input
                    type="number"
                    value={newTableCols}
                    onChange={(e) => setNewTableCols(parseInt(e.target.value) || 1)}
                    className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500 px-3 py-2 rounded text-slate-200"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-slate-400 uppercase mb-1">Headers (Comma-separated)</label>
                <input
                  type="text"
                  value={newTableHeaders}
                  onChange={(e) => setNewTableHeaders(e.target.value)}
                  placeholder="e.g. CKT NO, DESCRIPTION, RATING"
                  className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500 px-3 py-2 rounded text-slate-200"
                />
              </div>
            </div>

            <div className="p-4 border-t border-slate-800 bg-slate-950 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsCreateTableModalOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded font-semibold text-xs"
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
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded font-semibold text-xs flex items-center gap-1.5 shadow-md shadow-emerald-600/20"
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
            className="fixed z-50 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl py-1 min-w-[120px] font-mono"
            style={{ top: blockContextMenu.y, left: blockContextMenu.x }}
          >
            <button
              type="button"
              onClick={() => {
                setEditingBlockKey(blockContextMenu.key);
                setBlockContextMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-2"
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

