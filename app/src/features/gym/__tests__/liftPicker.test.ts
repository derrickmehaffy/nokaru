/** The "Add a lift" picker's list (lift library design, goal 2). Pure. */
import { PRESETS, canDo } from '@nokaru/shared';

import { addLift, createDraft } from '../draft';
import { ALL_LIFTS } from '../library';
import {
  alternativesFor,
  fold,
  gateEquipment,
  missingFamilies,
  needsRackSafeties,
  PICKER_FAMILIES,
  pickerList,
  safetiesGated,
  withEquipmentFor,
  withRackSafeties,
  withNotSetUpEquipment,
  withSafetyDowngrade,
  type PickerQuery,
} from '../liftPicker';

const q = (over: Partial<PickerQuery> = {}): PickerQuery => ({
  equipment: PRESETS['big-box'],
  query: '',
  area: 'all',
  family: 'any',
  hide: new Set(),
  ...over,
});
const ids = (l: { id: string }[]) => l.map((x) => x.id);

describe('pickerList', () => {
  it('lists every catalogue lift once, split by what the gym can do, each group by name', () => {
    const { here, notSetUp } = pickerList(q());
    expect(here.length + notSetUp.length).toBe(ALL_LIFTS.length);
    for (const l of here) expect(canDo(PRESETS['big-box'], l.id)).toBe(true);
    for (const l of notSetUp) expect(canDo(PRESETS['big-box'], l.id)).toBe(false);
    const names = here.map((l) => l.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it('a big-box gym has the dumbbell row and not the deadlift; a bodyweight one lists the deadlift as not set up', () => {
    expect(ids(pickerList(q()).here)).toContain('db-row');
    expect(ids(pickerList(q()).notSetUp)).toContain('barbell-deadlift');
    const bw = pickerList(q({ equipment: PRESETS.bodyweight }));
    expect(ids(bw.notSetUp)).toContain('barbell-deadlift');
    expect(ids(bw.here)).not.toContain('barbell-deadlift');
  });

  it('search matches every word against the name or the equipment, any case or accent', () => {
    const all = [...pickerList(q({ query: 'DEAD' })).here, ...pickerList(q({ query: 'DEAD' })).notSetUp];
    expect(ids(all)).toContain('barbell-deadlift');
    for (const l of all) expect(fold(`${l.name} ${l.equipment}`)).toContain('dead');
    const none = pickerList(q({ query: 'zzzz' }));
    expect(none.here.length + none.notSetUp.length).toBe(0);
  });

  it('the area chip lists only that body area; the equipment chip only lifts using that family', () => {
    const core = pickerList(q({ area: 'core' }));
    const coreAll = [...core.here, ...core.notSetUp];
    expect(coreAll.length).toBeGreaterThan(0);
    for (const l of coreAll) expect(l.bodyArea).toBe('core');
    const bb = pickerList(q({ family: 'barbell' }));
    for (const l of [...bb.here, ...bb.notSetUp]) expect(l.equipmentFamily).toContain('barbell');
    expect(PICKER_FAMILIES).toContain('barbell');
  });

  it("hides the session's lifts", () => {
    const { here, notSetUp } = pickerList(q({ hide: new Set(['db-row', 'leg-press']) }));
    expect(ids([...here, ...notSetUp])).not.toContain('db-row');
    expect(ids([...here, ...notSetUp])).not.toContain('leg-press');
  });
});

describe('the safeties gate (#753, #763; Security and the PM on #773)', () => {
  it('gates the back squat and bench press until the rack is known to catch the bar, and nothing else', () => {
    expect(needsRackSafeties('barbell-back-squat')).toBe(true);
    expect(needsRackSafeties('barbell-bench-press')).toBe(true);
    expect(needsRackSafeties('barbell-deadlift')).toBe(false);
    expect(safetiesGated(PRESETS['big-box'], 'barbell-back-squat')).toBe(true);
    expect(safetiesGated({ ...PRESETS['big-box'], barbell: {}, rack: { safeties: false } } as typeof PRESETS.bodyweight, 'barbell-bench-press')).toBe(true);
    expect(safetiesGated({ ...PRESETS['big-box'], barbell: {}, rack: { safeties: true } } as typeof PRESETS.bodyweight, 'barbell-bench-press')).toBe(false);
    expect(safetiesGated(PRESETS.bodyweight, 'barbell-deadlift')).toBe(false);
  });

  it('offers the plan’s lifts for the same movement this gym can do, not the session’s', () => {
    const squat = alternativesFor(PRESETS['big-box'], 'barbell-back-squat', new Set());
    expect(ids(squat)).toContain('leg-press');
    for (const l of squat) expect(canDo(PRESETS['big-box'], l.id)).toBe(true);
    expect(ids(alternativesFor(PRESETS['big-box'], 'barbell-back-squat', new Set(['leg-press'])))).not.toContain('leg-press');
    expect(ids(alternativesFor(PRESETS['big-box'], 'barbell-bench-press', new Set()))).toContain('chest-press');
  });
});

describe('a safeties downgrade mid-session (the PM, after QA 1 on #775)', () => {
  type Eq = typeof PRESETS.bodyweight;
  const safe = { ...PRESETS['big-box'], barbell: {}, rack: { safeties: true } } as Eq;
  const unsafe = { ...PRESETS['big-box'], barbell: {}, rack: { safeties: false } } as Eq;
  const noRack = { ...PRESETS['big-box'], barbell: {} } as Eq;

  it('safeties set to No (or Not sure) on the gym gate the lifts again at once', () => {
    const now = withSafetyDowngrade(safe, unsafe);
    expect(now.rack).toEqual({ safeties: false });
    expect(safetiesGated(now, 'barbell-back-squat')).toBe(true);
    expect(safetiesGated(now, 'barbell-bench-press')).toBe(true);
    // Nothing else of the session's copy changes
    expect({ ...now, rack: undefined }).toEqual({ ...safe, rack: undefined });
  });

  it('the rack removed from the gym takes it out of the session too', () => {
    const now = withSafetyDowngrade(safe, noRack);
    expect(now.rack).toBeUndefined();
    expect(safetiesGated(now, 'barbell-back-squat')).toBe(true);
    expect(canDo(now, 'barbell-back-squat')).toBe(false);
  });

  it('gateEquipment: a session whose gym row is gone fails closed (no rack); one with no gym keeps its copy', () => {
    expect(gateEquipment(safe, 'g-1', null).rack).toBeUndefined();
    expect(safetiesGated(gateEquipment(safe, 'g-1', null), 'barbell-back-squat')).toBe(true);
    expect(gateEquipment(safe, null, null)).toBe(safe);
    expect(gateEquipment(safe, 'g-1', unsafe).rack).toEqual({ safeties: false });
    expect(gateEquipment(safe, 'g-1', safe)).toBe(safe);
  });

  it('an upgrade waits for the next session; no gym, or no change, is the session’s copy itself', () => {
    expect(withSafetyDowngrade(unsafe, safe)).toBe(unsafe);
    expect(withSafetyDowngrade(noRack, safe)).toBe(noRack);
    expect(withSafetyDowngrade(safe, safe)).toBe(safe);
    expect(withSafetyDowngrade(safe, null)).toBe(safe);
  });
});

describe('Add it to the gym', () => {
  it("names the deadlift's missing family at a bodyweight gym; none where it's set up", () => {
    expect(missingFamilies(PRESETS.bodyweight, 'barbell-deadlift')).toEqual(['barbell']);
    expect(missingFamilies(PRESETS['big-box'], 'db-row')).toEqual([]);
  });

  it('never sets safeties: a rack is added with safeties off, and a rack without them keeps that (Security on #773)', () => {
    const eq = withEquipmentFor(PRESETS.bodyweight, 'barbell-back-squat', 'bodyweight');
    expect((eq as Record<string, { safeties?: boolean }>).rack?.safeties).not.toBe(true);
    expect(canDo(eq, 'barbell-back-squat')).toBe(false);
    // The barbell it also needs is added
    expect((eq as Record<string, unknown>).barbell).toBeDefined();
    const noSafeties = { ...PRESETS.bodyweight, barbell: {}, rack: { safeties: false } } as typeof PRESETS.bodyweight;
    const kept = withEquipmentFor(noSafeties, 'barbell-back-squat', null);
    expect((kept as Record<string, { safeties?: boolean }>).rack?.safeties).toBe(false);
    expect(canDo(kept, 'barbell-back-squat')).toBe(false);
  });

  it('only the user’s Yes marks the rack as catching the bar', () => {
    const noSafeties = { ...PRESETS.bodyweight, barbell: {}, rack: { safeties: false } } as typeof PRESETS.bodyweight;
    expect(canDo(withEquipmentFor(noSafeties, 'barbell-back-squat', null, { rackSafeties: true }), 'barbell-back-squat')).toBe(true);
    expect(canDo(withEquipmentFor(PRESETS.bodyweight, 'barbell-bench-press', 'bodyweight', { rackSafeties: true }), 'barbell-bench-press')).toBe(true);
    // A rack added by the Yes alone
    expect((withRackSafeties(PRESETS.bodyweight, null) as Record<string, { safeties?: boolean }>).rack?.safeties).toBe(true);
  });
  it('a lift the gym can already do leaves the equipment as it was', () => {
    expect(withEquipmentFor(PRESETS['big-box'], 'db-row', 'big-box')).toBe(PRESETS['big-box']);
  });
});

describe("a kept lift's Add equipment (QA 1 on #787)", () => {
  const NO_LAST_USED = { 'leg-press': null, 'chest-press': null, 'seated-row': null, 'lat-pulldown': null, 'seated-leg-curl': null, 'shoulder-press': null };
  const session = (id: string) => {
    const d = createDraft({ clientId: 'c0000000-0000-4000-8000-0000000000dd', sequenceNo: 4, localDate: '2026-11-29', now: 0, gym: null, lastUsed: NO_LAST_USED, last: {} });
    return addLift(d, id, { kept: true, notSetUp: true });
  };

  it('brings the lift in once this session can do it', () => {
    const out = withNotSetUpEquipment(session('barbell-deadlift'), 'barbell-deadlift', false);
    expect(out.equipment.barbell).toBeDefined();
    expect(out.added?.[0].notSetUp).toBeUndefined();
  });

  it('leaves it "not set up" when it still can’t: a lift that needs safeties, added without them', () => {
    const out = withNotSetUpEquipment(session('barbell-back-squat'), 'barbell-back-squat', false);
    expect(out.equipment.barbell).toBeDefined();
    expect(out.equipment.rack?.safeties).not.toBe(true);
    expect(out.added?.[0].notSetUp).toBe(true);
    // With the rack question's Yes it comes in
    expect(withNotSetUpEquipment(session('barbell-back-squat'), 'barbell-back-squat', true).added?.[0].notSetUp).toBeUndefined();
  });
});
