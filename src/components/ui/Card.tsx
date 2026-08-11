import React from 'react';

type CardProps = React.HTMLAttributes<HTMLDivElement> & {
  accentTop?: boolean;
};

export default function Card({ className = '', style, accentTop = true, ...rest }: CardProps) {
  return (
    <div
      className={`bg-surface border border-border rounded-xl px-5 py-4 transition-all duration-200 shadow-xs hover:shadow-md hover:shadow-accent/5 ${className}`}
      style={accentTop ? { borderTop: '2px solid var(--accent)', ...style } : style}
      {...rest}
    />
  );
}

