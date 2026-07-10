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
import SheetLayoutMapper from "./components/SheetLayoutMapper";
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
  Trash2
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
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<"sequence" | "blocks" | "general" | "lisp">("sequence");
  const [activeSheetSlide, setActiveSheetSlide] = useState<"inputs" | "tables">("inputs");
  const [showMapper, setShowMapper] = useState(false);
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

          {/* UPDATE LISP button */}
          <button
            onClick={() => saveLispWithProject(layouts, projectInfo)}
            className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-500 hover:to-indigo-500 text-white rounded-lg text-xs font-bold font-mono tracking-wider shadow-lg shadow-sky-500/20 transition-all active:scale-95"
            title="Regenerate generate_sheets.lsp with all current layouts, blocks and project info"
          >
            <Save className="w-3.5 h-3.5" />
            UPDATE LISP
          </button>
        </div>
      </header>

      {/* Main Content Workspace Layout */}
      <main className="flex-1 p-4 md:p-6 grid grid-cols-1 xl:grid-cols-12 gap-6 overflow-hidden min-h-0">
          {/* Column 1: Layout Configurator (6 cols) */}
          <section className="col-span-1 xl:col-span-6 bg-[#111114] border border-slate-800/80 rounded-xl flex flex-col overflow-hidden shadow-xl min-h-0">

              {/* Tab Header Selector */}
              <div className="flex border-b border-slate-800 bg-slate-950/45 p-1.5 gap-1.5 shrink-0">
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
                <button
                  onClick={() => setActiveWorkspaceTab("blocks")}
                  className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                    activeWorkspaceTab === "blocks"
                      ? "bg-sky-950/40 text-sky-400 border border-sky-500/25 shadow-md shadow-sky-500/5"
                      : "hover:bg-slate-900 text-slate-500 hover:text-slate-350"
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5" />
                  BLOCKS
                </button>
                <button
                  onClick={() => setActiveWorkspaceTab("general")}
                  className={`flex-1 py-2 text-xs font-semibold rounded-lg font-mono tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                    activeWorkspaceTab === "general"
                      ? "bg-emerald-950/40 text-emerald-400 border border-emerald-500/25 shadow-md shadow-emerald-500/5"
                      : "hover:bg-slate-900 text-slate-500 hover:text-slate-350"
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  GENERAL INPUTS
                </button>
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
                                        readOnly={layout.name === "G-01"}
                                        onChange={(e) => {
                                          if (layout.name === "G-01") return;
                                          const updatedBlocks = [...blocks];
                                          updatedBlocks[bIdx] = { ...block, name: e.target.value };
                                          const updatedLayouts = [...layouts];
                                          updatedLayouts[selectedLayoutIndex] = { ...layout, blocks: updatedBlocks };
                                          updateLayouts(updatedLayouts, false);
                                        }}
                                        onBlur={() => {
                                          if (layout.name !== "G-01") saveLispToDisk(layouts);
                                        }}
                                        className={`w-full bg-slate-900/55 border px-2.5 py-1 rounded text-slate-200 focus:outline-none font-mono text-xs ${
                                          layout.name === "G-01"
                                            ? "border-slate-800/40 opacity-70 cursor-not-allowed select-none"
                                            : "border-slate-850 focus:border-sky-500"
                                        }`}
                                      />
                                    </td>
                                    <td className="py-1.5 px-3 text-center">
                                      {layout.name === "G-01" ? (
                                        <div className="flex items-center justify-center p-1" title="System Locked">
                                          <Lock className="w-3.5 h-3.5 text-slate-650" />
                                        </div>
                                      ) : (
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
                                      )}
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

                          {/* Add Block Form (Hidden for G-01) */}
                          {layout.name === "G-01" ? (
                            <div className="bg-slate-950/20 p-3 rounded-lg border border-slate-850/45 shrink-0 flex items-center justify-center gap-2 select-none">
                              <Lock className="w-3.5 h-3.5 text-slate-600" />
                              <span className="text-[10px] font-mono text-slate-500 uppercase tracking-wider">
                                Cover sheet blocks are managed by backend
                              </span>
                            </div>
                          ) : (
                            <div className="bg-slate-950/45 p-3 rounded-lg border border-slate-850/60 shrink-0">
                              <h4 className="text-[9px] uppercase font-mono font-bold text-slate-500 mb-2 tracking-wider">Add Block Insertion</h4>
                              <div className="flex gap-2 items-center">
                                <input
                                  id="add-block-name"
                                  type="text"
                                  placeholder="e.g. Ref point, NA2"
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
                          )}
                        </div>
                      ) : (
                        <div className="flex-1 px-4 pb-4 flex flex-col gap-4 overflow-y-auto scrollbar-thin scrollbar-thumb-slate-850 min-h-0">
                          {/* 1. G-01 Cover Sheet Catalog Preview */}
                          {layout.name === "G-01" && (
                            <div className="flex flex-col gap-3">
                              <div>
                                <h4 className="text-xs font-mono font-bold text-sky-400 uppercase tracking-wider mb-1">Sheet Catalog (Cover Sheet)</h4>
                                <p className="text-[10px] text-slate-500 mb-2">This table is automatically generated from your active drawing sheet list.</p>
                              </div>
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
                  {/* General Inputs Header */}
                  <div className="p-4 border-b border-slate-800/60 bg-slate-900/10 flex items-center justify-between shrink-0">
                    <div>
                      <h2 className="text-xs font-bold text-emerald-400 uppercase tracking-widest font-mono flex items-center gap-2">
                        <ClipboardList className="w-4 h-4" />
                        General Inputs
                      </h2>
                      <p className="text-[10px] text-slate-500 font-sans mt-0.5">
                        These values populate the <span className="font-mono text-sky-400">LOCATION INFORMATION</span> and <span className="font-mono text-sky-400">TITLE BLOCK</span> on <span className="font-mono text-sky-400">G-01</span>
                      </p>
                    </div>
                  </div>

                  {/* Input Fields */}
                  <div className="flex-1 p-5 flex flex-col gap-5 overflow-y-auto scrollbar-thin scrollbar-thumb-slate-850">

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

                    {/* Location Information standard fields */}
                    <div className="border-t border-slate-800/80 pt-4 mt-4">
                      <h4 className="text-xs font-mono font-bold text-slate-300 uppercase tracking-wider mb-3 text-emerald-400">Location Information (Standard Left Column)</h4>
                      
                      <div className="grid grid-cols-2 gap-3 mb-3">
                        <div>
                          <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">Site Coordinates</label>
                          <input
                            type="text"
                            value={projectInfo.siteCoordinates || ""}
                            onChange={(e) => updateProjectInfo({ ...projectInfo, siteCoordinates: e.target.value })}
                            placeholder="e.g. 34.0522, -118.2437"
                            className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">County</label>
                          <input
                            type="text"
                            value={projectInfo.county || ""}
                            onChange={(e) => updateProjectInfo({ ...projectInfo, county: e.target.value })}
                            placeholder="e.g. LOS ANGELES"
                            className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">Permitting Authority</label>
                          <input
                            type="text"
                            value={projectInfo.permittingAuthority || ""}
                            onChange={(e) => updateProjectInfo({ ...projectInfo, permittingAuthority: e.target.value })}
                            placeholder="e.g. LADBS"
                            className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">Utility</label>
                          <input
                            type="text"
                            value={projectInfo.utility || ""}
                            onChange={(e) => updateProjectInfo({ ...projectInfo, utility: e.target.value })}
                            placeholder="e.g. LADWP"
                            className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                          />
                        </div>
                      </div>
                    </div>

                    {/* EV Charger Specifications */}
                    <div className="border-t border-slate-800/80 pt-4 mt-4">
                      <h4 className="text-xs font-mono font-bold text-slate-300 uppercase tracking-wider mb-3 text-emerald-400">EV Charger Specifications</h4>
                      
                      <div className="grid grid-cols-2 gap-3 mb-3">
                        <div>
                          <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">EV Charger Name</label>
                          <input
                            type="text"
                            value={projectInfo.evChargerName || ""}
                            onChange={(e) => updateProjectInfo({ ...projectInfo, evChargerName: e.target.value })}
                            placeholder="e.g. DUAL-PORT EVSE-240V"
                            className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">EV Charger Model</label>
                          <input
                            type="text"
                            value={projectInfo.evChargerModel || ""}
                            onChange={(e) => updateProjectInfo({ ...projectInfo, evChargerModel: e.target.value })}
                            placeholder="e.g. CPF50-L18"
                            className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] uppercase font-mono font-semibold text-slate-400 mb-2 tracking-wider">Manufacturer</label>
                        <input
                          type="text"
                          value={projectInfo.manufacturer || ""}
                          onChange={(e) => updateProjectInfo({ ...projectInfo, manufacturer: e.target.value })}
                          placeholder="e.g. CHARGEPOINT"
                          className="w-full bg-slate-900 border border-slate-800 focus:border-emerald-500/50 px-3 py-2.5 rounded-lg text-slate-100 placeholder-slate-600 focus:outline-none text-sm font-mono transition-all"
                        />
                      </div>
                    </div>

                    {/* Customizable Project Scope of Work */}
                    <div className="border-t border-slate-800/80 pt-4 mt-4">
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="text-xs font-mono font-bold text-slate-300 uppercase tracking-wider text-emerald-400">Project Scope of Work</h4>
                        <button
                          type="button"
                          onClick={() => {
                            const currentScope = projectInfo.projectScope || [];
                            updateProjectInfo({
                              ...projectInfo,
                              projectScope: [...currentScope, { scope: "", details: "" }]
                            });
                          }}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-950 hover:bg-emerald-900/80 border border-emerald-800/40 text-emerald-400 hover:text-emerald-300 rounded-lg text-[10px] font-bold font-mono tracking-wider transition-all animate-pulse"
                        >
                          <Plus className="w-3 h-3" /> Add Row
                        </button>
                      </div>

                      <div className="space-y-2.5 max-h-[180px] overflow-y-auto pr-1">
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
                        {(projectInfo.projectScope || []).length === 0 && (
                          <p className="text-slate-600 text-xs font-mono py-2 text-center">No scope items added. Click 'Add Row' to begin.</p>
                        )}
                      </div>
                    </div>

                    {/* Title Block Preview */}
                    <div className="mt-2 p-4 bg-slate-950/60 rounded-lg border border-slate-800/60">
                      <p className="text-[9px] uppercase font-mono text-slate-500 mb-2 tracking-wider">Title Block Preview</p>
                      <div className="font-mono text-xs text-slate-300 leading-relaxed bg-black/40 rounded px-3 py-2.5 border border-slate-900">
                        <span className="text-emerald-400">{projectInfo.projectName || "<project_name>"}</span>
                        <span className="text-slate-400"> ELECTRIC VEHICLE CHARGING STATION </span>
                        <span className="text-sky-400">{projectInfo.address || "<address>"}</span>
                        <span className="text-slate-400">, </span>
                        <span className="text-sky-400">{projectInfo.city || "<city>"}</span>
                        <span className="text-slate-400">, </span>
                        <span className="text-amber-400">{projectInfo.state || "<state>"}</span>
                        <span className="text-slate-400">, </span>
                        <span className="text-slate-300">{projectInfo.zip || "<zip>"}</span>
                      </div>
                    </div>

                    {/* Action Button to update LISP */}
                    <div className="shrink-0">
                      <button
                        onClick={() => saveLispWithProject(layouts, projectInfo)}
                        className="w-full flex items-center justify-center gap-2 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold font-mono tracking-wider shadow-lg shadow-emerald-500/20 transition-all active:scale-[0.98]"
                      >
                        <Save className="w-3.5 h-3.5" />
                        UPDATE LISP WITH PROJECT INFO
                      </button>
                    </div>

                    {/* Template Block Placeholder */}
                    <div className="p-4 bg-slate-950/40 rounded-lg border border-dashed border-slate-700/50 opacity-60">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-[10px] font-mono font-semibold text-slate-500 uppercase tracking-wider">Template Block</p>
                          <p className="text-[9px] text-slate-600 mt-0.5 italic">Confidential block — available in a future update</p>
                        </div>
                        <div className="text-[9px] uppercase font-mono px-2 py-1 rounded border border-slate-700/60 text-slate-600 bg-slate-950">
                          PENDING
                        </div>
                      </div>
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

            {/* Column 2: BricsCAD Simulator (6 cols) - Now extremely spacious! */}
            <section className="col-span-1 xl:col-span-6 bg-slate-900 border border-slate-800 rounded-xl flex flex-col shadow-xl overflow-hidden min-h-0">
              <CADSimulator targetLayouts={layouts} projectInfo={projectInfo} activeTab={activeTab} setActiveTab={setActiveTab} />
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
    </div>
  );
}

