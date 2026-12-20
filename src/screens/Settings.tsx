import { useState } from 'react';
import { useStore } from '../api/store';
import { Button, Card, Field, SectionTitle, Switch, cx, inputClass } from '../ui/primitives';
import { deliver } from '../notify/notify';

export function Settings() {
  const { snapshot, capacity, setLotCapacity } = useStore();
  const [capInput, setCapInput] = useState<string | null>(null);
  const cap = capInput ?? String(capacity);
  const [notifyOpen, setNotifyOpen] = useState(true);
  const [notifyFull, setNotifyFull] = useState(true);
  const [cooldown, setCooldown] = useState('10');
  const [openAt, setOpenAt] = useState('15');

  /** Same payload shape the real FCM message will carry — data included. */
  function testNotification(kind: 'opened' | 'full' | 'threshold') {
    const thresholdFree = Math.round(capacity * (Number(openAt) / 100));
    if (kind === 'opened') {
      deliver({
        kind: 'lot_opened',
        title: `${thresholdFree} slots now free`,
        body: 'A space opened up at the hostel lot. Tap for details.',
        data: { lot_id: 'blok-a', free: thresholdFree, event: 'lot_opened' },
      });
    } else if (kind === 'full') {
      deliver({
        kind: 'lot_full',
        title: 'The lot is now full',
        body: 'Arriving students will be redirected to the overflow lot.',
        data: { lot_id: 'blok-a', free: 0, event: 'lot_full' },
      });
    } else {
      deliver({
        kind: 'info',
        title: `Test: ${openAt}% threshold`,
        body: `This is what a student sees when free slots pass ${thresholdFree} bays.`,
        data: { lot_id: 'blok-a', threshold: Number(openAt), event: 'threshold_test' },
      });
    }
  }

  return (
    <div className="space-y-4 lg:space-y-6">
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <Card>
          <SectionTitle>Lot capacity</SectionTitle>
          <div className="space-y-4">
            <Field label="Bays in this lot" hint="Changing this re-scales free slots for everyone immediately.">
              <input
                className={inputClass}
                type="number"
                min={1}
                value={cap}
                onChange={(e) => setCapInput(e.target.value)}
              />
            </Field>
            <p className="rounded-md border border-border bg-surfaceRaised px-3 py-2 text-caption text-textMuted">
              Currently {snapshot.occupancy} occupied · {snapshot.free} free ·{' '}
              {Math.round((snapshot.occupancy / capacity) * 100)}% full
            </p>
            <Button
              variant="primary"
              onClick={() => {
                const parsedCap = Number(cap);
                if (!Number.isFinite(parsedCap) || parsedCap < 1) return;
                setLotCapacity(parsedCap);
                setCapInput(null);
                deliver({
                  kind: 'success',
                  title: 'Capacity saved',
                  body: `The lot now reports ${Math.round(parsedCap)} bays.`,
                });
              }}
            >
              Save capacity
            </Button>
          </div>
        </Card>

        <Card>
          <SectionTitle>Notification thresholds</SectionTitle>
          <div className="space-y-4">
            <Field
              label="Tell students when free slots reach"
              hint={`${Math.round(capacity * (Number(openAt) / 100))} bays at ${openAt}% of capacity.`}
            >
              <select className={inputClass} value={openAt} onChange={(e) => setOpenAt(e.target.value)}>
                {['10', '15', '20', '25', '30'].map((v) => (
                  <option key={v} value={v}>
                    {v}% of capacity
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Cooldown between alerts" hint="Prevents flapping when cars enter and exit repeatedly.">
              <select className={inputClass} value={cooldown} onChange={(e) => setCooldown(e.target.value)}>
                <option value="5">5 minutes</option>
                <option value="10">10 minutes</option>
                <option value="15">15 minutes</option>
                <option value="30">30 minutes</option>
              </select>
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                onClick={() => deliver({ kind: 'success', title: 'Thresholds saved' })}
              >
                Save thresholds
              </Button>
              <Button onClick={() => testNotification('threshold')}>Send test</Button>
            </div>
          </div>
        </Card>
      </div>

      <Card>
        <SectionTitle
          right={<span className="text-caption text-textFaint">delivered as a toast in this prototype</span>}
        >
          Notifications
        </SectionTitle>

        <div className="flex items-start justify-between gap-4 border-b border-border py-4">
          <div className="min-w-0">
            <div className="text-body text-text">Alert students when a lot opens up</div>
            <div className="mt-0.5 text-caption text-textMuted">
              Fires only when occupancy drops past the threshold after being full — never on every exit.
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => testNotification('opened')}
              disabled={!notifyOpen}
            >
              Send test
            </Button>
            <Switch on={notifyOpen} onChange={setNotifyOpen} label="Alert when a lot opens up" />
          </div>
        </div>

        <div className="flex items-start justify-between gap-4 border-b border-border py-4">
          <div className="min-w-0">
            <div className="text-body text-text">Alert when the lot becomes full</div>
            <div className="mt-0.5 text-caption text-textMuted">
              Useful for redirecting arriving students to the overflow lot.
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => testNotification('full')}
              disabled={!notifyFull}
            >
              Send test
            </Button>
            <Switch on={notifyFull} onChange={setNotifyFull} label="Alert when the lot becomes full" />
          </div>
        </div>

        <div className="flex items-start justify-between gap-4 py-4">
          <div className="min-w-0">
            <div className="text-body text-text">Require a reason for manual corrections</div>
            <div className="mt-0.5 text-caption text-textMuted">
              Locked on. The audit log is the only way to explain a wrong number later.
            </div>
          </div>
          <Switch on disabled onChange={() => {}} label="Require a reason (locked)" />
        </div>

        <p className="mt-2 rounded-md border border-border bg-surfaceRaised px-3 py-2 text-caption text-textFaint">
          Test buttons send through the same{' '}
          <span className="tabular text-textMuted">deliver()</span> seam the real push will use, so the
          payload shape is exercised, not just the visuals.
        </p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <Card>
          <SectionTitle>Danger zone</SectionTitle>
          <p className="text-body text-textMuted">
            Resetting the lot clears every event and correction for this lot. Only do this at the start
            of a semester, with the lot verified empty.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="danger"
              onClick={() =>
                deliver({
                  kind: 'danger',
                  title: 'Destructive action blocked',
                  body: 'Prototype only — this would clear the event log.',
                })
              }
            >
              Clear event log…
            </Button>
            <Button variant="ghost">Export all data</Button>
          </div>
        </Card>

        <Card>
          <SectionTitle>Data feed</SectionTitle>
          <dl className="space-y-3">
            {[
              ['Mode', 'Live simulator, real clock'],
              ['Backfilled history', '14 days'],
              ['Sensor model', 'Entry + exit counters only'],
              ['Occupancy source', 'Replayed event log'],
            ].map(([k, v]) => (
              <div
                key={k}
                className="flex items-baseline justify-between gap-4 border-b border-border pb-2 last:border-0"
              >
                <dt className="text-body text-textMuted">{k}</dt>
                <dd className={cx('text-right text-caption text-text')}>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-caption text-textFaint">
            No per-bay sensors. The dashboard reports how many bays are free, never which bay is free.
          </p>
        </Card>
      </div>
    </div>
  );
}
