import React, { useEffect, useRef, useState } from 'react';
import { LayoutConfig, ProjectInfo } from '../utils/lispGenerator';
import { generateLayoutPdf } from '../utils/pdfGenerator';

interface SheetPdfPreviewProps {
  layout: LayoutConfig;
  layouts: LayoutConfig[];
  projectInfo: ProjectInfo;
}

/**
 * Live preview of the actual published PDF for this one sheet — generated with the exact same
 * generateLayoutPdf() the real "Publish"/download flow uses, so what's shown here can never drift
 * from the real output (no separate web-only re-implementation of the whole page to keep in sync).
 * Debounced so typing in a field doesn't re-render a full PDF on every keystroke.
 */
export default function SheetPdfPreview({ layout, layouts, projectInfo }: SheetPdfPreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const bytes = await generateLayoutPdf(layout, projectInfo, layouts);
        if (cancelled) return;
        const blob = new Blob([bytes.slice()], { type: 'application/pdf' });
        const objectUrl = URL.createObjectURL(blob);
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = objectUrl;
        setUrl(objectUrl);
        setError(null);
      } catch {
        if (!cancelled) setError('Failed to render preview');
      }
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // layout/projectInfo/layouts are always fresh object references after any edit (the app's
    // update functions always spread into a new object), so reference equality alone is enough
    // to catch every change without an expensive deep comparison on every render.
  }, [layout, projectInfo, layouts]);

  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  if (error) {
    return <div className="flex-1 flex items-center justify-center text-danger text-xs font-mono">{error}</div>;
  }
  if (!url) {
    return <div className="flex-1 flex items-center justify-center text-ink-muted text-xs font-mono italic">Rendering preview…</div>;
  }
  return <iframe src={url} title={`${layout.name} Preview`} className="w-full h-full border-0 bg-white rounded-lg" />;
}
