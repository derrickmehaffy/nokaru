import Storage from 'expo-sqlite/kv-store';

import { copy } from '../copy';
import {
  assessReadiness,
  isCleared,
  needsRecheck,
  questions,
  READINESS_KEY,
  resetReadinessCache,
  setReadiness,
  getReadiness,
  type Answers,
} from '../readiness';

const no: Answers = { symptoms: false, disease: false, active: false, joint: false, other: false };
const a = (over: Partial<Answers>): Answers => ({ ...no, ...over });

describe('quick readiness check: mapping (highest tier wins)', () => {
  it.each([
    ['symptoms → hold', a({ symptoms: true }), 'hold', { disease: false, joint: false }],
    ['symptoms beats everything', a({ symptoms: true, disease: true, joint: true, other: true }), 'hold', { disease: false, joint: false }],
    ['disease, not active → refer', a({ disease: true }), 'refer', { disease: false, joint: false }],
    ['other → refer', a({ other: true }), 'refer', { disease: false, joint: false }],
    ['other while active → refer', a({ other: true, active: true }), 'refer', { disease: false, joint: false }],
    ['disease and active → start with note', a({ disease: true, active: true }), 'start', { disease: true, joint: false }],
    ['joint → caution', a({ joint: true }), 'caution', { disease: false, joint: false }],
    ['joint on refer → refer with joint note', a({ disease: true, joint: true }), 'refer', { disease: false, joint: true }],
    ['joint on disease+active → caution with disease note', a({ disease: true, active: true, joint: true }), 'caution', { disease: true, joint: false }],
    ['all no → start', no, 'start', { disease: false, joint: false }],
    ['active alone never blocks', a({ active: true }), 'start', { disease: false, joint: false }],
  ])('%s', (_name, answers, tier, notes) => {
    expect(assessReadiness(answers)).toEqual({ tier, notes });
  });
});

describe('quick readiness check: copy and storage', () => {
  beforeEach(() => {
    Storage.removeItemSync(READINESS_KEY);
    resetReadinessCache();
  });

  it('asks five questions in the fixed order, never as PAR-Q+', () => {
    expect(questions.map((q) => q.id)).toEqual(['symptoms', 'disease', 'active', 'joint', 'other']);
    const readyKeys = Object.keys(copy).filter((k) => k.startsWith('ready.') && k !== 'ready.learnMore' && k !== 'ready.learnMore.note');
    for (const k of readyKeys) expect(copy[k as keyof typeof copy]).not.toMatch(/PAR-Q/);
    for (const v of Object.values(copy)) expect(v).not.toMatch(/PLACEHOLDER/);
  });

  it('stores only tier, date, cleared and note flags, never the answers', () => {
    setReadiness({ tier: 'refer', date: '2026-11-29', cleared: false, notes: { disease: false, joint: true } });
    const stored = JSON.parse(Storage.getItemSync(READINESS_KEY)!);
    expect(Object.keys(stored).sort()).toEqual(['cleared', 'date', 'notes', 'tier']);
    resetReadinessCache();
    expect(getReadiness()?.tier).toBe('refer');
  });

  it('doctor-first tiers are held until cleared', () => {
    const base = { date: '2026-11-29', notes: { disease: false, joint: false } };
    expect(isCleared({ ...base, tier: 'start', cleared: false })).toBe(true);
    expect(isCleared({ ...base, tier: 'caution', cleared: false })).toBe(true);
    expect(isCleared({ ...base, tier: 'refer', cleared: false })).toBe(false);
    expect(isCleared({ ...base, tier: 'hold', cleared: false })).toBe(false);
    expect(isCleared({ ...base, tier: 'hold', cleared: true })).toBe(true);
  });

  it('offers a re-check once 12 months have passed', () => {
    const r = { tier: 'start' as const, date: '2026-11-29', cleared: false, notes: { disease: false, joint: false } };
    expect(needsRecheck(r, '2027-11-28')).toBe(false);
    expect(needsRecheck(r, '2027-11-29')).toBe(true);
    expect(needsRecheck(null, '2030-01-01')).toBe(false);
  });
});
