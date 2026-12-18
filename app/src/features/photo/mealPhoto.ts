/**
 * A meal from a photo (docs/contracts/photo.md, camera step 2): a preview read
 * (`POST /api/estimate/photo`, mode=meal: one counted estimate, nothing stored), the user's review,
 * then a save (`POST /api/meal-entries/photo` with the reviewed numbers: no second model call, and
 * the server keeps a 512 px thumbnail). The photo is taken, resized and cleaned up as a label's is
 * (features/meal/labelPhoto.ts).
 */
import { MealEntry, PhotoEstimate, type MealItem } from '@nokaru/shared';
import { z } from 'zod';

import { ApiError, apiFetch } from '@/api/client';
import type { Db } from '@/data/db';
import { newClientId } from '@/data/ids';
import { enqueue } from '@/data/outbox';
import { deleteQueuedPhoto, writeQueuedPhoto } from '@/data/photoFiles';
import { PHOTO_FILE, storeServerRow } from '@/data/sync';
import { LABEL_READ_TIMEOUT_MS } from '@/features/meal/labelPhoto';
import { errorKind } from '@/features/meal/logSafe';
import { echoMemory, withPreviewMemory, type PreviewMemory } from './previewMemory';

/** At most this long, the note sent with a photo (the server's cap). */
export const MAX_PHOTO_NOTE = 500;

export interface MealRead {
  /** The preview's rows; a row whose numbers came from the user's own carries the server's note (previewMemory.ts). */
  items: (MealItem & { memory?: PreviewMemory })[];
  calories: number;
  proteinG: number;
  /** The model wasn't sure: the review says so. */
  low: boolean;
  /** The calorie factor the server applied (camera contract S2), when above 1. */
  adjustment: number | null;
  /** The likely range of the total, for display only. */
  range: { low: number; high: number } | null;
}

export type MealReadResult = { ok: true; read: MealRead } | { ok: false; message: string; noFood?: boolean; offline?: boolean };

export const NO_FOOD = "Couldn't see any food in that photo · try again or type the meal";

/** What the screen says when a read or a save fails. Typing the meal always works instead. */
export function mealPhotoMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.kind === 'offline') return "Couldn't reach the server · try again or type the meal";
    if (e.code === 'daily_limit') return "Today's estimates are used up · type the meal instead";
    if (e.code === 'budget') return 'Photo estimates are paused this month · type the meal instead';
    if (e.code === 'user_budget') return "You've used this month's AI estimates · type the meal instead";
    if (e.status === 413 || e.status === 415 || e.code?.startsWith('image_')) return "Couldn't use that photo · try another";
    if (e.code === 'in_flight') return 'Still reading the last photo · try again in a moment';
    if (e.code === 'note_too_long') return `The note is over ${MAX_PHOTO_NOTE} characters`;
  }
  return "Couldn't estimate that photo · try again or type the meal";
}

/**
 * Camera contract S2 (#291) adds `adjustment` and `range` to a meal estimate; read here as optional
 * extras so this works on servers with and without it. A malformed one is dropped, not a failed read.
 */
const Calibration = z.object({
  adjustment: z.number().min(1).max(2).optional().catch(undefined),
  range: z.object({ low: z.int().min(0), high: z.int().min(0) }).optional().catch(undefined),
});
const MealReadResponse = z.object({ data: z.intersection(PhotoEstimate, Calibration) });

function photoForm(fields: Record<string, string>, jpeg: Uint8Array): FormData {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  // expo/fetch (the global fetch) sends a part with name, type and bytes() as a file (#277)
  form.append('image', { name: 'meal.jpg', type: 'image/jpeg', bytes: async () => jpeg } as unknown as Blob);
  return form;
}

/** The preview: what the photo shows, calibrated by the server. Never throws. */
export async function readMealPhoto(jpeg: Uint8Array, note: string, signal?: AbortSignal): Promise<MealReadResult> {
  const fields: Record<string, string> = { mode: 'meal' };
  if (note.trim()) fields.note = note.trim().slice(0, MAX_PHOTO_NOTE);
  try {
    const raw = await apiFetch('/api/estimate/photo', { method: 'POST', body: photoForm(fields, jpeg), signal, timeoutMs: LABEL_READ_TIMEOUT_MS });
    const parsed = MealReadResponse.safeParse(raw);
    if (!parsed.success) return { ok: false, message: mealPhotoMessage(null) };
    const est = parsed.data.data;
    if (est.kind !== 'meal') return { ok: false, message: NO_FOOD, noFood: true };
    return {
      ok: true,
      read: {
        // Food memory (food-memory.md §4): each row's note, read from the raw answer by index
        items: withPreviewMemory(est.items, (raw as { data?: { items?: unknown } }).data?.items),
        calories: est.calories,
        proteinG: est.proteinG,
        low: est.confidence === 'low',
        adjustment: est.adjustment != null && est.adjustment > 1 ? est.adjustment : null,
        range: est.range ?? null,
      },
    };
  } catch (e) {
    // The error only: never the photo or what was read
    if (!(e instanceof ApiError) || e.kind === 'offline') console.warn('meal photo: read failed', errorKind(e));
    return { ok: false, message: mealPhotoMessage(e), ...(e instanceof ApiError && e.kind === 'offline' ? { offline: true } : {}) };
  }
}

/** The reviewed items are the preview's own numbers (names may differ): the adjustment still holds. */
export function sameNumbers(read: Pick<MealRead, 'items'>, items: MealItem[]): boolean {
  return (
    read.items.length === items.length &&
    read.items.every((it, i) => it.calories === items[i].calories && Math.round(it.proteinG * 10) === Math.round(items[i].proteinG * 10))
  );
}

/** "Photo estimates run low · adjusted +20 %": shown while a factor above 1 applies. */
export const adjustmentText = (factor: number) => `Photo estimates run low · adjusted +${Math.round((factor - 1) * 100)} %`;

export interface MealPhotoSave {
  eatenAt: string;
  localDate: string;
  slot: string;
  description: string;
  /** The reviewed rows; a row the user didn't change keeps the preview's note (proof included). */
  items: (MealItem & { memory?: PreviewMemory })[];
  /**
   * The preview's calorie factor (camera contract S2), sent beside `data` only when the reviewed
   * numbers are the preview's own: the server stores it as `estimateAdjustment` within its bounds,
   * and only if the items sum to the calories sent.
   */
  adjustment?: number | null;
}

export type SaveResult = { ok: true; clientId: string } | { ok: false; message: string };

const SavedResponse = z.object({ data: MealEntry.loose() });

/**
 * Saves the reviewed meal with its photo. The numbers are sent, so the server never estimates
 * again; it keeps the thumbnail. The answer is stored locally at once (storeServerRow). A 409 on
 * a retry of the same clientId means it is already saved: the next pull brings it.
 */
export async function saveMealPhoto(db: Db, jpeg: Uint8Array, meal: MealPhotoSave, clientId: string = newClientId()): Promise<SaveResult> {
  // A row's preview note goes back as received, proof included: the server keeps it only when the
  // proof matches those numbers (food-memory.md §4), and stores it without the proof
  const items = meal.items.map(({ name, portion, calories, proteinG, memory }) => ({ name, portion, calories, proteinG, ...echoMemory(memory) }));
  const data = {
    clientId,
    eatenAt: meal.eatenAt,
    localDate: meal.localDate,
    slot: meal.slot,
    description: meal.description,
    items,
    calories: items.reduce((a, it) => a + it.calories, 0),
    proteinG: Math.round(items.reduce((a, it) => a + it.proteinG, 0) * 10) / 10,
    source: 'photo',
  };
  try {
    const raw = await apiFetch('/api/meal-entries/photo', {
      method: 'POST',
      body: photoForm({ mode: 'meal', data: JSON.stringify(data), ...(meal.adjustment ? { adjustment: String(meal.adjustment) } : {}) }, jpeg),
      timeoutMs: LABEL_READ_TIMEOUT_MS,
    });
    const parsed = SavedResponse.safeParse(raw);
    if (parsed.success) storeServerRow(db, 'meal_entries', parsed.data.data as never);
    return { ok: true, clientId };
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) return { ok: true, clientId };
    if (!(e instanceof ApiError) || e.kind === 'offline') console.warn('meal photo: save failed', errorKind(e));
    return { ok: false, message: e instanceof ApiError && e.kind === 'offline' ? "Couldn't reach the server · try Save again" : "Couldn't save that · try again" };
  }
}

/**
 * Offline (or when the preview can't be reached): the meal is queued with its photo, uncounted
 * and unestimated (`calories: null`). The flush sends it as `POST /api/meal-entries/photo`, and
 * the server estimates it from the photo, with the note as its description, when it syncs.
 */
export async function queueMealPhoto(
  db: Db,
  jpeg: Uint8Array,
  meal: { eatenAt: string; localDate: string; slot: string; note: string },
): Promise<string> {
  const clientId = newClientId();
  const photoFile = writeQueuedPhoto(clientId, jpeg);
  try {
    await enqueue(db, {
      entity: 'meal_entries',
      clientId,
      op: 'create',
      payload: {
        eatenAt: meal.eatenAt,
        localDate: meal.localDate,
        slot: meal.slot,
        description: meal.note.trim().slice(0, 500) || QUEUED_DESCRIPTION,
        calories: null,
        proteinG: null,
        source: 'photo',
        [PHOTO_FILE]: photoFile,
      },
    });
  } catch (e) {
    deleteQueuedPhoto(clientId);
    throw e;
  }
  return clientId;
}

/** What a queued photo meal is called until its estimate names it. */
export const QUEUED_DESCRIPTION = 'Meal from a photo';
