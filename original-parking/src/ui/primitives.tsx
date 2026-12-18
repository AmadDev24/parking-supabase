import type { ReactNode, ButtonHTMLAttributes } from 'react';
import type { LotStatus } from '../api/types';

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

export function Card({
  children,
  className,
  padded = true,
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <div
      className={cx(
        'min-w-0 rounded-lg border border-border bg-surface',
        padded && 'p-5 sm:p-6',
        className
      )}
    >
      {children}
    </div>
  );
}

export function SectionTitle({
  children,
  right,
}: {
  children: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-baseline justify-between gap-4">
      <h2 className="text-h2 text-text">{children}</h2>
      {right}
    </div>
  );
}

const STATUS_STYLE: Record<LotStatus, { bg: string; text: string; dot: string; label: string }> = {
  OPEN: { bg: 'bg-success/10', text: 'text-success', dot: 'bg-success', label: 'Available' },
  TIGHT: { bg: 'bg-warn/10', text: 'text-warn', dot: 'bg-warn', label: 'Over half full' },
  ALMOST_FULL: { bg: 'bg-danger/10', text: 'text-danger', dot: 'bg-danger', label: 'Almost full' },
  FULL: { bg: 'bg-danger/15', text: 'text-danger', dot: 'bg-danger', label: 'Full' },
  STALE: { bg: 'bg-surfaceRaised', text: 'text-textFaint', dot: 'bg-textFaint', label: 'No signal' },
};

export function StatusPill({ status, size = 'md' }: { status: LotStatus; size?: 'md' | 'lg' }) {
  const s = STATUS_STYLE[status];
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full font-medium',
        s.bg,
        s.text,
        size === 'lg' ? 'px-4 py-2 text-h3' : 'px-3 py-1 text-label'
      )}
    >
      <span className={cx('h-2 w-2 rounded-full', s.dot)} />
      {s.label.toUpperCase()}
    </span>
  );
}

export function statusColor(status: LotStatus) {
  return {
    OPEN: 'text-success',
    TIGHT: 'text-warn',
    ALMOST_FULL: 'text-danger',
    FULL: 'text-danger',
    STALE: 'text-textFaint',
  }[status];
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger' | 'subtle';
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
};

export function Button({
  variant = 'subtle',
  size = 'md',
  block,
  className,
  ...rest
}: ButtonProps) {
  const variants = {
    primary: 'bg-primary text-bg hover:bg-primary/90 font-semibold',
    subtle: 'bg-surfaceRaised text-text border border-border hover:border-borderStrong',
    ghost: 'text-textMuted hover:text-text hover:bg-surfaceRaised',
    danger: 'bg-danger/15 text-danger border border-danger/40 hover:bg-danger/25',
  };
  const sizes = {
    sm: 'h-[36px] px-3 text-caption',
    md: 'h-[44px] px-4 text-body',
    lg: 'h-[56px] px-6 text-h3',
  };
  return (
    <button
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-40',
        variants[variant],
        sizes[size],
        block && 'w-full',
        className
      )}
      {...rest}
    />
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-label text-textMuted">{label}</span>
      {children}
      {hint && <span className="mt-2 block text-caption text-textFaint">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'h-[44px] w-full rounded-md border border-border bg-surfaceRaised px-3 text-body text-text placeholder:text-textFaint focus:border-borderStrong focus:outline-none';

export function Modal({
  title,
  children,
  onClose,
  footer,
  width = 'max-w-lg',
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  footer: ReactNode;
  width?: string;
}) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
      <div
        className={cx('w-full rounded-xl border border-border bg-surface shadow-2', width)}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <h3 className="text-h3 text-text">{title}</h3>
          <button
            onClick={onClose}
            className="h-8 w-8 rounded-md text-textMuted hover:bg-surfaceRaised hover:text-text"
            aria-label="Close"
          >
            ✕
          </button>
        </div>
        <div className="px-6 py-5">{children}</div>
        <div className="flex justify-end gap-2 border-t border-border px-6 py-4">{footer}</div>
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
      <span className="text-h3 text-textMuted">{children}</span>
    </div>
  );
}

/** Toggle switch. `disabled` renders the locked rows in the access matrix. */
export function Switch({
  on,
  onChange,
  label,
  disabled = false,
  size = 'md',
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
}) {
  const dims =
    size === 'sm'
      ? { track: 'h-6 w-11', knob: 'h-4 w-4', on: 'left-[26px]', off: 'left-1' }
      : { track: 'h-7 w-12', knob: 'h-5 w-5', on: 'left-6', off: 'left-1' };
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cx(
        'relative shrink-0 rounded-full transition-colors duration-fast',
        dims.track,
        on ? 'bg-primary' : 'border border-border bg-surfaceRaised',
        disabled && 'cursor-not-allowed opacity-40'
      )}
    >
      <span
        className={cx(
          'absolute top-1 rounded-full transition-all duration-fast',
          dims.knob,
          on ? dims.on : dims.off,
          disabled ? 'bg-textFaint' : 'bg-text'
        )}
      />
    </button>
  );
}
