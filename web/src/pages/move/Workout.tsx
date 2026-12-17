/**
 * /move/workout: the live gym day on the web (app/src/features/gym/GymDayScreen.tsx). The whole
 * session on a wide screen with the lift being done large; one lift at a time on a phone. Logging is
 * keyboard first: Enter ticks the set, arrows or + and − step the numbers, the focus moves on.
 * The draft lives in localStorage (draft.ts), and End workout posts it as the app's toSessionInput.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { canDo, selectCardio, type EquipmentProfileValue } from '@nokaru/shared/gym';
import { WorkoutSessionInput } from '@nokaru/shared/schemas';
import { ApiError } from '../../data/api';
import { liftName } from '../../data/gym';
import { formatTime } from '../../data/dates';
import { useWrites } from '../../data/store';
import { Button, ButtonLink, ConfirmButton, Loading, Panel, Stepper, TextArea, useToast } from '../../ui/kit';
import { Icon } from '../../ui/Icon';
import { PageHead } from '../../ui/parts';
import { copy, EFFORT_ANCHORS, fmt, setsWord, SKIP_REASONS, type SkipReasonValue } from './copy';
import {
  addLift,
  cardioDone,
  currentKey,
  doAddedAnyway,
  doLater,
  doPlanLiftAnyway,
  doneSetCount,
  elapsedMinutes,
  exOf,
  FINISHER_MINUTES,
  inSessionIds,
  isPlanKey,
  isSlot,
  liftLabel,
  markKept,
  maxAddedLifts,
  PLAN_KEY_PREFIX,
  planLiftOf,
  planSwapOptions,
  planWeekOf,
  removeAddedLift,
  setsLeft,
  skipAddedLift,
  skipPlanLift,
  skipSlot,
  slotOrder,
  swapOptions,
  swapPlanLift,
  swapTo,
  tick,
  toSessionInput,
  WARMUP_MINUTES,
  type AddedLift,
  type CardioTimer,
  type GymDraft,
} from './draft';
import { LiftCard, liftRowStatus } from './LiftCard';
import { LiftPicker } from './LiftPicker';
import { lastWeights } from './rules';
import { clock, useGymDraft, useMoveData, useNow, usePhone, type MoveData } from './useMove';
import './move.css';

const MACHINE: Record<string, string> = { bike: 'bike', elliptical: 'elliptical', treadmill: 'treadmill' };

export function WorkoutPage() {
  const m = useMoveData();
  const g = useGymDraft(m);
  if (m.load.status === 'loading' || !m.userId) return <Loading label="Loading your workout" />;
  if (!g.draft) {
    return (
      <>
        <PageHead title="Workout" />
        <section className="empty-state" aria-labelledby="mv-none-h">
          <h2 id="mv-none-h" className="t-title">
            No workout in progress
          </h2>
          <p>Start the next session of your plan here, or see what it holds on Move first.</p>
          <Button tone="primary" icon="play" onClick={() => g.start(m.defaultGym)}>
            {copy['move.start']}
          </Button>
        </section>
        <p style={{ marginTop: 16 }}>
          <ButtonLink to="/move" icon="back">
            Back to Move
          </ButtonLink>
        </p>
      </>
    );
  }
  return <WorkoutView m={m} draft={g.draft} setDraft={g.setDraft} />;
}

type SetDraft = ReturnType<typeof useGymDraft>['setDraft'];

function WorkoutView({ m, draft, setDraft }: { m: MoveData; draft: GymDraft; setDraft: SetDraft }) {
  const { toast, fail } = useToast();
  const { create, remove, restore } = useWrites();
  const navigate = useNavigate();
  const phone = usePhone();
  const last = useMemo(() => lastWeights(m.sessions, draft.gymId), [m.sessions, draft.gymId]);
  const gymRow = m.gyms.find((x) => x.documentId === draft.gymId);
  const plates = draft.gymId ? (gymRow?.plates ?? null) : undefined;
  const cur = currentKey(draft);
  const [selected, setSelected] = useState<string | null>(null);
  const [focusReq, setFocusReq] = useState<{ k: string; i: number; n: number } | null>(null);
  const [picker, setPicker] = useState(false);
  const [swapFor, setSwapFor] = useState<string | null>(null);
  const [skipFor, setSkipFor] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const [saving, setSaving] = useState(false);
  const now = useNow(true);

  const slots = slotOrder(draft);
  const added = draft.added ?? [];
  const planKeys = (draft.plan?.lifts ?? []).map((l) => PLAN_KEY_PREFIX + l.key);
  // A plan day shows the plan's lifts instead of the six built-in slots (which are all off).
  const allKeys = [...(draft.plan ? planKeys : slots), ...added.map((a) => a.id)];
  const workable = (k: string) => {
    if (isPlanKey(k)) {
      const l = planLiftOf(draft, k);
      return Boolean(l && !l.skipped && !l.notSetUp);
    }
    if (isSlot(k)) return draft.exercises[k].exercise !== null && !draft.exercises[k].skippedForSession;
    const a = added.find((x) => x.id === k);
    return Boolean(a && !a.skipped && !a.notSetUp);
  };
  const big = selected && workable(selected) ? selected : (cur ?? allKeys.find(workable) ?? null);

  const update = (f: (d: GymDraft) => GymDraft) => setDraft(f);

  // Move the keyboard to the requested set once it's rendered.
  useEffect(() => {
    if (!focusReq) return;
    const row = document.querySelector<HTMLElement>(`[data-set="${CSS.escape(`${focusReq.k}-${focusReq.i}`)}"]`);
    const input = row?.querySelector<HTMLInputElement>('input') ?? row?.querySelector<HTMLButtonElement>('.mv-tick');
    if (input) {
      input.focus();
      row?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }, [focusReq]);

  const onTick = (k: string, i: number) => {
    const x = exOf(draft, k);
    const wasDone = x?.sets[i]?.done;
    const nd = tick(draft, k, i, Date.now());
    setDraft(nd);
    if (wasDone) return;
    // The next set: later in this lift, else the lift that's current now
    const same = exOf(nd, k)!.sets.findIndex((s, j) => j > i && !s.done);
    let target: { k: string; i: number } | null = same >= 0 ? { k, i: same } : null;
    if (!target) {
      const nk = currentKey(nd);
      const ni = nk ? exOf(nd, nk)!.sets.findIndex((s) => !s.done) : -1;
      if (nk && ni >= 0) target = { k: nk, i: ni };
    }
    if (target) {
      if (target.k !== k) setSelected(target.k);
      setFocusReq({ ...target, n: Date.now() });
    }
  };

  // Enter with nothing focused ticks the current set.
  const tickRef = useRef(onTick);
  tickRef.current = onTick;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented) return;
      const t = e.target as HTMLElement;
      if (t !== document.body && !t.classList.contains('main')) return;
      if (document.querySelector('dialog[open]')) return;
      const k = big;
      if (!k) return;
      const i = exOf(draft, k)?.sets.findIndex((s) => !s.done) ?? -1;
      if (i >= 0) {
        e.preventDefault();
        tickRef.current(k, i);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [big, draft]);

  // The rest ends: say what's next, once.
  const restLeft = draft.rest ? draft.rest.endAt - now : 0;
  useEffect(() => {
    if (draft.rest && restLeft <= 0) {
      setDraft((d) => ({ ...d, rest: null }));
      toast(fmt('rest.notif.done', { exercise: cur ? liftLabel(draft, cur) : copy['finisher.title'] }));
    }
  }, [restLeft, draft, cur, setDraft, toast]);

  // A cardio countdown that ran out is done at its planned minutes.
  useEffect(() => {
    for (const kind of ['warmup', 'finisher'] as const) {
      const t = draft[kind];
      if (t.endAt !== null && now >= t.endAt) setDraft((d) => ({ ...d, [kind]: cardioDone(d[kind], kind === 'warmup' ? WARMUP_MINUTES : FINISHER_MINUTES) }));
    }
  }, [now, draft, setDraft]);

  const keptRowFor = (id: string) => m.keptRows.find((r) => r.exerciseId === id);
  const keep = async (id: string) => {
    if (keptRowFor(id)) return;
    if (m.keptRows.length >= 20) return toast(copy['keep.full']);
    try {
      await create('kept-lifts', { exerciseId: id, addedAt: new Date().toISOString() });
      update((d) => markKept(d, id, true));
      toast(fmt('keep.kept', { lift: liftName(id) }));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'too_many_kept_lifts') toast(copy['keep.full']);
      else fail(e);
    }
  };
  const stopKeeping = async (id: string) => {
    const row = keptRowFor(id);
    if (!row) return;
    try {
      await remove('kept-lifts', row.documentId);
      update((d) => markKept(d, id, false));
      toast(fmt('lift.menu.stopAdding.done', { lift: liftName(id) }), {
        label: 'Undo',
        run: () => {
          restore('kept-lifts', row)
            .then(() => update((d) => markKept(d, id, true)))
            .catch(fail);
        },
      });
    } catch (e) {
      fail(e);
    }
  };

  const end = async () => {
    setSaving(true);
    const payload = toSessionInput(draft, Date.now(), { effort: m.effortOn });
    const check = WorkoutSessionInput.safeParse(payload);
    if (!check.success) {
      setSaving(false);
      fail(new Error(`${copy['lift.saveFailed']} (${check.error.issues.map((i) => i.path.join('.')).join(', ')})`));
      return;
    }
    try {
      await create('workout-sessions', payload as unknown as Record<string, unknown>);
      const done = doneSetCount(draft);
      const min = Math.max(1, Math.round((Date.now() - Date.parse(draft.startedAt)) / 60_000));
      setDraft(null);
      toast(`${copy['summary.title']} · ${min} min · ${done} ${setsWord(done)}`);
      void navigate({ to: '/move' });
    } catch (e) {
      setSaving(false);
      fail(e);
    }
  };

  const doneCount = doneSetCount(draft);
  const left = setsLeft(draft);
  const elapsed = now - Date.parse(draft.startedAt);
  const week = draft.plan ? draft.plan.planWeekNo : planWeekOf(draft);
  const gymLabel = draft.gymName ?? 'No gym set';
  const addedFull = added.length >= maxAddedLifts(draft);

  const card = (k: string) => {
    const pl = planLiftOf(draft, k);
    if (pl) {
      return (
        <LiftCard
          key={k}
          d={draft}
          k={k}
          current={k === big}
          last={last}
          plates={plates}
          update={update}
          onTick={onTick}
          onSwap={planSwapOptions(draft, k).length > 0 ? () => setSwapFor(k) : undefined}
          onSkip={!pl.sets.some((s) => s.done) ? () => setSkipFor(k) : undefined}
        />
      );
    }
    const slot = isSlot(k) ? draft.exercises[k] : null;
    const a = slot ? null : added.find((x) => x.id === k)!;
    return (
      <LiftCard
        key={k}
        d={draft}
        k={k}
        current={k === big}
        last={last}
        plates={plates}
        update={update}
        onTick={onTick}
        onSwap={slot && swapOptions(draft, k as never).length > 0 ? () => setSwapFor(k) : undefined}
        onLater={slot ? () => update((d) => doLater(d, k as never)) : undefined}
        onSkip={slot && !slot.sets.some((s) => s.done) ? () => update((d) => skipSlot(d, k as never, true)) : undefined}
        menu={a ? <AddedMenu a={a} kept={Boolean(keptRowFor(k))} liftLibrary={m.liftLibrary} onRemove={() => update((d) => removeAddedLift(d, k))} onSkip={() => setSkipFor(k)} onKeep={() => void keep(k)} onStop={() => void stopKeeping(k)} /> : null}
      />
    );
  };

  /** A lift that isn't the large one: its line, and a click makes it the one to do. */
  const row = (k: string) => {
    const pl = planLiftOf(draft, k);
    const slot = isSlot(k) ? draft.exercises[k] : null;
    const a = slot || pl ? null : added.find((x) => x.id === k)!;
    const name = liftLabel(draft, k);
    if (pl?.skipped) {
      return (
        <li key={k} className="mv-row is-off">
          <span>{fmt('lift.skip.today', { machine: name })}</span>
          <Button tone="ghost" onClick={() => update((d) => skipPlanLift(d, k, null))}>
            Bring back
          </Button>
        </li>
      );
    }
    if (pl?.notSetUp) {
      return (
        <li key={k} className="mv-row is-off">
          <span>
            {name} · {fmt('lift.notSetUp', { gym: draft.gymName ?? copy['picker.gym.none'] })}
            <span className="t-caption muted mv-block">{copy['lift.notSetUp.sub']}</span>
          </span>
          <span className="toolbar">
            {planSwapOptions(draft, k).length > 0 ? <Button onClick={() => setSwapFor(k)}>Swap</Button> : null}
            <Button tone="ghost" onClick={() => update((d) => doPlanLiftAnyway(d, k))}>
              {copy['lift.notSetUp.anyway']}
            </Button>
          </span>
        </li>
      );
    }
    if (slot && slot.exercise === null) {
      return (
        <li key={k} className="mv-row is-off">
          <span>{fmt('lift.skip.row', { machine: liftName(k) })}</span>
        </li>
      );
    }
    if ((slot && slot.skippedForSession) || (a && a.skipped)) {
      return (
        <li key={k} className="mv-row is-off">
          <span>{fmt('lift.skip.today', { machine: name })}</span>
          <Button tone="ghost" onClick={() => update((d) => (slot ? skipSlot(d, k as never, false) : skipAddedLift(d, k, null)))}>
            Bring back
          </Button>
        </li>
      );
    }
    if (a && a.notSetUp) {
      return (
        <li key={k} className="mv-row is-off">
          <span>
            {name} · {fmt('lift.notSetUp', { gym: draft.gymName ?? copy['picker.gym.none'] })}
            <span className="t-caption muted mv-block">{copy['lift.notSetUp.sub']}</span>
          </span>
          <span className="toolbar">
            <Button onClick={() => update((d) => doAddedAnyway(d, k))}>{copy['lift.notSetUp.anyway']}</Button>
            {keptRowFor(k) ? (
              <Button tone="ghost" onClick={() => void stopKeeping(k)}>
                {copy['lift.menu.stopAdding']}
              </Button>
            ) : null}
          </span>
        </li>
      );
    }
    const later = slot && draft.order && draft.order.indexOf(k as never) !== slots.indexOf(k as never);
    const status = liftRowStatus(draft, k);
    return (
      <li key={k} className={`mv-row${k === cur ? ' is-next' : ''}`}>
        <button
          type="button"
          className="mv-row-btn"
          onClick={() => {
            setSelected(k);
            update((d) => ({ ...d, focus: k }));
            const i = exOf(draft, k)!.sets.findIndex((s) => !s.done);
            setFocusReq({ k, i: Math.max(0, i), n: Date.now() });
          }}
        >
          <span className="mv-row-name">{name}</span>
          <span className="mv-row-status num">
            {status}
            {later ? ` · ${copy['lift.row.later']}` : ''}
            {k === cur ? ' · up next' : ''}
          </span>
        </button>
      </li>
    );
  };

  const workableKeys = allKeys.filter(workable);
  const bigIdx = big ? workableKeys.indexOf(big) : -1;
  const goto = (k: string) => {
    setSelected(k);
    const i = exOf(draft, k)!.sets.findIndex((s) => !s.done);
    setFocusReq({ k, i: Math.max(0, i), n: Date.now() });
  };

  const lifts = phone ? (
    <>
      <nav className="mv-strip" aria-label="Lifts in this workout">
        <ol>
          {workableKeys.map((k, n) => (
            <li key={k}>
              <button type="button" aria-current={k === big ? 'step' : undefined} onClick={() => goto(k)} aria-label={`${n + 1}: ${liftLabel(draft, k)}, ${liftRowStatus(draft, k)}`}>
                {n + 1}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      {big ? card(big) : <AllDone />}
      <div className="mv-pager">
        <Button icon="chevronLeft" disabled={bigIdx <= 0} onClick={() => goto(workableKeys[bigIdx - 1])}>
          Previous lift
        </Button>
        <Button disabled={bigIdx < 0 || bigIdx >= workableKeys.length - 1} onClick={() => goto(workableKeys[bigIdx + 1])}>
          Next lift <Icon name="chevronRight" size={18} />
        </Button>
      </div>
      {allKeys.some((k) => !workable(k)) ? <ul className="mv-rows">{allKeys.filter((k) => !workable(k)).map(row)}</ul> : null}
    </>
  ) : (
    <>
      {allKeys.map((k) => (k === big ? card(k) : <ul key={k} className="mv-rows">{row(k)}</ul>))}
      {!big ? <AllDone /> : null}
    </>
  );

  return (
    <div className="mv-page">
      <PageHead
        title={draft.plan ? `${draft.plan.planName} · ${draft.plan.dayName}` : `Week ${week} · Session ${draft.sequenceNo}`}
        sub={
          <>
            {draft.plan ? `Week ${week}${draft.plan.beyondPlan ? ' (the plan’s last week, again)' : ''} · ` : ''}
            {gymLabel} · started {formatTime(draft.startedAt)} · <span className="num">{clock(elapsed)}</span>
          </>
        }
        actions={
          <>
            {m.liftLibrary ? (
              <Button icon="plus" onClick={() => setPicker(true)} disabled={addedFull}>
                {copy['picker.title']}
              </Button>
            ) : null}
            <Button tone="primary" icon="stop" onClick={() => setEnding(true)}>
              {copy['lift.finish']}
            </Button>
          </>
        }
      />
      <div className="mv-workout">
        <div className="mv-main">
          <CardioCard kind="warmup" timer={draft.warmup} now={now} equipment={draft.equipment} onChange={(t) => update((d) => ({ ...d, warmup: t }))} />
          {lifts}
          <CardioCard kind="finisher" timer={draft.finisher} now={now} equipment={draft.equipment} onChange={(t) => update((d) => ({ ...d, finisher: t }))} />
        </div>
        <aside className="mv-side" aria-label="Workout">
          <section className="card mv-progress" aria-labelledby="mv-prog-h">
            <h2 id="mv-prog-h" className="t-section">
              This workout
            </h2>
            <p className="mv-prog-big">
              <span className="t-hero num">{doneCount}</span>
              <span className="muted"> of {doneCount + left} working {setsWord(doneCount + left)} done</span>
            </p>
            <div className="meter" role="meter" aria-label="Working sets done" aria-valuemin={0} aria-valuemax={doneCount + left} aria-valuenow={doneCount}>
              <span style={{ width: `${doneCount + left > 0 ? (doneCount / (doneCount + left)) * 100 : 0}%` }} />
            </div>
            <p className="t-caption muted">{copy['stop.summary']}.</p>
          </section>
          {draft.rest && restLeft > 0 ? (
            <RestBar
              left={restLeft}
              total={draft.rest.durationMs}
              next={cur ? liftLabel(draft, cur) : copy['finisher.title']}
              onAdd={(s) => update((d) => (d.rest ? { ...d, rest: { ...d.rest, endAt: d.rest.endAt + s * 1000, durationMs: Math.max(1000, d.rest.durationMs + s * 1000) } } : d))}
              onSkip={() => update((d) => ({ ...d, rest: null }))}
            />
          ) : null}
          {!phone ? (
            <section className="card mv-keys" aria-labelledby="mv-keys-h">
              <h2 id="mv-keys-h" className="t-section">
                Keyboard
              </h2>
              <dl>
                <dt>
                  <kbd>Enter</kbd>
                </dt>
                <dd>Tick the set; the focus moves to the next one</dd>
                <dt>
                  <kbd>↑</kbd> <kbd>↓</kbd> or <kbd>+</kbd> <kbd>−</kbd>
                </dt>
                <dd>Step the weight or the reps you’re in</dd>
                <dt>
                  <kbd>Tab</kbd>
                </dt>
                <dd>Weight, reps, tick, then the next set</dd>
              </dl>
            </section>
          ) : null}
          <div className="mv-side-acts">
            <ConfirmButton confirmLabel="Discard? Nothing is saved." onConfirm={() => {
              setDraft(null);
              toast('Session discarded');
              void navigate({ to: '/move' });
            }}>
              {copy['lift.discard']}
            </ConfirmButton>
          </div>
        </aside>
      </div>

      <LiftPicker
        open={picker}
        onClose={() => setPicker(false)}
        equipment={draft.equipment}
        gymName={draft.gymName}
        hide={inSessionIds(draft)}
        full={addedFull}
        canKeep={(id) => m.liftLibrary && !keptRowFor(id)}
        onAdd={(id, { rackSafeties }) => {
          update((d) => {
            const equipment: EquipmentProfileValue = rackSafeties ? { ...d.equipment, rack: { ...(d.equipment.rack ?? {}), safeties: true } } : d.equipment;
            return addLift({ ...d, equipment }, id, { last, defaultUnit: m.defaultUnit });
          });
          toast(`${liftName(id)} added to today`);
          setSelected(id);
        }}
        onKeep={(id) => void keep(id)}
      />

      <SwapPanel draft={draft} slot={swapFor} onClose={() => setSwapFor(null)} onPick={(id) => {
        if (!swapFor) return;
        update((d) => (isPlanKey(swapFor) ? swapPlanLift(d, swapFor, id, last) : swapTo(d, swapFor as never, id, last)));
        setSwapFor(null);
        toast(`Swapped to ${liftName(id)}`);
      }} />

      <SkipPanel id={skipFor} name={skipFor ? liftLabel(draft, skipFor) : ''} onClose={() => setSkipFor(null)} onSkip={(reason) => {
        if (!skipFor) return;
        const label = liftLabel(draft, skipFor);
        update((d) => (isPlanKey(skipFor) ? skipPlanLift(d, skipFor, reason) : skipAddedLift(d, skipFor, reason)));
        toast(`${label} skipped today`);
        setSkipFor(null);
      }} />

      <Panel
        open={ending}
        onClose={() => setEnding(false)}
        title={copy['lift.finish']}
        footer={
          <>
            <Button onClick={() => setEnding(false)}>{copy['lift.finish.no']}</Button>
            <Button tone="primary" busy={saving} onClick={() => void end()}>
              {copy['lift.finish']}
            </Button>
          </>
        }
      >
        <p>
          <span className="num">{doneCount}</span> working {setsWord(doneCount)} done in <span className="num">{Math.max(1, Math.round(elapsed / 60_000))}</span> min.
        </p>
        {left > 0 ? <p className="note">{fmt('lift.finish.confirm', { n: left, setsWord: setsWord(left) })}</p> : null}
        {m.effortOn ? <EffortPicker value={draft.effort} onChange={(v) => update((d) => ({ ...d, effort: v }))} /> : null}
        <div className="field">
          <label htmlFor="mv-notes">Notes</label>
          <TextArea id="mv-notes" maxLength={500} value={draft.notes} onChange={(e) => update((d) => ({ ...d, notes: e.target.value }))} aria-describedby="mv-notes-hint" />
          <p className="field-hint" id="mv-notes-hint">
            Optional, up to 500 characters.
          </p>
        </div>
      </Panel>
    </div>
  );
}

function AllDone() {
  return (
    <div className="card mv-alldone">
      <h2 className="t-title">Every lift is done</h2>
      <p className="muted">Do the finisher if you like, then End workout.</p>
    </div>
  );
}

function AddedMenu({ a, kept, liftLibrary, onRemove, onSkip, onKeep, onStop }: { a: AddedLift; kept: boolean; liftLibrary: boolean; onRemove: () => void; onSkip: () => void; onKeep: () => void; onStop: () => void }) {
  const started = a.sets.some((s) => s.done);
  return (
    <>
      {started ? (
        <Button tone="ghost" onClick={onSkip}>
          Skip today
        </Button>
      ) : (
        <>
          <Button tone="ghost" onClick={onSkip}>
            Skip today
          </Button>
          <Button tone="ghost" onClick={onRemove}>
            Remove from today
          </Button>
        </>
      )}
      {liftLibrary ? (
        kept ? (
          <Button tone="ghost" onClick={onStop}>
            {copy['lift.menu.stopAdding']}
          </Button>
        ) : (
          <Button tone="ghost" onClick={onKeep}>
            Keep for later sessions
          </Button>
        )
      ) : null}
    </>
  );
}

function RestBar({ left, total, next, onAdd, onSkip }: { left: number; total: number; next: string; onAdd: (s: number) => void; onSkip: () => void }) {
  return (
    <section className="card mv-rest" aria-label={copy['rest.bar.title']}>
      <div className="mv-rest-top">
        <span className="t-label muted">{copy['rest.bar.title']}</span>
        <span className="t-headline num" role="timer" aria-live="off">
          {clock(left)}
        </span>
      </div>
      <div className="meter" aria-hidden="true">
        <span style={{ width: `${Math.max(0, Math.min(100, (left / total) * 100))}%` }} />
      </div>
      <p className="t-caption muted mv-rest-next">{fmt('rest.bar.next', { exercise: next })}</p>
      <div className="toolbar">
        <Button onClick={() => onAdd(-15)}>
          −15 s
        </Button>
        <Button onClick={() => onAdd(30)}>
          +30 s
        </Button>
        <Button tone="ghost" onClick={onSkip}>
          Skip rest
        </Button>
      </div>
    </section>
  );
}

function CardioCard({ kind, timer, now, equipment, onChange }: { kind: 'warmup' | 'finisher'; timer: CardioTimer; now: number; equipment: EquipmentProfileValue; onChange: (t: CardioTimer) => void }) {
  const planned = kind === 'warmup' ? WARMUP_MINUTES : FINISHER_MINUTES;
  const sel = selectCardio({ equipment, kind });
  const machine = sel.equipment ? (MACHINE[sel.equipment] ?? copy['cardio.fallback']) : copy['cardio.fallback'];
  const title = kind === 'warmup' ? copy['warmup.title'] : copy['finisher.title'];
  const body = kind === 'warmup' ? fmt('warmup.body', { min: planned, machine }) : fmt('finisher.body', { min: planned, machine });
  const id = `mv-cardio-${kind}`;
  const running = timer.endAt !== null && timer.doneMinutes === null;
  return (
    <section className={`card mv-cardio${timer.doneMinutes !== null ? ' is-done' : ''}`} aria-labelledby={id}>
      <div className="mv-cardio-text">
        <h2 id={id} className="t-title">
          {title}
        </h2>
        <p className="muted">{body}</p>
      </div>
      {timer.doneMinutes !== null ? (
        <div className="mv-cardio-acts">
          <Stepper label="Minutes" value={timer.doneMinutes} min={0} max={90} onChange={(v) => onChange({ ...timer, doneMinutes: v })} />
          <Button tone="ghost" icon="undo" onClick={() => onChange({ endAt: null, startedAt: null, doneMinutes: null })}>
            Not done
          </Button>
        </div>
      ) : running ? (
        <div className="mv-cardio-acts">
          <span className="t-headline num" role="timer">
            {clock(timer.endAt! - now)}
          </span>
          <Button onClick={() => onChange(cardioDone(timer, elapsedMinutes(timer, now)))}>{copy['cardio.stop']}</Button>
          <Button tone="primary" icon="check" onClick={() => onChange(cardioDone(timer, planned))}>
            {copy['cardio.markDone']}
          </Button>
        </div>
      ) : (
        <div className="mv-cardio-acts">
          <Button icon="play" onClick={() => onChange({ endAt: Date.now() + planned * 60_000, startedAt: Date.now(), doneMinutes: null })}>
            Start {planned}:00
          </Button>
          <Button icon="check" onClick={() => onChange(cardioDone(timer, planned))}>
            {copy['cardio.markDone']}
          </Button>
        </div>
      )}
    </section>
  );
}

function EffortPicker({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <fieldset className="mv-effort">
      <legend>{copy['effort.question']}</legend>
      <p className="field-hint">{copy['effort.hint']} 0 is nothing at all, 10 the hardest you can imagine.</p>
      <div className="mv-effort-row">
        {Array.from({ length: 11 }, (_, n) => (
          <button key={n} type="button" aria-pressed={value === n} onClick={() => onChange(value === n ? null : n)}>
            <span className="num">{n}</span>
            {EFFORT_ANCHORS[n] ? <span className="mv-effort-anchor"><span className="sr-only">, </span>{EFFORT_ANCHORS[n]}</span> : null}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function SwapPanel({ draft, slot, onClose, onPick }: { draft: GymDraft; slot: string | null; onClose: () => void; onPick: (id: string) => void }) {
  const options = slot && isSlot(slot) ? swapOptions(draft, slot) : slot && isPlanKey(slot) ? planSwapOptions(draft, slot) : [];
  return (
    <Panel open={slot !== null} onClose={onClose} title={slot ? `Instead of ${liftLabel(draft, slot)}` : 'Swap'}>
      {options.length === 0 ? (
        <p>{copy['lift.swap.none']}</p>
      ) : (
        <ul className="mv-pick-list">
          {options.map((id) => (
            <li key={id}>
              <button type="button" className="mv-pick" onClick={() => onPick(id)}>
                <span className="mv-pick-name">{liftName(id)}</span>
                <span className="mv-pick-sub">{canDo(draft.equipment, id) ? 'At this gym' : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function SkipPanel({ id, name, onClose, onSkip }: { id: string | null; name: string; onClose: () => void; onSkip: (r: SkipReasonValue) => void }) {
  const [reason, setReason] = useState<SkipReasonValue>('equipment_busy');
  return (
    <Panel
      open={id !== null}
      onClose={onClose}
      title={id ? `Skip ${name} today` : 'Skip'}
      footer={
        <>
          <Button onClick={onClose}>{copy['lift.finish.no']}</Button>
          <Button tone="primary" onClick={() => onSkip(reason)}>
            Skip today
          </Button>
        </>
      }
    >
      <fieldset className="mv-reasons">
        <legend>Why? It’s saved with the session.</legend>
        {SKIP_REASONS.map((r) => (
          <label key={r.value} className="mv-radio">
            <input type="radio" name="skip-reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} />
            {r.label}
          </label>
        ))}
      </fieldset>
    </Panel>
  );
}
