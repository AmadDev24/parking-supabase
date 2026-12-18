import { useMemo, useState } from 'react';
import { Card, SectionTitle, Button, Field, Modal, cx, inputClass, Empty } from '../ui/primitives';
import { deliver } from '../notify/notify';
import {
  useAuth,
  ROLES,
  STAFF_GOOGLE_DOMAIN,
  STUDENT_GOOGLE_DOMAIN,
  guessNameFromEmail,
  type Account,
  type RoleId,
} from '../auth/roles';

const ROLE_TONE: Record<string, string> = {
  admin: 'bg-primary/15 text-primary',
  officer: 'bg-info/15 text-info',
  student: 'bg-success/15 text-success',
};

function roleLabel(role: RoleId): string {
  return ROLES.find((r) => r.id === role)?.label ?? role;
}

function fmtDate(ts: number) {
  return new Date(ts).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' });
}

export function Users() {
  const { account: currentAccount, role, accounts, assignRoleByEmail, updateAccountRole } = useAuth();
  const managedUsers = useMemo(
    () => accounts.filter((a) => a.role === 'admin' || a.role === 'officer' || a.role === 'student'),
    [accounts]
  );

  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [newRole, setNewRole] = useState<RoleId>('admin');
  const [q, setQ] = useState('');
  const [managing, setManaging] = useState<Account | null>(null);
  const [manageRole, setManageRole] = useState<RoleId>('officer');

  const trimmed = email.trim().toLowerCase();
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
  const existingMatch = accounts.find((u) => u.email.toLowerCase() === trimmed);

  const rows = useMemo(
    () =>
      managedUsers
        .filter(
          (u) =>
            !q ||
            u.name.toLowerCase().includes(q.toLowerCase()) ||
            u.email.toLowerCase().includes(q.toLowerCase()) ||
            roleLabel(u.role).toLowerCase().includes(q.toLowerCase())
        )
        .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name)),
    [managedUsers, q]
  );

  function saveByEmail() {
    if (!emailValid || role !== 'admin') return;
    const assigned = assignRoleByEmail({
      email: trimmed,
      name: name.trim() || guessNameFromEmail(trimmed),
      role: newRole,
    });
    deliver({
      kind: 'success',
      title: existingMatch ? 'Role updated' : 'Account role assigned',
      body: `${assigned.email} is now ${roleLabel(assigned.role)}.`,
    });
    setOpen(false);
    setEmail('');
    setName('');
    setNewRole('admin');
  }

  function openManage(target: Account) {
    setManaging(target);
    setManageRole(target.role);
  }

  function saveManagedRole() {
    if (!managing || role !== 'admin') return;
    updateAccountRole(managing.id, manageRole);
    deliver({
      kind: 'success',
      title: 'Role updated',
      body: `${managing.email} is now ${roleLabel(manageRole)}.`,
    });
    setManaging(null);
  }

  const adminCount = managedUsers.filter((u) => u.role === 'admin').length;
  const staffCount = managedUsers.filter((u) => u.role === 'officer').length;
  const studentCount = managedUsers.filter((u) => u.role === 'student').length;

  return (
    <div className="space-y-4 lg:space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ['Admins', String(adminCount), 'text-primary'],
          ['Staff', String(staffCount), 'text-info'],
          ['Students', String(studentCount), 'text-success'],
        ].map(([k, v, tone]) => (
          <Card key={k}>
            <p className="text-label text-textMuted">{k}</p>
            <p className={cx('mt-1 tabular text-h1', tone)}>{v}</p>
          </Card>
        ))}
      </div>

      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-border px-4 py-4 sm:flex-row sm:items-center sm:px-6">
          <div className="min-w-0">
            <h3 className="text-h3 text-text">Accounts & role assignments</h3>
            <p className="mt-0.5 text-caption text-textMuted">
              Grant <span className="text-textFaint">Admin</span> or{' '}
              <span className="text-textFaint">Staff</span> roles to any{' '}
              <span className="text-textFaint">@{STAFF_GOOGLE_DOMAIN}</span> or{' '}
              <span className="text-textFaint">@{STUDENT_GOOGLE_DOMAIN}</span> email.
            </p>
          </div>
          <input
            className={cx(inputClass, 'sm:ml-auto sm:max-w-[220px]')}
            placeholder="Search name, email, or role…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Button variant="primary" onClick={() => setOpen(true)}>
            Assign role by email
          </Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse">
            <thead>
              <tr className="border-b border-border text-left">
                {['Name', 'Email', 'Role', 'Created', ''].map((h) => (
                  <th
                    key={h}
                    className="whitespace-nowrap px-4 py-3 text-label font-medium text-textFaint first:pl-6 last:pr-6"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr
                  key={u.id}
                  className="border-b border-border/60 last:border-0 hover:bg-surfaceRaised/50"
                  style={{ height: 52 }}
                >
                  <td className="whitespace-nowrap px-4 pl-6 text-body text-text">{u.name}</td>
                  <td className="px-4 text-caption text-textMuted">
                    <span className="block max-w-[240px] truncate" title={u.email}>
                      {u.email}
                    </span>
                  </td>
                  <td className="px-4">
                    <span
                      className={cx(
                        'whitespace-nowrap rounded px-2 py-0.5 text-caption font-medium',
                        ROLE_TONE[u.role] ?? 'bg-surfaceRaised text-textMuted'
                      )}
                    >
                      {roleLabel(u.role)}
                    </span>
                  </td>
                  <td className="tabular whitespace-nowrap px-4 text-caption text-textFaint">
                    {fmtDate(u.createdAt)}
                  </td>
                  <td className="whitespace-nowrap px-4 pr-6 text-right">
                    <Button size="sm" variant="ghost" onClick={() => openManage(u)}>
                      Manage
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <Empty>No accounts match that search.</Empty>}
      </Card>

      <Card>
        <SectionTitle>How accounts are recognised</SectionTitle>
        <ul className="space-y-3 text-body text-textMuted">
          <li className="flex flex-wrap gap-x-2 border-l-2 border-textFaint pl-3">
            <span className="text-text">Visitor</span>
            <span className="text-textFaint">
              — guest access without sign-in. Shows live parking availability percentage only.
            </span>
          </li>
          <li className="flex flex-wrap gap-x-2 border-l-2 border-success pl-3">
            <span className="text-text">Student</span>
            <span className="text-textFaint">
              — signs in via Google with @{STUDENT_GOOGLE_DOMAIN}. Sees availability and peak hour time graphs.
            </span>
          </li>
          <li className="flex flex-wrap gap-x-2 border-l-2 border-info pl-3">
            <span className="text-text">Staff</span>
            <span className="text-textFaint">
              — lecturers & office staff signing in via Google with @{STAFF_GOOGLE_DOMAIN}.
            </span>
          </li>
          <li className="flex flex-wrap gap-x-2 border-l-2 border-primary pl-3">
            <span className="text-text">Admin</span>
            <span className="text-textFaint">
              — assigned here to any @{STAFF_GOOGLE_DOMAIN} or @{STUDENT_GOOGLE_DOMAIN} email. Manages calendar events, hardware sensor history, and user roles.
            </span>
          </li>
        </ul>
      </Card>

      {open && (
        <Modal
          title="Assign role by email"
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={saveByEmail} disabled={!emailValid}>
                {existingMatch ? 'Update role' : 'Assign role'}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Field
              label="Email"
              hint={
                existingMatch
                  ? `Existing account (${existingMatch.name}) — saving updates their role to ${roleLabel(newRole)}.`
                  : `Enter any @${STAFF_GOOGLE_DOMAIN} or @${STUDENT_GOOGLE_DOMAIN} email.`
              }
            >
              <input
                className={inputClass}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setName('');
                }}
                placeholder={`name@${STAFF_GOOGLE_DOMAIN} or name@${STUDENT_GOOGLE_DOMAIN}`}
                type="email"
                autoComplete="off"
              />
            </Field>

            <Field label="Name" hint="Optional — defaults to a guess from the email.">
              <input
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  existingMatch?.name || (emailValid ? guessNameFromEmail(trimmed) : 'Full name')
                }
              />
            </Field>

            <Field label="Role" hint="Admins can grant Admin or Staff access to any university email.">
              <select
                className={inputClass}
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as RoleId)}
              >
                {ROLES.filter((r) => r.id !== 'visitor').map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </Modal>
      )}

      {managing && (
        <Modal
          title={`Manage role — ${managing.name}`}
          onClose={() => setManaging(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setManaging(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={saveManagedRole}
                disabled={managing.id === currentAccount.id && manageRole !== 'admin'}
              >
                Save role
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <p className="text-caption text-textMuted">{managing.email}</p>
            <Field
              label="Assigned role"
              hint={
                managing.id === currentAccount.id && manageRole !== 'admin'
                  ? 'You cannot remove your own Admin role while signed in.'
                  : 'Changes take effect immediately and persist across Google sign-ins.'
              }
            >
              <select
                className={inputClass}
                value={manageRole}
                onChange={(e) => setManageRole(e.target.value as RoleId)}
              >
                {ROLES.filter((r) => r.id !== 'visitor').map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </Modal>
      )}
    </div>
  );
}
