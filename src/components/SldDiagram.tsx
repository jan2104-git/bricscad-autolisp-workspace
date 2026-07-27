import React from 'react';
import { LayoutConfig } from '../utils/lispGenerator';
import { buildSldTree, layoutSldTree, SldNode, SldPositionedNode } from '../utils/sldTopology';
import { GitBranch, AlertTriangle } from 'lucide-react';

interface SldDiagramProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  selectedLayoutIndex: number;
  updateLayouts: (updated: LayoutConfig[], shouldSaveLisp?: boolean) => void;
  saveLispToDisk: (updated: LayoutConfig[]) => void;
  compact?: boolean;
}

const UNIT = 34; // px per layout-inch
const MARGIN = 60;
const NODE_R = 16; // symbol radius/half-height, px

const KIND_COLOR: Record<SldNode['kind'], string> = {
  transformer: '#0ea5e9',
  meter: '#22d3ee',
  panel: '#0ea5e9',
  evseCharger: '#6366f1',
  genericLoad: '#64748b',
  upstreamRef: '#f59e0b'
};

function SldSymbol({ node, cx, cy }: { node: SldPositionedNode; cx: number; cy: number }) {
  const color = KIND_COLOR[node.kind];
  const labelY = cy - NODE_R - 8;
  const sublabelY = cy + NODE_R + 14;

  let shape: React.ReactNode;
  switch (node.kind) {
    case 'transformer':
      shape = (
        <>
          <circle cx={cx - 7} cy={cy} r={NODE_R * 0.7} fill="#020617" stroke={color} strokeWidth={1.5} />
          <circle cx={cx + 7} cy={cy} r={NODE_R * 0.7} fill="none" stroke={color} strokeWidth={1.5} />
        </>
      );
      break;
    case 'meter':
      shape = (
        <>
          <circle cx={cx} cy={cy} r={NODE_R} fill="#0f172a" stroke={color} strokeWidth={1.5} />
          <text x={cx} y={cy + 4} fill="#e2e8f0" fontSize={11} fontWeight="bold" textAnchor="middle">M</text>
        </>
      );
      break;
    case 'evseCharger':
      shape = (
        <>
          <circle cx={cx} cy={cy} r={NODE_R} fill="#1e1b4b" stroke={color} strokeWidth={1.5} />
          <text x={cx} y={cy + 3.5} fill="#a5b4fc" fontSize={9} fontWeight="bold" textAnchor="middle">EV</text>
        </>
      );
      break;
    case 'panel':
      shape = (
        <>
          <rect x={cx - 26} y={cy - NODE_R} width={52} height={NODE_R * 2} fill="#1e293b" stroke={color} strokeWidth={1.5} rx={3} />
          <line x1={cx} y1={cy - NODE_R + 5} x2={cx} y2={cy + NODE_R - 5} stroke="#38bdf8" strokeWidth={1.25} />
        </>
      );
      break;
    case 'upstreamRef':
      shape = (
        <rect x={cx - 34} y={cy - NODE_R * 0.8} width={68} height={NODE_R * 1.6} fill="none" stroke={color} strokeWidth={1.25} strokeDasharray="4 3" rx={3} />
      );
      break;
    default:
      shape = (
        <rect x={cx - 20} y={cy - NODE_R * 0.65} width={40} height={NODE_R * 1.3} fill="#0f172a" stroke={color} strokeWidth={1.25} rx={2} />
      );
  }

  return (
    <g>
      {shape}
      <text x={cx} y={labelY} fill="#7dd3fc" fontSize={8} fontWeight="bold" textAnchor="middle">{node.label}</text>
      {node.sublabel && (
        <text x={cx} y={sublabelY} fill="#64748b" fontSize={7} fontStyle="italic" textAnchor="middle">{node.sublabel}</text>
      )}
      {node.warning && (
        <text x={cx} y={sublabelY + (node.sublabel ? 11 : 0)} fill="#f87171" fontSize={7} fontWeight="bold" textAnchor="middle">{node.warning}</text>
      )}
    </g>
  );
}

function renderTree(node: SldPositionedNode, toPx: (x: number, y: number) => [number, number]): React.ReactNode {
  const [cx, cy] = toPx(node.x, node.y);
  return (
    <g key={node.id}>
      {node.children.map(child => {
        const [chx, chy] = toPx(child.x, child.y);
        const midX = (cx + chx) / 2;
        return (
          <path
            key={`${child.id}-wire`}
            d={`M ${cx} ${cy} H ${midX} V ${chy} H ${chx}`}
            stroke="#22d3ee"
            strokeWidth={1.5}
            fill="none"
            style={{ filter: 'drop-shadow(0 0 2px #22d3ee80)' }}
          />
        );
      })}
      <SldSymbol node={node} cx={cx} cy={cy} />
      {node.children.map(child => renderTree(child, toPx))}
    </g>
  );
}

export default function SldDiagram({ layout, layouts, compact }: SldDiagramProps) {
  const { root, warnings } = buildSldTree(layout, layouts);

  if (!root) {
    return (
      <div className="flex flex-col items-center justify-center text-slate-500 py-12 text-center bg-slate-950/20 border border-slate-850 rounded-lg">
        <GitBranch className="w-8 h-8 opacity-20 mb-2 text-sky-400" />
        <p className="italic text-xs font-mono text-slate-400">No Load Schedule panel on sheet {layout.name} yet.</p>
        <p className="text-[10px] text-slate-500 mt-1">Add a panel in the Load Schedule tab and the diagram will build itself.</p>
      </div>
    );
  }

  const { root: positioned, width, height } = layoutSldTree(root);
  const toPx = (x: number, y: number): [number, number] => [MARGIN + x * UNIT, MARGIN + y * UNIT];
  const viewW = MARGIN * 2 + width * UNIT;
  const viewH = MARGIN * 2 + height * UNIT;

  return (
    <div className={compact ? "flex flex-col gap-1.5" : "flex flex-col gap-3"}>
      <h4 className={`font-mono font-bold text-sky-400 uppercase tracking-wider ${compact ? "text-[11px]" : "text-xs"}`}>
        Single Line Diagram ({layout.name})
      </h4>
      {!compact && (
        <p className="text-[9px] font-mono text-amber-500">
          Auto-generated from this sheet's Load Schedule panel/circuits — reflects real project data, not a template preview. Edit the tree by editing Load Schedule.
        </p>
      )}

      {warnings.length > 0 && (
        <div className="flex flex-col gap-1 bg-amber-950/20 border border-amber-500/20 rounded-lg px-3 py-2">
          {warnings.map((w, i) => (
            <div key={i} className="flex items-start gap-1.5 text-[10px] font-mono text-amber-400">
              <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      <div className="overflow-auto border border-slate-800 rounded-xl bg-black p-2">
        <svg viewBox={`0 0 ${viewW} ${viewH}`} width={viewW} height={viewH} className="font-mono">
          <rect x={0} y={0} width={viewW} height={viewH} fill="#020617" />
          {renderTree(positioned, toPx)}
        </svg>
      </div>
    </div>
  );
}
