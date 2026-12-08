import aerialViewConfig from '../config/aerialView.json';

export interface LatLng { lat: number; lng: number }

// US Census geocoder straight from the browser. It sends no CORS headers, so a normal fetch is
// blocked — but it supports JSONP (format=jsonp&callback=...), which loads as a <script> tag.
function geocodeViaJsonp(address: string, timeoutMs = 15000): Promise<LatLng | null> {
  return new Promise(resolve => {
    const cb = `__censusGeocode_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const url = new URL(aerialViewConfig.geocoderUrl);
    url.searchParams.set('address', address);
    url.searchParams.set('benchmark', aerialViewConfig.geocoderBenchmark);
    url.searchParams.set('format', 'jsonp');
    url.searchParams.set('callback', cb);
    const script = document.createElement('script');
    const w = window as unknown as Record<string, unknown>;
    const done = (result: LatLng | null) => {
      clearTimeout(timer);
      delete w[cb];
      script.remove();
      resolve(result);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    w[cb] = (data: any) => {
      const c = data?.result?.addressMatches?.[0]?.coordinates;
      done(c && typeof c.y === 'number' ? { lat: c.y, lng: c.x } : null);
    };
    script.src = url.toString();
    script.onerror = () => done(null);
    document.head.appendChild(script);
  });
}

// Address -> lat/lng. Tries the app server's /api/geocode first (same geocoder, server side);
// falls back to calling the geocoder from the browser when that endpoint isn't there (e.g. a dev
// server started before it was added) or errors. null = address not found.
export async function geocodeAddress(address: string): Promise<LatLng | null> {
  try {
    const res = await fetch('/api/geocode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data && typeof data.lat === 'number') return { lat: data.lat, lng: data.lng };
    // A JSON error from the endpoint itself means "not found" — no need to ask again.
    if (data && typeof data.error === 'string') return null;
  } catch { /* server unreachable — fall through */ }
  return geocodeViaJsonp(address);
}
