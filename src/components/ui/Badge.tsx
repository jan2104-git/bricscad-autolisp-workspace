import React from 'react';

type BadgeTone = 'ok' | 'warning' | 'danger' | 'neutral';

interface BadgeProps {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}

const toneClasses: Record<BadgeTone, string> = {
  ok: 'bg-ok-tint text-ok',
  warning: 'bg-gold-tint text-gold',
  danger: 'bg-danger-tint text-danger',
  neutral: 'bg-surface-2 text-ink-muted',
};

export default function Badge({ tone = 'neutral', children, className = '' }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold font-mono uppercase tracking-wide ${toneClasses[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
