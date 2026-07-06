import React, { useState } from "react";
import { Check, X, MapPin, ChevronRight, RotateCcw } from "lucide-react";

const BLOCK_NAMES = [
  "TITLE BLOCK",
  "SHEET CATALOG",
  "LOCATION MAP",
  "GENERAL NOTES",
  "ENGINEERING SCOPE OF WORK",
  "LOCATION INFORMATION",
  "APPLICABLE CODES AND COMPLIANCE",
  "PROJECT SCOPE OF WORK",
  "VICINITY MAP",
];

// Visually representative zones of the G-01 sheet (left, top, width, height as %)
// Positions approximate the real sheet layout — no actual drawing data is stored here
const ZONES: { id: string; style: React.CSSProperties }[] = [
  { id: "z1", style: { left: "0%",  top: "0%",  width: "80%", height: "10%" } },
  { id: "z2", style: { left: "0%",  top: "10%", width: "17%", height: "30%" } },
  { id: "z3", style: { left: "17%", top: "10%", width: "33%", height: "30%" } },
  { id: "z4", style: { left: "50%", top: "10%", width: "25%", height: "30%" } },
  { id: "z5", style: { left: "75%", top: "10%", width: "25%", height: "20%" } },
  { id: "z6", style: { left: "0%",  top: "40%", width: "40%", height: "33%" } },
  { id: "z7", style: { left: "40%", top: "40%", width: "35%", height: "33%" } },
  { id: "z8", style: { left: "75%", top: "30%", width: "25%", height: "27%" } },
  { id: "z9", style: { left: "75%", top: "57%", width: "25%", height: "16%" } },
];

const ZONE_COLORS = [
  "#3b82f6", "#10b981", "#f59e0b", "#ef4444",
  "#8b5cf6", "#06b6d4", "#ec4899", "#84cc16", "#f97316",
];

interface Props {
  onComplete: (mapping: Record<string, string>) => void;
  onClose: () => void;
}

export default function SheetLayoutMapper({ onComplete, onClose }: Props) {
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [activeZone, setActiveZone] = useState<string | null>(null);
  const [hoveredZone, setHoveredZone] = useState<string | null>(null);
  const [autoAdvance, setAutoAdvance] = useState(true);

  const assignedCount = Object.keys(assignments).length;
  const allAssigned = assignedCount === ZONES.length;
  const usedNames = new Set(Object.values(assignments));
  const nextUnassignedZone = ZONES.find((z) => !assignments[z.id])?.id ?? null;
  const activeZoneIndex = ZONES.findIndex((z) => z.id === activeZone);

  const handleZoneClick = (zoneId: string) => {
    setActiveZone(zoneId === activeZone ? null : zoneId);
  };

  const assignBlock = (zoneId: string, name: string) => {
    const updated = { ...assignments };
    // Un-assign if this name was already on another zone
    const prev = Object.entries(updated).find(([, n]) => n === name);
    if (prev) delete updated[prev[0]];
    updated[zoneId] = name;
    setAssignments(updated);

    if (autoAdvance) {
      const next = ZONES.find((z) => !updated[z.id] && z.id !== zoneId)?.id ?? null;
      setActiveZone(next);
    } else {
      setActiveZone(null);
    }
  };

  const unassignZone = (zoneId: string) => {
    const updated = { ...assignments };
    delete updated[zoneId];
    setAssignments(updated);
  };

  const resetAll = () => {
    setAssignments({});
    setActiveZone(ZONES[0].id);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-7xl h-[92vh] bg-[#0d0d10] border border-slate-800 rounded-2xl flex flex-col overflow-hidden shadow-2xl shadow-black/60">

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-slate-950/80 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
              <MapPin className="w-4 h-4 text-sky-400" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white font-mono tracking-tight">G-01 Block Layout Mapper</h2>
              <p className="text-[10px] text-slate-500 font-sans">Click a numbered zone → select its block name</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {/* Auto-advance toggle */}
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <div
                onClick={() => setAutoAdvance(!autoAdvance)}
                className={`w-8 h-4 rounded-full relative transition-colors cursor-pointer ${
                  autoAdvance ? "bg-sky-500" : "bg-slate-700"
                }`}
              >
                <div className={`absolute top-0.5 w-3 h-3 rounded-full bg-white shadow transition-all ${
                  autoAdvance ? "left-[18px]" : "left-0.5"
                }`} />
              </div>
              <span className="text-[10px] font-mono text-slate-400">Auto-advance</span>
            </label>

            {/* Progress dots */}
            <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-lg">
              <div className="flex gap-0.5">
                {ZONES.map((z) => (
                  <div
                    key={z.id}
                    className={`w-2 h-2 rounded-full transition-all ${
                      assignments[z.id] ? "bg-emerald-400" : "bg-slate-700"
                    }`}
                  />
                ))}
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                {assignedCount} / {ZONES.length}
              </span>
            </div>

            <button onClick={resetAll} className="p-1.5 text-slate-500 hover:text-amber-400 transition-all" title="Reset all">
              <RotateCcw className="w-4 h-4" />
            </button>
            <button onClick={onClose} className="p-1.5 text-slate-500 hover:text-red-400 transition-all">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main content */}
        <div className="flex flex-1 min-h-0">

          {/* Sheet Visual */}
          <div className="flex-1 p-5 flex flex-col min-h-0">
            <div
              className="relative w-full flex-1 rounded-lg overflow-hidden border border-slate-700/60"
              style={{ background: "#e8e8e0" }}
            >
              {/* Corner area — not a managed block */}
              <div
                className="absolute bg-[#c8c8be] border border-[#aaa]/40 flex items-center justify-center"
                style={{ left: "80%", top: "0%", width: "20%", height: "10%" }}
              >
                <span className="text-[8px] font-mono text-[#888] uppercase tracking-widest">Corner</span>
              </div>

              {/* Zones */}
              {ZONES.map((zone, idx) => {
                const isActive = activeZone === zone.id;
                const isHovered = hoveredZone === zone.id;
                const isAssigned = !!assignments[zone.id];
                const color = ZONE_COLORS[idx];
                const name = assignments[zone.id];

                return (
                  <div
                    key={zone.id}
                    className="absolute cursor-pointer select-none transition-all duration-150"
                    style={{
                      ...zone.style,
                      border: isActive
                        ? `2.5px solid ${color}`
                        : isHovered
                        ? `2px solid ${color}aa`
                        : isAssigned
                        ? `1.5px solid ${color}66`
                        : "1px solid #aaa8",
                      background: isActive
                        ? `${color}22`
                        : isHovered
                        ? `${color}15`
                        : isAssigned
                        ? `${color}0e`
                        : "transparent",
                      zIndex: isActive ? 10 : isHovered ? 5 : 1,
                    }}
                    onClick={() => handleZoneClick(zone.id)}
                    onMouseEnter={() => setHoveredZone(zone.id)}
                    onMouseLeave={() => setHoveredZone(null)}
                  >
                    {/* Zone number badge */}
                    <div
                      className="absolute top-1 left-1 w-5 h-5 rounded flex items-center justify-center text-[9px] font-bold font-mono shadow-sm"
                      style={{ background: isAssigned || isActive ? color : "#888", color: "white" }}
                    >
                      {idx + 1}
                    </div>

                    {/* Assigned name */}
                    {isAssigned && (
                      <div className="absolute inset-0 flex items-center justify-center px-2 text-center">
                        <span
                          className="text-[7px] font-bold font-mono leading-tight uppercase tracking-wide px-1 py-0.5 rounded text-center"
                          style={{ color, background: `${color}18` }}
                        >
                          {name}
                        </span>
                      </div>
                    )}

                    {/* Hover hint */}
                    {!isAssigned && (isActive || isHovered) && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span className="text-[9px] font-mono text-[#555] italic">click to name</span>
                      </div>
                    )}

                    {/* Active glow */}
                    {isActive && (
                      <div
                        className="absolute inset-0 animate-pulse rounded-sm"
                        style={{ boxShadow: `inset 0 0 12px ${color}33` }}
                      />
                    )}

                    {/* Check badge */}
                    {isAssigned && (
                      <div
                        className="absolute bottom-1 right-1 w-4 h-4 rounded-full flex items-center justify-center"
                        style={{ background: color }}
                      >
                        <Check className="w-2.5 h-2.5 text-white" />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Sheet border */}
              <div className="absolute inset-0 border-2 border-[#888] pointer-events-none rounded-lg" />

              {/* Idle hint */}
              {!activeZone && (
                <div className="absolute bottom-2 left-1/2 -translate-x-1/2 px-3 py-1.5 bg-black/60 backdrop-blur-sm rounded-full pointer-events-none">
                  <p className="text-[10px] text-white/60 font-mono whitespace-nowrap">
                    ← Click a numbered zone to assign its block name
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Right Panel */}
          <div className="w-72 border-l border-slate-800 flex flex-col shrink-0">

            {activeZone ? (
              <>
                {/* Active zone header */}
                <div className="p-4 border-b border-slate-800 shrink-0">
                  <div className="flex items-center gap-2 mb-1.5">
                    <div
                      className="w-6 h-6 rounded text-white text-[10px] font-bold font-mono flex items-center justify-center"
                      style={{ background: ZONE_COLORS[activeZoneIndex] }}
                    >
                      {activeZoneIndex + 1}
                    </div>
                    <p className="text-xs font-bold text-white font-mono">Zone {activeZoneIndex + 1}</p>
                    {assignments[activeZone] && (
                      <button
                        onClick={() => unassignZone(activeZone)}
                        className="ml-auto text-[9px] text-red-400 hover:text-red-300 font-mono flex items-center gap-0.5"
                      >
                        <X className="w-3 h-3" /> clear
                      </button>
                    )}
                  </div>
                  {assignments[activeZone] && (
                    <div
                      className="px-2 py-1 rounded text-[10px] font-mono font-bold mt-1"
                      style={{
                        background: `${ZONE_COLORS[activeZoneIndex]}18`,
                        color: ZONE_COLORS[activeZoneIndex],
                        border: `1px solid ${ZONE_COLORS[activeZoneIndex]}40`,
                      }}
                    >
                      ✓ {assignments[activeZone]}
                    </div>
                  )}
                </div>

                {/* Block name selector */}
                <div className="p-3 border-b border-slate-800 flex-1 overflow-y-auto">
                  <p className="text-[9px] uppercase font-mono font-semibold text-slate-500 tracking-wider mb-2">
                    Which block is this zone?
                  </p>
                  <div className="flex flex-col gap-1">
                    {BLOCK_NAMES.map((name) => {
                      const isSelected = assignments[activeZone] === name;
                      const isTaken = usedNames.has(name) && !isSelected;
                      return (
                        <button
                          key={name}
                          onClick={() => !isTaken && assignBlock(activeZone, name)}
                          disabled={isTaken}
                          className={`w-full text-left px-3 py-2 rounded-lg text-[11px] font-mono transition-all flex items-center justify-between gap-2 ${
                            isSelected
                              ? "font-bold"
                              : isTaken
                              ? "opacity-25 cursor-not-allowed text-slate-500"
                              : "text-slate-400 hover:text-white hover:bg-slate-900"
                          }`}
                          style={isSelected ? {
                            background: `${ZONE_COLORS[activeZoneIndex]}20`,
                            color: ZONE_COLORS[activeZoneIndex],
                            border: `1px solid ${ZONE_COLORS[activeZoneIndex]}50`,
                          } : {
                            border: "1px solid transparent",
                          }}
                        >
                          <span className="truncate leading-tight">{name}</span>
                          {isSelected && <Check className="w-3 h-3 shrink-0" />}
                          {isTaken && <span className="text-[8px] text-slate-700 shrink-0">taken</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Zone navigation */}
                <div className="p-3 flex gap-2 border-b border-slate-800 shrink-0">
                  <button
                    onClick={() => { if (activeZoneIndex > 0) setActiveZone(ZONES[activeZoneIndex - 1].id); }}
                    disabled={activeZoneIndex === 0}
                    className="flex-1 py-1.5 text-[10px] font-mono border border-slate-800 rounded text-slate-400 hover:text-slate-200 hover:border-slate-700 disabled:opacity-30 transition-all"
                  >
                    ← Prev
                  </button>
                  <button
                    onClick={() => { if (activeZoneIndex < ZONES.length - 1) setActiveZone(ZONES[activeZoneIndex + 1].id); }}
                    disabled={activeZoneIndex === ZONES.length - 1}
                    className="flex-1 py-1.5 text-[10px] font-mono border border-slate-800 rounded text-slate-400 hover:text-slate-200 hover:border-slate-700 disabled:opacity-30 transition-all"
                  >
                    Next →
                  </button>
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
                <div className="w-12 h-12 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center">
                  <MapPin className="w-5 h-5 text-slate-600" />
                </div>
                <p className="text-[11px] text-slate-500 font-sans leading-relaxed">
                  Click any numbered zone on the sheet to assign its block name
                </p>
                {nextUnassignedZone && (
                  <button
                    onClick={() => setActiveZone(nextUnassignedZone)}
                    className="mt-2 px-3 py-1.5 text-[10px] font-mono bg-sky-500/10 text-sky-400 border border-sky-500/25 rounded-lg flex items-center gap-1.5 hover:bg-sky-500/20 transition-all"
                  >
                    Next unassigned <ChevronRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            {/* Summary + Save */}
            <div className="border-t border-slate-800 p-4 shrink-0">
              <p className="text-[9px] uppercase font-mono text-slate-600 tracking-wider mb-2">Assignment Summary</p>
              <div className="flex flex-col gap-1 mb-4 max-h-36 overflow-y-auto">
                {ZONES.map((z, i) => (
                  <div
                    key={z.id}
                    className="flex items-center gap-2 text-[10px] font-mono cursor-pointer hover:opacity-100 transition-all"
                    style={{ opacity: activeZone === z.id ? 1 : 0.65 }}
                    onClick={() => setActiveZone(z.id)}
                  >
                    <div
                      className="w-4 h-4 rounded text-white text-[8px] font-bold flex items-center justify-center shrink-0"
                      style={{ background: ZONE_COLORS[i] }}
                    >
                      {i + 1}
                    </div>
                    <span className={assignments[z.id] ? "text-slate-300" : "text-slate-600 italic"}>
                      {assignments[z.id] || "unassigned"}
                    </span>
                  </div>
                ))}
              </div>
              <button
                onClick={() => allAssigned && onComplete(assignments)}
                disabled={!allAssigned}
                className={`w-full py-2.5 rounded-lg text-xs font-bold font-mono transition-all flex items-center justify-center gap-2 ${
                  allAssigned
                    ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-500/20"
                    : "bg-slate-900 text-slate-600 border border-slate-800 cursor-not-allowed"
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                {allAssigned ? "Save Layout Mapping" : `${ZONES.length - assignedCount} zones remaining`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
