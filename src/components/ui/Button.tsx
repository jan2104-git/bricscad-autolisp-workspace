import React from 'react';

type ButtonVariant = 'primary' | 'ghost' | 'danger';

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
};

const variantClasses: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-white hover:bg-accent-bright',
  ghost: 'bg-surface-2 text-ink-muted border border-border hover:text-ink',
  danger: 'bg-danger text-white hover:opacity-90',
};

export default function Button({ variant = 'primary', className = '', ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={`rounded-[9px] px-[18px] py-[9px] text-[13px] font-semibold font-sans transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${variantClasses[variant]} ${className}`}
      {...rest}
    />
  );
}
