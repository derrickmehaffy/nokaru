/**
 * Today (`/`): the day as an instrument panel. One bold moment (what's left of today's calories),
 * then quiet readouts that each let you act in place: meals by slot, water, steps, weight, the gym
 * and this week. The day-off switch sits in the header with the app's wording.
 */
import { useState } from 'react';
import { useWrites } from '../../data/store';
import { formatLong } from '../../data/dates';
import { Button, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { Hero } from './Hero';
import { Gym, Steps, Water, Weight } from './Instruments';
import { dayOffCopy, type Slot } from './logic';
import { LogMealPanel, Meals } from './Meals';
import { useToday } from './useToday';
import { Week } from './Week';
import './today.css';

function DayOffSwitch({ on, onToggle, busy }: { on: boolean; onToggle: () => void; busy: boolean }) {
  return (
    <button type="button" className="td-switch" aria-pressed={on} aria-describedby="td-dayoff-hint" onClick={onToggle} disabled={busy}>
      <span className="td-switch-track" aria-hidden="true">
        <span className="td-switch-knob" />
      </span>
      Day off
      <span id="td-dayoff-hint" className="sr-only">
        {on ? dayOffCopy['menu.hint.off'] : dayOffCopy['menu.hint']}
      </span>
    </button>
  );
}

export function Today() {
  const d = useToday();
  const { create, remove, restore } = useWrites();
  const { toast, fail } = useToast();
  const [logSlot, setLogSlot] = useState<Slot | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const tz = d.profile?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  const openLog = (slot: Slot | null) => {
    setLogSlot(slot);
    setLogOpen(true);
  };

  const setDayOff = async (off: boolean): Promise<void> => {
    setBusy(true);
    try {
      if (off && !d.dayOffRow) {
        const row = await create('day-offs', { localDate: d.today, note: null });
        toast(dayOffCopy['toast.marked'], { label: 'Undo', run: () => void remove('day-offs', row.documentId).catch(fail) });
      } else if (!off && d.dayOffRow) {
        const row = d.dayOffRow;
        await remove('day-offs', row.documentId);
        toast(dayOffCopy['toast.unmarked'], { label: 'Undo', run: () => void restore('day-offs', row).catch(fail) });
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="td">
      <PageHead
        title="Today"
        sub={
          <>
            {formatLong(d.today)}
            {d.dayOffRow ? <span className="td-off-line"> · {dayOffCopy['line.text']}</span> : null}
          </>
        }
        actions={
          <>
            <DayOffSwitch on={Boolean(d.dayOffRow)} busy={busy} onToggle={() => void setDayOff(!d.dayOffRow)} />
            <Button tone="primary" icon="plus" onClick={() => openLog(null)}>
              Log meal
            </Button>
          </>
        }
      />

      <div className="td-grid">
        <div className="td-col td-col-main">
          <div className="td-a-hero">
            <Hero meals={d.todayMeals} eaten={d.eaten} protein={d.protein} targets={d.targets} week={d.week} />
          </div>
          <div className="td-a-meals">
            <Meals meals={d.todayMeals} onLog={openLog} />
          </div>
          <div className="td-a-week">
            <Week days={d.days} today={d.today} targets={d.targets} />
          </div>
        </div>
        <div className="td-col td-col-side">
          <div className="td-a-water">
            <Water d={d} />
          </div>
          <div className="td-a-steps">
            <Steps d={d} />
          </div>
          <div className="td-a-weight">
            <Weight d={d} />
          </div>
          <div className="td-a-gym">
            <Gym d={d} />
          </div>
        </div>
      </div>

      <LogMealPanel open={logOpen} slot={logSlot} today={d.today} tz={tz} onClose={() => setLogOpen(false)} />
    </div>
  );
}
