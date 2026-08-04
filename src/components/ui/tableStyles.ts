// Shared class strings for the Maroon Creative Direction table look. These are plain className
// constants, not a wrapping <Table> component — the schedule grids keep their own bespoke
// <table>/<td> markup (editable cells, right-click popups) and just apply these strings.
export const tableWrapClassName = 'bg-surface border border-border rounded-[14px] overflow-hidden';
export const tableClassName = 'w-full border-collapse text-[13px]';
export const tableHeadCellClassName =
  'text-left px-[22px] py-2.5 font-mono font-medium text-[10.5px] uppercase tracking-wide text-ink-muted border-b border-border';
export const tableBodyCellClassName = 'px-[22px] py-3 text-ink border-b border-border';
export const tableRowHoverClassName = 'hover:bg-surface-2';
