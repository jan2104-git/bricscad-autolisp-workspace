import React, { useEffect, useRef, useState } from 'react';
import { ImageMarkup } from '../utils/lispGenerator';
import { squareUpRectangle, rectangleAngleDeg, rotateShape } from '../utils/imageMarkup';
import { findSnap, SnapKind, SnapResult, SnapShape, Vec } from '../utils/markupSnap';
import aerialViewConfig from '../config/aerialView.json';
import { MousePointer2, Slash, Square, MapPin, Undo2, Trash2, RotateCcw, RotateCw, Magnet, ChevronDown, Move } from 'lucide-react';

type Pt = [number, number];
type Tool = 'select' | 'line' | 'rect' | 'pin';

/** Axis-aligned rectangle from two opposite drag corners, in the same winding as a clicked one. */
const dragRectCorners = (a: Pt, b: Pt): Pt[] => [a, [b[0], a[1]], b, [a[0], b[1]]];

const snapCfg = aerialViewConfig.markup.snap;
const SNAP_STORAGE_KEY = 'imageMarkupSnap';
const ORTHO_STORAGE_KEY = 'imageMarkupOrtho';
const defaultSnaps = () => new Set<SnapKind>(snapCfg.types.filter(t => t.enabled).map(t => t.id as SnapKind));
const loadSnapPrefs = (): { on: boolean; kinds: Set<SnapKind> } => {
  try {
    const raw = localStorage.getItem(SNAP_STORAGE_KEY);
    if (raw) {
      const v = JSON.parse(raw);
      return { on: v.on !== false, kinds: new Set<SnapKind>(Array.isArray(v.kinds) ? v.kinds : []) };
    }
  } catch { /* storage unavailable — fall back to config defaults */ }
  return { on: true, kinds: defaultSnaps() };
};

/** BricsCAD-style snap marker, centred on (x, y) in image px; s = half-size. */
const SnapMarker: React.FC<{ r: SnapResult; s: number }> = ({ r, s }) => {
  const [x, y] = r.point;
  const p = { fill: 'none', stroke: snapCfg.markerColor, strokeWidth: 2, vectorEffect: 'non-scaling-stroke' as const };
  const X = <path d={`M${x - s},${y - s}L${x + s},${y + s}M${x - s},${y + s}L${x + s},${y - s}`} {...p} />;
  switch (r.kind) {
    case 'endpoint': return <rect x={x - s} y={y - s} width={2 * s} height={2 * s} {...p} />;
    case 'midpoint': return <polygon points={`${x},${y - s} ${x + s},${y + s} ${x - s},${y + s}`} {...p} />;
    case 'node': return <g><circle cx={x} cy={y} r={s} {...p} />{X}</g>;
    case 'intersection': return X;
    case 'apparentIntersection': return <g><rect x={x - s} y={y - s} width={2 * s} height={2 * s} {...p} />{X}</g>;
    case 'perpendicular': return <path d={`M${x - s},${y - s}L${x - s},${y + s}L${x + s},${y + s}M${x - s},${y}L${x},${y}L${x},${y + s}`} {...p} />;
    case 'nearest': return <path d={`M${x - s},${y - s}L${x + s},${y - s}L${x - s},${y + s}L${x + s},${y + s}Z`} {...p} />;
    case 'geometricCenter': return <g><circle cx={x} cy={y} r={s} {...p} /><circle cx={x} cy={y} r={s / 4} fill={snapCfg.markerColor} /></g>;
    case 'parallel': return <path d={`M${x - s},${y + s / 2}L${x},${y - s}M${x},${y + s}L${x + s},${y - s / 2}`} {...p} />;
    default: return <path d={`M${x - s},${y}L${x + s},${y}M${x},${y - s}L${x},${y + s}`} {...p} />; // extension
  }
};

interface ImageMarkupCanvasProps {
  src: string;
  fade: number;
  markups: ImageMarkup[];
  pin?: Pt;
  leaderText: string;
  onMarkupsChange: (next: ImageMarkup[]) => void;
  onPinChange: (pin: Pt) => void;
}

const cfg = aerialViewConfig.markup;
const TOOLS: [Tool, string, typeof Square, string][] = [
  ['select', 'Select', MousePointer2, 'Select a shape to rotate or delete it'],
  ['line', 'Line', Slash, 'Drag to draw a line'],
  ['rect', 'Rectangle', Square, 'Drag from one corner to the opposite corner. For a rotated rectangle, click its 4 corners instead'],
  ['pin', 'Pin', MapPin, 'Click where the MLeader arrow should point'],
];

const ImageMarkupCanvas: React.FC<ImageMarkupCanvasProps> = ({ src, fade, markups, pin, leaderText, onMarkupsChange, onPinChange }) => {
  const [tool, setTool] = useState<Tool>('select');
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [lineDraft, setLineDraft] = useState<[Pt, Pt] | null>(null);
  const [rectPts, setRectPts] = useState<Pt[]>([]);
  const [rectDraft, setRectDraft] = useState<[Pt, Pt] | null>(null);
  const [hover, setHover] = useState<Pt | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [angleDraft, setAngleDraft] = useState('');
  const [snapPrefs, setSnapPrefs] = useState(loadSnapPrefs);
  const [snapMenuOpen, setSnapMenuOpen] = useState(false);
  const [snap, setSnap] = useState<SnapResult | null>(null);
  const [imgPxPerScreenPx, setImgPxPerScreenPx] = useState(1);
  const [ortho, setOrtho] = useState(() => { try { const v = localStorage.getItem(ORTHO_STORAGE_KEY); return v === null ? cfg.orthoDefault : v === 'true'; } catch { return cfg.orthoDefault; } });
  const svgRef = useRef<SVGSVGElement>(null);
  const snapMenuRef = useRef<HTMLDivElement>(null);

  const updateSnapPrefs = (next: { on: boolean; kinds: Set<SnapKind> }) => {
    setSnapPrefs(next);
    try { localStorage.setItem(SNAP_STORAGE_KEY, JSON.stringify({ on: next.on, kinds: [...next.kinds] })); } catch { /* per-viewer convenience only */ }
  };
  const toggleOrtho = () => {
    setOrtho(!ortho);
    try { localStorage.setItem(ORTHO_STORAGE_KEY, String(!ortho)); } catch { /* per-viewer convenience only */ }
  };
  const toggleSnapKind = (k: SnapKind) => {
    const kinds = new Set<SnapKind>(snapPrefs.kinds);
    if (kinds.has(k)) kinds.delete(k); else kinds.add(k);
    updateSnapPrefs({ on: true, kinds });
  };

  useEffect(() => {
    if (!snapMenuOpen) return;
    const onDown = (e: MouseEvent) => { if (!snapMenuRef.current?.contains(e.target as Node)) setSnapMenuOpen(false); };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [snapMenuOpen]);

  const selected = markups.find(m => m.id === selectedId);
  const selectedAngle = selected && selected.kind === 'rect' && size ? rectangleAngleDeg(selected.points, size.w, size.h) : null;
  useEffect(() => { setAngleDraft(selectedAngle !== null ? String(selectedAngle) : ''); }, [selectedId, selectedAngle]);

  // Leaving the Rectangle tool (or pressing Esc) drops a half-clicked outline.
  useEffect(() => { setRectPts([]); setRectDraft(null); setLineDraft(null); setSnap(null); }, [tool]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setRectPts([]); setRectDraft(null); setLineDraft(null); }
      if (e.key === 'F3') { e.preventDefault(); updateSnapPrefs({ ...snapPrefs, on: !snapPrefs.on }); setSnap(null); }
      if (e.key === 'F8') { e.preventDefault(); toggleOrtho(); }
      if ((e.key === 'Delete') && selectedId && !(e.target instanceof HTMLInputElement)) deleteSelected();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const toFrac = (e: React.PointerEvent): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))];
  };
  const bigEnough = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) >= cfg.minSize;
  const newId = () => `mk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  // Cursor position with object snap / ortho applied (drawing tools only). Geometry runs in image
  // px so angles/perpendiculars are true on non-square images. As in BricsCAD, an object snap
  // overrides ortho; Shift held while drawing flips ortho for that pick.
  const snapped = (e: React.PointerEvent): { p: Pt; hit: SnapResult | null } => {
    const raw = toFrac(e);
    if (!size || tool === 'select') return { p: raw, hit: null };
    const base = lineDraft ? lineDraft[0] : rectDraft ? rectDraft[0] : rectPts[rectPts.length - 1];
    // A drag-rectangle's opposite corner is diagonal by nature, so ortho doesn't lock it.
    const orthoActive = ortho !== e.shiftKey && !!base && tool !== 'pin' && !rectDraft;
    let hit: SnapResult | null = null;
    if (snapPrefs.on && snapPrefs.kinds.size > 0) {
      const k = size.w / svgRef.current!.getBoundingClientRect().width;
      if (k !== imgPxPerScreenPx) setImgPxPerScreenPx(k);
      const toImg = (f: Pt): Vec => [f[0] * size.w, f[1] * size.h];
      const shapes: SnapShape[] = markups.map(m => ({ points: m.points.map(toImg), closed: m.kind === 'rect' }));
      if (rectPts.length > 1) shapes.push({ points: rectPts.map(toImg), closed: false });
      const kinds = new Set<SnapKind>(snapPrefs.kinds);
      if (orthoActive) kinds.delete('parallel'); // would fight the ortho lock
      hit = findSnap({
        cursor: toImg(raw),
        shapes,
        nodes: [...(pin ? [toImg(pin)] : []), ...(rectPts.length === 1 ? [toImg(rectPts[0])] : [])],
        base: base ? toImg(base) : undefined,
        enabled: kinds,
        aperture: snapCfg.aperturePx * k,
        parallelToleranceDeg: snapCfg.parallelToleranceDeg,
      });
    }
    if (hit) {
      const clamp = (v: number) => Math.max(0, Math.min(1, v));
      return { p: [clamp(hit.point[0] / size.w), clamp(hit.point[1] / size.h)], hit };
    }
    if (orthoActive) {
      const horizontal = Math.abs(raw[0] - base[0]) * size.w >= Math.abs(raw[1] - base[1]) * size.h;
      return { p: horizontal ? [raw[0], base[1]] : [base[0], raw[1]], hit: null };
    }
    return { p: raw, hit: null };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!size) return;
    const { p } = snapped(e);
    if (tool === 'line') {
      svgRef.current?.setPointerCapture(e.pointerId);
      setLineDraft([p, p]);
    } else if (tool === 'rect' && rectPts.length === 0) {
      // Press-drag-release draws a rectangle corner to corner; a plain click falls through to
      // the 4-click mode on pointer up (see onPointerUp).
      svgRef.current?.setPointerCapture(e.pointerId);
      setRectDraft([p, p]);
    } else if (tool === 'rect') {
      const pts = [...rectPts, p];
      if (pts.length < 4) { setRectPts(pts); return; }
      const squared = squareUpRectangle(pts, size.w, size.h);
      const m: ImageMarkup = { id: newId(), kind: 'rect', points: squared };
      onMarkupsChange([...markups, m]);
      setRectPts([]);
      setSelectedId(m.id);
    } else if (tool === 'pin') {
      onPinChange(p);
    } else {
      setSelectedId(null);
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const { p, hit } = snapped(e);
    setHover(p);
    setSnap(hit);
    if (lineDraft) setLineDraft([lineDraft[0], p]);
    if (rectDraft) setRectDraft([rectDraft[0], p]);
  };
  const onPointerUp = () => {
    if (lineDraft && bigEnough(lineDraft[0], lineDraft[1])) {
      const m: ImageMarkup = { id: newId(), kind: 'line', points: lineDraft };
      onMarkupsChange([...markups, m]);
    }
    setLineDraft(null);
    if (rectDraft) {
      const [a, b] = rectDraft;
      if (!bigEnough(a, b)) {
        setRectPts([a]); // a click, not a drag — continue as the first of 4 corners
      } else if (Math.abs(a[0] - b[0]) >= cfg.minSize && Math.abs(a[1] - b[1]) >= cfg.minSize) {
        const m: ImageMarkup = { id: newId(), kind: 'rect', points: dragRectCorners(a, b) };
        onMarkupsChange([...markups, m]);
        setSelectedId(m.id);
      }
      setRectDraft(null);
    }
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    onMarkupsChange(markups.filter(m => m.id !== selectedId));
    setSelectedId(null);
  };
  const rotateSelected = (deltaDeg: number) => {
    if (!selected || !size || !Number.isFinite(deltaDeg) || deltaDeg === 0) return;
    onMarkupsChange(markups.map(m => m.id === selected.id ? { ...m, points: rotateShape(m.points, deltaDeg, size.w, size.h) } : m));
  };
  const commitAngle = () => {
    const target = Number(angleDraft);
    if (selectedAngle === null || !Number.isFinite(target)) { setAngleDraft(selectedAngle !== null ? String(selectedAngle) : ''); return; }
    rotateSelected(target - selectedAngle);
  };

  const W = size?.w ?? 1, H = size?.h ?? 1;
  const toPx = (p: Pt) => `${p[0] * W},${p[1] * H}`;
  const dash = cfg.pdfDash.join(' ');
  const btn = (active: boolean) => `flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${
    active ? 'bg-accent border-accent-bright text-white' : 'bg-surface-2 border-border text-ink hover:border-accent'}`;

  return (
    <div className="flex flex-col gap-3 w-full">
      <div className="flex flex-wrap items-center gap-1.5">
        {TOOLS.map(([id, label, Icon, tip]) => (
          <button key={id} type="button" onClick={() => setTool(id)} title={tip} className={btn(tool === id)}>
            <Icon className="w-3.5 h-3.5" />{label}
          </button>
        ))}
        <span className="w-px h-6 bg-border mx-1" />
        <button type="button" onClick={() => onMarkupsChange(markups.slice(0, -1))} disabled={markups.length === 0} title="Remove the last shape" className={btn(false) + ' disabled:opacity-40'}>
          <Undo2 className="w-3.5 h-3.5" />Undo
        </button>
        <button type="button" onClick={() => { onMarkupsChange([]); setSelectedId(null); }} disabled={markups.length === 0} title="Remove every line and rectangle" className={btn(false) + ' disabled:opacity-40'}>
          <Trash2 className="w-3.5 h-3.5" />Clear
        </button>
        <button
          type="button"
          onClick={toggleOrtho}
          title="Ortho: lock lines to horizontal/vertical (F8; hold Shift to flip while drawing)"
          className={btn(ortho)}
        >
          <Move className="w-3.5 h-3.5" />Ortho
        </button>
        <div ref={snapMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setSnapMenuOpen(o => !o)}
            title="Object snap settings (F3 turns snaps on/off)"
            className={btn(snapPrefs.on && snapPrefs.kinds.size > 0)}
          >
            <Magnet className="w-3.5 h-3.5" />Snap<ChevronDown className="w-3 h-3" />
          </button>
          {snapMenuOpen && (
            <div className="absolute left-0 top-full mt-1 z-30 min-w-[190px] bg-surface-2 border border-border rounded-lg shadow-lg py-1 text-[11px] text-ink">
              {snapCfg.types.map(t => (
                <label key={t.id} className={`flex items-center gap-2 px-3 py-1 cursor-pointer hover:bg-surface ${snapPrefs.on ? '' : 'opacity-50'}`}>
                  <input type="checkbox" className="accent-accent" checked={snapPrefs.kinds.has(t.id as SnapKind)} onChange={() => toggleSnapKind(t.id as SnapKind)} />
                  {t.label}
                </label>
              ))}
              <div className="my-1 h-px bg-border" />
              <label className="flex items-center gap-2 px-3 py-1 cursor-pointer hover:bg-surface">
                <input type="checkbox" className="accent-accent" checked={!snapPrefs.on} onChange={() => updateSnapPrefs({ ...snapPrefs, on: !snapPrefs.on })} />
                Turn off all snaps
              </label>
            </div>
          )}
        </div>
        {tool === 'rect' && rectPts.length > 0 && (
          <span className="text-[11px] text-ink-muted ml-1">{rectPts.length}/4</span>
        )}
      </div>

      {selected && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink">
          <span className="font-bold uppercase text-ink-muted text-[10px] tracking-wider">{selected.kind === 'rect' ? 'Rectangle' : 'Line'}</span>
          {selected.kind === 'rect' && (
            <>
              <button type="button" onClick={() => rotateSelected(-15)} title="Rotate 15° clockwise" className={btn(false)}><RotateCw className="w-3.5 h-3.5" />15°</button>
              <button type="button" onClick={() => rotateSelected(-1)} title="Rotate 1° clockwise" className={btn(false)}><RotateCw className="w-3.5 h-3.5" />1°</button>
              <label className="flex items-center gap-1" title="Exact angle, counter-clockwise positive (as in BricsCAD). Enter to apply.">
                Angle
                <input
                  type="number"
                  step={0.5}
                  value={angleDraft}
                  onChange={e => setAngleDraft(e.target.value)}
                  onBlur={commitAngle}
                  onKeyDown={e => { if (e.key === 'Enter') commitAngle(); }}
                  className="w-20 bg-surface-2 border border-border focus:border-accent px-2 py-1 rounded text-ink text-xs font-mono focus:outline-none"
                />°
              </label>
              <button type="button" onClick={() => rotateSelected(1)} title="Rotate 1° counter-clockwise" className={btn(false)}><RotateCcw className="w-3.5 h-3.5" />1°</button>
              <button type="button" onClick={() => rotateSelected(15)} title="Rotate 15° counter-clockwise" className={btn(false)}><RotateCcw className="w-3.5 h-3.5" />15°</button>
            </>
          )}
          <button type="button" onClick={deleteSelected} title="Delete this shape (Del)" className={btn(false) + ' hover:border-danger hover:text-danger'}><Trash2 className="w-3.5 h-3.5" />Delete</button>
        </div>
      )}

      <div className="flex items-center justify-center">
        <div className="relative inline-block max-w-full">
          <img
            src={src}
            alt="Aerial"
            draggable={false}
            onLoad={e => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            style={{ opacity: 1 - fade / 100 }}
            className="block max-w-full max-h-[70vh] select-none"
          />
          {size && (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              className={`absolute inset-0 w-full h-full ${tool === 'select' ? 'cursor-default' : 'cursor-crosshair'}`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={() => { setHover(null); setSnap(null); }}
            >
              {markups.map(m => {
                const isSel = m.id === selectedId;
                const common = {
                  fill: 'none',
                  stroke: isSel ? '#f59e0b' : cfg.previewColor,
                  strokeWidth: isSel ? 3 : 2,
                  strokeDasharray: dash,
                  vectorEffect: 'non-scaling-stroke' as const,
                };
                const pts = m.points.map(toPx).join(' ');
                return (
                  <g key={m.id} onPointerDown={e => { if (tool === 'select') { e.stopPropagation(); setSelectedId(m.id); } }} style={{ cursor: tool === 'select' ? 'pointer' : undefined }}>
                    {/* wide invisible hit area so thin lines are easy to click */}
                    {m.kind === 'rect'
                      ? <polygon points={pts} fill="none" stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke" />
                      : <polyline points={pts} fill="none" stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke" />}
                    {m.kind === 'rect' ? <polygon points={pts} {...common} /> : <polyline points={pts} {...common} />}
                  </g>
                );
              })}
              {lineDraft && <polyline points={lineDraft.map(toPx).join(' ')} fill="none" stroke={cfg.previewColor} strokeWidth={2} strokeDasharray={dash} vectorEffect="non-scaling-stroke" />}
              {rectDraft && (
                <polygon
                  points={dragRectCorners(rectDraft[0], rectDraft[1]).map(toPx).join(' ')}
                  fill="none" stroke={cfg.previewColor} strokeWidth={2} strokeDasharray={dash} vectorEffect="non-scaling-stroke"
                />
              )}
              {rectPts.length > 0 && (
                <polyline
                  points={[...rectPts, ...(hover ? [hover] : [])].map(toPx).join(' ')}
                  fill="none" stroke={cfg.previewColor} strokeWidth={2} strokeDasharray="3 3" vectorEffect="non-scaling-stroke"
                />
              )}
              {snap && tool !== 'select' && (
                <g pointerEvents="none">
                  {snap.guide && (
                    <line x1={snap.guide[0][0]} y1={snap.guide[0][1]} x2={snap.guide[1][0]} y2={snap.guide[1][1]}
                      stroke={snapCfg.guideColor} strokeWidth={1} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
                  )}
                  <SnapMarker r={snap} s={snapCfg.markerPx * imgPxPerScreenPx} />
                  <title>{snapCfg.types.find(t => t.id === snap.kind)?.label}</title>
                </g>
              )}
              {pin && (
                <g pointerEvents="none">
                  <line x1={pin[0] * W} y1={pin[1] * H} x2={pin[0] * W + W * 0.06} y2={pin[1] * H - H * 0.08} stroke="#111" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                  <circle cx={pin[0] * W} cy={pin[1] * H} r={Math.max(W, H) * 0.006} fill="#dc2626" stroke="#fff" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                  <text x={pin[0] * W + W * 0.065} y={pin[1] * H - H * 0.085} fontSize={Math.max(W, H) * 0.022} fontWeight="bold" fill="#111" stroke="#fff" strokeWidth={Math.max(W, H) * 0.004} paintOrder="stroke">{leaderText}</text>
                </g>
              )}
            </svg>
          )}
        </div>
      </div>
    </div>
  );
};

export default ImageMarkupCanvas;
