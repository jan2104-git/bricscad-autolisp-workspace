import React from "react";

type Props = {
  cec: boolean; // which version is being edited
  onChange: (cec: boolean) => void;
  projectCec: boolean; // the project's own code standard (marked ✓ — that version prints)
  hasNec?: boolean; // version already has text (marked •)
  hasCec?: boolean;
};

// NEC | CEC switch for notes that keep one text per code standard.
export default function NecCecTags({ cec, onChange, projectCec, hasNec, hasCec }: Props) {
  return (
    <div className="flex gap-1">
      {([false, true] as const).map(isCec => {
        const hasText = isCec ? hasCec : hasNec;
        return (
          <button
            key={String(isCec)}
            type="button"
            onClick={() => onChange(isCec)}
            title={`${isCec ? "CEC" : "NEC"} version${hasText ? "" : " (empty)"}${isCec === projectCec ? " — printed for this project" : ""}${isCec && !hasText ? "; the NEC text prints when it's empty" : ""}`}
            className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border ${cec === isCec ? "bg-accent text-white border-accent" : "border-border text-ink-muted hover:text-ink"}`}
          >
            {isCec ? "CEC" : "NEC"}{hasText ? " •" : ""}{isCec === projectCec ? " ✓" : ""}
          </button>
        );
      })}
    </div>
  );
}
