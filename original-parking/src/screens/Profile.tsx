import { useState } from 'react';
import { useAuth, ROLES, PAGES, type RoleId } from '../auth/roles';
import { AuthModal } from '../auth/AuthModal';
import { Button, Card, Field, Modal, cx, inputClass } from '../ui/primitives';
import { deliver } from '../notify/notify';

const ROLE_TONE: Record<RoleId, string> = {
  visitor: 'bg-surfaceRaised text-textMuted',
  student: 'bg-success/15 text-success',
  officer: 'bg-info/15 text-info',
  admin: 'bg-primary/15 text-primary',
};

export function Profile() {
  const {
    account,
    accounts,
    isFirebaseAuthenticated,
    switchAccount,
    updateAccount,
    signOutAuth,
    grants,
  } = useAuth();
  const [editing, setEditing] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [name, setName] = useState(account.name);
  const [email, setEmail] = useState(account.email);

  const roleMeta = ROLES.find((r) => r.id === account.role);
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  function save() {
    if (!emailValid) return;
    updateAccount({ name: name.trim() || account.name, email: email.trim().toLowerCase() });
    deliver({ kind: 'success', title: 'Profile updated', body: 'Your account details were saved.' });
    setEditing(false);
  }

  function openEdit() {
    setName(account.name);
    setEmail(account.email);
    setEditing(true);
  }

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* Identity */}
      <Card className="min-w-0">
        <div className="flex flex-col items-center gap-5 text-center sm:flex-row sm:items-start sm:text-left">
          <div className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-primary/15 text-[32px] font-semibold text-primary">
            {account.name.slice(0, 1).toUpperCase()}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              <h1 className="truncate text-h1 text-text">{account.name}</h1>
              <span
                className={cx(
                  'shrink-0 rounded-full px-2.5 py-1 text-label font-medium uppercase',
                  ROLE_TONE[account.role]
                )}
              >
                {roleMeta?.label}
              </span>
            </div>
            <p className="mt-1 truncate text-body text-textMuted" title={account.email}>
              {account.email}
            </p>
            <p className="mt-1 text-caption text-textFaint">{roleMeta?.note}</p>

            <div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
              <Button variant="primary" onClick={() => setAuthModalOpen(true)}>
                {isFirebaseAuthenticated ? 'Switch Google account' : 'Sign in with Google'}
              </Button>
              {isFirebaseAuthenticated && (
                <Button
                  variant="subtle"
                  onClick={() => {
                    signOutAuth()
                      .then(() =>
                        deliver({
                          kind: 'info',
                          title: 'Signed out',
                          body: 'Switched back to Guest visitor mode.',
                        })
                      )
                      .catch(() => {});
                  }}
                >
                  Sign out
                </Button>
              )}
              <Button variant="subtle" onClick={openEdit}>
                Edit profile
              </Button>
              <Button variant="ghost" onClick={() => setSwitching(true)}>
                Demo switcher
              </Button>
            </div>
          </div>
        </div>
      </Card>

      {/* Account switcher — enabled in both local and deployed builds */}
      {switching && (
        <Modal
          title="Switch account"
          onClose={() => setSwitching(false)}
          footer={
            <Button variant="ghost" onClick={() => setSwitching(false)}>
              Close
            </Button>
          }
        >
          <p className="mb-4 text-caption text-textMuted">
            Demo mode — switch between accounts to preview each role.
          </p>
          <ul className="space-y-2">
            {accounts.map((a) => {
              const current = a.id === account.id;
              const label = ROLES.find((r) => r.id === a.role)?.label ?? a.role;
              return (
                <li key={a.id}>
                  <button
                    onClick={() => {
                      switchAccount(a.id);
                      setSwitching(false);
                      const first = PAGES.find((p) => grants[a.role].includes(p.id));
                      deliver({
                        kind: 'success',
                        title: `Signed in as ${a.name}`,
                        body: first ? `Opening ${first.label}.` : undefined,
                      });
                    }}
                    className={cx(
                      'flex w-full items-center gap-3 rounded-md border px-3 py-3 text-left transition-colors',
                      current
                        ? 'border-primary/50 bg-primary/10'
                        : 'border-border bg-surfaceRaised hover:border-borderStrong'
                    )}
                  >
                    <span
                      className={cx(
                        'grid h-9 w-9 shrink-0 place-items-center rounded-full text-body font-semibold',
                        ROLE_TONE[a.role]
                      )}
                    >
                      {a.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body text-text">{a.name}</span>
                      <span className="block truncate text-caption text-textFaint">{a.email}</span>
                    </span>
                    <span className="shrink-0 text-caption text-textMuted">{label}</span>
                    {current && (
                      <span className="shrink-0 text-caption text-primary">current</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </Modal>
      )}

      {/* Edit */}
      {editing && (
        <Modal
          title="Edit profile"
          onClose={() => setEditing(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={save} disabled={!emailValid}>
                Save changes
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Field label="Name">
              <input
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
              />
            </Field>
            <Field
              label="Email"
              hint={
                emailValid
                  ? 'Used to identify your profile.'
                  : 'Enter a valid email address.'
              }
            >
              <input
                className={inputClass}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
              />
            </Field>
            <p className="rounded-md border border-border bg-surfaceRaised px-3 py-2 text-caption text-textMuted">
              Role is assigned by an admin on the Users page and cannot be changed from here.
            </p>
          </div>
        </Modal>
      )}

      {/* Google Sign-In modal */}
      {authModalOpen && <AuthModal onClose={() => setAuthModalOpen(false)} />}
    </div>
  );
}