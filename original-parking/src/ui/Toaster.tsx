import { useToasts, type ToastKind } from '../notify/notify';
import { cx } from '../ui/primitives';

const TONE: Record<ToastKind, { bar: string; icon: string }> = {
  lot_opened: { bar: 'bg-success', icon: '◉' },
  lot_full: { bar: 'bg-danger', icon: '◉' },
  info: { bar: 'bg-info', icon: 'i' },
  success: { bar: 'bg-primary', icon: '✓' },
  danger: { bar: 'bg-danger', icon: '!' },
};

export function Toaster() {
  const { toasts, dismiss } = useToasts();

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-[80] flex flex-col items-center gap-2 px-4 md:inset-x-auto md:bottom-6 md:right-6 md:items-end"
      role="status"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const tone = TONE[t.kind];
        return (
          <div
            key={t.id}
            className="pointer-events-auto w-full max-w-[380px] overflow-hidden rounded-lg border border-border bg-surface shadow-2"
          >
            <div className="flex items-start gap-3 p-4">
              <span
                className={cx(
                  'mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-caption font-bold text-bg',
                  tone.bar
                )}
              >
                {tone.icon}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-body font-medium text-text">{t.title}</div>
                {t.body && <div className="mt-0.5 text-caption text-textMuted">{t.body}</div>}
              </div>
              <button
                onClick={() => dismiss(t.id)}
                className="shrink-0 rounded text-textFaint hover:text-text"
                aria-label="Dismiss"
              >
                ✕
              </button>
            </div>
            <div className={cx('h-0.5 w-full origin-left', tone.bar)} />
          </div>
        );
      })}
    </div>
  );
}
