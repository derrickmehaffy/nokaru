/** The "Add a lift" picker's list (lift library design, goal 2). Pure. */
import { PRESETS, canDo } from '@nokaru/shared';

import { ALL_LIFTS } from '../library';
import { fold, missingFamilies, PICKER_FAMILIES, pickerList, withEquipmentFor, type PickerQuery } from '../liftPicker';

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

describe('Add it to the gym', () => {
  it("names the deadlift's missing family at a bodyweight gym; none where it's set up", () => {
    expect(missingFamilies(PRESETS.bodyweight, 'barbell-deadlift')).toEqual(['barbell']);
    expect(missingFamilies(PRESETS['big-box'], 'db-row')).toEqual([]);
  });

  it('adds what the lift needs, safeties included, so the gym can do it after', () => {
    const eq = withEquipmentFor(PRESETS.bodyweight, 'barbell-back-squat', 'bodyweight');
    expect(canDo(eq, 'barbell-back-squat')).toBe(true);
    expect((eq as Record<string, { safeties?: boolean }>).rack?.safeties).toBe(true);
    // A rack without safeties gets them, and its other values stay
    const noSafeties = { ...PRESETS.bodyweight, barbell: {}, rack: { safeties: false } };
    const fixed = withEquipmentFor(noSafeties as typeof PRESETS.bodyweight, 'barbell-back-squat', null);
    expect(canDo(fixed, 'barbell-back-squat')).toBe(true);
  });

  it('a lift the gym can already do leaves the equipment as it was', () => {
    expect(withEquipmentFor(PRESETS['big-box'], 'db-row', 'big-box')).toBe(PRESETS['big-box']);
  });
});
