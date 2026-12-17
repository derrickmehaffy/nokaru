/**
 * /move: the Move hub (app/src/app/(tabs)/move.tsx and MoveSummary.tsx). The next plan session as
 * Start will build it (preview.ts: the same builder, in memory), Start or Resume, recent gym
 * sessions, other workouts, and the way to the plan, the lift library and History.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { EXERCISE_LIBRARY, exerciseLoad, setsFor, weekOf, PLAN_WEEKS } from '@nokaru/shared/gym';
import { liftInfo, liftName, weightBasisOf, weightBasisText } from '../../data/gym';
import { formatTime, relativeDay } from '../../data/dates';
import { Button, ButtonLink, ConfirmButton, Empty, Loading, Select, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { ACTIVITY_LABEL, copy, fmt, setsWord } from './copy';
import { doneSetCount, isSlot, PLAN_KEY_PREFIX, planLiftOf, planWeekOf, prescription, setWeight, slotOrder, type GymDraft } from './draft';
import { ActivityPanel } from './ActivityPanel';
import { formatWeight, isStrength, sessionsNewestFirst, type GymRow } from './rules';
import { buildDraft, useGymDraft, useMoveData, type MoveData } from './useMove';
import './move.css';

export function MoveHub() {
  const m = useMoveData();
  const g = useGymDraft(m);
  const navigate = useNavigate();
  const { toast } = useToast();
  const [gymPick, setGymPick] = useState<string | null | undefined>(undefined);
  const [logging, setLogging] = useState(false);
  if (m.load.status === 'loading' || !m.userId) return <Loading label="Loading Move" />;
  if (m.load.status === 'error') return <Empty title="Couldn’t load your workouts" action={<Button onClick={m.load.retry}>Try again</Button>}>{m.load.error}</Empty>;

  const gym: GymRow | null = gymPick === undefined ? m.defaultGym : (m.gyms.find((x) => x.documentId === gymPick) ?? null);
  const plan = weekOf(m.nextSeq);
  const start = () => {
    g.start(gym);
    void navigate({ to: '/move/workout' });
  };

  return (
    <div className="mv-page">
      <PageHead
        title="Move"
        sub={`Week ${plan.beyondPlan ? `${PLAN_WEEKS}+` : plan.planWeek} of the plan · session ${plan.slotInWeek} of 3 this week`}
        actions={
          <>
            <ButtonLink to="/move/library" icon="gym">
              Lift library
            </ButtonLink>
            <ButtonLink to="/plans" icon="plan">
              Plans
            </ButtonLink>
            <ButtonLink to="/history" icon="history">
              History
            </ButtonLink>
          </>
        }
      />
      <div className="split">
        <div className="mv-col">
          {g.draft ? (
            <InProgress draft={g.draft} onResume={() => void navigate({ to: '/move/workout' })} onDiscard={() => {
              g.setDraft(null);
              toast('Session discarded');
            }} />
          ) : (
            <NextSession m={m} gym={gym} onGym={(id) => setGymPick(id)} onStart={start} />
          )}
        </div>
        <div className="mv-col sticky">
          <RecentSessions m={m} />
          <OtherWorkouts m={m} onLog={() => setLogging(true)} />
        </div>
      </div>
      <ActivityPanel open={logging} onClose={() => setLogging(false)} today={m.today} effortOn={m.effortOn} />
    </div>
  );
}

function InProgress({ draft, onResume, onDiscard }: { draft: GymDraft; onResume: () => void; onDiscard: () => void }) {
  const done = doneSetCount(draft);
  return (
    <section className="card mv-hero" aria-labelledby="mv-ip-h">
      <p className="t-section">In progress</p>
      <h2 id="mv-ip-h" className="t-headline">
        {draft.plan ? `${draft.plan.planName} · ${draft.plan.dayName}` : `Week ${planWeekOf(draft)} · Session ${draft.sequenceNo}`}
      </h2>
      <p className="muted">
        {draft.gymName ?? 'No gym set'} · started {formatTime(draft.startedAt)} · <span className="num">{done}</span> working {setsWord(done)} done
      </p>
      <div className="toolbar">
        <Button tone="primary" icon="play" onClick={onResume}>
          {copy['move.resume']}
        </Button>
        <ConfirmButton confirmLabel="Discard? Nothing is saved." onConfirm={onDiscard}>
          {copy['lift.discard']}
        </ConfirmButton>
      </div>
    </section>
  );
}

function NextSession({ m, gym, onGym, onStart }: { m: MoveData; gym: GymRow | null; onGym: (id: string | null) => void; onStart: () => void }) {
  const preview = useMemo(() => buildDraft(m, gym, 'preview'), [m, gym]);
  const plates = gym ? (gym.plates ?? null) : undefined;
  const planKeys = (preview.plan?.lifts ?? []).map((l) => PLAN_KEY_PREFIX + l.key);
  const keys = [...(preview.plan ? planKeys : slotOrder(preview)), ...(preview.added ?? []).map((a) => a.id)];
  const live = m.gyms.filter((x) => !(x as { deletedAt?: string | null }).deletedAt);
  const emptyGym = gym && Object.keys(gym.equipment ?? {}).length === 0;
  return (
    <section className="card mv-hero" aria-labelledby="mv-next-h">
      <p className="t-section">Next session</p>
      {preview.plan ? (
        <>
          <h2 id="mv-next-h" className="t-headline">
            {preview.plan.dayName}
          </h2>
          <p className="muted">
            {preview.plan.planName} · week {preview.plan.planWeekNo}
            {preview.plan.beyondPlan ? ' (its last week, again)' : ''} · {gym ? `at ${gym.name}` : 'no gym set'}
          </p>
        </>
      ) : (
        <>
          <h2 id="mv-next-h" className="t-headline">
            {fmt('move.next.card', { w: planWeekOf(preview) })}
          </h2>
          <p className="muted">
            Session {preview.sequenceNo} · about 50 min · {gym ? `at ${gym.name}` : 'no gym set'}
          </p>
        </>
      )}
      {live.length > 1 ? (
        <div className="field mv-gym-pick">
          <label htmlFor="mv-gym">Gym</label>
          <Select id="mv-gym" value={gym?.documentId ?? ''} onChange={(e) => onGym(e.target.value || null)}>
            {live.map((x) => (
              <option key={x.documentId} value={x.documentId}>
                {x.name}
              </option>
            ))}
            <option value="">No gym</option>
          </Select>
        </div>
      ) : null}
      {emptyGym ? (
        <p className="note">
          {gym!.name} has no equipment listed, so the plan picks moves that need none. Add its equipment in <a href="#/settings">Settings</a> to get its machines.
        </p>
      ) : null}
      <div className="table-wrap" tabIndex={0} role="region" aria-label="The lifts in the next session">
        <table className="data mv-plan">
          <caption className="sr-only">The lifts in the next session</caption>
          <thead>
            <tr>
              <th scope="col">Lift</th>
              <th scope="col">Sets</th>
              <th scope="col" className="r">
                Start at
              </th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => {
              const pl = planLiftOf(preview, k);
              const slot = isSlot(k) ? preview.exercises[k] : null;
              const a = slot || pl ? null : preview.added!.find((x) => x.id === k)!;
              const ex = slot ? slot.exercise : pl ? pl.exerciseId : k;
              if (!ex) {
                return (
                  <tr key={k}>
                    <td colSpan={3} className="muted">
                      {fmt('lift.skip.row', { machine: liftName(k) })}
                    </td>
                  </tr>
                );
              }
              const x = (slot ?? pl ?? a)!;
              const first = x.sets.findIndex((s) => !s.warmup);
              const w = first >= 0 ? setWeight(x, first) : 0;
              const basis = weightBasisText(weightBasisOf(ex, plates));
              const p = pl ? prescription(preview, k) : setsFor({ planWeek: planWeekOf(preview), exercise: k, lighterWeek: false });
              const reps = pl ? [pl.repMin, pl.repMax] : (liftInfo(ex)?.repRange ?? [10, 12]);
              const warm = x.sets.filter((s) => s.warmup).length;
              return (
                <tr key={k}>
                  <td>
                    <span className="mv-plan-name">{liftName(ex)}</span>
                    {pl?.notSetUp ? <span className="chip accent">{fmt('lift.notSetUp', { gym: gym?.name ?? copy['picker.gym.none'] })}</span> : null}
                    {a ? <span className="chip accent">{a.notSetUp ? fmt('lift.notSetUp', { gym: gym?.name ?? copy['picker.gym.none'] }) : copy['lift.added.kept.badge']}</span> : null}
                    {slot && ex !== k ? <span className="t-caption muted mv-block">Instead of {liftName(k)}</span> : null}
                    <span className="t-caption muted mv-block">{liftInfo(ex)?.equipment}</span>
                  </td>
                  <td>
                    <span className="num mv-nowrap">
                      {p.requiredSets}
                      {p.optionalSets ? `–${p.maxSets}` : ''} × {reps[0] === reps[1] ? reps[0] : reps.join('–')}
                    </span>
                    {warm ? <span className="t-caption muted mv-block">+ {warm} warm-up{warm > 1 ? 's' : ''}</span> : null}
                  </td>
                  <td className="r">
                    {w > 0 ? (
                      <>
                        {formatWeight(w)} {x.unit}
                        {basis ? <span className="t-caption muted mv-block">{basis}</span> : null}
                      </>
                    ) : (
                      <span className="muted t-caption">{exerciseLoad(ex) === 'bodyweight' ? 'Bodyweight' : exerciseLoad(ex) === 'band' ? 'Band' : 'You pick'}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="t-caption muted">
        Stop each set with {EXERCISE_LIBRARY.program.volumeRamp[planWeekOf(preview) <= 1 ? 0 : 1].rir.replace('-', '–')} reps left. Warm-up cardio first, an easy finisher last; 90 s rest between sets.
      </p>
      <div className="toolbar">
        <Button tone="primary" icon="play" onClick={onStart} className="mv-start">
          {copy['move.start']}
        </Button>
        <ButtonLink to="/plans">{copy['move.seePlan']}</ButtonLink>
      </div>
    </section>
  );
}

function RecentSessions({ m }: { m: MoveData }) {
  const recent = sessionsNewestFirst(m.sessions).slice(0, 6);
  return (
    <section className="card" aria-labelledby="mv-recent-h">
      <div className="card-head">
        <h2 id="mv-recent-h">Recent gym sessions</h2>
        <a href="#/history">See all</a>
      </div>
      {recent.length === 0 ? (
        <p className="muted">Your finished sessions show here.</p>
      ) : (
        <ul className="list">
          {recent.map((s) => {
            const working = s.sets.filter((x) => x.done && !x.warmup).length;
            const lifts = new Set(s.sets.filter((x) => x.done && !x.warmup).map((x) => x.swapId ?? x.exerciseId)).size;
            const min = s.endedAt ? Math.round((Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 60_000) : null;
            return (
              <li key={s.documentId}>
                <div className="main-col">
                  <div className="title">
                    Week {s.planWeek} · Session {s.sequenceNo}
                    {!isStrength(s) ? <span className="muted"> · nothing ticked</span> : null}
                  </div>
                  <div className="sub">
                    {relativeDay(s.localDate, m.today)} · {lifts} {lifts === 1 ? 'lift' : 'lifts'}
                    {s.effort != null ? ` · effort ${s.effort}` : ''}
                  </div>
                </div>
                <div className="figure">
                  <div>
                    {working} {setsWord(working)}
                  </div>
                  {min != null && min > 0 ? <div className="sub">{min} min</div> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function OtherWorkouts({ m, onLog }: { m: MoveData; onLog: () => void }) {
  const list = [...m.activities].sort((a, b) => (b.startedAt < a.startedAt ? -1 : 1)).slice(0, 5);
  return (
    <section className="card" aria-labelledby="mv-other-h">
      <div className="card-head">
        <h2 id="mv-other-h">Other workouts</h2>
        <Button tone="ghost" icon="plus" onClick={onLog} className="mv-small">
          Log a workout
        </Button>
      </div>
      {list.length === 0 ? (
        <p className="muted">Walks, rides, swims and the rest show here: log one, or they come in from Health Connect on the phone.</p>
      ) : (
        <ul className="list">
          {list.map((a) => (
            <li key={a.documentId}>
              <div className="main-col">
                <div className="title">{ACTIVITY_LABEL[a.type] ?? a.type}</div>
                <div className="sub">
                  {relativeDay(a.localDate, m.today)} · {formatTime(a.startedAt)}
                  {a.effort != null ? ` · effort ${a.effort}` : ''}
                </div>
              </div>
              <div className="figure">
                <div>{Math.round(a.movingSeconds / 60)} min</div>
                {a.distanceM ? <div className="sub">{(a.distanceM / 1000).toFixed(1)} km</div> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
