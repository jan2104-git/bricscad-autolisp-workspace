import React, { useState, useEffect, useRef } from "react";
import { Play, RotateCcw, AlertCircle, CheckCircle, Terminal, Monitor, Server, FileCode2 } from "lucide-react";
import { SimulationLog } from "../types";

interface CADSimulatorProps {
  targetLayouts: string[];
}

interface MockLayout {
  name: string;
  isPaperSpace: boolean;
  tabOrder: number;
}

export default function CADSimulator({ targetLayouts }: CADSimulatorProps) {
  const [layouts, setLayouts] = useState<MockLayout[]>([
    { name: "Model", isPaperSpace: false, tabOrder: 0 },
    { name: "Layout1", isPaperSpace: true, tabOrder: 1 },
    { name: "Layout2", isPaperSpace: true, tabOrder: 2 },
    { name: "Setup_Archived", isPaperSpace: true, tabOrder: 3 },
    { name: "Details_Old", isPaperSpace: true, tabOrder: 4 },
  ]);

  const [activeTab, setActiveTab] = useState<string>("Model");
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [simMode, setSimMode] = useState<"python" | "lisp">("python");
  const [logs, setLogs] = useState<SimulationLog[]>([]);
  const consoleEndRef = useRef<HTMLDivElement>(null);

  // Initialize simulation history
  useEffect(() => {
    resetDrawing(true);
  }, [targetLayouts]);

  // Scroll console to bottom on new logs
  useEffect(() => {
    if (consoleEndRef.current) {
      consoleEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [logs]);

  const addLog = (text: string, type: SimulationLog["type"] = "info") => {
    const timestamp = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev, { id: Math.random().toString(), text, type, timestamp }]);
  };

  const resetDrawing = (silent = false) => {
    setIsRunning(false);
    setLayouts([
      { name: "Model", isPaperSpace: false, tabOrder: 0 },
      { name: "Layout1", isPaperSpace: true, tabOrder: 1 },
      { name: "Layout2", isPaperSpace: true, tabOrder: 2 },
      { name: "Setup_Archived", isPaperSpace: true, tabOrder: 3 },
      { name: "Details_Old", isPaperSpace: true, tabOrder: 4 },
    ]);
    setActiveTab("Model");
    
    if (!silent) {
      setLogs([]);
      addLog("BricsCAD desktop session idle. Ready for COM connection.", "info");
      addLog("Current drawing has messy/legacy paper space configurations.", "warning");
    } else {
      setLogs([
        { id: "init", text: "BricsCAD controller environment initialized.", type: "info", timestamp: new Date().toLocaleTimeString() },
        { id: "warn", text: "Drawing state contains 4 legacy/messy layouts to be purged.", type: "warning", timestamp: new Date().toLocaleTimeString() }
      ]);
    }
  };

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const runSimulation = async () => {
    if (isRunning) return;
    setIsRunning(true);
    setLogs([]);
    
    if (simMode === "python") {
      addLog("Python application spawned. Invoking 'bricscad_controller.py'...", "command");
      await sleep(700);
      addLog("[INFO] Checking Windows Registry for BricsCAD installations...", "info");
      await sleep(600);
      addLog("[SUCCESS] Found BricsCAD V24 installed at: C:\\Program Files\\Bricsys\\BricsCAD V24 x64", "success");
      await sleep(500);
      addLog("[INFO] Initializing Windows COM interface Connection...", "info");
      await sleep(600);
      addLog("[SUCCESS] Attached to running BricsCAD instance via ActiveX CoClass 'BricscadApp.AcadApplication'.", "success");
      await sleep(600);
      addLog("[INFO] Connected to active drawing: Drawing1.dwg", "info");
      await sleep(500);
      addLog("[INFO] Injecting AutoLISP script to BricsCAD: C:/CAD_Projects/EVCS_Project/layout-manager.lsp", "info");
      await sleep(600);
    } else {
      addLog("Command: (load \"layout-manager.lsp\")", "command");
      await sleep(600);
    }
    
    addLog("[SUCCESS] layout-manager.lsp loaded into the current BricsCAD document context.", "success");
    await sleep(600);
    
    if (simMode === "python") {
      addLog("[INFO] Calling AutoLISP 'Main' function via document SendCommand pipe...", "info");
    }
    addLog("Command: MAIN", "command");
    await sleep(600);
    
    addLog("==================================================", "info");
    addLog("Starting CAD layout automation...", "info");
    addLog("==================================================", "info");
    await sleep(600);
    
    addLog("Preparing drawing for cleanup...", "info");
    addLog("Setting 'Model' layout as ACTIVE to prevent CAD deletion crashes.", "info");
    setActiveTab("Model");
    await sleep(800);

    // Filter layout list to emulate deletion
    const legacyToClean = layouts.filter((l) => l.name !== "Model");
    
    for (const l of legacyToClean) {
      addLog(`Deleting layout: ${l.name}...`, "info");
      setLayouts((prev) => prev.filter((item) => item.name !== l.name));
      await sleep(500);
    }

    addLog("Cleanup complete. All existing Paper Space layouts removed.", "success");
    await sleep(800);

    // Create target layouts in exact order
    const listToCreate = [...targetLayouts];
    
    for (let i = 0; i < listToCreate.length; i++) {
      const name = listToCreate[i];
      addLog(`Creating layout ${name}...`, "info");
      
      setLayouts((prev) => {
        if (prev.some((item) => item.name === name)) {
          return prev;
        }
        return [...prev, { name, isPaperSpace: true, tabOrder: i + 1 }];
      });
      
      await sleep(400);
      addLog(`Layout ${name} created. (TabOrder assigned: ${i + 1})`, "success");
      await sleep(300);
    }

    addLog("==================================================", "info");
    addLog("Automation complete.", "success");
    addLog("==================================================", "info");
    await sleep(600);

    if (simMode === "python") {
      addLog("[INFO] Saving drawing to: C:\\CAD_Projects\\EVCS_Project\\EVCS_Permit_Phase1.dwg", "info");
      await sleep(800);
      addLog("[SUCCESS] Drawing DWG saved successfully.", "success");
      await sleep(600);
      addLog("[INFO] Initiating PDF publication to: C:\\CAD_Projects\\EVCS_Project\\EVCS_Permit_Phase1.pdf", "info");
      addLog("Sending command: -EXPORT -> PDF -> ALL LAYOUTS", "command");
      await sleep(1200);
      addLog("[SUCCESS] EVCS Permit PDF compiled successfully with all layout sheets in exact sequence!", "success");
      await sleep(500);
      addLog("==================================================", "info");
      addLog("PYTHON DESKTOP AUTOMATION CLIENT TERMINATED SUCCESSFULLY", "success");
      addLog("==================================================", "info");
    } else {
      addLog("Type 'LAYOUTSSETUP' or 'MAIN' at any time to rerun.", "info");
    }
    
    setIsRunning(false);
  };

  return (
    <div className="flex flex-col bg-slate-900 border border-slate-800 rounded-lg shadow-xl overflow-hidden h-full">
      {/* Title Bar */}
      <div className="flex items-center justify-between px-4 py-2 bg-slate-950 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <Monitor className="w-4 h-4 text-sky-400" />
          <span className="font-mono text-xs text-slate-300 font-bold">BricsCAD v24 Desktop - [Drawing1.dwg]</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500"></span>
          <span className="w-2.5 h-2.5 rounded-full bg-yellow-500"></span>
          <span className="w-2.5 h-2.5 rounded-full bg-green-500"></span>
        </div>
      </div>

      {/* Simulator Mode Config */}
      <div className="flex flex-col sm:flex-row gap-2 p-3 bg-slate-900/90 border-b border-slate-800 justify-between items-start sm:items-center">
        <div className="flex bg-slate-950 p-1 rounded-md border border-slate-800">
          <button
            onClick={() => setSimMode("python")}
            disabled={isRunning}
            className={`flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded ${
              simMode === "python" ? "bg-sky-500 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Server className="w-3 h-3" />
            Python + COM Controller
          </button>
          <button
            onClick={() => setSimMode("lisp")}
            disabled={isRunning}
            className={`flex items-center gap-1 px-2 py-1 text-[10px] font-mono rounded ${
              simMode === "lisp" ? "bg-sky-500 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <FileCode2 className="w-3 h-3" />
            LISP Only Script
          </button>
        </div>

        <div className="flex gap-2 w-full sm:w-auto justify-end">
          <button
            onClick={runSimulation}
            disabled={isRunning}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-all ${
              isRunning
                ? "bg-slate-800 text-slate-500 cursor-not-allowed"
                : "bg-sky-500 hover:bg-sky-400 text-white shadow-lg shadow-sky-500/10"
            }`}
          >
            <Play className={`w-3.5 h-3.5 ${isRunning ? "animate-pulse" : ""}`} />
            {simMode === "python" ? "Run Python Pipeline" : "Run LISP Only"}
          </button>
          <button
            onClick={() => resetDrawing(false)}
            disabled={isRunning}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 rounded transition-all disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset State
          </button>
        </div>
      </div>

      {/* Viewport Canvas Area */}
      <div className="relative flex-1 bg-slate-950 p-6 flex items-center justify-center min-h-[220px]">
        {/* Grid Background */}
        <div 
          className="absolute inset-0 opacity-15"
          style={{
            backgroundImage: "radial-gradient(circle, #38bdf8 1px, transparent 1px)",
            backgroundSize: "24px 24px"
          }}
        />

        {/* CAD Coordinate Icon */}
        <div className="absolute bottom-4 left-4 flex flex-col items-start text-[10px] font-mono text-slate-500 select-none">
          <div className="flex items-center">
            <span className="text-red-500 mr-1">Y ──</span>
            <span className="text-green-500 mr-1">X ──</span>
            <span>WCS</span>
          </div>
        </div>

        {/* Viewport content */}
        <div className="z-10 text-center max-w-md p-4 rounded-lg bg-slate-900/60 backdrop-blur-sm border border-slate-800">
          {activeTab === "Model" ? (
            <div>
              <div className="inline-block px-2.5 py-1 rounded bg-slate-800 text-slate-300 font-mono text-[10px] mb-2 uppercase">
                Space Context: MODEL (Active)
              </div>
              <h4 className="text-sm font-semibold text-slate-200 mb-1">Desktop Model Geometry</h4>
              <p className="text-xs text-slate-400">
                Model space is untouched. Real desktop drawing entities are fully preserved.
              </p>
            </div>
          ) : (
            <div className="border border-dashed border-slate-700 p-4 rounded bg-white/5">
              <div className="inline-block px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-400 font-mono text-[10px] mb-2 uppercase">
                Paper Space: {activeTab} (Generated)
              </div>
              <h4 className="text-sm font-semibold text-slate-200 mb-1">Layout Clean Structure</h4>
              <p className="text-xs text-slate-400 mb-3">
                Created and ordered in drawing sheet tab.
              </p>
              <div className="text-[10px] text-left font-mono text-slate-500 bg-black/40 p-2 rounded border border-slate-800 space-y-1">
                <div>• PLOTTER: Default system PDF driver</div>
                <div>• SHEETS SEQUENCE: Verified by TabOrder index</div>
                <div>• VIEWPORTS / BORDERS: None (Pure, empty layout)</div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Tabs bar */}
      <div className="flex bg-slate-900 border-t border-slate-800 overflow-x-auto scrollbar-thin scrollbar-thumb-slate-800 select-none">
        {layouts.map((l) => (
          <button
            key={l.name}
            disabled={isRunning}
            onClick={() => setActiveTab(l.name)}
            className={`flex-none px-4 py-2 font-mono text-xs border-r border-slate-800 transition-all ${
              activeTab === l.name
                ? "bg-slate-950 text-sky-400 border-t-2 border-t-sky-400"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/50"
            }`}
          >
            {l.name}
          </button>
        ))}
      </div>

      {/* BricsCAD Command Window (Terminal) */}
      <div className="h-44 bg-black border-t border-slate-800 p-3 font-mono text-xs overflow-y-auto flex flex-col gap-1.5 select-text">
        <div className="flex items-center gap-1.5 text-slate-500 border-b border-slate-900 pb-1 mb-1">
          <Terminal className="w-3.5 h-3.5" />
          <span>Automation Console & Process History</span>
        </div>
        {logs.map((log) => (
          <div key={log.id} className="flex items-start gap-1">
            <span className="text-slate-600 shrink-0">[{log.timestamp}]</span>
            {log.type === "command" && <span className="text-sky-400 shrink-0">: </span>}
            <span
              className={
                log.type === "command"
                  ? "text-sky-300 font-bold font-mono"
                  : log.type === "success"
                  ? "text-emerald-400"
                  : log.type === "warning"
                  ? "text-amber-400"
                  : log.type === "error"
                  ? "text-rose-400 font-bold"
                  : "text-slate-300"
              }
            >
              {log.text}
            </span>
          </div>
        ))}
        {isRunning && (
          <div className="flex items-center gap-1.5 text-slate-400 animate-pulse">
            <span className="inline-block w-1.5 h-3.5 bg-slate-400"></span>
            <span>Executing python COM automation...</span>
          </div>
        )}
        <div ref={consoleEndRef} />
      </div>
    </div>
  );
}

