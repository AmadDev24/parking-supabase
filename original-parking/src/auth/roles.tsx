import { createContext, useContext, useState, useCallback, useMemo, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  listenToRoleGrants,
  listenToUserAccounts,
  listenToUserSession,
  saveRoleGrantsToFirebase,
  saveUserAccountToFirebase,
  saveUserSessionToFirebase,
  seedDatabaseToFirebase,
  signInWithFirebaseGoogle,
  signOutFromFirebase,
  subscribeAuthState,
  updateFirebaseProfileName,
  type AuthUserSummary,
  type FirebaseAccountRecord,
} from '../api/firebase';

export type RoleId = 'visitor' | 'student' | 'officer' | 'admin';

export const STUDENT_DOMAIN = 'student.university.edu.my';
export const STAFF_GOOGLE_DOMAIN = 'unimap.edu.my';
export const STUDENT_GOOGLE_DOMAIN = 'studentmail.unimap.edu.my';
export type GooglePortal = 'staff' | 'student';

const GRANTS_VERSION = 2;

export function isStudentEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@')[1] ?? '';
  if (!domain) return false;
  return (
    domain === STUDENT_DOMAIN ||
    domain === STUDENT_GOOGLE_DOMAIN ||
    domain === 'studentmail.edu.my' ||
    domain === 'studentamail.edu.my' ||
    domain.startsWith('student.') ||
    domain.startsWith('studentmail.') ||
    domain.startsWith('studentamail.') ||
    domain.startsWith('siswa.')
  );
}

export function guessNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? '';
  return (
    local
      .split(/[._-]/)
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join(' ') || 'User'
  );
}

/**
 * Two layers, deliberately separate:
 *   - CAPABILITIES gate ACTIONS (can this role press +1?)
 *   - page grants gate PAGES   (can this role open the Users screen?)
 * The Access control page edits page grants at runtime. Action capabilities stay
 * fixed, because "admin manages sensor overrides and calendar" is a business rule.
 */
export const CAPABILITIES = [
  'view.live',
  'view.history',
  'view.events',
  'count.adjust',
  'lot.configure',
  'users.manage',
  'reports.export',
  'calendar.edit',
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export const ROLE_CAPS: Record<RoleId, Capability[]> = {
  visitor: ['view.live'],
  student: ['view.live', 'view.history'],
  officer: ['view.live', 'view.history'],
  admin: [
    'view.live',
    'view.history',
    'view.events',
    'count.adjust',
    'lot.configure',
    'users.manage',
    'reports.export',
    'calendar.edit',
  ],
};

/**
 * Action rights that an admin can hand out per role on the Access control page.
 */
export const GRANTABLE = ['calendar.edit'] as const;
export type Grantable = (typeof GRANTABLE)[number];

export const DEFAULT_ACTION_GRANTS: Record<Grantable, RoleId[]> = {
  'calendar.edit': ['admin'],
};

export const ROLES: { id: RoleId; label: string; note: string }[] = [
  { id: 'visitor', label: 'Visitor', note: 'Guest account — live parking availability percentage only' },
  {
    id: 'student',
    label: 'Student',
    note: 'Recognised via @studentmail.unimap.edu.my — availability & peak hour time graphs',
  },
  {
    id: 'officer',
    label: 'Staff',
    note: 'Lecturer & office staff (@unimap.edu.my) — availability & peak hour time graphs',
  },
  {
    id: 'admin',
    label: 'Admin',
    note: 'Selected admin account — calendar feed, sensor history, & role management',
  },
];

/** Pages are the unit of access, because that is what the nav renders. */
export type PageId =
  | 'gate'
  | 'live'
  | 'events'
  | 'peaks'
  | 'calendar'
  | 'users'
  | 'access'
  | 'settings'
  | 'profile';

export const PAGES: { id: PageId; label: string; note: string }[] = [
  { id: 'gate', label: 'Gate view', note: 'Live parking availability percentage and bays free' },
  { id: 'live', label: 'Live lot', note: 'Hourly traffic time graph and turnover' },
  { id: 'events', label: 'Event log', note: 'Hardware sensor in/out history and audit trail' },
  { id: 'peaks', label: 'Peak hours', note: 'Time graph heatmap, dwell distribution, peak windows' },
  { id: 'calendar', label: 'Campus calendar', note: 'Events feeding occupancy forecasts' },
  { id: 'users', label: 'Users', note: 'Manage staff, student, and admin role assignments' },
  { id: 'access', label: 'Access control', note: 'Which role may open which page' },
  { id: 'settings', label: 'Settings', note: 'Capacity, thresholds, notification preview' },
  { id: 'profile', label: 'Profile', note: 'Your own account — always available' },
];

export const DEFAULT_GRANTS: Record<RoleId, PageId[]> = {
  visitor: ['gate', 'profile'],
  student: ['gate', 'live', 'peaks', 'calendar', 'profile'],
  officer: ['gate', 'live', 'peaks', 'calendar', 'profile'],
  admin: [
    'gate',
    'live',
    'events',
    'peaks',
    'calendar',
    'users',
    'access',
    'settings',
    'profile',
  ],
};

/**
 * Locks. Admin must keep Access control and Settings or nobody can undo a
 * mistake, every role keeps one landing page so nobody gets a blank app, and
 * `profile` is always reachable because it is the only place to sign in/out.
 */
export const LOCKED: Record<RoleId, PageId[]> = {
  visitor: ['gate', 'profile'],
  student: ['gate', 'profile'],
  officer: ['gate', 'profile'],
  admin: ['gate', 'access', 'settings', 'profile'],
};

/** A signed-in account. `id` is what the session points at, not the role. */
export interface Account {
  id: string;
  authUid?: string;
  name: string;
  email: string;
  role: RoleId;
  /** true for staff/admin accounts */
  staff?: boolean;
  createdAt: number;
  lastLoginAt?: number;
}

/**
 * The four demo accounts for quick prototype previewing alongside Google Sign-In.
 */
export const DEMO_ACCOUNTS: Account[] = [
  {
    id: 'acc-visitor',
    name: 'Guest',
    email: 'guest@visitor.local',
    role: 'visitor',
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 2,
  },
  {
    id: 'acc-student',
    name: 'Aina Zulkifli',
    email: 'aina.zulkifli@studentmail.unimap.edu.my',
    role: 'student',
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 431,
  },
  {
    id: 'acc-officer',
    name: 'Dr. Rahim',
    email: 'rahim@unimap.edu.my',
    role: 'officer',
    staff: true,
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 167,
  },
  {
    id: 'acc-admin',
    name: 'Admin Siti',
    email: 'siti.admin@unimap.edu.my',
    role: 'admin',
    staff: true,
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 214,
  },
];

const EXTRA_STAFF_ACCOUNTS: Account[] = [
  {
    id: 'u-3',
    name: 'Hafiz Ahmad',
    email: 'hafiz@unimap.edu.my',
    role: 'officer',
    staff: true,
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 61,
  },
  {
    id: 'u-4',
    name: 'Kavitha Nair',
    email: 'kavitha@unimap.edu.my',
    role: 'officer',
    staff: true,
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 12,
  },
];

const INITIAL_ACCOUNTS: Account[] = [...DEMO_ACCOUNTS, ...EXTRA_STAFF_ACCOUNTS];
const SESSION_STORAGE_KEY = 'hostel_parking_session_id';

function readStoredSessionId(): string | null {
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredSessionId(id: string): void {
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, id);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

function normalizeGrants(raw: Record<string, string[]> | undefined): Record<RoleId, PageId[]> {
  const validPages = new Set<PageId>(PAGES.map((p) => p.id));
  const out: Record<RoleId, PageId[]> = { ...DEFAULT_GRANTS };
  (['visitor', 'student', 'officer', 'admin'] as RoleId[]).forEach((r) => {
    const incoming = Array.isArray(raw?.[r])
      ? raw[r].filter((p): p is PageId => validPages.has(p as PageId))
      : DEFAULT_GRANTS[r];
    out[r] = [...new Set([...incoming, ...LOCKED[r]])];
  });
  return out;
}

function normalizeActionGrants(
  raw: Record<string, string[]> | undefined
): Record<Grantable, RoleId[]> {
  const validRoles = new Set<RoleId>(['visitor', 'student', 'officer', 'admin']);
  const incoming = Array.isArray(raw?.['calendar.edit'])
    ? raw['calendar.edit'].filter((r): r is RoleId => validRoles.has(r as RoleId))
    : DEFAULT_ACTION_GRANTS['calendar.edit'];
  return {
    'calendar.edit': [...new Set([...incoming, 'admin' as RoleId])],
  };
}

interface Auth {
  /** the signed-in account */
  account: Account;
  accounts: Account[];
  firebaseUser: AuthUserSummary | null;
  isFirebaseAuthenticated: boolean;
  switchAccount: (id: string) => void;
  updateAccount: (patch: Partial<Pick<Account, 'name' | 'email'>>) => void;
  assignRoleByEmail: (input: { email: string; role: RoleId; name?: string }) => Account;
  updateAccountRole: (id: string, role: RoleId) => void;
  signInGoogle: (portal: GooglePortal) => Promise<Account>;
  signOutAuth: () => Promise<void>;
  role: RoleId;
  userName: string;
  email: string;
  grants: Record<RoleId, PageId[]>;
  setGrant: (role: RoleId, page: PageId, allowed: boolean) => void;
  resetGrants: () => void;
  /** operational rights an admin hands out, e.g. calendar.edit */
  actionGrants: Record<Grantable, RoleId[]>;
  setActionGrant: (right: Grantable, role: RoleId, allowed: boolean) => void;
  can: (c: Capability) => boolean;
  canPage: (p: PageId) => boolean;
  isLocked: (role: RoleId, page: PageId) => boolean;
}

const Ctx = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [accounts, setAccounts] = useState<Account[]>(INITIAL_ACCOUNTS);
  const [currentId, setCurrentId] = useState<string>(
    () => readStoredSessionId() || 'acc-visitor'
  );
  const [firebaseUser, setFirebaseUser] = useState<AuthUserSummary | null>(null);
  const [remoteAccountsLoaded, setRemoteAccountsLoaded] = useState(false);
  const [grants, setGrants] = useState<Record<RoleId, PageId[]>>(() => ({ ...DEFAULT_GRANTS }));
  const [actionGrants, setActionGrants] = useState<Record<Grantable, RoleId[]>>(() => ({
    ...DEFAULT_ACTION_GRANTS,
  }));

  const accountsRef = useRef<Account[]>(accounts);
  accountsRef.current = accounts;

  const firebaseUserRef = useRef<AuthUserSummary | null>(firebaseUser);
  firebaseUserRef.current = firebaseUser;

  const bootTimeRef = useRef<number>(Date.now());
  const hasStoredSessionRef = useRef<boolean>(readStoredSessionId() !== null);
  const authFlowInFlightRef = useRef<boolean>(false);

  const bindFirebaseAuthUser = useCallback(
    (fbUser: AuthUserSummary, explicitName?: string, forcedRole?: RoleId): Account => {
      const cleanEmail = (fbUser.email ?? '').trim().toLowerCase();
      const currentList = accountsRef.current;
      const existing = currentList.find(
        (a) => a.authUid === fbUser.uid || (cleanEmail && a.email.toLowerCase() === cleanEmail)
      );

      const now = Date.now();
      let resolved: Account;
      if (existing) {
        let nextRole: RoleId = existing.role;
        // Preserve admin promotions regardless of which Google portal the user signed in with.
        if (existing.role === 'admin') {
          nextRole = 'admin';
        } else if (forcedRole === 'officer') {
          nextRole = 'officer';
        } else if (forcedRole === 'student') {
          nextRole = 'student';
        } else if (existing.role === 'visitor' && isStudentEmail(cleanEmail)) {
          nextRole = 'student';
        }

        const nextStaff = nextRole === 'admin' || nextRole === 'officer';
        resolved = {
          ...existing,
          authUid: fbUser.uid,
          role: nextRole,
          staff: nextStaff,
          name: explicitName?.trim() || fbUser.displayName || existing.name || guessNameFromEmail(cleanEmail),
          lastLoginAt: now,
        };
      } else {
        const inferredRole: RoleId =
          forcedRole ?? (isStudentEmail(cleanEmail) ? 'student' : 'visitor');
        resolved = {
          id: fbUser.uid,
          authUid: fbUser.uid,
          name: explicitName?.trim() || fbUser.displayName || guessNameFromEmail(cleanEmail),
          email: cleanEmail || `${fbUser.uid}@visitor.local`,
          role: inferredRole,
          staff: inferredRole === 'officer' || inferredRole === 'admin',
          createdAt: now,
          lastLoginAt: now,
        };
      }

      setAccounts((prev) => {
        const idx = prev.findIndex((a) => a.id === resolved.id);
        if (idx === -1) return [...prev, resolved];
        const next = [...prev];
        next[idx] = resolved;
        return next;
      });
      hasStoredSessionRef.current = true;
      setCurrentId(resolved.id);
      writeStoredSessionId(resolved.id);
      saveUserAccountToFirebase(resolved);
      saveUserSessionToFirebase(resolved.id);
      return resolved;
    },
    []
  );

  useEffect(() => {
    let active = true;
    seedDatabaseToFirebase()
      .catch(() => {})
      .finally(() => {
        if (active) setRemoteAccountsLoaded(true);
      });

    const unsubAccounts = listenToUserAccounts((remoteAccounts: FirebaseAccountRecord[]) => {
      if (!active) return;
      if (remoteAccounts.length > 0) {
        setAccounts((prev) => {
          const byId = new Map<string, Account>();
          for (const demo of DEMO_ACCOUNTS) {
            byId.set(demo.id, demo);
          }
          for (const item of remoteAccounts) {
            byId.set(item.id, {
              id: item.id,
              authUid: item.authUid,
              name: item.name,
              email: item.email,
              role: item.role,
              staff: item.staff,
              createdAt: item.createdAt,
              lastLoginAt: item.lastLoginAt,
            });
          }
          for (const local of prev) {
            if (!byId.has(local.id)) {
              byId.set(local.id, local);
            }
          }
          return Array.from(byId.values());
        });
      }
      setRemoteAccountsLoaded(true);
    });

    const unsubRoles = listenToRoleGrants((remoteRoles) => {
      if (!active) return;
      if (remoteRoles.grantsVersion !== GRANTS_VERSION) {
        const upgradedGrants = { ...DEFAULT_GRANTS };
        const upgradedActionGrants = { ...DEFAULT_ACTION_GRANTS };
        setGrants(upgradedGrants);
        setActionGrants(upgradedActionGrants);
        saveRoleGrantsToFirebase(upgradedGrants, upgradedActionGrants, GRANTS_VERSION);
        return;
      }
      setGrants(normalizeGrants(remoteRoles.grants));
      setActionGrants(normalizeActionGrants(remoteRoles.actionGrants));
    });

    const unsubSession = listenToUserSession((session) => {
      if (!active) return;
      if (firebaseUserRef.current) return;
      if (!hasStoredSessionRef.current || session.updatedAt > bootTimeRef.current) {
        hasStoredSessionRef.current = true;
        setCurrentId(session.currentAccountId);
        writeStoredSessionId(session.currentAccountId);
      }
    });

    const unsubAuth = subscribeAuthState((fbUser) => {
      if (!active || authFlowInFlightRef.current) return;
      setFirebaseUser(fbUser);
    });

    return () => {
      active = false;
      unsubAccounts();
      unsubRoles();
      unsubSession();
      unsubAuth();
    };
  }, []);

  // Bind signed-in Firebase Auth user once remote accounts have hydrated.
  useEffect(() => {
    if (!firebaseUser || !remoteAccountsLoaded) return;
    bindFirebaseAuthUser(firebaseUser);
  }, [firebaseUser, remoteAccountsLoaded, bindFirebaseAuthUser]);

  const account = useMemo(
    () => accounts.find((a) => a.id === currentId) ?? accounts[0],
    [accounts, currentId]
  );
  const role = account.role;

  const can = useCallback(
    (c: Capability) => {
      if (ROLE_CAPS[role].includes(c)) return true;
      return (GRANTABLE as readonly string[]).includes(c)
        ? actionGrants[c as Grantable].includes(role)
        : false;
    },
    [role, actionGrants]
  );

  const setActionGrant = useCallback(
    (right: Grantable, target: RoleId, allowed: boolean) => {
      setActionGrants((prev) => {
        const cur = prev[right];
        const next = allowed ? [...new Set([...cur, target])] : cur.filter((r) => r !== target);
        const updated = { ...prev, [right]: next };
        saveRoleGrantsToFirebase(grants, updated, GRANTS_VERSION);
        return updated;
      });
    },
    [grants]
  );

  const canPage = useCallback((p: PageId) => grants[role].includes(p), [grants, role]);

  const setGrant = useCallback(
    (target: RoleId, page: PageId, allowed: boolean) => {
      setGrants((prev) => {
        if (LOCKED[target].includes(page)) return prev;
        const cur = prev[target];
        const next = allowed ? [...new Set([...cur, page])] : cur.filter((p) => p !== page);
        const updated = { ...prev, [target]: next };
        saveRoleGrantsToFirebase(updated, actionGrants, GRANTS_VERSION);
        return updated;
      });
    },
    [actionGrants]
  );

  const isLocked = useCallback((target: RoleId, page: PageId) => LOCKED[target].includes(page), []);

  const switchAccount = useCallback((id: string) => {
    if (firebaseUserRef.current) {
      signOutFromFirebase().catch(() => {});
      setFirebaseUser(null);
    }
    hasStoredSessionRef.current = true;
    setCurrentId(id);
    writeStoredSessionId(id);
    saveUserSessionToFirebase(id);
  }, []);

  const updateAccount = useCallback(
    (patch: Partial<Pick<Account, 'name' | 'email'>>) => {
      if (patch.name && firebaseUserRef.current) {
        updateFirebaseProfileName(patch.name);
      }
      setAccounts((prev) =>
        prev.map((a) => {
          if (a.id !== currentId) return a;
          const updated: Account = { ...a, ...patch };
          saveUserAccountToFirebase(updated);
          return updated;
        })
      );
    },
    [currentId]
  );

  const assignRoleByEmail = useCallback(
    (input: { email: string; role: RoleId; name?: string }): Account => {
      const cleanEmail = input.email.trim().toLowerCase();
      const existing = accountsRef.current.find((a) => a.email.toLowerCase() === cleanEmail);
      const isStaffRole = input.role === 'officer' || input.role === 'admin';

      if (existing) {
        const updated: Account = {
          ...existing,
          name: input.name?.trim() || existing.name,
          role: input.role,
          staff: isStaffRole,
        };
        setAccounts((prev) => prev.map((a) => (a.id === existing.id ? updated : a)));
        saveUserAccountToFirebase(updated);
        return updated;
      }

      const created: Account = {
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: input.name?.trim() || guessNameFromEmail(cleanEmail),
        email: cleanEmail,
        role: input.role,
        staff: isStaffRole,
        createdAt: Date.now(),
      };
      setAccounts((prev) => [...prev, created]);
      saveUserAccountToFirebase(created);
      return created;
    },
    []
  );

  const updateAccountRole = useCallback((id: string, nextRole: RoleId) => {
    const isStaffRole = nextRole === 'officer' || nextRole === 'admin';
    setAccounts((prev) =>
      prev.map((a) => {
        if (a.id !== id) return a;
        const updated: Account = { ...a, role: nextRole, staff: isStaffRole };
        saveUserAccountToFirebase(updated);
        return updated;
      })
    );
  }, []);

  const signInGoogle = useCallback(
    async (portal: GooglePortal): Promise<Account> => {
      const requiredDomain = portal === 'staff' ? STAFF_GOOGLE_DOMAIN : STUDENT_GOOGLE_DOMAIN;
      const roleLabel = portal === 'staff' ? 'Staff' : 'Student';
      authFlowInFlightRef.current = true;
      try {
        const user = await signInWithFirebaseGoogle(requiredDomain, roleLabel);
        setFirebaseUser(user);
        const forcedRole: RoleId = portal === 'staff' ? 'officer' : 'student';
        return bindFirebaseAuthUser(user, undefined, forcedRole);
      } finally {
        authFlowInFlightRef.current = false;
      }
    },
    [bindFirebaseAuthUser]
  );

  const signOutAuth = useCallback(async () => {
    await signOutFromFirebase();
    setFirebaseUser(null);
    hasStoredSessionRef.current = true;
    setCurrentId('acc-visitor');
    writeStoredSessionId('acc-visitor');
    saveUserSessionToFirebase('acc-visitor');
  }, []);

  const resetGrants = useCallback(() => {
    const nextGrants = { ...DEFAULT_GRANTS };
    const nextActionGrants = { ...DEFAULT_ACTION_GRANTS };
    setGrants(nextGrants);
    setActionGrants(nextActionGrants);
    saveRoleGrantsToFirebase(nextGrants, nextActionGrants, GRANTS_VERSION);
  }, []);

  const value: Auth = {
    account,
    accounts,
    firebaseUser,
    isFirebaseAuthenticated: firebaseUser !== null,
    switchAccount,
    updateAccount,
    assignRoleByEmail,
    updateAccountRole,
    signInGoogle,
    signOutAuth,
    role,
    userName: account.name,
    email: account.email,
    grants,
    setGrant,
    resetGrants,
    actionGrants,
    setActionGrant,
    can,
    canPage,
    isLocked,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

/** Declarative gate so no screen scatters `role === 'admin'` checks. */
export function Can({
  cap,
  children,
  fallback = null,
}: {
  cap: Capability;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { can } = useAuth();
  return <>{can(cap) ? children : fallback}</>;
}
