import React, { useState, useEffect, useRef } from "react";
import { Play, RotateCcw, AlertCircle, CheckCircle, Terminal, Monitor, Server, FileCode2 } from "lucide-react";
import { SimulationLog } from "../types";

import { LayoutConfig, BLOCK_COORDINATE_MAPS, ProjectInfo } from "../utils/lispGenerator";

interface CADSimulatorProps {
  targetLayouts: LayoutConfig[];
  projectInfo: ProjectInfo;
  onUpdateProjectInfo: (info: ProjectInfo) => void;
  activeDwgName?: string;
  activeTab: string;
  setActiveTab: (tab: string) => void;
}

interface MockLayout {
  name: string;
  isPaperSpace: boolean;
  tabOrder: number;
}

export default function CADSimulator({ targetLayouts, projectInfo, onUpdateProjectInfo, activeDwgName = "Drawing1.dwg", activeTab, setActiveTab }: CADSimulatorProps) {
  const [layouts, setLayouts] = useState<MockLayout[]>([
    { name: "Model", isPaperSpace: false, tabOrder: 0 },
    { name: "Layout1", isPaperSpace: true, tabOrder: 1 },
    { name: "Layout2", isPaperSpace: true, tabOrder: 2 },
    { name: "Setup_Archived", isPaperSpace: true, tabOrder: 3 },
    { name: "Details_Old", isPaperSpace: true, tabOrder: 4 },
  ]);

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [simMode, setSimMode] = useState<"lisp">("lisp");
  const [logs, setLogs] = useState<SimulationLog[]>([]);
  const consoleEndRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 390, height: 260 });

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0) return;
      const { width, height } = entries[0].contentRect;
      
      const padding = 20; // 10px padding on each side
      const maxW = Math.max(width - padding, 100);
      const maxH = Math.max(height - padding, 100);
      
      let w = maxW;
      let h = maxW / 1.5; // 36:24 ratio is 1.5
      
      if (h > maxH) {
        h = maxH;
        w = maxH * 1.5;
      }
      
      setDimensions({ width: w, height: h });
    });
    
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  // Sync simulator layout stack when configuration updates (does not change activeTab or reset logs)
  useEffect(() => {
    setLayouts([
      { name: "Model", isPaperSpace: false, tabOrder: 0 },
      ...targetLayouts.map((l, idx) => ({ name: l.name, isPaperSpace: true, tabOrder: idx + 1 }))
    ]);
  }, [targetLayouts]);

  // Initialize console logs once on mount
  useEffect(() => {
    setLogs([
      { id: "init", text: "BricsCAD controller environment initialized.", type: "info", timestamp: new Date().toLocaleTimeString() },
      { id: "warn", text: "Drawing state contains 4 legacy/messy layouts to be purged.", type: "warning", timestamp: new Date().toLocaleTimeString() }
    ]);
  }, []);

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
      ...targetLayouts.map((l, idx) => ({ name: l.name, isPaperSpace: true, tabOrder: idx + 1 }))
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
    
    setLogs([]);
    
    addLog("Command: (load \"layout-manager.lsp\")", "command");
    await sleep(600);
    
    addLog("[SUCCESS] layout-manager.lsp loaded into the current BricsCAD document context.", "success");
    await sleep(600);
    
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
    const listToCreate = targetLayouts.map(l => l.name);
    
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

    addLog("Type 'LAYOUTSSETUP' or 'MAIN' at any time to rerun.", "info");
    
    setIsRunning(false);
  };

  return (
    <div className="flex flex-col bg-slate-900 border border-slate-800 rounded-lg shadow-xl overflow-hidden h-full">
      {/* Title Bar */}
      <div className="flex items-center justify-between px-4 py-2 bg-slate-950 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <Monitor className="w-4 h-4 text-sky-400" />
          <span className="font-mono text-xs text-slate-300 font-bold">BricsCAD v24 Desktop - [{activeDwgName.endsWith(".dwg") ? activeDwgName : `${activeDwgName}.dwg`}]</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500"></span>
          <span className="w-2.5 h-2.5 rounded-full bg-yellow-500"></span>
          <span className="w-2.5 h-2.5 rounded-full bg-green-500"></span>
        </div>
      </div>

      {/* Simulator Mode Config & Execution Buttons */}
      <div className="flex flex-col sm:flex-row gap-2 p-3 bg-slate-900/90 border-b border-slate-800 justify-between items-start sm:items-center">
        <div className="flex items-center gap-1.5 px-2 py-1 text-[10px] font-mono text-indigo-400 bg-indigo-500/10 border border-indigo-500/20 rounded">
          <FileCode2 className="w-3.5 h-3.5" />
          <span>LISP Engine Mode</span>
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
            Run LISP Simulation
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
      <div 
        ref={containerRef}
        className="relative flex-1 bg-slate-950 flex items-center justify-center min-h-[280px] overflow-hidden group/canvas select-none"
        onMouseMove={(e) => {
          if (activeTab === "Model") {
            const rect = e.currentTarget.getBoundingClientRect();
            const rawX = e.clientX - rect.left;
            const rawY = e.clientY - rect.top;
            
            // Map pixels to realistic CAD model coordinates
            // e.g. center of viewport is (20.0, 10.0)
            const mapX = ((rawX / rect.width) * 60 - 30).toFixed(2);
            const mapY = (((rect.height - rawY) / rect.height) * 40 - 20).toFixed(2);
            
            const xEl = document.getElementById("cad-coord-x");
            const yEl = document.getElementById("cad-coord-y");
            const cursorCross = document.getElementById("cad-crosshair");
            
            if (xEl && yEl) {
              xEl.textContent = mapX;
              yEl.textContent = mapY;
            }
            if (cursorCross) {
              cursorCross.style.left = `${rawX}px`;
              cursorCross.style.top = `${rawY}px`;
            }
          }
        }}
      >
        {/* Grid Background */}
        <div 
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage: "radial-gradient(circle, #38bdf8 1px, transparent 1px)",
            backgroundSize: "20px 20px"
          }}
        />

        {/* CAD Coordinate UCS Icon */}
        <div className="absolute bottom-4 left-4 flex flex-col items-start text-[10px] font-mono text-slate-500 select-none pointer-events-none z-20 bg-slate-950/70 p-1.5 rounded border border-slate-800">
          <div className="flex items-center gap-1.5">
            <span className="text-red-500 font-bold">Y:</span>
            <span id="cad-coord-y" className="text-slate-300">0.00</span>
            <span className="text-green-500 font-bold ml-1.5">X:</span>
            <span id="cad-coord-x" className="text-slate-300">0.00</span>
            <span className="text-slate-600 font-semibold ml-2">WCS</span>
          </div>
        </div>

        {/* CAD Crosshair element (only visible on hover in Model mode) */}
        {activeTab === "Model" && (
          <div 
            id="cad-crosshair" 
            className="absolute pointer-events-none w-full h-full left-0 top-0 opacity-0 group-hover/canvas:opacity-100 transition-opacity duration-150 z-20"
            style={{ transform: "translate(-50%, -50%)" }}
          >
            <div className="absolute top-1/2 left-0 w-[200vw] h-[0.5px] bg-slate-700/60" />
            <div className="absolute left-1/2 top-0 h-[200vh] w-[0.5px] bg-slate-700/60" />
            <div className="absolute top-1/2 left-1/2 w-3.5 h-3.5 border border-sky-400 -translate-x-1/2 -translate-y-1/2 rounded-sm" />
          </div>
        )}

        {/* Viewport content */}
        <div className="w-full h-full flex items-center justify-center p-2.5 z-10 pointer-events-none">
          {activeTab === "Model" ? (
            <div className="w-full h-full max-w-[420px] max-h-[220px] flex flex-col justify-between border border-sky-500/20 bg-[#0d1527]/45 rounded-lg p-3 backdrop-blur-sm relative">
              <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-400 font-mono text-[9px] uppercase font-bold tracking-wide">
                MODEL SPACE ACTIVE
              </div>
              
              <div className="flex-1 flex items-center justify-center relative">
                {/* Mock CAD Site Layout Geometry Drawing */}
                <svg className="w-full h-full max-h-[140px] opacity-75" viewBox="0 0 200 100">
                  {/* Parking Spaces lines */}
                  <line x1="20" y1="20" x2="180" y2="20" stroke="#475569" strokeWidth="1" strokeDasharray="2,2" />
                  <line x1="20" y1="80" x2="180" y2="80" stroke="#475569" strokeWidth="1" />
                  
                  {/* Stall Dividers */}
                  <line x1="40" y1="20" x2="40" y2="80" stroke="#0ea5e9" strokeWidth="0.8" />
                  <line x1="70" y1="20" x2="70" y2="80" stroke="#0ea5e9" strokeWidth="0.8" />
                  <line x1="100" y1="20" x2="100" y2="80" stroke="#0ea5e9" strokeWidth="0.8" />
                  <line x1="130" y1="20" x2="130" y2="80" stroke="#0ea5e9" strokeWidth="0.8" />
                  <line x1="160" y1="20" x2="160" y2="80" stroke="#0ea5e9" strokeWidth="0.8" />
                  
                  {/* EV Chargers (Green Circles & Outlines) */}
                  <circle cx="55" cy="50" r="5" fill="#10b981" fillOpacity="0.2" stroke="#10b981" strokeWidth="1" />
                  <circle cx="115" cy="50" r="5" fill="#10b981" fillOpacity="0.2" stroke="#10b981" strokeWidth="1" />
                  
                  {/* Text Annotations */}
                  <text x="55" y="62" fill="#10b981" fontSize="5" fontFamily="monospace" textAnchor="middle">EV-01</text>
                  <text x="115" y="62" fill="#10b981" fontSize="5" fontFamily="monospace" textAnchor="middle">EV-02</text>
                  <text x="15" y="15" fill="#94a3b8" fontSize="5" fontFamily="sans-serif">EXISTING ROADWAY</text>
                </svg>
              </div>

              <div className="text-[10px] text-slate-400 font-sans mt-auto border-t border-slate-800/60 pt-2 flex justify-between">
                <span>Drawing Entities: <strong>142 lines, 6 blocks</strong></span>
                <span className="text-sky-400 font-semibold font-mono">Zoom Extents Enabled</span>
              </div>
            </div>
          ) : (
            /* Mock ARCH D 36" x 24" Paper Layout Sheet Template */
            <div 
              className="bg-slate-900 border border-slate-750 shadow-2xl rounded p-2.5 flex flex-col justify-between relative select-none pointer-events-auto"
              style={{ width: `${dimensions.width}px`, height: `${dimensions.height}px` }}
            >
              
              {/* Plot Boundary Double-Line border */}
              <div className="absolute inset-1.5 border border-slate-800 rounded-sm pointer-events-none" />
              <div className="absolute inset-2 border border-slate-700 rounded-sm pointer-events-none flex flex-col justify-between p-2 overflow-hidden">
                {activeTab === "G-01" ? (
                  /* G-01 Color-Coded Sheet Preview Overlay */
                  <div className="absolute inset-0 bg-[#0d0d10] pointer-events-none overflow-hidden">
                    {/* TEMPLATE BLOCK (starts at 32.0625") */}
                    <div
                      className="absolute flex flex-col items-center justify-center gap-0.5"
                      style={{
                        left: `${(32.0625 / 36.0) * 100}%`,
                        top: "0%",
                        width: `${((36.0 - 32.0625) / 36.0) * 100}%`,
                        height: "100%",
                        background: "#1a1a22",
                        borderLeft: "1px dashed #444",
                      }}
                    >
                      <span className="text-[5px] font-mono text-slate-500 uppercase tracking-widest text-center px-0.5 scale-90">TEMPLATE BLOCK</span>
                      <span className="text-[4px] font-mono text-slate-600 italic">pending</span>
                    </div>

                    {/* Blank viewport area (bottom left viewport) */}
                    <div
                      className="absolute"
                      style={{
                        left: "0%",
                        bottom: "0%",
                        width: `${(5.875 / 36.0) * 100}%`,
                        height: `${(10.125 / 24.0) * 100}%`,
                        background: "#0a0a0e",
                        border: "1px solid #1e1e28",
                      }}
                    >
                      <span className="absolute inset-0 flex items-center justify-center text-[4px] font-mono text-slate-700 uppercase tracking-wide">viewport</span>
                    </div>

                    {/* Location Map viewport (center viewport) */}
                    <div
                      className="absolute"
                      style={{
                        left: `${(5.90625 / 36.0) * 100}%`,
                        bottom: `${(10.125 / 24.0) * 100}%`,
                        width: `${(19.1875 / 36.0) * 100}%`,
                        height: `${(10.625 / 24.0) * 100}%`,
                        background: "#0a0a0e",
                        border: "1px solid #1e1e28",
                      }}
                    >
                      <span className="absolute inset-0 flex items-center justify-center text-[4px] font-mono text-slate-700 uppercase tracking-wide">location viewport</span>
                    </div>

                    {/* Vicinity Map viewport (bottom-right viewport) */}
                    <div
                      className="absolute"
                      style={{
                        left: `${(25.0625 / 36.0) * 100}%`,
                        bottom: `${(0.3125 / 24.0) * 100}%`,
                        width: `${(7.0 / 36.0) * 100}%`,
                        height: `${(6.0 / 24.0) * 100}%`,
                        background: "#0a0a0e",
                        border: "1px solid #1e1e28",
                      }}
                    >
                      <span className="absolute inset-0 flex items-center justify-center text-[4px] font-mono text-slate-700 uppercase tracking-wide">vicinity viewport</span>
                    </div>

                    {/* Block zones mapped from coordinate data */}
                    {(() => {
                      const g01Layout = targetLayouts.find(l => l.name === "G-01");
                      const g01Blocks = g01Layout?.blocks || [];
                      const mappedG01Blocks = BLOCK_COORDINATE_MAPS["G-01"] || [];
                      const ZONE_COLORS = ["#3b82f6","#10b981","#f59e0b","#ef4444","#8b5cf6","#06b6d4","#ec4899","#84cc16","#f97316"];

                      return g01Blocks.map((block, idx) => {
                        const match = mappedG01Blocks.find(m => m.name.toLowerCase() === block.name.toLowerCase());
                        if (!match) return null;

                        const color = ZONE_COLORS[idx % ZONE_COLORS.length];
                        const w = match.w || 5.0;
                        const h = match.h || 3.0;

                        return (
                          <div
                            key={idx}
                            className="absolute transition-all pointer-events-auto"
                            style={{
                              left: `${(match.x / 36.0) * 100}%`,
                              top: `${((24.0 - match.y) / 24.0) * 100}%`,
                              width: `${(w / 36.0) * 100}%`,
                              height: `${(h / 24.0) * 100}%`,
                              border: `1px solid ${color}55`,
                              background: `${color}14`,
                            }}
                          >
                            <div
                              className="absolute top-0.5 left-0.5 w-2.5 h-2.5 rounded-sm flex items-center justify-center text-[5px] font-bold font-mono text-white select-none"
                              style={{ background: color }}
                            >
                              {idx + 1}
                            </div>
                            {block.name.toUpperCase() === "SHEET CATALOG" ? (
                              (() => {
                                const rowCount = targetLayouts.length;
                                const rowFontSize = Math.max(3.5 - (rowCount * 0.12), 1.8);
                                const headerFontSize = Math.max(3.0 - (rowCount * 0.08), 2.2);

                                return (
                                  <div className="absolute inset-0 flex flex-col p-1.5 text-[3.5px] leading-none text-slate-350 justify-between select-none" style={{ fontFamily: "Verdana, sans-serif" }}>
                                    {/* Table Title */}
                                    <div className="text-center font-extrabold border-b border-slate-700/60 pb-0.5 tracking-wider uppercase" style={{ color, fontSize: `${rowFontSize + 0.6}px` }}>
                                      SHEET CATALOG
                                    </div>
                                    {/* Columns header */}
                                    <div 
                                      className="flex justify-between font-bold border-b border-slate-750/70 py-0.5 text-slate-450 uppercase"
                                      style={{ fontSize: `${headerFontSize}px` }}
                                    >
                                      <span>SHEET#</span>
                                      <span>DESCRIPTION</span>
                                    </div>
                                    {/* Data Rows preview */}
                                    <div className="flex-1 flex flex-col justify-evenly py-0.5 overflow-hidden">
                                      {targetLayouts.map((l, lIdx) => (
                                        <div 
                                          key={lIdx} 
                                          className="flex justify-between select-none"
                                          style={{ fontSize: `${rowFontSize}px` }}
                                        >
                                          <span className="font-bold text-slate-200">{l.name}</span>
                                          <span className="truncate max-w-[70px] text-right uppercase text-slate-400">{l.title}</span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                );
                              })()
                            ) : block.name.toUpperCase() === "TITLE BLOCK" ? (
                              <div className="absolute inset-0 flex flex-col p-1.5 justify-center text-slate-300 pointer-events-auto overflow-hidden leading-normal text-left" style={{ fontFamily: "Verdana, sans-serif" }}>
                                {/* Project Name Input */}
                                <input
                                  type="text"
                                  value={projectInfo?.projectName || ""}
                                  placeholder="PROJECT NAME"
                                  onChange={(e) => onUpdateProjectInfo({ ...projectInfo, projectName: e.target.value })}
                                  className="w-full bg-transparent hover:bg-slate-900/35 focus:bg-slate-950/80 focus:outline-none px-1 rounded text-[5px] font-extrabold uppercase text-slate-200 placeholder-slate-750 border border-transparent hover:border-slate-800 focus:border-emerald-500/30 transition-all font-sans"
                                  style={{ fontFamily: "Verdana, sans-serif" }}
                                />
                                {/* Static Label */}
                                <div className="text-[3px] text-slate-650 px-1 font-bold uppercase select-none leading-none my-0.5 tracking-wider">
                                  ELECTRIC VEHICLE CHARGING STATION
                                </div>
                                {/* Address Input */}
                                <input
                                  type="text"
                                  value={projectInfo?.address || ""}
                                  placeholder="STREET ADDRESS"
                                  onChange={(e) => onUpdateProjectInfo({ ...projectInfo, address: e.target.value })}
                                  className="w-full bg-transparent hover:bg-slate-900/35 focus:bg-slate-950/80 focus:outline-none px-1 rounded text-[3.8px] text-slate-400 placeholder-slate-750 border border-transparent hover:border-slate-800 focus:border-emerald-500/30 transition-all uppercase font-sans"
                                  style={{ fontFamily: "Verdana, sans-serif" }}
                                />
                                {/* City, State, Zip Row */}
                                <div className="flex gap-1 mt-0.5 w-full">
                                  <input
                                    type="text"
                                    value={projectInfo?.city || ""}
                                    placeholder="CITY"
                                    onChange={(e) => onUpdateProjectInfo({ ...projectInfo, city: e.target.value })}
                                    className="w-[45%] bg-transparent hover:bg-slate-900/35 focus:bg-slate-950/80 focus:outline-none px-1 rounded text-[3.8px] text-slate-400 placeholder-slate-750 border border-transparent hover:border-slate-800 focus:border-emerald-500/30 transition-all uppercase font-sans"
                                    style={{ fontFamily: "Verdana, sans-serif" }}
                                  />
                                  <input
                                    type="text"
                                    value={projectInfo?.state || ""}
                                    placeholder="ST"
                                    maxLength={2}
                                    onChange={(e) => onUpdateProjectInfo({ ...projectInfo, state: e.target.value.toUpperCase() })}
                                    className="w-[15%] bg-transparent hover:bg-slate-900/35 focus:bg-slate-950/80 focus:outline-none px-1 rounded text-[3.8px] text-slate-400 placeholder-slate-750 border border-transparent hover:border-slate-800 focus:border-emerald-500/30 transition-all uppercase text-center font-sans"
                                    style={{ fontFamily: "Verdana, sans-serif" }}
                                  />
                                  <input
                                    type="text"
                                    value={projectInfo?.zip || ""}
                                    placeholder="ZIP"
                                    onChange={(e) => onUpdateProjectInfo({ ...projectInfo, zip: e.target.value })}
                                    className="w-[35%] bg-transparent hover:bg-slate-900/35 focus:bg-slate-950/80 focus:outline-none px-1 rounded text-[3.8px] text-slate-400 placeholder-slate-750 border border-transparent hover:border-slate-800 focus:border-emerald-500/30 transition-all uppercase font-sans"
                                    style={{ fontFamily: "Verdana, sans-serif" }}
                                  />
                                </div>
                              </div>
                            ) : (
                              <div className="absolute inset-0 flex items-center justify-center px-0.5 pt-1.5 overflow-hidden">
                                <span
                                  className="text-[4px] font-mono font-bold uppercase text-center leading-tight truncate"
                                  style={{ color }}
                                  title={block.name}
                                >
                                  {block.name}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      });
                    })()}
                  </div>
                ) : (
                  <>
                    {/* Top Title/Project Header */}
                    <div className="flex justify-between items-start">
                      <div className="flex flex-col">
                        <span className="text-[8px] font-bold text-slate-400 uppercase tracking-widest">EVCS INSTALLATION NETWORK</span>
                        <span className="text-[7px] text-slate-500">CLIENT: [PROJECT OWNER]</span>
                      </div>
                      <span className="text-[8px] font-mono text-emerald-400 font-bold px-1 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20">
                        PAPER SPACE: {activeTab}
                      </span>
                    </div>

                    {/* Simulated Sheet Drawing Contents */}
                    <div className="flex-1 flex flex-col items-center justify-center opacity-65 my-1">
                      <svg className="w-full h-full max-h-[140px]" viewBox="0 0 200 120">
                        {/* Viewport Boundary Box */}
                        <rect x="10" y="10" width="180" height="90" fill="none" stroke="#475569" strokeWidth="0.8" strokeDasharray="2,2" />
                        
                        {/* Dynamic Mock Plot Details based on customized inputs */}
                        {activeTab.startsWith("G-") ? (
                          <>
                            <text x="100" y="45" fill="#f1f5f9" fontSize="10" fontWeight="bold" fontFamily="sans-serif" textAnchor="middle">{targetLayouts.find(l => l.name === activeTab)?.title || "PROJECT SHEET DIRECTORY"}</text>
                            <text x="100" y="60" fill="#94a3b8" fontSize="7" fontFamily="monospace" textAnchor="middle">G-01: COVER & INDEX</text>
                            <text x="100" y="72" fill="#94a3b8" fontSize="7" fontFamily="monospace" textAnchor="middle">G-02: GENERAL NOTES & SCHED</text>
                          </>
                        ) : activeTab.startsWith("A-") ? (
                          <>
                            <text x="100" y="45" fill="#38bdf8" fontSize="10" fontWeight="bold" fontFamily="sans-serif" textAnchor="middle">{targetLayouts.find(l => l.name === activeTab)?.title || "ARCHITECTURAL SITE PLAN"}</text>
                            <rect x="40" y="55" width="120" height="30" fill="none" stroke="#0ea5e9" strokeWidth="0.5" />
                            <line x1="80" y1="55" x2="80" y2="85" stroke="#0ea5e9" strokeWidth="0.5" />
                          </>
                        ) : activeTab.startsWith("E-") ? (
                          <>
                            <text x="100" y="45" fill="#a855f7" fontSize="10" fontWeight="bold" fontFamily="sans-serif" textAnchor="middle">{targetLayouts.find(l => l.name === activeTab)?.title || "ELECTRICAL SERVICE LAYOUT"}</text>
                            <circle cx="60" cy="70" r="10" fill="none" stroke="#c084fc" strokeWidth="0.6" />
                            <line x1="60" y1="60" x2="60" y2="80" stroke="#c084fc" strokeWidth="0.6" />
                            <circle cx="140" cy="70" r="10" fill="none" stroke="#c084fc" strokeWidth="0.6" />
                          </>
                        ) : (
                          <>
                            <text x="100" y="50" fill="#cbd5e1" fontSize="9" fontWeight="bold" fontFamily="sans-serif" textAnchor="middle">{targetLayouts.find(l => l.name === activeTab)?.title || "SHEET VIEWPORT PLAN"}</text>
                            <text x="100" y="65" fill="#64748b" fontSize="6.5" fontFamily="monospace" textAnchor="middle">Active Drawing Model Reference Extents</text>
                          </>
                        )}
                        
                        {/* Zoom coordinates window box indicator */}
                        <text x="100" y="106" fill="#64748b" fontSize="4.5" fontFamily="monospace" textAnchor="middle">
                          ZOOM WINDOW BOUNDS: -1.59, 24.87 TO 37.74, -1.40
                        </text>
                      </svg>
                    </div>

                    {/* BricsCAD Style Title Block Box (Bottom Right Panel) */}
                    <div className="w-full border-t border-slate-700 pt-1.5 mt-auto grid grid-cols-12 gap-1 text-[7px] text-slate-500 uppercase tracking-tight">
                      <div className="col-span-5 border-r border-slate-800 pr-1 flex flex-col justify-center">
                        <span className="font-bold text-slate-400 text-[6.5px] truncate">
                          {projectInfo?.projectName || "EVCS PERMIT PREPARATION"}
                        </span>
                        <span className="truncate text-[6px]">
                          {projectInfo?.address ? `${projectInfo.address}, ${projectInfo.city}` : "AUTOMATED VIA BRICSCAD COM"}
                        </span>
                      </div>
                      <div className="col-span-4 border-r border-slate-800 px-1 flex flex-col justify-center">
                        <span>SCALE: <strong>{targetLayouts.find(l => l.name === activeTab)?.scale || "1:1"}</strong></span>
                        <span>PAPER: <strong>36" x 24" (ARCH D)</strong></span>
                      </div>
                      <div className="col-span-3 pl-1 flex flex-col justify-center items-end">
                        <span className="text-[6px] text-slate-600">SHEET NUMBER</span>
                        <span className="text-[11px] font-mono font-bold text-sky-400 leading-none">{activeTab}</span>
                      </div>
                    </div>
                  </>
                )}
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

