import React from 'react';

type ButtonVariant = 'primary' | 'ghost' | 'danger' | 'ok' | 'amber';

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
};

const variantClasses: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-white hover:bg-accent-bright shadow-sm hover:shadow-md hover:shadow-accent/25 border border-accent-bright/20',
  ghost: 'bg-surface-2 text-ink hover:text-accent border border-border hover:border-accent/40 hover:bg-surface-2/80',
  danger: 'bg-danger text-white hover:opacity-95 shadow-sm hover:shadow-md hover:shadow-danger/25 border border-danger/30',
  ok: 'bg-ok text-white hover:opacity-95 shadow-sm hover:shadow-md hover:shadow-ok/25 border border-ok/30',
  amber: 'bg-gold text-white hover:opacity-95 shadow-sm hover:shadow-md hover:shadow-gold/25 border border-gold/30',
};

export default function Button({ variant = 'primary', className = '', ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-[13px] font-semibold font-sans transition-all duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 ${variantClasses[variant]} ${className}`}
      {...rest}
    />
  );
}

