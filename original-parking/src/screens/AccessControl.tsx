import { useState } from 'react';
import { useAuth, ROLES, PAGES, type PageId, type RoleId } from '../auth/roles';
import { Card, SectionTitle, Button, Switch, Modal } from '../ui/primitives';
import { deliver } from '../notify/notify';

/**
 * The permission matrix. One row per page, one column per role, one switch per
 * cell. Locked cells are explained rather than silently disabled — a dead switch
 * with no reason is the thing that makes admins distrust the screen.
 */
export function AccessControl() {
  const {
    grants,
    setGrant,
    resetGrants,
    isLocked,
    role,
    actionGrants,
    setActionGrant,
  } = useAuth();
  const [confirmReset, setConfirmReset] = useState(false);

  const readOnly = role !== 'admin';

  function toggle(target: RoleId, page: PageId, next: boolean) {
    setGrant(target, page, next);
    const pageLabel = PAGES.find((p) => p.id === page)?.label ?? page;
    const roleLabel = ROLES.find((r) => r.id === target)?.label ?? target;
    deliver({
      kind: next ? 'success' : 'info',
      title: `${pageLabel} ${next ? 'granted to' : 'removed from'} ${roleLabel}`,
      body: next
        ? `${roleLabel} will see this page in their navigation.`
        : `${roleLabel} loses access immediately.`,
    });
  }

  return (
    <div className="space-y-4 lg:space-y-6">
      {readOnly && (
        <Card className="border-warn/40 bg-warn/5">
          <p className="text-body text-warn">
            Access control is admin-only. You are previewing as{' '}
            {ROLES.find((r) => r.id === role)?.label} — the switches below are read-only.
          </p>
        </Card>
      )}

      {/* Matrix */}
      <Card padded={false}>
        <div className="flex flex-col gap-2 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <h3 className="text-h3 text-text">Page access by role</h3>
            <p className="mt-0.5 text-caption text-textMuted">
              Changes apply immediately to the navigation for that role.
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirmReset(true)} disabled={readOnly}>
              Reset to defaults
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className="px-5 py-3 text-left text-label font-medium text-textFaint sm:pl-6">Page</th>
                {ROLES.map((r) => (
                  <th key={r.id} className="px-3 py-3 text-center text-label font-medium text-textFaint">
                    {r.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PAGES.map((p) => (
                <tr key={p.id} className="border-b border-border/60 last:border-0" style={{ height: 56 }}>
                  <td className="px-5 py-2 sm:pl-6">
                    <div className="text-body text-text">{p.label}</div>
                    <div className="text-caption text-textFaint">{p.note}</div>
                  </td>
                  {ROLES.map((r) => {
                    const locked = isLocked(r.id, p.id);
                    const on = grants[r.id].includes(p.id);
                    return (
                      <td key={r.id} className="px-3 py-2">
                        <div className="flex flex-col items-center gap-1">
                          <Switch
                            size="sm"
                            on={on}
                            disabled={locked || readOnly}
                            label={`${p.label} for ${r.label}`}
                            onChange={(v) => toggle(r.id, p.id, v)}
                          />
                          {locked && (
                            <span
                              className="text-[10px] leading-tight text-textFaint"
                              title={
                                r.id === 'admin'
                                  ? 'Locked: an admin must always be able to reach this page and undo a mistake.'
                                  : 'Locked: every role needs one landing page.'
                              }
                            >
                              locked
                            </span>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Action rights — separate from page access */}
      <Card padded={false}>
        <div className="border-b border-border px-5 py-4 sm:px-6">
          <h3 className="text-h3 text-text">Editing rights</h3>
          <p className="mt-0.5 text-caption text-textMuted">
            Page access says who can <em>open</em> a page. These say who can <em>change</em> what is on
            it — an officer may read the calendar without being allowed to edit it.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className="px-5 py-3 text-left text-label font-medium text-textFaint sm:pl-6">
                  Right
                </th>
                {ROLES.map((r) => (
                  <th key={r.id} className="px-3 py-3 text-center text-label font-medium text-textFaint">
                    {r.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border/60 last:border-0" style={{ height: 64 }}>
                <td className="px-5 py-2 sm:pl-6">
                  <div className="text-body text-text">Edit campus calendar</div>
                  <div className="text-caption text-textFaint">
                    Add, remove and import calendar events
                  </div>
                </td>
                {ROLES.map((r) => {
                  const on = actionGrants['calendar.edit'].includes(r.id);
                  // Admin keeps it: revoking it would leave nobody able to fix a bad import.
                  const locked = r.id === 'admin';
                  return (
                    <td key={r.id} className="px-3 py-2">
                      <div className="flex flex-col items-center gap-1">
                        <Switch
                          size="sm"
                          on={on}
                          disabled={locked || readOnly}
                          label={`Edit calendar for ${r.label}`}
                          onChange={(v) => {
                            setActionGrant('calendar.edit', r.id, v);
                            deliver({
                              kind: v ? 'success' : 'info',
                              title: `${r.label} ${v ? 'can now edit' : 'can no longer edit'} the calendar`,
                            });
                          }}
                        />
                        {locked && <span className="text-[10px] leading-tight text-textFaint">locked</span>}
                      </div>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <Card>
          <SectionTitle>Role summary</SectionTitle>
          <ul className="space-y-3">
            {ROLES.map((r) => {
              const allowed = grants[r.id];
              return (
                <li key={r.id} className="border-b border-border pb-3 last:border-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-body text-text">{r.label}</span>
                    <span className="tabular text-caption text-textFaint">
                      {allowed.length} of {PAGES.length} pages
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {PAGES.filter((p) => allowed.includes(p.id)).map((p) => (
                      <span
                        key={p.id}
                        className="rounded bg-surfaceRaised px-1.5 py-0.5 text-[10px] text-textMuted"
                      >
                        {p.label}
                      </span>
                    ))}
                  </div>
                  {allowed.length === 0 && (
                    <span className="text-caption text-danger">No pages granted</span>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>

        <Card>
          <SectionTitle>Rules that cannot be changed</SectionTitle>
          <ul className="space-y-4 text-body text-textMuted">
            <li className="border-l-2 border-primary pl-3">
              <span className="text-text">Admin always keeps Access control and Settings.</span> Without
              it, one wrong toggle could lock every admin out permanently.
            </li>
            <li className="border-l-2 border-primary pl-3">
              <span className="text-text">Every role keeps one landing page.</span> Gate view stays granted
              to all four roles — a role with no pages would sign in to a blank app with no way back.
            </li>
            <li className="border-l-2 border-warn pl-3">
              <span className="text-text">Page access is not action access.</span> Hiding the Gate view
              does not grant or revoke the ability to correct a count — that stays with the officer and
              admin roles.
            </li>
          </ul>
        </Card>
      </div>

      {confirmReset && (
        <Modal
          title="Reset access to defaults?"
          onClose={() => setConfirmReset(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmReset(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  resetGrants();
                  setConfirmReset(false);
                  deliver({ kind: 'success', title: 'Access reset', body: 'All roles back to default page grants.' });
                }}
              >
                Reset everything
              </Button>
            </>
          }
        >
          <p className="text-body text-textMuted">
            Every role returns to its default page grants. Nobody is signed out. This does not affect
            anyone's ability to correct the count.
          </p>
        </Modal>
      )}
    </div>
  );
}
