import React from 'react';
import { cn } from '@renderer/lib/cn';
import { useHoverGlow } from '@renderer/hooks/useHoverGlow';

export interface GlassButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger';
  size?: 'sm' | 'md';
}

/**
 * Shared themed action button driven by centralized CSS variables (hover lift,
 * scoped low-opacity accent glow, and spring tactile press).
 */
export const GlassButton: React.FC<GlassButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  onPointerMove,
  ...props
}) => {
  const glow = useHoverGlow<HTMLButtonElement>();
  return (
    <button
      type={type}
      onPointerMove={(e) => {
        glow.onPointerMove(e);
        onPointerMove?.(e);
      }}
      className={cn(
        'k-glass-control k-glow-surface k-glass-btn',
        size === 'sm' ? 'k-glass-btn--sm' : '',
        variant === 'primary'
          ? 'k-glass-btn--primary'
          : variant === 'danger'
            ? 'k-glass-btn--danger'
            : 'k-glass-btn--secondary',
        className
      )}
      {...props}
    />
  );
};

export interface GlassSwitchProps {
  id?: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  className?: string;
  compact?: boolean;
}

/**
 * Accessible ARIA switch rendered with the unified theme tokens and overshoot slide physics.
 */
export const GlassSwitch: React.FC<GlassSwitchProps> = ({
  id,
  label,
  description,
  icon,
  checked,
  disabled = false,
  onChange,
  className,
  compact = false,
}) => {
  const generatedId = React.useId();
  const controlId = id ?? generatedId;

  return (
    <div
      className={cn(
        'k-glass-switch-row flex items-center justify-between gap-3 rounded-[var(--radius-card)]',
        compact ? 'px-3 py-2' : 'px-3.5 py-2.5',
        className
      )}
    >
      <label
        htmlFor={controlId}
        className="min-w-0 flex-1 cursor-pointer select-none"
      >
        <div
          className={cn(
            'flex items-center gap-1.5 font-medium',
            compact ? 'text-[0.6875rem]' : 'text-[0.71875rem]'
          )}
          style={{ color: 'var(--text-primary)' }}
        >
          {icon}
          <span className="truncate">{label}</span>
        </div>
        {description && (
          <p className="mt-0.5 text-[0.65625rem]" style={{ color: 'var(--text-muted)' }}>
            {description}
          </p>
        )}
      </label>

      <button
        id={controlId}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="k-glass-switch"
      >
        <span className="k-glass-switch-thumb" />
      </button>
    </div>
  );
};

export interface GlassToggleChipProps {
  label: string;
  checked: boolean;
  icon?: React.ReactNode;
  onChange: (next: boolean) => void;
  className?: string;
}

/**
 * Inline compact pill toggle sharing the unified `.k-glass-control` surface.
 */
export const GlassToggleChip: React.FC<GlassToggleChipProps> = ({
  label,
  checked,
  icon,
  onChange,
  className,
}) => {
  const glow = useHoverGlow<HTMLButtonElement>();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      onPointerMove={glow.onPointerMove}
      className={cn(
        'k-glass-control k-glow-surface k-glass-toggle',
        checked && 'k-glass-toggle--active',
        className
      )}
    >
      {icon}
      <span>{label}</span>
      <span className="k-glass-toggle-dot" aria-hidden="true" />
    </button>
  );
};

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

export interface GlassSegmentedControlProps<T extends string> {
  ariaLabel: string;
  value: T;
  options: Array<SegmentedOption<T>>;
  onChange: (value: T) => void;
  className?: string;
}

/**
 * Radiogroup segmented control built on the unified glassmorphism surface & thumb styling.
 */
export function GlassSegmentedControl<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
  className,
}: GlassSegmentedControlProps<T>) {
  const activeIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value)
  );
  const count = Math.max(1, options.length);

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn('k-glass-segmented w-full', className)}
    >
      <div className="k-glass-segmented-track" aria-hidden="true">
        <span
          className="k-glass-segmented-indicator"
          style={{
            width: `${100 / count}%`,
            transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
          }}
        />
      </div>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className="k-glass-segmented-item"
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
