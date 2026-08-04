import React from 'react';

type CardProps = React.HTMLAttributes<HTMLDivElement>;

// Signature element of the Maroon Creative Direction: a 2px accent top border on every card.
// Set via inline style (not a border-t-accent utility) so it can't be overridden by the
// all-sides border-border color utility regardless of Tailwind's generated CSS order.
export default function Card({ className = '', style, ...rest }: CardProps) {
  return (
    <div
      className={`bg-surface border border-border rounded-[14px] px-[22px] py-5 ${className}`}
      style={{ borderTop: '2px solid var(--accent)', ...style }}
      {...rest}
    />
  );
}
