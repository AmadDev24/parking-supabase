import { useState } from 'react';
import {
  STAFF_GOOGLE_DOMAIN,
  STUDENT_GOOGLE_DOMAIN,
  useAuth,
  ROLES,
  type GooglePortal,
} from './roles';
import { formatFirebaseAuthError } from '../api/firebase';
import { deliver } from '../notify/notify';
import { Button, Modal } from '../ui/primitives';

function GoogleMark() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function AuthModal({ onClose }: { onClose: () => void }) {
  const { signInGoogle, switchAccount } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGoogleSignIn(portal: GooglePortal) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const signedIn = await signInGoogle(portal);
      deliver({
        kind: 'success',
        title: `Signed in as ${signedIn.name}`,
        body: `${ROLES.find((r) => r.id === signedIn.role)?.label ?? signedIn.role} access active.`,
      });
      onClose();
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  function handleContinueAsGuest() {
    switchAccount('acc-visitor');
    deliver({
      kind: 'info',
      title: 'Continuing as Visitor',
      body: 'Showing live parking availability percentage.',
    });
    onClose();
  }

  return (
    <Modal
      title="Sign in with Google"
      onClose={onClose}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" onClick={handleContinueAsGuest} disabled={busy}>
            Continue as Visitor
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-caption text-textMuted">
          Choose your university Google account to sign in. Visitors can continue without signing in
          to check live parking availability percentage.
        </p>

        {error && (
          <div className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-caption text-danger">
            {error}
          </div>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => handleGoogleSignIn('staff')}
            disabled={busy}
            className="flex min-h-[52px] w-full flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surfaceRaised px-3.5 py-2.5 text-left text-body text-text transition-colors duration-fast hover:border-borderStrong disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="flex items-center gap-2.5">
              <GoogleMark />
              <span>
                <span className="block font-medium">
                  {busy ? 'Connecting…' : 'Google Sign-In · Staff & Admin'}
                </span>
                <span className="block text-[11px] text-textFaint">
                  Lecturers, office staff, and selected admin accounts
                </span>
              </span>
            </span>
            <span className="rounded bg-info/15 px-2 py-0.5 text-[11px] font-medium text-info">
              @{STAFF_GOOGLE_DOMAIN}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleGoogleSignIn('student')}
            disabled={busy}
            className="flex min-h-[52px] w-full flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surfaceRaised px-3.5 py-2.5 text-left text-body text-text transition-colors duration-fast hover:border-borderStrong disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="flex items-center gap-2.5">
              <GoogleMark />
              <span>
                <span className="block font-medium">
                  {busy ? 'Connecting…' : 'Google Sign-In · Student'}
                </span>
                <span className="block text-[11px] text-textFaint">
                  Campus residents and students
                </span>
              </span>
            </span>
            <span className="rounded bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
              @{STUDENT_GOOGLE_DOMAIN}
            </span>
          </button>
        </div>

        <p className="rounded-md border border-border bg-surfaceRaised/60 px-3 py-2 text-caption text-textFaint">
          Admin accounts are assigned from the Users screen for either{' '}
          <span className="text-textMuted">@{STAFF_GOOGLE_DOMAIN}</span> or{' '}
          <span className="text-textMuted">@{STUDENT_GOOGLE_DOMAIN}</span>.
        </p>
      </div>
    </Modal>
  );
}
