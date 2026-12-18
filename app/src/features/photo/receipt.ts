/**
 * A meal from a photo of an order receipt (owner request, 1.5). The preview read asks for
 * `mode=receipt`; the answer is reviewed like a meal photo's; the save sends the reviewed numbers
 * and NO image: a receipt shows card digits, an address and a time, so nothing of it is kept.
 *
 * Contract: docs/contracts/photo.md, "Receipt photos (v1.5)" (#364). The screen offers Receipt only
 * when the server announces `receiptPhoto: true`.
 */
import { localDateOf, MealItem } from '@nokaru/shared';
import { echoMemory, withPreviewMemory, type PreviewMemory } from './previewMemory';
import { z } from 'zod';

import { ApiError, apiFetch } from '@/api/client';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import type { Slot } from '@/data/schema';
import { LABEL_READ_TIMEOUT_MS } from '@/features/meal/labelPhoto';

import { MAX_PHOTO_NOTE, mealPhotoMessage, type MealRead } from './mealPhoto';
import { errorKind } from '@/features/meal/logSafe';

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
  offline: "Needs a connection: receipts aren't stored on your phone",
  notReceipt: "That doesn't look like a receipt",
  tryAsFood: 'Try it as food',
  typeInstead: 'Type the meal instead',
  fromReceipt: 'From a receipt',
  placeLabel: 'Place',
  placeA11y: 'Place, optional',
  placePlaceholder: 'The restaurant, or leave it blank',
  estimated: (kcal: string) => `Read ${kcal} kcal from the receipt. Check the items, then save.`,
} as const;

export interface ReceiptRead extends MealRead {
  /** The restaurant, when the receipt names it: the meal's description falls back to it. */
  place: string | null;
}

export type ReceiptReadResult =
  | { ok: true; read: ReceiptRead }
  | { ok: false; message: string; notReceipt?: boolean; offline?: boolean };

/** At most this long, the restaurant's name (photo.md: `place`, ≤ 80). */
export const MAX_PLACE = 80;

/** The receipt answer (photo.md): a meal's shape plus `place`; `range` is display only. */
const ReceiptEstimate = z.object({
  kind: z.literal('receipt'),
  items: z.array(MealItem).min(1).max(50),
  calories: z.int().min(0).max(250000),
  proteinG: z.number().min(0).max(25000),
  confidence: z.enum(['low', 'medium', 'high']),
  place: z.string().trim().min(1).max(MAX_PLACE).nullable().optional().catch(null),
  range: z.object({ low: z.int().min(0), high: z.int().min(0) }).optional().catch(undefined),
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
    // Not a receipt: `{ kind: "unknown", wanted: "receipt" }`. Any other kind reads the same here
    if (est.kind !== 'receipt' || !('items' in est)) return { ok: false, message: RECEIPT_COPY.notReceipt, notReceipt: true };
    const r = est as z.infer<typeof ReceiptEstimate>;
    return {
      ok: true,
      // No calibration factor on a receipt (photo.md): it names the dish
      read: { items: withPreviewMemory(r.items, (raw as { data?: { items?: unknown } }).data?.items), calories: r.calories, proteinG: r.proteinG, low: r.confidence === 'low', adjustment: null, range: r.range ?? null, place: r.place ?? null },
    };
  } catch (e) {
    // The error only: never the photo or what was read
    if (!(e instanceof ApiError) || e.kind === 'offline') console.warn('receipt photo: read failed', errorKind(e));
    return { ok: false, message: mealPhotoMessage(e), ...(e instanceof ApiError && e.kind === 'offline' ? { offline: true } : {}) };
  }
}

/**
 * The meal's description: the place and the items ("Sandwich shop: Turkey sub, Chips"), else the
 * items. The note is not the description: it was an instruction to the reader, already applied.
 */
export function receiptDescription(place: string | null, items: readonly MealItem[]): string {
  const names = items.map((it) => it.name).join(', ');
  const p = place?.trim().slice(0, MAX_PLACE);
  return (p ? `${p}: ${names}` : names).slice(0, 500);
}

/**
 * Saves the reviewed receipt meal: the numbers only, as a plain create through the outbox (so it
 * keeps working offline once read), never the image. `source: photo` with `photoKind: receipt`
 * (photo.md): shipped apps parse `MealSource` strictly, so the mark is a field of its own.
 */
export async function saveReceiptMeal(db: Db, meal: { description: string; items: (MealItem & { memory?: PreviewMemory })[]; slot: Slot; tz: string; at: number }): Promise<string> {
  // The preview's note on an unchanged row, proof included (food-memory.md §4): a create keeps it only with a valid proof
  const items = meal.items.map(({ name, portion, calories, proteinG, memory }) => ({ name, portion, calories, proteinG, ...echoMemory(memory) }));
  const at = new Date(meal.at);
  const clientId = newClientId();
  await enqueue(db, {
    entity: 'meal_entries',
    clientId,
    op: 'create',
    payload: {
      eatenAt: at.toISOString(),
      localDate: localDateOf(at, meal.tz),
      slot: meal.slot,
      description: meal.description,
      items,
      calories: items.reduce((a, it) => a + it.calories, 0),
      proteinG: Math.round(items.reduce((a, it) => a + it.proteinG, 0) * 10) / 10,
      source: 'photo',
      photoKind: 'receipt',
    },
  });
  return clientId;
}

/** Whether a stored meal came from a receipt: `photoKind: receipt` (photo.md; never a `receipt` source). */
export function isFromReceipt(meal: { photoKind?: string | null }): boolean {
  return meal.photoKind === 'receipt';
}
