import React from 'react';

type SectionTitleProps = React.HTMLAttributes<HTMLDivElement> & {
  action?: React.ReactNode; // optional right-aligned control (e.g. a "Reset" button) sharing the title's rule
};

// Pairs with Card's accent top-border: Fraunces display type instead of a small uppercase mono
// label, with a maroon tick mark standing in for the boxed-label look the old ad-hoc h5 pattern
// (text-xs font-bold text-accent uppercase tracking-wider border-b) used everywhere.
export default function SectionTitle({ className = '', children, action, ...rest }: SectionTitleProps) {
  return (
    <div
      className={`relative pl-4 pb-3 mb-4 border-b border-border flex items-center justify-between gap-3 ${className}`}
      {...rest}
    >
      <span className="absolute left-0 top-0.5 bottom-3 w-[3px] rounded-full" style={{ background: 'var(--accent)' }} />
      <h5 className="font-display font-semibold text-[15px] text-ink tracking-tight">{children}</h5>
      {action}
    </div>
  );
}
