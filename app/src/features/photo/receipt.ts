/**
 * A meal from a photo of an order receipt (owner request, 1.5). The preview read asks for
 * `mode=receipt`; the answer is reviewed like a meal photo's; the save sends the reviewed numbers
 * and NO image: a receipt shows card digits, an address and a time, so nothing of it is kept.
 *
 * PROVISIONAL: photo.md's receipt section is being drafted by the server session. The answer shape
 * here follows what the app asked for (a meal-shaped estimate with `kind: "receipt"` and an
 * optional `place`). Wire the agreed fields before opening a PR; until then it is local only and
 * the screen offers Receipt only when the server announces `receiptPhoto: true`.
 */
import { MealItem } from '@nokaru/shared';
import { z } from 'zod';

import { ApiError, apiFetch } from '@/api/client';
import type { Db } from '@/data/db';
import { LABEL_READ_TIMEOUT_MS } from '@/features/meal/labelPhoto';
import { logExactMeal } from '@/features/today/logic';

import { MAX_PHOTO_NOTE, mealPhotoMessage, type MealRead } from './mealPhoto';

/** What the photo is of: the screen's Food | Receipt choice. */
export type PhotoKind = 'food' | 'receipt';

export const RECEIPT_COPY = {
  choiceFood: 'Food',
  choiceReceipt: 'Receipt',
  choiceLabel: 'What is the photo of?',
  noteLabel: 'Changes to the order? Optional',
  notePlaceholder: 'Like "no onions, no mayo" or "half the fries"',
  noteA11y: 'Changes to the order, optional',
  reading: 'Reading the receipt…',
  title: 'Meal from a receipt',
  hint: 'One receipt counts as one estimate. The photo is never kept; you check the numbers before anything is saved.',
  offline: 'Receipts need a connection to read. Try again when you’re online, or type the meal.',
  notReceipt: "That doesn't look like a receipt · try it as food, or type the meal",
  tryAsFood: 'Try it as food',
  fromReceipt: 'From a receipt',
  estimated: (kcal: string) => `Read ${kcal} kcal from the receipt. Check the items, then save.`,
} as const;

export interface ReceiptRead extends MealRead {
  /** The restaurant, when the receipt names it: the meal's description falls back to it. */
  place: string | null;
}

export type ReceiptReadResult =
  | { ok: true; read: ReceiptRead }
  | { ok: false; message: string; notReceipt?: boolean; offline?: boolean };

/** PROVISIONAL: the receipt answer as the app asked for it (photo.md, pending). */
const ReceiptEstimate = z.object({
  kind: z.literal('receipt'),
  items: z.array(MealItem).min(1).max(50),
  calories: z.int().min(0).max(20000),
  proteinG: z.number().min(0).max(2000),
  confidence: z.enum(['low', 'medium', 'high']),
  place: z.string().trim().min(1).max(200).nullable().optional().catch(null),
});
const ReceiptResponse = z.object({ data: z.union([ReceiptEstimate, z.object({ kind: z.string() }).loose()]) });

function receiptForm(note: string, jpeg: Uint8Array): FormData {
  const form = new FormData();
  form.append('mode', 'receipt');
  if (note.trim()) form.append('note', note.trim().slice(0, MAX_PHOTO_NOTE));
  // expo/fetch (the global fetch) sends a part with name, type and bytes() as a file (#277)
  form.append('image', { name: 'receipt.jpg', type: 'image/jpeg', bytes: async () => jpeg } as unknown as Blob);
  return form;
}

/** The preview: the items on the receipt, with the note's changes applied by the server. Never throws. */
export async function readReceiptPhoto(jpeg: Uint8Array, note: string, signal?: AbortSignal): Promise<ReceiptReadResult> {
  try {
    const raw = await apiFetch('/api/estimate/photo', { method: 'POST', body: receiptForm(note, jpeg), signal, timeoutMs: LABEL_READ_TIMEOUT_MS });
    const parsed = ReceiptResponse.safeParse(raw);
    if (!parsed.success) return { ok: false, message: mealPhotoMessage(null) };
    const est = parsed.data.data;
    if (est.kind !== 'receipt' || !('items' in est)) return { ok: false, message: RECEIPT_COPY.notReceipt, notReceipt: true };
    const r = est as z.infer<typeof ReceiptEstimate>;
    return {
      ok: true,
      read: { items: r.items, calories: r.calories, proteinG: r.proteinG, low: r.confidence === 'low', adjustment: null, range: null, place: r.place ?? null },
    };
  } catch (e) {
    if (e instanceof ApiError && e.code === 'not_a_receipt') return { ok: false, message: RECEIPT_COPY.notReceipt, notReceipt: true };
    // The error only: never the photo or what was read
    if (!(e instanceof ApiError) || e.kind === 'offline') console.warn('receipt photo: read failed', e instanceof Error ? e.message : e);
    return { ok: false, message: mealPhotoMessage(e), ...(e instanceof ApiError && e.kind === 'offline' ? { offline: true } : {}) };
  }
}

/** The meal's description: the note, else the place and the items, else the items. */
export function receiptDescription(note: string, place: string | null, items: readonly MealItem[]): string {
  const names = items.map((it) => it.name).join(', ');
  return (note.trim() || (place ? `${place}: ${names}` : names)).slice(0, 500);
}

/**
 * Saves the reviewed receipt meal: the numbers only, through the outbox (so it works offline once
 * read), never the image. PROVISIONAL: the "from receipt" mark (`photoKind: 'receipt'` or a
 * `receipt` source) is wired once photo.md settles it; until then it saves as a photo estimate.
 */
export function saveReceiptMeal(db: Db, meal: { description: string; items: MealItem[]; slot: Parameters<typeof logExactMeal>[2]['slot']; tz: string; at: number }): Promise<string> {
  const items = meal.items.map(({ name, portion, calories, proteinG }) => ({ name, portion, calories, proteinG }));
  return logExactMeal(
    db,
    {
      description: meal.description,
      items,
      calories: items.reduce((a, it) => a + it.calories, 0),
      proteinG: Math.round(items.reduce((a, it) => a + it.proteinG, 0) * 10) / 10,
      source: 'photo',
    },
    { slot: meal.slot, tz: meal.tz, at: meal.at },
  );
}

/** Whether a stored meal came from a receipt (the mark photo.md settles; both candidates read). */
export function isFromReceipt(meal: { source?: string | null; photoKind?: string | null }): boolean {
  return meal.photoKind === 'receipt' || meal.source === 'receipt';
}
