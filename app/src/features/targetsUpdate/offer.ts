/**
 * When "Update my targets?" may show on Today (model.ts): this phone's count of "Not now", in kv.
 * No app imports, so sign-out (auth/state.ts) can reset it without a cycle.
 */
import Storage from 'expo-sqlite/kv-store';

export const TARGETS_OFFER_KEY = 'targets.updateOffer';
/** A first "Not now" asks again after this long; a second one never. */
export const ASK_AGAIN_MS = 30 * 86_400_000;

interface OfferState {
  notNow: number;
  lastAt: number | null;
}

function readOffer(): OfferState {
  try {
    const raw = Storage.getItemSync(TARGETS_OFFER_KEY);
    const v = raw ? (JSON.parse(raw) as Partial<OfferState>) : {};
    return {
      notNow: Number.isInteger(v.notNow) && (v.notNow as number) > 0 ? (v.notNow as number) : 0,
      lastAt: typeof v.lastAt === 'number' && Number.isFinite(v.lastAt) ? v.lastAt : null,
    };
  } catch {
    return { notNow: 0, lastAt: null };
  }
}

/** Whether Today's banner may show now: never answered, or one "Not now" at least 30 days ago. */
export function offerDue(now: number): boolean {
  const s = readOffer();
  if (s.notNow === 0) return true;
  return s.notNow === 1 && s.lastAt != null && now - s.lastAt >= ASK_AGAIN_MS;
}

/** "Not now" (or the sheet closed without a choice): counted, nothing sent. */
export function noteNotNow(now: number): void {
  const s = readOffer();
  try {
    Storage.setItemSync(TARGETS_OFFER_KEY, JSON.stringify({ notNow: s.notNow + 1, lastAt: now }));
  } catch {
    // Asked again next time: harmless
  }
}

/** Sign-out and account wipes: the next account is asked afresh. */
export function resetTargetsOffer(): void {
  try {
    Storage.removeItemSync(TARGETS_OFFER_KEY);
  } catch {
    // nothing stored
  }
}
