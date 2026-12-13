/**
 * Added lifts in a session's `slots` (docs/contracts/gym.md, "Added lifts in `slots`", 1.9). The
 * bundled catalogue is still empty, so `isCatalogLift` answers for two synthetic ids here.
 */
jest.mock('../../src/shared/gym/library', () => ({
  ...jest.requireActual('../../src/shared/gym/library'),
  isCatalogLift: (id: string) => id === 'test-hinge-lift' || id === 'leg-press' || id === 'test-row-lift',
}));

import { MAX_SLOTS, SlotOutcome, SlotOutcomes } from '../../src/shared/schemas';

const plan = [
  { exerciseId: 'leg-press', order: 1, outcome: 'done' },
  { exerciseId: 'chest-press', order: null, outcome: 'skipped', reason: 'time' },
];
const issues = (value: unknown) => {
  const r = SlotOutcomes.safeParse(value);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};

describe('added slots', () => {
  it('an added catalogue lift, done or skipped, is accepted beside the plan slots, and keeps `added`', () => {
    const slots = [...plan, { exerciseId: 'test-hinge-lift', order: 2, outcome: 'done', added: true }, { exerciseId: 'test-row-lift', order: null, outcome: 'skipped', reason: 'equipment_busy', added: true }];
    const parsed = SlotOutcomes.parse(slots);
    expect(parsed[2]).toEqual({ exerciseId: 'test-hinge-lift', order: 2, outcome: 'done', added: true });
    expect(parsed[3].added).toBe(true);
    // A plan slot may still say added: false, or leave it out
    expect(SlotOutcome.parse({ ...plan[0], added: false }).added).toBe(false);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['an id outside the catalogue', { exerciseId: 'not-a-lift', order: 2, outcome: 'done', added: true }, 'exerciseId'],
    ['a plan slot id, even a catalogue one', { exerciseId: 'leg-press', order: 2, outcome: 'done', added: true }, 'exerciseId'],
    ['done_later', { exerciseId: 'test-hinge-lift', order: 2, outcome: 'done_later', added: true }, 'outcome'],
    ['swapped', { exerciseId: 'test-hinge-lift', order: 2, outcome: 'swapped', reason: 'preference', added: true }, 'outcome'],
    ['added: "yes"', { exerciseId: 'test-hinge-lift', order: 2, outcome: 'done', added: 'yes' }, 'added'],
    ['done without an order', { exerciseId: 'test-hinge-lift', outcome: 'done', added: true }, 'order'],
    ['skipped without a reason', { exerciseId: 'test-hinge-lift', order: null, outcome: 'skipped', added: true }, 'reason'],
  ])('refuses %s', (_label, slot, field) => {
    const r = SlotOutcome.safeParse(slot);
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues.map((i) => i.path[0])).toContain(field);
      // Messages name the field, never the value
      expect(JSON.stringify(r.error.issues)).not.toContain('not-a-lift');
    }
  });

  it('ids stay unique across plan and added slots, and orders too; the cap stays 20', () => {
    expect(issues([{ exerciseId: 'test-row-lift', order: 1, outcome: 'done', added: true }, { exerciseId: 'test-row-lift', order: 2, outcome: 'done', added: true }])).toContain('1.exerciseId');
    expect(issues([...plan, { exerciseId: 'test-row-lift', order: 1, outcome: 'done', added: true }])).toContain('2.order');
    expect(MAX_SLOTS).toBe(20);
  });
});
