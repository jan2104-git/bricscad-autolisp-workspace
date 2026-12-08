import mascotConfig from "../config/mascot.json";

// Every image in src/assets/mascot/, keyed by file name -> bundled URL.
const mascotFiles: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob("../assets/mascot/*.{png,svg,jpg,jpeg,webp}", { eager: true, import: "default" }) as Record<string, string>
  ).map(([path, url]) => [path.split("/").pop()!, url])
);

type MascotSlot = keyof typeof mascotConfig.slots;

/** URL of the mascot image configured for a slot (src/config/mascot.json), or undefined. */
export function mascotSrc(slot: MascotSlot): string | undefined {
  const file = mascotConfig.slots[slot];
  return file ? mascotFiles[file] : undefined;
}

export default function Mascot({ slot, className }: { slot: MascotSlot; className?: string }) {
  const src = mascotSrc(slot);
  if (!src) return null;
  return <img src={src} alt="" draggable={false} className={className} />;
}
