import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './auth/roles';
import { StoreProvider, useStore, type Speed } from './api/store';
import { ToastProvider, useOccupancyNotifier } from './notify/notify';
import { AppShell, NAV, type ScreenId } from './ui/AppShell';
import { Toaster } from './ui/Toaster';
import { GateView } from './screens/GateView';
import { LiveLot, Peaks } from './screens/LiveLot';
import { EventLog } from './screens/EventLog';
import { Users } from './screens/Users';
import { AccessControl } from './screens/AccessControl';
import { CampusCalendar } from './screens/CampusCalendar';
import { Profile } from './screens/Profile';
import { Settings } from './screens/Settings';
import { Empty, cx } from './ui/primitives';

const SPEEDS: { value: Speed; label: string; hint: string }[] = [
  { value: 1, label: '1×', hint: 'Real time — a gate event every few minutes' },
  { value: 60, label: '60×', hint: 'One simulated minute per real second' },
  { value: 600, label: '600×', hint: 'Ten simulated minutes per real second' },
];

/** Live clock and speed control, so it is obvious the feed is actually running. */
function LiveStatus() {
  const { snapshot, speed, setSpeed, recentEventCount, source, boardOnline } = useStore();
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="hidden items-center gap-2 lg:flex">
      {/*
       * Which source is feeding the screens. Without this a reviewer cannot
       * tell the ESP32 from the built-in simulator, and "the dashboard says 68"
       * means nothing if nobody knows who counted.
       */}
      <span
        className={cx(
          'tabular flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption',
          source === 'live'
            ? boardOnline
              ? 'border-success/40 bg-success/10 text-success'
              : 'border-warn/40 bg-warn/10 text-warn'
            : 'border-border text-textFaint'
        )}
        title={
          source === 'live'
            ? 'Reading the ESP32 gate controller through the bridge'
            : 'No board reporting — showing the built-in simulator'
        }
      >
        <span
          className={cx(
            'h-1.5 w-1.5 rounded-full',
            source === 'live' ? 'animate-pulse bg-success' : 'bg-textFaint'
          )}
        />
        {source === 'live' ? 'ESP32' : 'DEMO'}
      </span>
      <span className="tabular flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-caption text-textMuted">
        <span
          className={cx(
            'h-1.5 w-1.5 rounded-full',
            snapshot.status === 'STALE' ? 'bg-textFaint' : 'animate-pulse bg-success'
          )}
        />
        {clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
      </span>
      <div className="flex overflow-hidden rounded-full border border-border" title="Simulation speed">
        {SPEEDS.map((s) => (
          <button
            key={s.value}
            onClick={() => setSpeed(s.value)}
            title={s.hint}
            aria-pressed={speed === s.value}
            disabled={source === 'live'}
            className={cx(
              'px-2 py-1 text-caption transition-colors',
              speed === s.value
                ? 'bg-primary/15 text-primary'
                : 'text-textFaint hover:bg-surfaceRaised hover:text-textMuted',
              source === 'live' && 'cursor-not-allowed opacity-40 hover:bg-transparent'
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      {recentEventCount > 0 && (
        <span className="tabular whitespace-nowrap text-caption text-textFaint">
          {recentEventCount}/min
        </span>
      )}
    </div>
  );
}

function Router() {
  const { snapshot, capacity } = useStore();
  const { canPage, role } = useAuth();
  const [screen, setScreen] = useState<ScreenId>('gate');

  // If a role loses access to the current page — access control edited, or the
  // preview role changed — fall back to the first page it can actually open.
  useEffect(() => {
    if (!canPage(screen)) {
      const first = NAV.find((n) => canPage(n.id));
      if (first) setScreen(first.id);
    }
  }, [canPage, screen, role]);

  useOccupancyNotifier(
    snapshot.free,
    capacity,
    role === 'student' || role === 'visitor' || role === 'officer'
  );

  const body = (() => {
    if (!canPage(screen)) {
      return <Empty>This page is not available for your role.</Empty>;
    }
    switch (screen) {
      case 'gate':
        return <GateView />;
      case 'live':
        return <LiveLot />;
      case 'peaks':
        return <Peaks />;
      case 'calendar':
        return <CampusCalendar />;
      case 'events':
        return <EventLog />;
      case 'users':
        return <Users />;
      case 'access':
        return <AccessControl />;
      case 'profile':
        return <Profile />;
      case 'settings':
        return <Settings />;
      default:
        return null;
    }
  })();

  return (
    <AppShell screen={screen} onNavigate={setScreen} statusSlot={<LiveStatus />}>
      {body}
    </AppShell>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <StoreProvider>
        <ToastProvider>
          <Router />
          <Toaster />
        </ToastProvider>
      </StoreProvider>
    </AuthProvider>
  );
}
