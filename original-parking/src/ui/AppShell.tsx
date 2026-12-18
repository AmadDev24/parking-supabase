import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth, ROLES, type PageId } from '../auth/roles';
import { AuthModal } from '../auth/AuthModal';
import { cx } from '../ui/primitives';

export type ScreenId = PageId;

export interface NavItem {
  id: PageId;
  label: string;
  short: string;
  icon: string;
  section: 'Operations' | 'Insights' | 'Administration' | 'Account';
}

/**
 * Every page, declared once. Visibility comes from the role's page grants, so
 * the sidebar, the mobile bar and the mobile drawer cannot disagree — and the
 * Access control page edits the list all three render from.
 */
export const NAV: NavItem[] = [
  { id: 'gate', label: 'Gate view', short: 'Gate', icon: '◉', section: 'Operations' },
  { id: 'live', label: 'Live lot', short: 'Live', icon: '▤', section: 'Operations' },
  { id: 'events', label: 'Event log', short: 'Events', icon: '≡', section: 'Operations' },
  { id: 'peaks', label: 'Peak hours', short: 'Peaks', icon: '▦', section: 'Insights' },
  { id: 'calendar', label: 'Campus calendar', short: 'Calendar', icon: '▣', section: 'Insights' },
  { id: 'users', label: 'Users', short: 'Users', icon: '☰', section: 'Administration' },
  { id: 'access', label: 'Access control', short: 'Access', icon: '⚿', section: 'Administration' },
  { id: 'settings', label: 'Settings', short: 'Settings', icon: '⚙', section: 'Administration' },
  { id: 'profile', label: 'Profile', short: 'Profile', icon: '◑', section: 'Account' },
];

const SECTIONS = ['Operations', 'Insights', 'Administration'] as const;

/** Bottom bar capacity, excluding the trailing Profile tab. */
const BAR_SLOTS = 4;

function AccountCard({ active, onClick }: { active: boolean; onClick: () => void }) {
  const { account } = useAuth();
  const roleLabel = ROLES.find((r) => r.id === account.role)?.label;
  return (
    <button
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left transition-colors duration-fast',
        active ? 'bg-primary/10' : 'hover:bg-surfaceRaised'
      )}
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/15 text-body font-semibold text-primary">
        {account.name.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cx('block truncate text-body', active ? 'text-primary' : 'text-text')}>
          {account.name}
        </span>
        <span className="block truncate text-caption text-textFaint" title={account.email}>
          {roleLabel} · {account.email}
        </span>
      </span>
      <span className="shrink-0 text-caption text-textFaint" aria-hidden>
        ›
      </span>
    </button>
  );
}

/** The sectioned nav list, shared by the sidebar and the mobile drawer. */
function NavList({
  items,
  screen,
  onNavigate,
}: {
  items: NavItem[];
  screen: ScreenId;
  onNavigate: (s: ScreenId) => void;
}) {
  return (
    <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
      {SECTIONS.map((sec) => {
        const group = items.filter((n) => n.section === sec);
        if (!group.length) return null;
        return (
          <div key={sec}>
            <div className="mb-2 px-2 text-label text-textFaint">{sec}</div>
            <div className="space-y-1">
              {group.map((n) => {
                const active = n.id === screen;
                return (
                  <button
                    key={n.id}
                    onClick={() => onNavigate(n.id)}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'flex h-[44px] w-full items-center gap-3 rounded-md px-3 text-body transition-colors duration-fast',
                      active
                        ? 'bg-primary/10 font-medium text-primary'
                        : 'text-textMuted hover:bg-surfaceRaised hover:text-text'
                    )}
                  >
                    <span className="w-4 text-center text-caption opacity-80">{n.icon}</span>
                    <span className="truncate">{n.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </nav>
  );
}

/** Mobile drawer — the sidebar, on a phone. */
function Drawer({
  open,
  onClose,
  items,
  screen,
  onNavigate,
  onOpenAuth,
}: {
  open: boolean;
  onClose: () => void;
  items: NavItem[];
  screen: ScreenId;
  onNavigate: (s: ScreenId) => void;
  onOpenAuth: () => void;
}) {
  const { isFirebaseAuthenticated } = useAuth();
  // Escape closes; body scroll is locked while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] md:hidden">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden
      />
      <div
        className="absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col border-r border-border bg-surface shadow-3"
        role="dialog"
        aria-modal="true"
        aria-label="Navigation"
      >
        <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-4 pt-[calc(env(safe-area-inset-top)+16px)]">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-primary text-body font-bold text-bg">
              P
            </span>
            <div className="min-w-0">
              <div className="text-h3 leading-tight text-text">Hostel Parking</div>
              <div className="text-caption leading-tight text-textFaint">
                Kolej Kediaman Tuanku Tengku Fauziah
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="h-8 w-8 shrink-0 rounded-md text-textMuted hover:bg-surfaceRaised hover:text-text"
            aria-label="Close navigation"
          >
            ✕
          </button>
        </div>

        <NavList
          items={items}
          screen={screen}
          onNavigate={(id) => {
            onNavigate(id);
            onClose();
          }}
        />

        <div className="space-y-2 border-t border-border p-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
          {!isFirebaseAuthenticated && (
            <button
              onClick={() => {
                onClose();
                onOpenAuth();
              }}
              className="w-full rounded-md bg-primary px-3 py-2 text-caption font-semibold text-bg hover:bg-primary/90"
            >
              Sign in with Google
            </button>
          )}
          <AccountCard
            active={screen === 'profile'}
            onClick={() => {
              onNavigate('profile');
              onClose();
            }}
          />
        </div>
      </div>
    </div>
  );
}

export function AppShell({
  screen,
  onNavigate,
  children,
  statusSlot,
}: {
  screen: ScreenId;
  onNavigate: (s: ScreenId) => void;
  children: ReactNode;
  statusSlot?: ReactNode;
}) {
  const { canPage, role, account, isFirebaseAuthenticated } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);

  const visible = NAV.filter((n) => canPage(n.id));
  const profile = visible.find((n) => n.id === 'profile');

  /*
   * Working pages, i.e. everything except Profile — which always occupies the
   * last slot so the "who am I" affordance never shifts between roles.
   *
   * If the working pages do not fit in the bar (BAR_SLOTS), one slot is traded
   * for a "More" button that opens the drawer. Without this, an admin silently
   * loses Users / Access control / Settings on a phone with no way to reach them.
   */
  const working = visible.filter((n) => n.id !== 'profile');
  const overflows = working.length > BAR_SLOTS;
  const barPages = overflows ? working.slice(0, BAR_SLOTS - 1) : working;

  // A page that only exists in the drawer should still light up "More".
  const currentInDrawerOnly = overflows && !barPages.some((n) => n.id === screen);

  return (
    <div className="flex min-h-full bg-bg">
      {/* Sidebar — md and up */}
      <aside className="hidden w-[248px] shrink-0 flex-col border-r border-border bg-surface md:flex">
        <div className="border-b border-border px-5 py-5">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-primary text-body font-bold text-bg">
              P
            </span>
            <div className="min-w-0">
              <div className="text-h3 leading-tight text-text">Hostel Parking</div>
              <div className="text-caption leading-tight text-textFaint">
                Kolej Kediaman Tuanku Tengku Fauziah
              </div>
            </div>
          </div>
        </div>

        <NavList items={working} screen={screen} onNavigate={onNavigate} />

        <div className="space-y-2 border-t border-border p-3">
          {!isFirebaseAuthenticated && (
            <button
              onClick={() => setAuthOpen(true)}
              className="w-full rounded-md bg-primary px-3 py-2 text-caption font-semibold text-bg hover:bg-primary/90"
            >
              Sign in with Google
            </button>
          )}
          <AccountCard active={screen === 'profile'} onClick={() => onNavigate('profile')} />
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 hidden h-16 items-center justify-between gap-3 border-b border-border bg-bg/95 px-6 backdrop-blur md:flex">
          <div className="min-w-0">
            <div className="truncate text-h3 text-text">{NAV.find((n) => n.id === screen)?.label}</div>
            <div className="truncate text-caption text-textFaint">
              Kolej Kediaman Tuanku Tengku Fauziah
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {statusSlot}
            {!isFirebaseAuthenticated && (
              <button
                onClick={() => setAuthOpen(true)}
                className="rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-caption font-medium text-primary hover:bg-primary/20"
              >
                Sign in
              </button>
            )}
            <button
              onClick={() => onNavigate('profile')}
              className="flex items-center gap-2 rounded-full border border-border px-2 py-1 text-caption text-textMuted hover:border-borderStrong hover:text-text"
              aria-label="Open your profile"
            >
              <span className="grid h-5 w-5 place-items-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary">
                {account.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="hidden whitespace-nowrap sm:inline">
                {ROLES.find((r) => r.id === role)?.label}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 pb-24 pt-[calc(env(safe-area-inset-top)+16px)] md:px-6 md:pb-8 md:pt-6">
          <div className="mx-auto w-full max-w-[1440px]">{children}</div>
        </main>

        {/* Bottom nav — below md */}
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/98 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
          <div className="flex items-stretch justify-around">
            {barPages.map((n) => {
              const active = n.id === screen;
              return (
                <button
                  key={n.id}
                  onClick={() => onNavigate(n.id)}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    'flex min-h-[64px] flex-1 flex-col items-center justify-center gap-1 px-1',
                    active ? 'text-primary' : 'text-textMuted'
                  )}
                >
                  <span className="text-h3 leading-none">{n.icon}</span>
                  <span className="text-[11px] leading-tight">{n.short}</span>
                </button>
              );
            })}

            {overflows && (
              <button
                onClick={() => setDrawerOpen(true)}
                aria-expanded={drawerOpen}
                aria-label={`More pages (${working.length - barPages.length} more)`}
                className={cx(
                  'flex min-h-[64px] flex-1 flex-col items-center justify-center gap-1 px-1',
                  currentInDrawerOnly ? 'text-primary' : 'text-textMuted'
                )}
              >
                <span className="text-h3 leading-none">⋯</span>
                <span className="text-[11px] leading-tight">More</span>
              </button>
            )}

            {profile && (
              <button
                onClick={() => onNavigate('profile')}
                aria-current={screen === 'profile' ? 'page' : undefined}
                className={cx(
                  'flex min-h-[64px] flex-1 flex-col items-center justify-center gap-1 px-1',
                  screen === 'profile' ? 'text-primary' : 'text-textMuted'
                )}
              >
                <span
                  className={cx(
                    'grid h-[22px] w-[22px] place-items-center rounded-full text-[11px] font-semibold',
                    screen === 'profile'
                      ? 'bg-primary/20 text-primary'
                      : 'bg-surfaceRaised text-textMuted'
                  )}
                >
                  {account.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="text-[11px] leading-tight">Profile</span>
              </button>
            )}
          </div>
        </nav>
      </div>

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        items={visible}
        screen={screen}
        onNavigate={onNavigate}
        onOpenAuth={() => setAuthOpen(true)}
      />

      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} />}
    </div>
  );
}
