/**
 * "Add a lift" (lift library, gym.md "Lift library"): every catalogue lift not already in today's
 * session, by body area with a search, in two groups: the ones this gym can do and the rest (still
 * pickable). A lift with a tier note asks first; one that needs a rack with safeties asks about the
 * rack. Ported from app/src/features/gym/liftPicker.ts and LiftPickerSheet.tsx.
 */
import { useMemo, useState } from 'react';
import { canDo, hasFamily, type EquipmentProfileValue } from '@nokaru/shared/gym';
import { EQUIPMENT_DATA } from '@nokaru/shared/gym/equipment-data';
import { catalogEntry } from '@nokaru/shared/gym/library';
import { BODY_AREAS, BODY_AREA_LABEL, CATALOGUE, liftInfo, type BodyArea, type Lift } from '../../data/gym';
import { Button, Empty, Input, Panel } from '../../ui/kit';
import { copy, fmt } from './copy';
import { candidatesFor, isSlot } from './draft';
import { SLOT_IDS } from './rules';

type Need = readonly [string, Record<string, unknown>];
const REQUIREMENTS = EQUIPMENT_DATA.requirements as unknown as Record<string, readonly Need[] | undefined>;
const FAMILY_NAMES = EQUIPMENT_DATA.families as unknown as Record<string, { name: string }>;

/** Lower-case, accents and punctuation folded (liftPicker.ts fold). */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export const matches = (l: Lift, words: string[]) => {
  if (words.length === 0) return true;
  const hay = `${fold(l.name)} ${fold(l.equipment)}`;
  return words.every((w) => hay.includes(w));
};

/** The families (by name) this gym lacks for a lift. */
export function missingEquipment(equipment: EquipmentProfileValue, id: string): string[] {
  return (REQUIREMENTS[id] ?? []).filter(([f, need]) => !hasFamily(equipment, f, need)).map(([f]) => FAMILY_NAMES[f]?.name ?? f);
}

const needsRackSafeties = (id: string) => (REQUIREMENTS[id] ?? []).some(([f, need]) => f === 'rack' && need.safeties === true);
const safetiesGated = (equipment: EquipmentProfileValue, id: string) => needsRackSafeties(id) && !hasFamily(equipment, 'rack', { safeties: true });

const patternOf = (id: string) => ((catalogEntry(id) as { pattern?: string } | null)?.pattern ?? '').split(' (')[0].trim();

/** The plan's own lifts for the same body area that this gym can do: what to pick instead of a gated lift. */
function alternativesFor(equipment: EquipmentProfileValue, id: string, hide: ReadonlySet<string>): Lift[] {
  const area = liftInfo(id)?.bodyArea;
  const slot = SLOT_IDS.find((s) => liftInfo(s)?.bodyArea === area && patternOf(s) === patternOf(id)) ??
    SLOT_IDS.find((s) => liftInfo(s)?.bodyArea === area);
  if (!slot) return [];
  return candidatesFor(slot)
    .filter((c) => c !== id && !hide.has(c) && canDo(equipment, c))
    .map((c) => liftInfo(c))
    .filter((l): l is Lift => l !== null);
}

type Step = { kind: 'list' } | { kind: 'tier'; id: string } | { kind: 'safeties'; id: string; answeredNo?: boolean } | { kind: 'keep'; id: string };

export function LiftPicker({
  open,
  onClose,
  equipment,
  gymName,
  hide,
  full,
  canKeep,
  onAdd,
  onKeep,
}: {
  open: boolean;
  onClose: () => void;
  equipment: EquipmentProfileValue;
  gymName: string | null;
  hide: ReadonlySet<string>;
  /** MAX_ADDED_LIFTS reached. */
  full: boolean;
  /** Kept lifts are on (liftLibrary) and the lift isn't kept yet. */
  canKeep: (id: string) => boolean;
  onAdd: (id: string, opts: { rackSafeties: boolean }) => void;
  onKeep: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<BodyArea | 'all'>('all');
  const [step, setStep] = useState<Step>({ kind: 'list' });
  const gym = gymName ?? copy['picker.gym.none'];
  const words = fold(query).split(' ').filter(Boolean);
  const { here, notSetUp } = useMemo(() => {
    const h: Lift[] = [];
    const n: Lift[] = [];
    for (const l of CATALOGUE) {
      if (hide.has(l.id) || isSlot(l.id)) continue;
      if (area !== 'all' && l.bodyArea !== area) continue;
      if (!matches(l, words)) continue;
      (canDo(equipment, l.id) ? h : n).push(l);
    }
    const byName = (a: Lift, b: Lift) => a.name.localeCompare(b.name);
    return { here: h.sort(byName), notSetUp: n.sort(byName) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hide, area, query, equipment]);

  const close = () => {
    setStep({ kind: 'list' });
    onClose();
  };
  const add = (id: string, rackSafeties = false) => {
    onAdd(id, { rackSafeties });
    if (canKeep(id)) setStep({ kind: 'keep', id });
    else close();
  };
  const pick = (id: string) => {
    if (safetiesGated(equipment, id)) return setStep({ kind: 'safeties', id });
    if (liftInfo(id)?.tierNote) return setStep({ kind: 'tier', id });
    add(id);
  };

  const row = (l: Lift, ok: boolean) => (
    <li key={l.id}>
      <button type="button" className="mv-pick" onClick={() => pick(l.id)} disabled={full}>
        <span className="mv-pick-name">{l.name}</span>
        <span className="mv-pick-sub">
          {l.bodyArea ? BODY_AREA_LABEL[l.bodyArea] : ''} · {l.equipment}
          {ok ? '' : ` · needs ${missingEquipment(equipment, l.id).join(', ').toLowerCase()}`}
        </span>
      </button>
    </li>
  );

  let body: React.ReactNode;
  let footer: React.ReactNode = null;
  if (step.kind === 'tier') {
    const name = liftInfo(step.id)?.name ?? step.id;
    body = (
      <div className="mv-ask">
        <h3 className="t-title">{fmt('tierNote.barbell.title', { lift: name })}</h3>
        <p>{copy['tierNote.barbell.body']}</p>
        <p className="muted">{copy['tierNote.barbell.breath']}</p>
      </div>
    );
    footer = (
      <>
        <Button onClick={() => setStep({ kind: 'list' })}>{copy['tierNote.barbell.other']}</Button>
        <Button tone="primary" onClick={() => add(step.id)}>
          {copy['tierNote.barbell.add']}
        </Button>
      </>
    );
  } else if (step.kind === 'safeties') {
    const name = liftInfo(step.id)?.name ?? step.id;
    const alts = alternativesFor(equipment, step.id, hide);
    body = (
      <div className="mv-ask">
        <h3 className="t-title">{fmt('picker.safeties.ask', { lift: name })}</h3>
        {step.answeredNo ? (
          <>
            <p>{copy['picker.safeties.instead']}</p>
            {alts.length ? <ul className="mv-pick-list">{alts.map((l) => row(l, true))}</ul> : <p className="muted">Nothing else for that movement here today.</p>}
          </>
        ) : (
          <p>Does the rack at {gym} have safeties that catch the bar?</p>
        )}
      </div>
    );
    footer = step.answeredNo ? (
      <Button onClick={() => setStep({ kind: 'list' })}>Back to the list</Button>
    ) : (
      <>
        <Button onClick={() => setStep({ ...step, answeredNo: true })}>No, or not sure</Button>
        <Button tone="primary" onClick={() => (liftInfo(step.id)?.tierNote ? setStep({ kind: 'tier', id: step.id }) : add(step.id, true))}>
          Yes, it does
        </Button>
      </>
    );
  } else if (step.kind === 'keep') {
    const name = liftInfo(step.id)?.name ?? step.id;
    body = (
      <div className="mv-ask">
        <h3 className="t-title">{fmt('keep.ask', { lift: name })}</h3>
        <p className="muted">It comes into every session after this one, with the plan’s sets. Stop it any time from the lift’s card or the lift library.</p>
      </div>
    );
    footer = (
      <>
        <Button onClick={close}>{copy['keep.today']}</Button>
        <Button
          tone="primary"
          onClick={() => {
            onKeep(step.id);
            close();
          }}
        >
          {copy['keep.keep']}
        </Button>
      </>
    );
  } else {
    body = (
      <>
        <Input type="search" aria-label={copy['picker.search']} placeholder={copy['picker.search']} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="mv-chips" role="group" aria-label="Body area">
          {(['all', ...BODY_AREAS] as const).map((a) => (
            <button key={a} type="button" aria-pressed={area === a} onClick={() => setArea(a)}>
              {a === 'all' ? 'All' : BODY_AREA_LABEL[a]}
            </button>
          ))}
        </div>
        {full ? <p className="note">Today’s session has 8 added lifts, the most it can hold.</p> : null}
        {here.length + notSetUp.length === 0 ? (
          <Empty
            title={query ? fmt('picker.empty', { query }) : 'No lifts here'}
            action={
              <Button
                onClick={() => {
                  setQuery('');
                  setArea('all');
                }}
              >
                Clear filters
              </Button>
            }
          >
            {copy['picker.empty.sub']}
          </Empty>
        ) : null}
        {here.length ? (
          <section aria-labelledby="pick-here">
            <h3 id="pick-here" className="t-section">
              {fmt('picker.group.here', { gym })}
            </h3>
            <ul className="mv-pick-list">{here.map((l) => row(l, true))}</ul>
          </section>
        ) : null}
        {notSetUp.length ? (
          <section aria-labelledby="pick-not">
            <h3 id="pick-not" className="t-section">
              {fmt('picker.group.notSetUp', { gym })}
            </h3>
            <p className="t-caption muted">{copy['picker.group.notSetUp.sub']}</p>
            <ul className="mv-pick-list">{notSetUp.map((l) => row(l, false))}</ul>
          </section>
        ) : null}
      </>
    );
  }

  return (
    <Panel open={open} onClose={close} title={copy['picker.title']} footer={footer} wide>
      {body}
    </Panel>
  );
}
