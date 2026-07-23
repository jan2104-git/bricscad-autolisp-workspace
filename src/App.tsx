import React, { useState, useRef, useEffect } from "react";
import { 
  DEFAULT_LAYOUTS_CONFIG,
  LayoutConfig,
  ProjectInfo,
  BLOCK_COORDINATE_MAPS,
  generateAutoLispCode,
  DEFAULT_PROJECT_SCOPE
} from "./utils/lispGenerator";
import CADSimulator from "./components/CADSimulator";
// import SheetLayoutMapper from "./components/SheetLayoutMapper";
import WireSizer from "./components/WireSizer";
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
  Lock,
  Trash2,
  Eye,
  Settings,
  Shield,
  UserPlus,
  Key,
  Users
} from "lucide-react";

export default function App() {
  const [layouts, setLayouts] = useState<LayoutConfig[]>(() => {
    try {
      const saved = localStorage.getItem("bricscad_layouts_config");
      if (saved) {
        const parsed = JSON.parse(saved) as LayoutConfig[];
        // Auto-migration to the new default layouts config if A-01 is missing or E-03 lacks new default tables
        if (!parsed.some(l => l.name === "A-01") || parsed.some(l => l.name === "E-03" && l.blocks && !l.blocks.some(b => b.name === "CONDUIT TABLE"))) {
          localStorage.setItem("bricscad_layouts_config", JSON.stringify(DEFAULT_LAYOUTS_CONFIG));
          return DEFAULT_LAYOUTS_CONFIG;
        }
        // Merge default blocks for any layout that has no blocks assigned yet
        return parsed.map(layout => {
          // Force G-01 blocks to always match the backend configuration
          if (layout.name === "G-01") {
            const defaultConfig = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === "G-01");
            return { ...layout, blocks: defaultConfig?.blocks || [] };
          }
          if (!layout.blocks || layout.blocks.length === 0) {
            const defaultConfig = DEFAULT_LAYOUTS_CONFIG.find(d => d.name === layout.name);
            if (defaultConfig?.blocks && defaultConfig.blocks.length > 0) {
              return { ...layout, blocks: defaultConfig.blocks };
            }
          }
          return layout;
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
  const [activeTab, setActiveTab] = useState<string>("Model");
  const [activeEditorFile, setActiveEditorFile] = useState<"lsp">("lsp");
  const [copied, setCopied] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [editingNames, setEditingNames] = useState<Record<number, string>>({});
  const [userMode, setUserMode] = useState<"user" | "template_manager">("user");
  const [showPasscodeModal, setShowPasscodeModal] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState("");
  const [passcodeError, setPasscodeError] = useState("");
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<"sequence" | "blocks" | "general" | "sld" | "lisp" | "settings">("sld");
  const [activeSettingsSubTab, setActiveSettingsSubTab] = useState<"security" | "users" | "permissions">("security");
  const [developerPasscode, setDeveloperPasscode] = useState<string>(() => {
    return localStorage.getItem("bricscad_dev_passcode") || "berry//";
  });
  const [passcodeEnabled, setPasscodeEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("bricscad_passcode_enabled");
    return saved !== null ? JSON.parse(saved) : true;
  });
  const [newPasscode, setNewPasscode] = useState<string>("");
  const [confirmPasscode, setConfirmPasscode] = useState<string>("");
  const [passcodeUpdateStatus, setPasscodeUpdateStatus] = useState<string>("");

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
      { id: "1", username: "admin@illuminei.com", role: "Admin", status: "Active", lastAccess: "Today" },
      { id: "2", username: "engineer@illuminei.com", role: "Engineer", status: "Active", lastAccess: "Yesterday" },
      { id: "3", username: "cad_designer@illuminei.com", role: "CAD Designer", status: "Active", lastAccess: "3 days ago" }
    ];
  });
  const [newUsername, setNewUsername] = useState<string>("");
  const [newUserRole, setNewUserRole] = useState<"Admin" | "CAD Designer" | "Engineer" | "Viewer">("CAD Designer");
  const [activeInputSubTab, setActiveInputSubTab] = useState<"general" | "electrical" | "specs">("general");
  const [activeGeneralSection, setActiveGeneralSection] = useState<"scope" | "location" | "general_info">("scope");
  const [activeSheetSlide, setActiveSheetSlide] = useState<"inputs" | "tables">("inputs");
  const [activeCoverTableSection, setActiveCoverTableSection] = useState<"scope" | "location" | "catalog">("location");
  const [showMapper, setShowMapper] = useState(false);
  const [hiddenTabs, setHiddenTabs] = useState<string[]>([]);
  const [showTabVisibilityDropdown, setShowTabVisibilityDropdown] = useState(false);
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

  const updateLayouts = (updated: LayoutConfig[], shouldSaveToDisk = true) => {
    const adjusted = adjustLayoutNames(updated);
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
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold text-white tracking-tight">BricsCAD Automation Engine</h1>
              <span className="text-[10px] bg-sky-500/10 text-sky-400 border border-sky-500/20 px-1.5 py-0.5 rounded font-mono font-medium">Phase 1</span>
            </div>
            <p className="text-[10px] text-slate-500 uppercase tracking-widest font-mono">Layout Preparation & Structure Controller</p>
          </div>

          {/* DUAL INTERFACE MODE TOGGLE SWITCH */}
          <div className="ml-4 flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 font-mono text-xs">
            <button
              onClick={() => {
                setUserMode("user");
                if (activeWorkspaceTab === "blocks") setActiveWorkspaceTab("general");
              }}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 ${
                userMode === "user"
                  ? "bg-emerald-600 text-white shadow-md shadow-emerald-600/30"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              User Interface
            </button>
            <button
              onClick={() => {
                if (userMode === "template_manager") return;
                if (!passcodeEnabled) {
                  setUserMode("template_manager");
                  setActiveWorkspaceTab("blocks");
                } else {
                  setShowPasscodeModal(true);
                  setPasscodeInput("");
                  setPasscodeError("");
                }
              }}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 ${
                userMode === "template_manager"
                  ? "bg-sky-600 text-white shadow-md shadow-sky-600/30"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {passcodeEnabled && <Lock className="w-3 h-3" />}
              Template Manager
            </button>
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
                {userMode === "template_manager" && !hiddenTabs.includes("blocks") && (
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
                  <div className="p-4 border-b border-slate-800/60 bg-slate-900/10 flex items-center justify-between shrink-0">
                    <div>
                      <h2 className="text-xs font-bold text-slate-300 uppercase tracking-widest font-mono">Target Layout Stack</h2>
                      <p className="text-[10px] text-slate-500 font-sans mt-0.5">Define your drawings Paper Space tab sequence</p>
                    </div>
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
                  {(() => {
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

                    return (
                      <div className="flex flex-col flex-1 min-h-0 overflow-hidden pt-3">
                        {/* Sub-slide navigation (Inputs vs. Tables) */}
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
                                  <th className="py-2 px-3">Block Name</th>
                                  <th className="py-2 px-3 w-16 text-center">Delete</th>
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
                                        onChange={(e) => {
                                          const updatedBlocks = [...blocks];
                                          updatedBlocks[bIdx] = { ...block, name: e.target.value };
                                          const updatedLayouts = [...layouts];
                                          updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                          updateLayouts(updatedLayouts, false);
                                        }}
                                        onBlur={() => {
                                          saveLispToDisk(layouts);
                                        }}
                                        className="w-full bg-slate-900/55 border border-slate-850 focus:border-sky-500 px-2.5 py-1 rounded text-slate-200 focus:outline-none font-mono text-xs"
                                      />
                                    </td>
                                    <td className="py-1.5 px-3 text-center">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const updatedBlocks = blocks.filter((_, idx) => idx !== bIdx);
                                          const updatedLayouts = [...layouts];
                                          updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                          updateLayouts(updatedLayouts);
                                        }}
                                        className="text-slate-500 hover:text-red-400 p-1 rounded hover:bg-slate-850/50 transition-all"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                                {blocks.length === 0 && (
                                  <tr>
                                    <td colSpan={3} className="py-6 text-center text-slate-600 italic text-[11px]">
                                      No blocks registered on this sheet.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>

                          {/* Add Block Form */}
                          <div className="bg-slate-950/45 p-3 rounded-lg border border-slate-850/60 shrink-0">
                            <h4 className="text-[9px] uppercase font-mono font-bold text-slate-500 mb-2 tracking-wider">Add Block Insertion</h4>
                            <div className="flex gap-2 items-center">
                              <input
                                id="add-block-name"
                                type="text"
                                placeholder="e.g. Ref point, COVER SHEET BLOCK"
                                className="flex-1 bg-slate-900 border border-slate-800 px-3 py-1.5 rounded text-slate-200 placeholder-slate-650 focus:outline-none text-xs font-mono"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const nameEl = document.getElementById("add-block-name") as HTMLInputElement;
                                  const blockName = nameEl.value.trim();
                                  if (!blockName) return;
                                  const newBlock = { name: blockName, x: 0.0, y: 0.0, scale: 1.0 };
                                  const updatedLayouts = [...layouts];
                                  updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: [...blocks, newBlock] };
                                  updateLayouts(updatedLayouts);
                                  nameEl.value = "";
                                }}
                                className="px-4 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                Add Block
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex-1 px-4 pb-4 flex flex-col gap-4 overflow-y-auto scrollbar-thin scrollbar-thumb-slate-850 min-h-0">
                          {/* 1. G-01 Cover Sheet Catalog Preview */}
                          {layout.name === "G-01" && (
                            <div className="flex flex-col gap-3">
                              <div className="flex items-center justify-between">
                                <h4 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider">Cover Sheet Tables</h4>
                                <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
                                  <button
                                    type="button"
                                    onClick={() => setActiveCoverTableSection("scope")}
                                    className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded ${activeCoverTableSection === "scope" ? "bg-sky-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
                                  >
                                    Scope
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setActiveCoverTableSection("location")}
                                    className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded ${activeCoverTableSection === "location" ? "bg-sky-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
                                  >
                                    Location Info
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setActiveCoverTableSection("catalog")}
                                    className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded ${activeCoverTableSection === "catalog" ? "bg-sky-600 text-white" : "text-slate-400 hover:text-slate-200"}`}
                                  >
                                    Catalog
                                  </button>
                                </div>
                              </div>

                              {activeCoverTableSection === "catalog" ? (
                                <div className="border border-slate-850 rounded-lg overflow-hidden bg-slate-950/20">
                                  <table className="w-full text-left font-sans text-xs">
                                    <thead>
                                      <tr className="bg-slate-950/50 border-b border-slate-850 text-[10px] uppercase font-mono font-bold text-slate-500 tracking-wider">
                                        <th className="py-2 px-3 w-28">Sheet No.</th>
                                        <th className="py-2 px-3">Title</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {layouts.map((l, idx) => (
                                        <tr key={idx} className="border-b border-slate-900/50">
                                          <td className="py-1.5 px-3 font-mono font-semibold text-sky-400">{l.name}</td>
                                          <td className="py-1.5 px-3 text-slate-300 font-mono uppercase">{l.title || "-"}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              ) : activeCoverTableSection === "location" ? (
                                <div className="border border-slate-850 rounded-lg p-3 bg-slate-950/20 space-y-2">
                                  <p className="text-[10px] text-slate-400 font-mono">LOCATION INFORMATION TABLE TEMPLATE ROWS</p>
                                  {(projectInfo.locationInfoRows || [
                                    { id: "1", label: "PROJECT NAME :" },
                                    { id: "2", label: "SITE ADDRESS :" },
                                    { id: "3", label: "CITY, STATE, ZIP :" },
                                    { id: "4", label: "APN :" },
                                    { id: "5", label: "COUNTY :" },
                                    { id: "6", label: "JURISDICTION (AHJ) :" },
                                    { id: "7", label: "UTILITY PROVIDER :" }
                                  ]).map((r, i) => (
                                    <div key={i} className="flex justify-between items-center bg-slate-900 px-2.5 py-1.5 rounded border border-slate-800 text-xs font-mono">
                                      <span className="text-slate-300">{r.label}</span>
                                      <span className="text-sky-400 text-[10px]">[INPUT TAB SYNCED]</span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="border border-slate-850 rounded-lg p-3 bg-slate-950/20 space-y-2">
                                  <p className="text-[10px] text-slate-400 font-mono">PROJECT SCOPE OF WORK TEMPLATE ROWS</p>
                                  {(projectInfo.projectScope || []).map((s, i) => (
                                    <div key={i} className="flex justify-between items-center bg-slate-900 px-2.5 py-1.5 rounded border border-slate-800 text-xs font-mono">
                                      <span className="text-slate-200 font-bold">{s.scope}</span>
                                      <span className="text-slate-400">{s.details}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {/* 2. NEC Conductor Sizing Dashboard */}
                          {(layout.blocks || []).some(b => b.name.toUpperCase() === "CONDUIT TABLE" || b.name.toUpperCase() === "WIRE CALCULATION") ? (
                            <WireSizer
                              layout={layout}
                              layouts={layouts}
                              selectedLayoutIndex={selectedLayoutIndex}
                              updateLayouts={updateLayouts}
                              saveLispToDisk={saveLispToDisk}
                            />
                          ) : layout.name !== "G-01" && (
                            <div className="flex flex-col items-center justify-center text-slate-500 py-12 text-center select-none">
                              <Cpu className="w-8 h-8 opacity-20 mb-2 animate-pulse" />
                              <p className="italic text-xs">No customizable tables configured on this sheet.</p>
                              <p className="text-[10px] text-slate-600 mt-1 max-w-[240px]">Registered tables like Conduit Table and Wire Calculation blocks will show editors here.</p>
                            </div>
                          )}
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
                  </div>

                  {activeInputSubTab === "general" ? (
                    <div className="flex flex-col flex-1 min-h-0 overflow-y-auto">
                      {/* GENERAL INPUTS THREE-SECTION SWITCHER */}
                      <div className="flex items-center gap-1.5 px-4 py-2 bg-slate-900/40 border-b border-slate-800/60 shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveGeneralSection("scope")}
                          className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded transition-all flex items-center gap-1 ${activeGeneralSection === "scope"
                            ? "bg-sky-600 text-white shadow-sm shadow-sky-600/30"
                            : "bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800"
                          }`}
                        >
                          1. PROJECT SCOPE OF WORK
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveGeneralSection("location")}
                          className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded transition-all flex items-center gap-1 ${activeGeneralSection === "location"
                            ? "bg-sky-600 text-white shadow-sm shadow-sky-600/30"
                            : "bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800"
                          }`}
                        >
                          2. LOCATION INFORMATION
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveGeneralSection("general_info")}
                          className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded transition-all flex items-center gap-1 ${activeGeneralSection === "general_info"
                            ? "bg-sky-600 text-white shadow-sm shadow-sky-600/30"
                            : "bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800"
                          }`}
                        >
                          3. GENERAL INFORMATION
                        </button>
                      </div>

                      {activeGeneralSection === "scope" ? (
                        /* SECTION 1: PROJECT SCOPE OF WORK */
                        <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto">
                          <h3 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider">1. Project Scope of Work</h3>
                          <div className="space-y-2.5">
                            {(projectInfo.projectScope || []).map((item, index) => (
                              <div key={index} className="flex gap-2 items-center">
                                <input
                                  type="text"
                                  value={item.scope}
                                  onChange={(e) => {
                                    const newScope = [...(projectInfo.projectScope || [])];
                                    newScope[index] = { ...newScope[index], scope: e.target.value };
                                    updateProjectInfo({ ...projectInfo, projectScope: newScope });
                                  }}
                                  placeholder="Scope Item"
                                  className="w-1/3 bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-2.5 py-2 rounded-lg text-slate-100 placeholder-slate-700 focus:outline-none text-xs font-mono transition-all"
                                />
                                <input
                                  type="text"
                                  value={item.details}
                                  onChange={(e) => {
                                    const newScope = [...(projectInfo.projectScope || [])];
                                    newScope[index] = { ...newScope[index], details: e.target.value };
                                    updateProjectInfo({ ...projectInfo, projectScope: newScope });
                                  }}
                                  placeholder="Details"
                                  className="flex-1 bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-2.5 py-2 rounded-lg text-slate-100 placeholder-slate-700 focus:outline-none text-xs font-mono transition-all"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const newScope = [...(projectInfo.projectScope || [])];
                                    newScope.splice(index, 1);
                                    updateProjectInfo({ ...projectInfo, projectScope: newScope });
                                  }}
                                  className="p-2 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-all"
                                  title="Delete Row"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const currentScope = projectInfo.projectScope || [];
                              updateProjectInfo({
                                ...projectInfo,
                                projectScope: [...currentScope, { scope: "", details: "" }]
                              });
                            }}
                            className="flex items-center gap-1.5 px-3 py-2 bg-emerald-950 border border-emerald-800/40 text-emerald-400 rounded-lg text-xs font-bold font-mono tracking-wider transition-all"
                          >
                            <Plus className="w-3.5 h-3.5" /> Add Scope Row
                          </button>
                        </div>
                      ) : activeGeneralSection === "location" ? (
                        /* SECTION 2: LOCATION INFORMATION */
                        <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto">
                          <h3 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider">2. Location Information Table Inputs</h3>
                          <div className="space-y-3">
                            {(projectInfo.locationInfoRows || [
                              { id: "1", label: "PROJECT NAME :" },
                              { id: "2", label: "SITE ADDRESS :" },
                              { id: "3", label: "CITY, STATE, ZIP :" },
                              { id: "4", label: "APN :" },
                              { id: "5", label: "COUNTY :" },
                              { id: "6", label: "JURISDICTION (AHJ) :" },
                              { id: "7", label: "UTILITY PROVIDER :" }
                            ]).map((row, idx) => (
                              <div key={row.id || idx}>
                                <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1 tracking-wider">{row.label}</label>
                                <input
                                  type="text"
                                  value={
                                    row.label.includes("PROJECT NAME") ? projectInfo.projectName :
                                    row.label.includes("SITE ADDRESS") ? projectInfo.address :
                                    row.label.includes("CITY") ? `${projectInfo.city}, ${projectInfo.state} ${projectInfo.zip}` :
                                    row.label.includes("COUNTY") ? (projectInfo.county || "") :
                                    row.label.includes("AHJ") ? (projectInfo.permittingAuthority || "") :
                                    row.label.includes("UTILITY") ? (projectInfo.utility || "") :
                                    (projectInfo.customFieldResponses?.[row.id] || "")
                                  }
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    if (row.label.includes("PROJECT NAME")) updateProjectInfo({ ...projectInfo, projectName: val });
                                    else if (row.label.includes("SITE ADDRESS")) updateProjectInfo({ ...projectInfo, address: val });
                                    else if (row.label.includes("COUNTY")) updateProjectInfo({ ...projectInfo, county: val });
                                    else if (row.label.includes("AHJ")) updateProjectInfo({ ...projectInfo, permittingAuthority: val });
                                    else if (row.label.includes("UTILITY")) updateProjectInfo({ ...projectInfo, utility: val });
                                    else {
                                      const custom = { ...(projectInfo.customFieldResponses || {}), [row.id]: val };
                                      updateProjectInfo({ ...projectInfo, customFieldResponses: custom });
                                    }
                                  }}
                                  className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2 rounded-lg text-slate-100 font-mono text-xs"
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        /* SECTION 3: GENERAL INFORMATION */
                        <div className="flex-1 p-5 flex flex-col gap-5 overflow-y-auto">
                          <h3 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider">3. General Information Fields</h3>
                          {/* Project Name */}
                          <div>
                            <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">Project Name</label>
                            <input
                              type="text"
                              value={projectInfo.projectName}
                              onChange={(e) => updateProjectInfo({ ...projectInfo, projectName: e.target.value })}
                              placeholder="e.g. SUNSET PLAZA"
                              className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-4 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                            />
                          </div>

                          {/* Address */}
                          <div>
                            <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">Address</label>
                            <input
                              type="text"
                              value={projectInfo.address}
                              onChange={(e) => updateProjectInfo({ ...projectInfo, address: e.target.value })}
                              placeholder="e.g. 1234 MAIN STREET"
                              className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-4 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                            />
                          </div>

                          {/* City, State, Zip — row */}
                          <div className="grid grid-cols-3 gap-3">
                            <div>
                              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">City</label>
                              <input
                                type="text"
                                value={projectInfo.city}
                                onChange={(e) => updateProjectInfo({ ...projectInfo, city: e.target.value })}
                                placeholder="CITY"
                                className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">State</label>
                              <input
                                type="text"
                                value={projectInfo.state}
                                onChange={(e) => updateProjectInfo({ ...projectInfo, state: e.target.value.toUpperCase() })}
                                placeholder="CA"
                                maxLength={2}
                                className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono uppercase transition-all"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">Zip</label>
                              <input
                                type="text"
                                value={projectInfo.zip}
                                onChange={(e) => updateProjectInfo({ ...projectInfo, zip: e.target.value })}
                                placeholder="90210"
                                maxLength={10}
                                className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : activeInputSubTab === "electrical" ? (
                    <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto">
                      <h3 className="text-xs font-mono font-bold text-emerald-400 uppercase tracking-wider">Electrical System Parameters & Inputs</h3>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1">Service Voltage / Phase</label>
                          <input type="text" defaultValue="120/240V 1-PHASE, 3-WIRE" className="w-full bg-slate-900 border border-slate-800 px-3 py-2 rounded text-xs font-mono text-slate-200" />
                        </div>
                        <div>
                          <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-1">Main Panel Rating (Amps)</label>
                          <input type="text" defaultValue="200A" className="w-full bg-slate-900 border border-slate-800 px-3 py-2 rounded text-xs font-mono text-slate-200" />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto">
                      <h3 className="text-xs font-mono font-bold text-emerald-400 uppercase tracking-wider">Specification Sheets & Documents</h3>
                      <p className="text-xs text-slate-400 font-mono">Spec sheet cutsheets & EVSE technical documentation manager.</p>
                    </div>
                  )}
                </div>
              ) : activeWorkspaceTab === "sld" ? (
                <div className="flex flex-1 min-h-0 bg-[#0d0d10] divide-x divide-slate-800/60 overflow-hidden">
                  {/* LEFT COLUMN: SLD Configuration Controls */}
                  <div className="w-1/2 flex flex-col min-h-0 p-5 overflow-y-auto">
                    <div className="flex items-center justify-between mb-5 border-b border-slate-850 pb-3 shrink-0">
                      <div>
                        <h2 className="text-xs font-bold font-mono text-amber-500 uppercase tracking-wider flex items-center gap-2">
                          <Cpu className="w-4 h-4" />
                          Single Line Diagram Configuration
                        </h2>
                        <p className="text-[10px] text-slate-500 mt-1">
                          Configure dynamic visibility states and types for each piece of equipment.
                        </p>
                      </div>
                    </div>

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

                    <div className="shrink-0 mt-6 pt-3 border-t border-slate-800/60">
                      <button
                        onClick={() => saveLispToDisk(layouts)}
                        className="w-full flex items-center justify-center gap-2 py-3 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-xs font-bold font-mono tracking-wider shadow-lg shadow-amber-500/10 transition-all active:scale-[0.98] uppercase"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Save & Compile LISP
                      </button>
                    </div>
                  </div>

                  {/* RIGHT COLUMN: Live SVG Schematic Preview */}
                  <div className="w-1/2 flex flex-col min-h-0 p-5 bg-[#0a0a0c] overflow-hidden">
                    <div className="flex items-center justify-between mb-4 border-b border-slate-850 pb-3 shrink-0">
                      <div>
                        <h2 className="text-xs font-bold font-mono text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                          <Cpu className="w-3.5 h-3.5 text-amber-500" />
                          Live CAD Diagram Preview (Layout E-03 Viewport)
                        </h2>
                        <p className="text-[10px] text-slate-500 mt-1">
                          Visual schematic rendering updates in real-time.
                        </p>
                      </div>
                    </div>

                    {/* SVG Canvas Box */}
                    <div className="flex-1 bg-black border border-slate-850 rounded-2xl p-4 flex items-center justify-center relative overflow-hidden select-none shadow-inner shadow-black/80">
                      <div className="absolute inset-0 opacity-[0.03] pointer-events-none" style={{
                        backgroundImage: "linear-gradient(to right, #38bdf8 1px, transparent 1px), linear-gradient(to bottom, #38bdf8 1px, transparent 1px)",
                        backgroundSize: "20px 20px"
                      }} />

                      {(() => {
                        const tX = 10.0;
                        const tY = 10.0;
                        const mX = 22.0;
                        const mY = 10.0;
                        const pX = 34.0;
                        const pY = 10.0;
                        const evX = 49.0;
                        const evY = 10.0;

                        const minX = tX;
                        const maxX = evX;

                        const rangeX = maxX - minX || 39.0;

                        const getSvgX = (cadX: number) => 50 + ((cadX - minX) / rangeX) * (500 - 100);
                        const getSvgY = (cadY: number) => 125;
                        const wirePath = (x1: number, y1: number, x2: number, y2: number) => `M ${x1} ${y1} L ${x2} ${y2}`;

                        const transR: [number, number] = [getSvgX(tX) + 16, getSvgY(tY)];
                        const meterL: [number, number] = [getSvgX(mX) - 14, getSvgY(mY)];
                        const meterR: [number, number] = [getSvgX(mX) + 14, getSvgY(mY)];
                        const panelL: [number, number] = [getSvgX(pX) - 18, getSvgY(pY)];
                        const panelR: [number, number] = [getSvgX(pX) + 18, getSvgY(pY)];
                        const chargerL: [number, number] = [getSvgX(evX) - 15, getSvgY(evY)];

                        const transTypeLabel = projectInfo.sldTransformerType || "STOP UP TRANSFORMER 120_208-480V";
                        const meterTypeLabel = projectInfo.sldMeterType || "3P METER";
                        const panelTypeLabel = projectInfo.sldPanelType || "120/240V PANEL";
                        const chargerTypeLabel = projectInfo.sldChargerType || "LEVEL 2 CHARGER";

                        return (
                          <div className="w-full flex flex-col gap-3">
                            <svg viewBox="0 0 500 250" className="w-full aspect-[2/1] bg-slate-950/60 border border-slate-800 rounded-xl z-10 font-mono">
                              <defs>
                                <filter id="glow-b" x="-30%" y="-30%" width="160%" height="160%">
                                  <feGaussianBlur stdDeviation="3" result="blur" />
                                  <feComposite in="SourceGraphic" in2="blur" operator="over" />
                                </filter>
                              </defs>

                              <path d={wirePath(transR[0], transR[1], meterL[0], meterL[1])} stroke="#22d3ee" strokeWidth="2" fill="none" filter="url(#glow-b)" />
                              <path d={wirePath(meterR[0], meterR[1], panelL[0], panelL[1])} stroke="#22d3ee" strokeWidth="2" fill="none" filter="url(#glow-b)" />
                              <path d={wirePath(panelR[0], panelR[1], chargerL[0], chargerL[1])} stroke="#22d3ee" strokeWidth="2" fill="none" filter="url(#glow-b)" />

                              {/* BLOCK 1: Utility Transformer */}
                              <g>
                                <circle cx={getSvgX(tX) - 7} cy={getSvgY(tY)} r="11" fill="#020617" stroke="#0ea5e9" strokeWidth="1.5" />
                                <circle cx={getSvgX(tX) + 7} cy={getSvgY(tY)} r="11" fill="none" stroke="#0ea5e9" strokeWidth="1.5" />
                                <text x={getSvgX(tX)} y={getSvgY(tY) - 18} fill="#7dd3fc" fontSize="6.5" fontWeight="bold" textAnchor="middle">TRANSFORMER</text>
                                <text x={getSvgX(tX)} y={getSvgY(tY) + 24} fill="#64748b" fontSize="5.5" fontStyle="italic" textAnchor="middle">{transTypeLabel}</text>
                                <circle cx={getSvgX(tX) - 16} cy={getSvgY(tY)} r="3.5" fill="#f97316" stroke="#fbbf24" strokeWidth="1" />
                                <circle cx={getSvgX(tX) + 16} cy={getSvgY(tY)} r="3.5" fill="#f97316" stroke="#fbbf24" strokeWidth="1" />
                              </g>

                              {/* BLOCK 2: Utility Meter */}
                              <g>
                                <circle cx={getSvgX(mX)} cy={getSvgY(mY)} r="14" fill="#0f172a" stroke="#22d3ee" strokeWidth="1.5" filter="url(#glow-b)" />
                                <text x={getSvgX(mX)} y={getSvgY(mY) + 4} fill="#e2e8f0" fontSize="11" fontWeight="bold" textAnchor="middle">M</text>
                                <text x={getSvgX(mX)} y={getSvgY(mY) - 22} fill="#7dd3fc" fontSize="6.5" fontWeight="bold" textAnchor="middle">UTILITY METER</text>
                                <text x={getSvgX(mX)} y={getSvgY(mY) + 24} fill="#64748b" fontSize="5.5" fontStyle="italic" textAnchor="middle">{meterTypeLabel}</text>
                                <circle cx={getSvgX(mX) - 14} cy={getSvgY(mY)} r="3.5" fill="#f97316" stroke="#fbbf24" strokeWidth="1" />
                                <circle cx={getSvgX(mX) + 14} cy={getSvgY(mY)} r="3.5" fill="#f97316" stroke="#fbbf24" strokeWidth="1" />
                              </g>

                              {/* BLOCK 3: Main Panel */}
                              <g>
                                <rect x={getSvgX(pX) - 18} y={getSvgY(pY) - 24} width="36" height="48" fill="#1e293b" stroke="#0ea5e9" strokeWidth="1.5" rx="3" />
                                <line x1={getSvgX(pX)} y1={getSvgY(pY) - 16} x2={getSvgX(pX)} y2={getSvgY(pY) + 16} stroke="#38bdf8" strokeWidth="1.5" />
                                <circle cx={getSvgX(pX)} cy={getSvgY(pY)} r="3" fill="#cbd5e1" />
                                <text x={getSvgX(pX)} y={getSvgY(pY) - 30} fill="#7dd3fc" fontSize="6.5" fontWeight="bold" textAnchor="middle">MAIN PANEL</text>
                                <text x={getSvgX(pX)} y={getSvgY(pY) + 36} fill="#64748b" fontSize="5.5" fontStyle="italic" textAnchor="middle">{panelTypeLabel}</text>
                                <circle cx={getSvgX(pX) - 18} cy={getSvgY(pY)} r="3.5" fill="#f97316" stroke="#fbbf24" strokeWidth="1" />
                                <circle cx={getSvgX(pX) + 18} cy={getSvgY(pY)} r="3.5" fill="#f97316" stroke="#fbbf24" strokeWidth="1" />
                              </g>

                              {/* BLOCK 4: EV Charger */}
                              <g>
                                <rect x={getSvgX(evX) - 15} y={getSvgY(evY) - 20} width="30" height="40" fill="#0f172a" stroke="#f43f5e" strokeWidth="1.5" rx="4" />
                                <circle cx={getSvgX(evX)} cy={getSvgY(evY) - 4} r="7" fill="#1e1b4b" stroke="#6366f1" strokeWidth="1" />
                                <text x={getSvgX(evX)} y={getSvgY(evY) - 1.5} fill="#818cf8" fontSize="7" fontWeight="bold" textAnchor="middle">EV</text>
                                <text x={getSvgX(evX)} y={getSvgY(evY) - 26} fill="#7dd3fc" fontSize="6.5" fontWeight="bold" textAnchor="middle">EV CHARGER</text>
                                <text x={getSvgX(evX)} y={getSvgY(evY) + 32} fill="#64748b" fontSize="5.5" fontStyle="italic" textAnchor="middle">{chargerTypeLabel}</text>
                                <circle cx={getSvgX(evX) - 15} cy={getSvgY(evY)} r="3.5" fill="#f97316" stroke="#fbbf24" strokeWidth="1" />
                              </g>
                            </svg>

                            <div className="flex items-center gap-6 px-3 py-2 bg-slate-950/80 border border-slate-800/60 rounded-lg text-[10px] font-mono">
                              <div className="flex items-center gap-1.5">
                                <span className="w-3 h-3 rounded border border-sky-500 bg-sky-950/40 block shrink-0"></span>
                                <span className="text-slate-400">Layer: 0 — Symbols</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="w-3 h-3 rounded-full bg-orange-500 border border-amber-300 block shrink-0"></span>
                                <span className="text-slate-400">Layer: CONNECTION_PORTS</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="w-6 h-0.5 bg-cyan-400 block shrink-0" style={{boxShadow:'0 0 4px #22d3ee'}}></span>
                                <span className="text-slate-400">Layer: WIRES</span>
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              ) : activeWorkspaceTab === "lisp" ? (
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
                      onClick={() => setActiveSettingsSubTab("security")}
                      className={`px-3 py-1.5 text-xs font-mono font-bold rounded-lg transition-all flex items-center gap-1.5 ${activeSettingsSubTab === "security"
                        ? "bg-purple-600 text-white shadow-sm shadow-purple-600/30"
                        : "bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800"
                      }`}
                    >
                      <Shield className="w-3.5 h-3.5" />
                      Security & Passcode
                    </button>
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

                  {/* SUB-SECTION 1: SECURITY & PASSCODE SETTINGS */}
                  {activeSettingsSubTab === "security" ? (
                    <div className="p-6 space-y-6 max-w-xl">
                      <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-800 space-y-4">
                        {/* ENABLE / DISABLE PASSCODE TOGGLE */}
                        <div className="flex items-center justify-between p-4 bg-slate-950/90 rounded-xl border border-slate-800/80 shadow-md">
                          <div className="flex items-center gap-3">
                            <div className={`p-2.5 rounded-lg border ${passcodeEnabled ? "bg-purple-500/10 border-purple-500/20 text-purple-400" : "bg-slate-900 border-slate-800 text-slate-500"}`}>
                              <Lock className="w-4 h-4" />
                            </div>
                            <div>
                              <span className="text-xs font-mono font-bold text-slate-100 block">Template Manager Passcode Protection</span>
                              <p className="text-[10px] text-slate-400 font-sans mt-0.5">
                                {passcodeEnabled 
                                  ? "Passcode authentication is ACTIVE when switching to Template Manager mode." 
                                  : "Passcode protection is DISABLED. All users can access Template Manager freely."}
                              </p>
                            </div>
                          </div>
                          
                          <label className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                              type="checkbox"
                              checked={passcodeEnabled}
                              onChange={(e) => {
                                const nextState = e.target.checked;
                                setPasscodeEnabled(nextState);
                                localStorage.setItem("bricscad_passcode_enabled", JSON.stringify(nextState));
                              }}
                              className="sr-only peer"
                            />
                            <div className="w-11 h-6 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-purple-600"></div>
                          </label>
                        </div>

                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (newPasscode.length < 4) {
                              setPasscodeUpdateStatus("Passcode must be at least 4 characters long.");
                              return;
                            }
                            if (newPasscode !== confirmPasscode) {
                              setPasscodeUpdateStatus("New passcode and confirmation do not match.");
                              return;
                            }
                            setDeveloperPasscode(newPasscode);
                            localStorage.setItem("bricscad_dev_passcode", newPasscode);
                            setNewPasscode("");
                            setConfirmPasscode("");
                            setPasscodeUpdateStatus("Passcode updated successfully!");
                            setTimeout(() => setPasscodeUpdateStatus(""), 3000);
                          }}
                          className="space-y-3 pt-2"
                        >
                          <div>
                            <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">New Developer Passcode</label>
                            <input
                              type="password"
                              value={newPasscode}
                              onChange={(e) => setNewPasscode(e.target.value)}
                              placeholder="Enter new passcode..."
                              className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-lg text-slate-100 font-mono text-xs focus:border-purple-500 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-mono text-slate-400 uppercase mb-1">Confirm New Passcode</label>
                            <input
                              type="password"
                              value={confirmPasscode}
                              onChange={(e) => setConfirmPasscode(e.target.value)}
                              placeholder="Confirm new passcode..."
                              className="w-full bg-slate-950 border border-slate-800 px-3 py-2 rounded-lg text-slate-100 font-mono text-xs focus:border-purple-500 focus:outline-none"
                            />
                          </div>

                          {passcodeUpdateStatus && (
                            <p className={`text-xs font-mono ${passcodeUpdateStatus.includes("successfully") ? "text-emerald-400" : "text-red-400"}`}>
                              {passcodeUpdateStatus}
                            </p>
                          )}

                          <button
                            type="submit"
                            className="w-full py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-mono font-bold transition-all shadow-md shadow-purple-600/20"
                          >
                            Update Developer Passcode
                          </button>
                        </form>
                      </div>
                    </div>
                  ) : activeSettingsSubTab === "users" ? (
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

              {/* Code Summary info */}
              <div className="p-3 bg-slate-950/80 border-t border-slate-850 text-[11px] text-slate-450 space-y-1 font-sans shrink-0">
                <div className="flex justify-between">
                  <span>Active Model:</span>
                  <span className="font-mono text-slate-400">Protected</span>
                </div>
                <div className="flex justify-between">
                  <span>Paper Spaces:</span>
                  <span className="font-mono text-sky-400">{layouts.length} layouts</span>
                </div>
              </div>
            </section>
      </main>

      {/* Sleek Footer */}
      <footer className="flex flex-col md:flex-row items-start md:items-center justify-between text-[10px] text-slate-500 p-4 border-t border-slate-800 bg-[#0a0a0c] gap-3 font-mono shrink-0">
        <div className="flex flex-wrap gap-4">
          <span>ENCODING: UTF-8</span>
          <span>ENV: WINDOWS_DESKTOP_COM_CONTROLLER</span>
          <span>SANDBOX PORT: 3000</span>
          <span>ACTIVEX: LOADED</span>
        </div>
        <div className="flex items-center gap-4 font-sans">
          <span className="text-slate-400 flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            AUTOMATION PIPELINE ACTIVE
          </span>
          <span>V.1.1.0-STABLE</span>
        </div>
      </footer>
      {/* Passcode Modal for Template Manager Mode Access */}
      {showPasscodeModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 w-full max-w-sm shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-mono font-bold text-sky-400 uppercase tracking-wider flex items-center gap-2">
                <Lock className="w-4 h-4" />
                Developer Passcode
              </h3>
              <button
                onClick={() => setShowPasscodeModal(false)}
                className="text-slate-500 hover:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Enter developer passkey to access <span className="font-mono text-sky-400">Template Manager Interface</span> mode.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (passcodeInput.trim() === developerPasscode) {
                  setUserMode("template_manager");
                  setActiveWorkspaceTab("blocks");
                  setShowPasscodeModal(false);
                  setPasscodeError("");
                } else {
                  setPasscodeError("Invalid passcode. Access denied.");
                }
              }}
              className="space-y-3"
            >
              <input
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Passcode..."
                autoFocus
                className="w-full bg-slate-950 border border-slate-800 focus:border-sky-500 px-3 py-2 rounded-lg text-slate-100 font-mono text-sm focus:outline-none"
              />
              {passcodeError && (
                <p className="text-xs text-red-400 font-mono">{passcodeError}</p>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPasscodeModal(false)}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-750 text-slate-300 text-xs font-mono rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-mono font-bold rounded-lg shadow-md shadow-sky-600/20"
                >
                  Unlock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

