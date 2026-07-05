import React, { useState, useRef, useEffect } from "react";
import { 
  DEFAULT_LAYOUTS, 
  generateAutoLispCode,
  generatePythonController
} from "./utils/lispGenerator";
import CADSimulator from "./components/CADSimulator";
import AIAssistant from "./components/AIAssistant";
import LispDebugger from "./components/LispDebugger";
import { 
  FileText, 
  Copy, 
  Check, 
  Layers, 
  Plus, 
  X, 
  Code, 
  HelpCircle, 
  ArrowRight, 
  FolderSync, 
  Cpu, 
  ExternalLink,
  Terminal,
  FileCode2,
  Server,
  Save
} from "lucide-react";

export default function App() {
  const [layouts, setLayouts] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("bricscad_layouts");
      if (saved) return JSON.parse(saved) as string[];
    } catch {}
    return DEFAULT_LAYOUTS;
  });
  const [newLayoutName, setNewLayoutName] = useState<string>("");
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<"architect" | "debugger">("architect");
  const [activeEditorFile, setActiveEditorFile] = useState<"lsp" | "python">("python");
  const [copied, setCopied] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  // Generate codes on the fly
  const generatedLisp = generateAutoLispCode(layouts);
  const generatedPython = generatePythonController(layouts);

  const activeCode = activeEditorFile === "lsp" ? generatedLisp : generatedPython;
  const activeFileName = activeEditorFile === "lsp" ? "layout-manager.lsp" : "bricscad_controller.py";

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

  const updateLayouts = (updated: string[]) => {
    setLayouts(updated);
    try { localStorage.setItem("bricscad_layouts", JSON.stringify(updated)); } catch {}
    saveLispToDisk(updated);
  };

  const saveLispToDisk = async (updatedLayouts: string[]) => {
    setSaveStatus("saving");
    try {
      const code = generateAutoLispCode(updatedLayouts);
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
    if (layouts.includes(trimmed)) {
      alert(`Layout '${trimmed}' already exists in target sequence.`);
      return;
    }
    updateLayouts([...layouts, trimmed]);
    setNewLayoutName("");
  };

  const handleRemoveLayout = (index: number) => {
    const updated = [...layouts];
    updated.splice(index, 1);
    updateLayouts(updated);
  };

  const resetToDefaultLayouts = () => {
    updateLayouts(DEFAULT_LAYOUTS);
  };

  const syncFromDisk = async () => {
    try {
      const res = await fetch("/api/read-layouts");
      const data = await res.json();
      if (data.layouts && data.layouts.length > 0) {
        setLayouts(data.layouts);
        try { localStorage.setItem("bricscad_layouts", JSON.stringify(data.layouts)); } catch {}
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
        
        {/* Workspace Switcher */}
        <div className="flex items-center gap-2 w-full md:w-auto">
          <div className="bg-slate-900/80 p-1 border border-slate-800 rounded-lg flex gap-1 w-full md:w-auto">
            <button
              onClick={() => setActiveWorkspaceTab("architect")}
              className={`flex-1 md:flex-initial flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                activeWorkspaceTab === "architect"
                  ? "bg-slate-800 text-white border border-slate-700/50 shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Layout Architect
            </button>
            <button
              onClick={() => setActiveWorkspaceTab("debugger")}
              className={`flex-1 md:flex-initial flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                activeWorkspaceTab === "debugger"
                  ? "bg-slate-800 text-white border border-slate-700/50 shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Code className="w-3.5 h-3.5" />
              LISP static analyzer
            </button>
          </div>
          
          {saveStatus !== "idle" ? (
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
                {saveStatus === "saving" ? "Writing generate_sheets.lsp..." :
                 saveStatus === "saved" ? "Saved to disk!" :
                 "Save failed"}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <span className="font-mono text-slate-400 text-[11px]">CAD_ENGINE_READY</span>
            </div>
          )}
        </div>
      </header>

      {/* Main Content Workspace Grid */}
      <main className="flex-1 p-4 md:p-6 grid grid-cols-1 xl:grid-cols-12 gap-6 overflow-hidden">
        
        {activeWorkspaceTab === "architect" ? (
          <>
            {/* Column 1: Layout Configurator (3 cols) */}
            <section className="col-span-1 xl:col-span-3 bg-[#111114] border border-slate-800/80 rounded-xl flex flex-col overflow-hidden shadow-xl min-h-0">
              <div className="p-4 border-b border-slate-800/60 bg-slate-900/40 flex items-center justify-between">
                <div>
                  <h2 className="text-xs font-bold text-slate-300 uppercase tracking-widest font-mono">Target Layout Stack</h2>
                  <p className="text-[10px] text-slate-500 font-sans mt-0.5">Define your Paper Space structure</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={syncFromDisk}
                    className="text-[10px] text-amber-400 hover:text-amber-300 font-mono flex items-center gap-1"
                    title="Load layout list from generate_sheets.lsp on disk"
                  >
                    <FolderSync className="w-3 h-3" />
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
              <form onSubmit={handleAddLayout} className="p-3 border-b border-slate-800/60 bg-slate-950/20 flex gap-1.5">
                <input
                  type="text"
                  value={newLayoutName}
                  onChange={(e) => setNewLayoutName(e.target.value)}
                  placeholder="e.g. A-02, S-01"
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

              {/* Layout Sequence List - overflow-hidden prevents scroll jump */}
              <div className="flex-1 overflow-y-auto p-3 space-y-2 max-h-[460px] xl:max-h-none font-sans" style={{overflowAnchor: 'none'}}>
                {/* Model Tab - Always fixed & first */}
                <div className="flex items-center gap-3 p-2 rounded bg-slate-900/80 border border-slate-800/40 text-slate-400">
                  <span className="text-[10px] w-12 opacity-50 font-mono uppercase shrink-0">TAB 0</span>
                  <span className="text-xs font-medium font-mono text-slate-300">Model</span>
                  <span className="ml-auto text-[9px] uppercase px-1.5 py-0.5 rounded bg-slate-850 text-amber-500 border border-amber-500/10 font-mono shrink-0">
                    Protected
                  </span>
                </div>

                <div className="space-y-1.5 pl-2 border-l border-slate-800">
                  {layouts.map((name, index) => (
                    <div 
                      key={name}
                      className="group flex items-center gap-3 p-2 rounded bg-slate-950/40 hover:bg-slate-900/60 border border-transparent hover:border-slate-800/60 transition-all"
                    >
                      <span className="text-[10px] w-12 opacity-40 font-mono uppercase shrink-0">TAB {index + 1}</span>
                      <span className="text-xs font-mono text-slate-200 font-semibold">{name}</span>
                      
                      <button
                        type="button"
                        onClick={() => handleRemoveLayout(index)}
                        className="ml-auto text-slate-500 hover:text-red-400 p-1 transition-all"
                        title={`Remove layout ${name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}

                  {layouts.length === 0 && (
                    <div className="p-4 text-center text-slate-500 text-xs">
                      No paper space layouts defined. Use the input above to append structures.
                    </div>
                  )}
                </div>
              </div>

              {/* Code Summary info */}
              <div className="p-3 bg-slate-950/80 border-t border-slate-850 text-[11px] text-slate-400 space-y-1 font-sans">
                <div className="flex justify-between">
                  <span>Active Model:</span>
                  <span className="font-mono text-slate-300">Protected</span>
                </div>
                <div className="flex justify-between">
                  <span>Paper Spaces:</span>
                  <span className="font-mono text-sky-400">{layouts.length} layouts</span>
                </div>
              </div>
            </section>

            {/* Column 2: Code Editor & Preview Tab (5 cols) */}
            <section className="col-span-1 xl:col-span-5 bg-[#141416] border border-slate-800 rounded-xl flex flex-col shadow-xl overflow-hidden min-h-0">
              
              {/* Editor Header / File Switcher Tabs */}
              <div className="border-b border-slate-800 bg-slate-950/90 flex items-center justify-between px-2">
                <div className="flex gap-1 pt-2">
                  <button
                    onClick={() => setActiveEditorFile("python")}
                    className={`flex items-center gap-1.5 px-3 py-2 text-[11px] font-mono font-semibold border-t-2 transition-all rounded-t-md ${
                      activeEditorFile === "python"
                        ? "bg-[#141416] text-sky-400 border-t-sky-500"
                        : "text-slate-500 hover:text-slate-300 border-t-transparent hover:bg-slate-900/50"
                    }`}
                  >
                    <Server className="w-3.5 h-3.5 text-sky-500" />
                    bricscad_controller.py
                  </button>
                  <button
                    onClick={() => setActiveEditorFile("lsp")}
                    className={`flex items-center gap-1.5 px-3 py-2 text-[11px] font-mono font-semibold border-t-2 transition-all rounded-t-md ${
                      activeEditorFile === "lsp"
                        ? "bg-[#141416] text-sky-400 border-t-sky-500"
                        : "text-slate-500 hover:text-slate-300 border-t-transparent hover:bg-slate-900/50"
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-indigo-400" />
                    generate_sheets.lsp
                  </button>
                </div>
                
                <div className="flex gap-2 items-center py-1">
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
                  {activeEditorFile === "lsp" && (
                    <button
                      onClick={() => saveLispToDisk(layouts)}
                      className="flex items-center gap-1 px-2 py-1 text-[11px] bg-slate-850 hover:bg-slate-800 text-slate-300 rounded border border-slate-700/35 font-medium transition-all"
                      title="Save changes directly to generate_sheets.lsp on disk"
                    >
                      <Save className="w-3 h-3 text-emerald-400" />
                      <span>Save to Disk</span>
                    </button>
                  )}
                  <button
                    onClick={handleCopyCode}
                    className="flex items-center gap-1.5 px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-750 text-slate-300 rounded border border-slate-700/40 font-medium transition-all"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-400">Copied!</span>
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
              <div ref={codeEditorRef} className="flex-1 p-4 font-mono text-xs overflow-y-auto bg-black text-slate-300 leading-relaxed scrollbar-thin scrollbar-thumb-slate-800 select-text selection:bg-slate-800">
                <div className="space-y-1">
                  {activeCode.split("\n").map((line, idx) => (
                    <div key={idx} className="flex hover:bg-slate-900/40 px-1 rounded">
                      <span className="w-8 opacity-25 select-none shrink-0 text-right pr-3 text-[10px] border-r border-slate-900 mr-3">{idx + 1}</span>
                      <span className="whitespace-pre">{line}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Helpful Command Instructions Block depending on active file */}
              <div className="p-3 bg-[#111114] border-t border-slate-800 text-[11px] text-slate-400">
                {activeEditorFile === "python" ? (
                  <div>
                    <p className="font-semibold text-slate-300 mb-1">To run this Windows COM automation controller:</p>
                    <ol className="list-decimal list-inside pl-1 space-y-1">
                      <li>Install Python 3 and the Windows COM libraries: <code className="text-sky-400 font-mono">pip install pywin32</code></li>
                      <li>Save both generated files next to each other on your PC.</li>
                      <li>Run the pipeline script: <code className="text-sky-400 font-mono">python bricscad_controller.py</code></li>
                    </ol>
                  </div>
                ) : (
                  <div>
                    <p className="font-semibold text-slate-300 mb-1">To load this layout manager directly in BricsCAD:</p>
                    <ol className="list-decimal list-inside pl-1 space-y-1">
                      <li>Save the copied script as <code className="text-indigo-400 font-mono">layout-manager.lsp</code></li>
                      <li>Type <code className="text-indigo-400 font-mono">(load "layout-manager.lsp")</code> at the command prompt</li>
                      <li>Type <code className="text-indigo-400 font-mono">MAIN</code> or <code className="text-indigo-400 font-mono">LAYOUTSSETUP</code> to run the automation</li>
                    </ol>
                  </div>
                )}
              </div>
            </section>

            {/* Column 3: BricsCAD Simulator & AI Copilot Feed (4 cols) */}
            <section className="col-span-1 xl:col-span-4 flex flex-col gap-6 min-h-0 overflow-hidden">
              
              {/* Simulated Viewport Component */}
              <div className="h-100 flex-1">
                <CADSimulator targetLayouts={layouts} />
              </div>

              {/* Context Block */}
              <div className="bg-blue-600/5 border border-blue-500/20 rounded-xl p-4 shrink-0 font-sans">
                <div className="flex items-center gap-2 mb-2">
                  <Cpu className="w-4 h-4 text-blue-400" />
                  <h3 className="text-blue-400 text-xs font-bold uppercase tracking-widest">Desktop Automation Context</h3>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-[10px] text-slate-500 uppercase">Automation Mode</p>
                    <p className="font-semibold text-white">win32com ActiveX</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500 uppercase">Target DWG path</p>
                    <p className="font-semibold text-white">EVCS_Project/*.dwg</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500 uppercase">Automation Phase</p>
                    <p className="font-semibold text-white">01: Prep & Struct</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500 uppercase">ActiveX Method</p>
                    <p className="font-mono text-white">vla-put-taborder</p>
                  </div>
                </div>
              </div>
            </section>
          </>
        ) : (
          /* Debugger Workspace Layout */
          <div className="col-span-1 xl:col-span-8 flex flex-col gap-6">
            <LispDebugger />
          </div>
        )}

        {/* AI Copilot Side Column - Rendered alongside debugger or architect */}
        {activeWorkspaceTab === "debugger" && (
          <section className="col-span-1 xl:col-span-4 flex flex-col h-full">
            <AIAssistant />
          </section>
        )}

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

