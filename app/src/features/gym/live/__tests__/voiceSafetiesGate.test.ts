/**
 * Voice add_lift's safeties gate on its own (QA 1 on #792). Every safeties-gated catalogue lift also
 * has a tier note, which refuses it first, so here the back squat's note is taken away: only the
 * safeties gate, against the gym as it is now (gateEquipment), decides.
 */
import { PRESETS } from '@nokaru/shared';

import type { GymDraft } from '../../draft';
import { applyLiveCommands } from '../apply';
import { addLiftCmd, liveDraft, T0, uuid } from '../testing';

jest.mock('../../library', () => {
  const actual = jest.requireActual<typeof import('../../library')>('../../library');
  return {
    ...actual,
    liftInfo: (id: string) => {
      const info = actual.liftInfo(id);
      return info && id === 'barbell-back-squat' ? { ...info, tierNote: null } : info;
    },
  };
});

const SQUAT = 'barbell-back-squat';
const safe = { ...PRESETS['big-box'], barbell: {}, rack: { safeties: true } } as GymDraft['equipment'];
const unsafe = { ...PRESETS['big-box'], barbell: {}, rack: { safeties: false } } as GymDraft['equipment'];
const ctx = { now: T0 + 30 * 60_000, canAddLift: true };
const resultOf = (out: ReturnType<typeof applyLiveCommands>) => out.posts.find((p) => p.clientId === uuid(1))?.result;

describe("voice add_lift's safeties gate (no tier note in the way)", () => {
  it('a gym with safeties, then and now: added', () => {
    const d = { ...liveDraft(), equipment: safe };
    const out = applyLiveCommands(d, [addLiftCmd(1, SQUAT)], { ...ctx, liveEquipment: safe });
    expect(resultOf(out)).toEqual({ status: 'applied' });
    expect(out.draft.added?.map((a) => a.id)).toEqual([SQUAT]);
  });

  it('safeties set to No since Start: refused, nothing added', () => {
    const d = { ...liveDraft(), equipment: safe };
    const out = applyLiveCommands(d, [addLiftCmd(1, SQUAT)], { ...ctx, liveEquipment: unsafe });
    expect(resultOf(out)).toEqual({ status: 'refused', refusal: 'changed' });
    expect(out.draft.added).toBeUndefined();
  });

  it('the session’s gym gone: fails closed, refused', () => {
    const d = { ...liveDraft(), equipment: safe };
    expect(d.gymClientId).not.toBeNull();
    expect(resultOf(applyLiveCommands(d, [addLiftCmd(1, SQUAT)], { ...ctx, liveEquipment: null }))).toEqual({ status: 'refused', refusal: 'changed' });
  });

  it('no safeties at Start: refused', () => {
    const d = { ...liveDraft(), equipment: unsafe };
    expect(resultOf(applyLiveCommands(d, [addLiftCmd(1, SQUAT)], { ...ctx, liveEquipment: unsafe }))).toEqual({ status: 'refused', refusal: 'changed' });
  });
});
