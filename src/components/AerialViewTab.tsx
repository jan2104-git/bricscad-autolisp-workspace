import React, { useMemo, useState } from 'react';
import { ProjectInfo, LayoutConfig, BlockConfig } from '../utils/lispGenerator';
import aerialViewConfig from '../config/aerialView.json';
import labelsConfig from '../config/labels.json';
import coordinatesConfig from '../config/coordinates.json';
import ImageMarkupCanvas from './ImageMarkupCanvas';
import { Satellite, RefreshCw, Check } from 'lucide-react';

interface AerialViewTabProps {
  projectInfo: ProjectInfo;
  layouts: LayoutConfig[];
  updateLayouts: (updated: LayoutConfig[]) => void;
  /** Only targets on these sheets (aerialView.json targets[].sheet); all when omitted. */
  sheets?: string[];
  title?: string;
}

const FEET_TO_M = 0.3048;

/** Keeps the centered `frac` (0-1) of each side of an image — Google scale-mode crop. */
function cropCenter(dataUri: string, frac: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = Math.round(img.naturalWidth * frac), h = Math.round(img.naturalHeight * frac);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(img, (img.naturalWidth - w) / 2, (img.naturalHeight - h) / 2, w, h, 0, 0, w, h);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Could not crop the fetched image'));
    img.src = dataUri;
  });
}

// Decimal "lat, lng" from Site Coordinates when it parses as one, else the typed address — Google
// Static Maps geocodes either form itself.
function defaultCenter(info: ProjectInfo): string {
  const m = (info.siteCoordinates || '').match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (m) return `${m[1]},${m[2]}`;
  return [info.address, info.city, [info.state, info.zip].filter(Boolean).join(' ')]
    .map(s => (s || '').trim()).filter(Boolean).join(', ');
}

const AerialViewTab: React.FC<AerialViewTabProps> = ({ projectInfo, layouts, updateLayouts, sheets, title = 'Map View' }) => {
  const targets = sheets ? aerialViewConfig.targets.filter(t => sheets.includes(t.sheet)) : aerialViewConfig.targets;
  const [targetName, setTargetName] = useState(targets[0].blockName);
  const target = targets.find(t => t.blockName === targetName) || targets[0];
  const sheetName = target.sheet;
  const sheetIndex = layouts.findIndex(l => l.name === sheetName);
  const sheet = sheetIndex >= 0 ? layouts[sheetIndex] : undefined;
  const block = sheet?.blocks?.find(b => b.name.toUpperCase() === target.blockName);

  const [center, setCenter] = useState(() => defaultCenter(projectInfo));
  const [source, setSource] = useState(aerialViewConfig.defaultSource);
  const [zoomByTarget, setZoomByTarget] = useState<Record<string, number>>({});
  const [fadeByTarget, setFadeByTarget] = useState<Record<string, number>>({});
  const [scaleByTarget, setScaleByTarget] = useState<Record<string, string>>({});
  const [fetchedByTarget, setFetchedByTarget] = useState<Record<string, { dataUri: string; zoom: number; mapType: string; scale?: string }>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Drawing scale (targets with "scales", e.g. A-01 Site Plan): replaces the zoom slider so the
  // image spans exactly frame width x feet-per-inch of ground. "" = free zoom, not to scale.
  const { scales, defaultScale } = target as { scales?: { label: string; feetPerInch: number }[]; defaultScale?: string };
  const scaleLabel = scales ? scaleByTarget[target.blockName] ?? block?.aerialScale ?? defaultScale ?? '' : '';
  const activeScale = scales?.find(s => s.label === scaleLabel);

  const zoom = zoomByTarget[target.blockName] ?? block?.aerialZoom ?? target.defaultZoom;
  // Only fadeable targets (Location Map) get the Fade slider — the rest always print at full color.
  const fade = target.fadeable
    ? fadeByTarget[target.blockName] ?? block?.imageFade ?? aerialViewConfig.defaultFade
    : 0;
  // Fixed per target (aerialView.json) — Location Map is plain satellite, Vicinity Map carries street names.
  const mapType = target.defaultMapType;
  const fetched = fetchedByTarget[target.blockName];
  const previewSrc = fetched?.dataUri ?? block?.imageData;
  const pixelSize = useMemo(
    () => `${target.width * aerialViewConfig.scale} × ${target.height * aerialViewConfig.scale}px`,
    [target]
  );

  const fetchImage = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/aerial-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          center, source, zoom, mapType, width: target.width, height: target.height,
          groundWidthM: activeScale ? coordinatesConfig.sitePlanMap.w * activeScale.feetPerInch * FEET_TO_M : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 404) throw new Error('Aerial image service not found on the server. Restart npm run dev.');
      if (!res.ok || !data.dataUri) throw new Error(data.error || `Request failed (${res.status})`);
      // Google snaps to a whole zoom that covers a bit more ground — crop back to the exact area.
      const dataUri = activeScale && data.crop < 0.999 ? await cropCenter(data.dataUri, data.crop) : data.dataUri;
      setFetchedByTarget(prev => ({ ...prev, [target.blockName]: { dataUri, zoom: activeScale ? data.zoom : zoom, mapType, scale: activeScale?.label } }));
    } catch (e: any) {
      setError(e.message || 'Failed to fetch aerial image');
    } finally {
      setLoading(false);
    }
  };

  // Merges patch into the target's block on its sheet, creating the block when the sheet doesn't
  // have one yet (e.g. A-01's SITE PLAN MAP — its frame is drawn from coordinates.json sitePlanMap,
  // so the block only carries the image, markups and pin).
  const updateBlock = (patch: Partial<BlockConfig>, layoutPatch: Partial<LayoutConfig> = {}) => {
    if (!sheet) return;
    const blocks = block
      ? (sheet.blocks || []).map(b => (b === block ? { ...b, ...patch } : b))
      : [...(sheet.blocks || []), { name: target.blockName, x: 0, y: 0, scale: 1, visible: true, ...patch }];
    const updated = [...layouts];
    updated[sheetIndex] = { ...sheet, ...layoutPatch, blocks };
    updateLayouts(updated);
  };

  const applyToSheet = () => {
    const savedScale = fetched ? fetched.scale : block?.aerialScale;
    updateBlock({
      imageData: fetched?.dataUri ?? block?.imageData,
      aerialZoom: fetched ? fetched.zoom : block?.aerialZoom,
      aerialMapType: fetched ? fetched.mapType : block?.aerialMapType,
      aerialScale: savedScale,
      imageFade: fade,
    }, savedScale ? { scale: savedScale } : {}); // the sheet's own scale follows the image
    setFetchedByTarget(prev => { const next = { ...prev }; delete next[target.blockName]; return next; });
  };

  const unsaved =!!fetched || (target.fadeable && block?.imageData !== undefined && fade !== (block?.imageFade ?? aerialViewConfig.defaultFade));

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5 font-mono">
      <div className="flex items-center gap-2 mb-4">
        <Satellite className="w-4 h-4 text-accent" />
        <h2 className="text-sm font-bold text-ink uppercase tracking-wider">{title}</h2>
      </div>

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="flex flex-col gap-4 border border-border rounded-xl p-4 bg-surface-2/40 h-fit">
          <label className="flex flex-col gap-1 text-[10px] font-bold text-ink-muted uppercase tracking-wider">
            Site (address or lat, lng)
            <input
              type="text"
              value={center}
              onChange={e => setCenter(e.target.value)}
              title="Prefilled from Site Coordinates, or the project address when coordinates aren't set"
              className="bg-surface-2 border border-border focus:border-accent px-2.5 py-1.5 rounded text-ink text-xs font-mono normal-case tracking-normal font-normal focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1 text-[10px] font-bold text-ink-muted uppercase tracking-wider">
            Target
            <select
              value={target.blockName}
              onChange={e => { setTargetName(e.target.value); setError(null); }}
              className="bg-surface-2 border border-border focus:border-accent px-2.5 py-1.5 rounded text-ink text-xs font-mono normal-case tracking-normal font-normal focus:outline-none"
            >
              {targets.map(t => <option key={t.blockName} value={t.blockName}>{t.label} ({t.sheet})</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-[10px] font-bold text-ink-muted uppercase tracking-wider">
            Source
            <select
              value={source}
              onChange={e => setSource(e.target.value)}
              title="Click Fetch after changing"
              className="bg-surface-2 border border-border focus:border-accent px-2.5 py-1.5 rounded text-ink text-xs font-mono normal-case tracking-normal font-normal focus:outline-none"
            >
              {aerialViewConfig.sources.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>

          {scales && (
            <label className="flex flex-col gap-1 text-[10px] font-bold text-ink-muted uppercase tracking-wider">
              Scale
              <select
                value={scaleLabel}
                onChange={e => {
                  const label = e.target.value;
                  setScaleByTarget(prev => ({ ...prev, [target.blockName]: label }));
                  // No image saved yet: the scale (and its SCALE: label on the sheet) applies right
                  // away. With an image, it follows that image — Fetch + Use to change it.
                  if (!block?.imageData) updateBlock({ aerialScale: label }, label ? { scale: label } : {});
                }}
                title={`Image covers exactly the ${sheetName} frame at this drawing scale. Click Fetch after changing.`}
                className="bg-surface-2 border border-border focus:border-accent px-2.5 py-1.5 rounded text-ink text-xs font-mono normal-case tracking-normal font-normal focus:outline-none"
              >
                {scales.map(s => <option key={s.label} value={s.label}>{s.label}</option>)}
                <option value="">Zoom (not to scale)</option>
              </select>
            </label>
          )}

          {!activeScale && <label className="flex flex-col gap-1 text-[10px] font-bold text-ink-muted uppercase tracking-wider">
            <span className="flex justify-between">Zoom <span className="text-ink">{zoom}</span></span>
            <input
              type="range"
              min={aerialViewConfig.minZoom}
              max={aerialViewConfig.maxZoom}
              step={1}
              value={zoom}
              onChange={e => setZoomByTarget(prev => ({ ...prev, [target.blockName]: Number(e.target.value) }))}
              title="Higher = closer. Click Fetch after changing."
              className="accent-accent"
            />
          </label>}

          <button
            type="button"
            onClick={fetchImage}
            disabled={loading || !center.trim()}
            title={`Satellite image at ${pixelSize}`}
            className="flex items-center justify-center gap-1.5 px-3 py-2 bg-accent border border-accent-bright text-white hover:bg-accent-bright rounded-lg text-xs font-bold transition-all shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Fetching…' : 'Fetch'}
          </button>

          {target.fadeable && <label className="flex flex-col gap-1 text-[10px] font-bold text-ink-muted uppercase tracking-wider">
            <span className="flex justify-between">Fade <span className="text-ink">{fade}</span></span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={fade}
              onChange={e => setFadeByTarget(prev => ({ ...prev, [target.blockName]: Number(e.target.value) }))}
              title="BricsCAD raster image Fade (0 = full color, 100 = white)"
              className="accent-accent"
            />
          </label>}

          <button
            type="button"
            onClick={applyToSheet}
            disabled={!sheet || !previewSrc || !unsaved}
            title={!sheet ? `No ${sheetName} sheet in this project` : `Save this image${target.fadeable ? ' and fade' : ''} to ${sheetName} ${target.label}`}
            className="flex items-center justify-center gap-1.5 px-3 py-2 border border-border bg-surface-2 text-ink hover:border-accent rounded-lg text-xs font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Check className="w-3.5 h-3.5" />
            Use in {sheetName} {target.label}
          </button>

          {error && <p className="text-[11px] text-danger break-words">{error}</p>}
          {!sheet && <p className="text-[11px] text-danger">No {sheetName} sheet in this project.</p>}
        </div>

        <div className="border border-border rounded-xl p-4 bg-white flex items-center justify-center min-h-[320px]">
          {previewSrc && sheet ? (
            <ImageMarkupCanvas
              key={target.blockName}
              src={previewSrc}
              fade={fade}
              markups={block?.imageMarkups || []}
              pin={block?.leaderPin ?? [0.5, 0.5]}
              leaderText={(block?.leaderText || labelsConfig.mapLeaderDefaultText).toUpperCase()}
              onMarkupsChange={imageMarkups => updateBlock({ imageMarkups })}
              onPinChange={leaderPin => updateBlock({ leaderPin })}
            />
          ) : (
            <span className="text-xs text-ink-muted">No image yet</span>
          )}
        </div>
      </div>
    </div>
  );
};

export default AerialViewTab;
