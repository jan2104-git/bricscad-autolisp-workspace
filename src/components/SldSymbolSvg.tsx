import React from 'react';
import { SldShape, SldSymbol, DEFAULT_SLD_SYMBOLS_CONFIG, polylineSegments } from '../utils/sldDrawing';

// SVG rendering of sldSymbols.json shapes — shared by the SLD Diagram and the Block Editor so both
// draw a block exactly the same way. Shapes are in CAD inches (y up); the SVG's y runs down, so
// every y is negated.

// CAD text height is cap height; an SVG font-size of h / 0.72 renders about the same cap height.
export const svgFontSize = (h: number) => h / 0.72;

/** CSS color for an AutoCAD color index (sldSymbols.json aciRgb); undefined = inherit (ByLayer). */
export const aciCss = (c?: number, palette: Record<string, string> = DEFAULT_SLD_SYMBOLS_CONFIG.aciRgb) =>
  c === undefined ? undefined : palette[String(c)] || undefined;

/** SVG <text> props for CAD text at (x, y) — centered or left, rotated counter-clockwise in degrees. */
export function svgTextProps(x: number, y: number, h: number, align?: string, rotation?: number) {
  return {
    x, y: -y, fontSize: svgFontSize(h),
    textAnchor: align === 'left' ? 'start' as const : 'middle' as const,
    transform: rotation ? `rotate(${-rotation} ${x} ${-y})` : undefined,
  };
}

/** SVG stroke-dasharray (inches) for a linetype; undefined = continuous. Dots get a tiny dash. */
export function dashArray(linetype?: string, palette = DEFAULT_SLD_SYMBOLS_CONFIG.linetypes): string | undefined {
  const lt = linetype ? palette?.[linetype] : undefined;
  return lt ? lt.dashes.map(d => Math.max(Math.abs(d), 0.005)).join(' ') : undefined;
}

/** SVG path for a polyline (straight + bulge arc segments), y flipped. */
export function polylinePath(s: Extract<SldShape, { type: 'polyline' }>, ox = 0, oy = 0): string {
  if (!s.points.length) return '';
  const P = ([x, y]: [number, number]) => `${ox + x} ${-(oy + y)}`;
  let d = `M ${P(s.points[0])}`;
  polylineSegments(s).forEach(seg => {
    if (seg.kind === 'line') d += ` L ${P(seg.b)}`;
    else {
      const large = Math.abs(4 * Math.atan(seg.bulge)) > Math.PI ? 1 : 0;
      // CCW (+bulge) in CAD = sweep-flag 0 once y is flipped.
      d += ` A ${seg.r} ${seg.r} 0 ${large} ${seg.bulge > 0 ? 0 : 1} ${P(seg.b)}`;
    }
  });
  return s.closed ? `${d} Z` : d;
}

export const ShapeSvg: React.FC<{ s: SldShape; ox?: number; oy?: number }> = ({ s, ox = 0, oy = 0 }) => {
  const X = (x: number) => ox + x, Y = (y: number) => -(oy + y);
  const stroke = aciCss(s.color);
  const dash = 'linetype' in s ? dashArray(s.linetype) : undefined;
  const fillOf = (f?: number) => (f !== undefined ? aciCss(f) || 'currentColor' : 'none');
  switch (s.type) {
    case 'line': return <line x1={X(s.x1)} y1={Y(s.y1)} x2={X(s.x2)} y2={Y(s.y2)} stroke={stroke} strokeDasharray={dash} />;
    case 'polyline': return <path d={polylinePath(s, ox, oy)} fill={s.closed ? fillOf(s.fill) : 'none'} stroke={stroke} strokeDasharray={dash} />;
    case 'rect': return <rect x={X(s.x)} y={Y(s.y + s.h)} width={s.w} height={s.h} fill="none" stroke={stroke} strokeDasharray={dash} />;
    case 'circle': return <circle cx={X(s.cx)} cy={Y(s.cy)} r={s.r} fill={fillOf(s.fill)} stroke={stroke} strokeDasharray={dash} />;
    case 'arc': return <path d={arcPath(s, ox, oy)} fill="none" stroke={stroke} strokeDasharray={dash} />;
    case 'text':
      return <text {...svgTextProps(X(s.x), oy + s.y, s.h, s.align, s.rotation)} fill={stroke || 'currentColor'} stroke="none">{s.text}</text>;
  }
};

/** CAD arc (counter-clockwise start -> end, degrees) as an SVG path; with y flipped that's sweep-flag 0. */
export function arcPath(s: Extract<SldShape, { type: 'arc' }>, ox = 0, oy = 0): string {
  const rad = (d: number) => (d * Math.PI) / 180;
  const sweep = ((s.end - s.start) % 360 + 360) % 360;
  const p1 = [ox + s.cx + s.r * Math.cos(rad(s.start)), -(oy + s.cy + s.r * Math.sin(rad(s.start)))];
  const p2 = [ox + s.cx + s.r * Math.cos(rad(s.end)), -(oy + s.cy + s.r * Math.sin(rad(s.end)))];
  return `M ${p1[0]} ${p1[1]} A ${s.r} ${s.r} 0 ${sweep > 180 ? 1 : 0} 0 ${p2[0]} ${p2[1]}`;
}

export const SymbolSvg: React.FC<{ symbol: SldSymbol; ox?: number; oy?: number }> = ({ symbol, ox = 0, oy = 0 }) => (
  <>{symbol.shapes.map((s, i) => <ShapeSvg key={i} s={s} ox={ox} oy={oy} />)}</>
);
