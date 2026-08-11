// Right-click popups render near the cursor at a fixed width/height, so an unclamped click near a
// window edge pushes the popup off-screen or lets it overlap the content underneath instead of
// covering it — which reads as "overlapping" text. Generous fixed margins (popups across the app
// range roughly 260-420px wide, up to ~420px tall) keep every one fully on-screen without each
// call site needing to know its own popup's exact rendered size.
export function clampPopupX(x: number): number {
  return Math.max(8, Math.min(x, window.innerWidth - 420));
}
export function clampPopupY(y: number): number {
  return Math.max(8, Math.min(y, window.innerHeight - 420));
}
