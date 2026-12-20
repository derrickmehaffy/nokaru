import { createHash } from 'node:crypto';
import { unlink } from 'node:fs/promises';

import type { Core } from '@strapi/strapi';
import createError from 'http-errors';
import { z } from 'zod';

import { aiFakeOn } from '../../../lib/ai-fake';
import { APP_ACCESS, verifiedNotes, withFoodMemory, withProofs } from '../../../lib/food-memory';
import { dateWindow, inDateWindow } from '../../../lib/date-window';
import { ImageError, normalize, readUpload, thumbnail, type EncodedImage, type UploadedFile } from '../../../lib/image';
import { limitAmountGuesses } from '../../../lib/item-merge';
import { applyLabel } from '../../../middlewares/meal-label';
import { totalsOf } from '../../../middlewares/validate-input';
import { DEFAULT_PHOTO_MODEL } from '../../../services/estimator/anthropic';
import type { PhotoEstimateInput, PhotoEstimateResult, PhotoEstimator } from '../../../services/estimator/photo';
import { awaitInFlight, isRefusal, reserve, settle, type Refusal, type Reservation } from '../../../services/ledger';
import { DEFAULT_PHOTO_MEAL_FACTOR, MAX_PHOTO_MEAL_FACTOR, MIN_PHOTO_MEAL_FACTOR, calibrateMealPhoto, noteStatesAmount, photoMealFactor } from '../../../shared/photo-calibration';
import { MealEntryInput, PhotoMode, type LabelValues, type MealItem, type PackagePhotoEstimate, type PhotoEstimate, type RecipePhotoEstimate } from '../../../shared/schemas';
import { RECIPE_MAX_TOKENS, type RecipePhotoEstimator, type RecipePhotoResult } from '../../../services/estimator/recipe-photo';
import { PACKAGE_FAKE_KINDS, PACKAGE_MAX_TOKENS, type PackagePhotoEstimator, type PackagePhotoResult } from '../../../services/estimator/package-photo';
import { consumeRate } from '../../../lib/shared-attempts';

const MEAL = 'api::meal-entry.meal-entry';
const PHOTO = 'api::meal-photo.meal-photo';

/** The longest note the model is given (the meal description is capped at 500 too). */
export const MAX_NOTE = 500;

type Ctx = {
  params: { documentId?: string };
  request: { body?: Record<string, unknown>; files?: Record<string, UploadedFile | UploadedFile[]>; headers: Record<string, string | undefined> };
  state: { user?: { documentId?: string }; auth?: unknown };
  status: number;
  body: unknown;
  set(field: string, value: string): void;
};

/** An HTTP error the contract names: `{ error: { status, details: { code } } }`. */
const fail = (status: number, code: string, message: string): never => {
  throw createError(status, message, { details: { code } });
};

const field = (ctx: Ctx, name: string): string | undefined => {
  const value = ctx.request.body?.[name];
  return typeof value === 'string' ? value : undefined;
};

const Note = z.string().max(MAX_NOTE);

const FakeKind = z.enum(['meal', 'label', 'scale', 'receipt', 'unknown']);
/** `X-Fake-Kind`, for the fake estimator only. */
const fakeKindOf = (ctx: Ctx) => {
  const parsed = FakeKind.safeParse(ctx.request.headers['x-fake-kind']);
  return parsed.success ? parsed.data : undefined;
};
const UnitHint = z.enum(['lb', 'kg']);
/** AI_FAKE's recipe kinds (recipe-import.md §2); anything else reads as a recipe. */
const RecipeFakeKind = z.enum(['recipe', 'recipe-noperserving', 'unknown']);
const recipeFakeKindOf = (ctx: Ctx) => {
  const parsed = RecipeFakeKind.safeParse(ctx.request.headers['x-fake-kind']);
  return parsed.success ? parsed.data : undefined;
};
/** AI_FAKE's package kinds (package-photos.md §7); anything else reads as a package. */
const PackageFakeKind = z.enum(PACKAGE_FAKE_KINDS);
const packageFakeKindOf = (ctx: Ctx) => {
  const parsed = PackageFakeKind.safeParse(ctx.request.headers['x-fake-kind']);
  return parsed.success ? parsed.data : undefined;
};
/** package-photos.md §1: the only file fields a package read takes. */
const PACKAGE_FILE_FIELDS = new Set(['image', 'front']);
/** Recipe imports a day per user (recipe-import.md §2), photo and link alike. */
export const RECIPE_IMPORTS_PER_DAY = 20;

/** A retried create whose first request saved nothing: stored like a failed estimate. */
const UNESTIMATED: PhotoEstimateResult = { status: 'failed', error: 'model' };

export default ({ strapi }: { strapi: Core.Strapi }) => {
  const photoEstimator = (): PhotoEstimator =>
    (strapi.service('api::estimator.estimator') as unknown as { getPhoto(): PhotoEstimator }).getPhoto();
  const modelName = (estimator: PhotoEstimator) => estimator.model ?? process.env.AI_MODEL_PHOTO ?? DEFAULT_PHOTO_MODEL;

  /** The caller's numeric id (the route policies guarantee a signed-in Member). */
  const ownerOf = async (ctx: Ctx): Promise<number> => {
    const documentId = ctx.state.user?.documentId;
    const row = documentId
      ? ((await strapi.db.query('plugin::end-users.user').findOne({ where: { documentId }, select: ['id'] })) as { id: number } | null)
      : null;
    if (!row) throw createError(403, 'Forbidden');
    return row.id;
  };

  /** The uploaded image, checked and re-encoded with no metadata. The temp file is gone either way. */
  const readImage = async (ctx: Ctx): Promise<EncodedImage> => {
    try {
      const { buffer, mimetype } = await readUpload(ctx.request.files?.image);
      return await normalize(buffer, mimetype);
    } catch (error) {
      if (error instanceof ImageError) fail(error.status, error.code, error.message);
      throw error;
    }
  };

  /**
   * One photo call under the shared ledger: reserved under the owner's lock (counting toward the
   * 60/day and the monthly budget), then settled to the real usage.
   */
  const estimateWithLedger = async (
    ownerId: number,
    clientId: string | null,
    input: PhotoEstimateInput,
  ): Promise<PhotoEstimateResult | Refusal> => {
    const estimator = photoEstimator();
    const model = modelName(estimator);
    const reservation = await reserve(strapi, { ownerId, clientId, model });
    if (isRefusal(reservation)) return reservation;
    const result = await estimator.estimate(input);
    await settle(strapi, reservation as Reservation, model, result.usage);
    return result;
  };

  /**
   * Whether a create's ledger answer means its meal exists (409). `in_flight` waits for the first
   * request's row (sync.md "A 409 means the row exists"); without one, the retry is saved
   * unestimated instead of a 409 that would make the app regenerate the clientId and pay again.
   */
  const alreadySaved = async (result: PhotoEstimateResult | Refusal, clientId: string): Promise<boolean> =>
    result === 'saved' || (result === 'in_flight' && (await awaitInFlight(strapi, MEAL, clientId)) === 'saved');

  /** A preview call: limits are 429, a failed estimate 502. */
  /** food-memory.md §1, §5: a photo estimate's rows with the user's own numbers, totals re-summed. */
  const remembered = async <E extends { items: MealItem[]; calories?: number | null; proteinG?: number | null }>(ownerId: number, estimate: E, sign = true): Promise<E> => {
    const { items: found, matched } = await withFoodMemory(strapi, ownerId, estimate.items, APP_ACCESS);
    if (matched.length === 0) return estimate;
    // §4: each note signed, so the save can tell it came from this preview
    const items = sign ? withProofs(strapi, ownerId, found) : found;
    const totals = totalsOf(items);
    return { ...estimate, items, ...('calories' in estimate ? { calories: totals.calories } : {}), ...('proteinG' in estimate ? { proteinG: totals.proteinG } : {}) };
  };

  const preview = async (ctx: Ctx, mode: PhotoEstimateInput['mode']): Promise<PhotoEstimate> => {
    // photo.md "Receipt photos": an auto photo may answer a receipt only for an app that says it
    // understands one (older parsers don't know the kind)
    const allowReceipt = mode === 'auto' && ['1', 'true'].includes(String(field(ctx, 'allowReceipt') ?? ''));
    const ownerId = await ownerOf(ctx);
    const noteField = field(ctx, 'note');
    const note = noteField === undefined ? undefined : Note.safeParse(noteField);
    if (note && !note.success) fail(400, 'note_too_long', `The note is over ${MAX_NOTE} characters`);
    const hintField = field(ctx, 'unitHint');
    const hint = hintField === undefined ? undefined : UnitHint.safeParse(hintField);
    if (hint && !hint.success) fail(400, 'invalid_unit_hint', 'unitHint must be lb or kg');

    const image = await readImage(ctx);
    const result = await estimateWithLedger(ownerId, null, {
      image,
      mode,
      note: note?.success ? note.data || undefined : undefined,
      unitHint: hint?.success ? hint.data : undefined,
      allowReceipt,
      // Read only while the fake estimator is on (camera contract S3); ignored otherwise
      ...(aiFakeOn() ? { fakeKind: fakeKindOf(ctx) } : {}),
    });
    if (result === 'daily_limit') fail(429, 'daily_limit', '60 estimates today: try again tomorrow');
    if (result === 'user_budget') fail(429, 'user_budget', "You've used this month's AI allowance");
    if (result === 'budget') fail(429, 'budget', "This month's AI budget is spent");
    if (typeof result === 'string') fail(409, 'in_flight', 'An estimate is already running');
    const done = result as PhotoEstimateResult;
    if (done.status === 'failed') fail(502, done.error, 'The photo could not be estimated');
    const estimate = (done as Extract<PhotoEstimateResult, { status: 'ok' }>).estimate;
    // S2: a meal (asked for, or what an auto photo turned out to be) is calibrated; never a label or scale.
    // food-memory.md §5: then the user's own numbers, so the review already shows them
    if (estimate.kind === 'meal') return remembered(ownerId, calibrated(estimate, note?.success ? note.data || undefined : undefined));
    // A receipt names the dish: no calibration factor, only the display range (photo.md "Receipt photos")
    if (estimate.kind === 'receipt') return remembered(ownerId, { ...estimate, range: calibrateMealPhoto(estimate.items, { factor: 1, confidence: estimate.confidence }).range });
    return estimate;
  };

  /**
   * A recipe photo read (recipe-import.md §2). The import is counted first (20 a day per user, on
   * hashed keys), then the estimate is reserved on the ledger at the recipe reader's worst case, so a
   * failed read still counts against both (security on #451). Nothing is stored.
   */
  const previewRecipe = async (ctx: Ctx): Promise<RecipePhotoEstimate> => {
    const ownerId = await ownerOf(ctx);
    const noteField = field(ctx, 'note');
    const note = noteField === undefined ? undefined : Note.safeParse(noteField);
    if (note && !note.success) fail(400, 'note_too_long', `The note is over ${MAX_NOTE} characters`);
    const image = await readImage(ctx);

    const user = ctx.state.user?.documentId as string;
    const imports = await consumeRate(strapi, 'recipe-import', user, RECIPE_IMPORTS_PER_DAY, 86_400_000);
    if (!imports.ok) {
      ctx.set('Retry-After', String(imports.retryAfter));
      fail(429, 'too_many_imports', `${RECIPE_IMPORTS_PER_DAY} recipe imports today: try again tomorrow`);
    }
    const reader = (strapi.service('api::estimator.estimator') as unknown as { getRecipe(): RecipePhotoEstimator }).getRecipe();
    const model = reader.model ?? process.env.AI_MODEL_PHOTO ?? DEFAULT_PHOTO_MODEL;
    const reservation = await reserve(strapi, { ownerId, clientId: null, model, maxOutputTokens: RECIPE_MAX_TOKENS });
    if (reservation === 'daily_limit') fail(429, 'daily_limit', '60 estimates today: try again tomorrow');
    if (reservation === 'user_budget') fail(429, 'user_budget', "You've used this month's AI allowance");
    if (reservation === 'budget') fail(429, 'budget', "This month's AI budget is spent");
    if (isRefusal(reservation)) fail(409, 'in_flight', 'An estimate is already running');
    const result = await reader.estimate({
      image,
      note: note?.success ? note.data || undefined : undefined,
      // Read only while the fake estimator is on (camera contract S3); ignored otherwise
      ...(aiFakeOn() ? { fakeKind: recipeFakeKindOf(ctx) } : {}),
    });
    await settle(strapi, reservation as Reservation, model, result.usage);
    if (result.status === 'failed') fail(502, result.error, 'The photo could not be read');
    return (result as Extract<RecipePhotoResult, { status: 'ok' }>).estimate;
  };

  /**
   * A package read (package-photos.md §1): the panel (`image`) and an optional `front`, checked and
   * re-encoded like every image, read in one call by the package reader. Any other file field, or a
   * second of either, is a 400 before any image is read, the ledger touched or the model called
   * (Security on #1062). Reserved at the reader's worst case, marked `kind: "package"`, and settled to
   * the real usage; one counts-only log line a call (§4). Nothing is stored.
   */
  const previewPackage = async (ctx: Ctx): Promise<PackagePhotoEstimate> => {
    const ownerId = await ownerOf(ctx);
    const files = (ctx.request.files ?? {}) as Record<string, UploadedFile | UploadedFile[] | undefined>;
    const extra = Object.keys(files).some((key) => !PACKAGE_FILE_FIELDS.has(key));
    if (extra || Array.isArray(files.front)) {
      // The temp files go either way
      await Promise.all(
        Object.values(files)
          .flatMap((f) => (Array.isArray(f) ? f : f ? [f] : []))
          .map((f) => unlink(f.filepath).catch(() => undefined))
      );
      fail(400, 'image_too_many', 'Send the label as image, and at most one front');
    }
    const image = await readImage(ctx);
    let front: EncodedImage | undefined;
    if (files.front) {
      try {
        const { buffer, mimetype } = await readUpload(files.front);
        front = await normalize(buffer, mimetype);
      } catch (error) {
        if (error instanceof ImageError) fail(error.status, error.code, error.message);
        throw error;
      }
    }
    const reader = (strapi.service('api::estimator.estimator') as unknown as { getPackage(): PackagePhotoEstimator }).getPackage();
    const model = reader.model ?? process.env.AI_MODEL_PHOTO ?? DEFAULT_PHOTO_MODEL;
    const reservation = await reserve(strapi, { ownerId, clientId: null, model, maxOutputTokens: PACKAGE_MAX_TOKENS, kind: 'package' });
    if (reservation === 'daily_limit') fail(429, 'daily_limit', '60 estimates today: try again tomorrow');
    if (reservation === 'user_budget') fail(429, 'user_budget', "You've used this month's AI allowance");
    if (reservation === 'budget') fail(429, 'budget', "This month's AI budget is spent");
    if (isRefusal(reservation)) fail(409, 'in_flight', 'An estimate is already running');
    const result = await reader.estimate({
      image,
      ...(front ? { front } : {}),
      // Read only while the fake estimator is on (camera contract S3); ignored otherwise
      ...(aiFakeOn() ? { fakeKind: packageFakeKindOf(ctx) } : {}),
    });
    await settle(strapi, reservation as Reservation, model, result.usage);
    // §4: counts only — never an image, its bytes, the answer or anything read from the photos
    strapi.log.info(`[estimator] package call: model=${model} input=${result.usage?.inputTokens ?? 0} output=${result.usage?.outputTokens ?? 0}`);
    if (result.status === 'failed') fail(502, result.error, 'The photos could not be read');
    return (result as Extract<PackagePhotoResult, { status: 'ok' }>).estimate;
  };

  /** AI_PHOTO_MEAL_FACTOR (camera contract S2): 1–2, default 1.20; a bad value warns and uses the default. */
  let warned = false;
  const mealFactor = (): number => {
    const factor = photoMealFactor(process.env.AI_PHOTO_MEAL_FACTOR);
    if (factor !== null) return factor;
    if (!warned) strapi.log.warn(`[photo] AI_PHOTO_MEAL_FACTOR is not a number from 1 to 2: using ${DEFAULT_PHOTO_MEAL_FACTOR}`);
    warned = true;
    return DEFAULT_PHOTO_MEAL_FACTOR;
  };

  /** A meal photo's estimate, calibrated (calories only), with the factor, the raw total and the range. */
  const calibrated = (estimate: Extract<PhotoEstimate, { kind: 'meal' }>, note: string | undefined) => {
    const c = calibrateMealPhoto(estimate.items, { factor: mealFactor(), note, confidence: estimate.confidence });
    return { ...estimate, items: c.items, calories: c.calories, adjustment: c.adjustment, rawCalories: c.rawCalories, range: c.range };
  };

  const sanitized = async (ctx: Ctx, doc: unknown) =>
    strapi.contentAPI.sanitize.output(doc as object, strapi.getModel(MEAL), { auth: ctx.state.auth } as never);

  return {
    /** POST /api/estimate/photo: one counted call, nothing stored. */
    async estimate(ctx: Ctx) {
      const mode = PhotoMode.safeParse(field(ctx, 'mode') ?? 'auto');
      if (!mode.success) fail(400, 'invalid_mode', 'mode must be auto, meal, label, scale, receipt, recipe or package');
      // recipe-import.md §2 and package-photos.md §1: a printed recipe or a package, each read by its own reader
      ctx.body = { data: mode.data === 'recipe' ? await previewRecipe(ctx) : mode.data === 'package' ? await previewPackage(ctx) : await preview(ctx, mode.data!) };
    },

    /** POST /api/estimate/scale: the weight on a scale display, nothing stored. */
    async scale(ctx: Ctx) {
      const estimate = await preview(ctx, 'scale');
      if (estimate.kind !== 'scale') fail(422, 'not_scale', 'No scale display in the photo');
      const { kind: _kind, ...reading } = estimate as Extract<PhotoEstimate, { kind: 'scale' }>;
      ctx.body = { data: reading };
    },

    /**
     * POST /api/meal-entries/photo: an idempotent meal-entry create with its photo.
     * - With calories (the preview's numbers) or a label: saved as is, no model call.
     * - Without: estimated from the photo here, outside the create's transaction (failures save the
     *   entry with estimateStatus failed, as typed meals do).
     * - A meal photo keeps a 512 px thumbnail, written after the entry is saved; a label keeps none.
     */
    async createMeal(ctx: Ctx) {
      const ownerId = await ownerOf(ctx);
      const mode = z.enum(['meal', 'label']).safeParse(field(ctx, 'mode') ?? 'meal');
      if (!mode.success) fail(400, 'invalid_mode', 'mode must be meal or label');

      let raw: unknown;
      try {
        raw = JSON.parse(field(ctx, 'data') ?? '');
      } catch {
        fail(400, 'invalid_data', 'data must be the meal entry as JSON');
      }
      // What a client never sets is ignored, not refused (as on JSON creates)
      if (raw && typeof raw === 'object') {
        for (const key of ['owner', 'estimateStatus', 'estimateError', 'notes', 'hasPhoto', 'estimateExact']) {
          delete (raw as Record<string, unknown>)[key];
        }
      }
      const parsed = MealEntryInput.safeParse(raw);
      if (!parsed.success) {
        throw createError(400, 'Invalid input', {
          name: 'ValidationError',
          details: { code: 'invalid_data', issues: parsed.error.issues.map(({ path, message, code }) => ({ path, message, code })) },
        });
      }
      const data: Record<string, unknown> = { ...parsed.data };
      // sync.md "Dates are bounded": as on a JSON create, before the 409 lookup, the image or a model call
      if (typeof data.localDate === 'string' && !inDateWindow(data.localDate)) {
        const { from, to } = dateWindow();
        throw createError(400, 'Invalid input', {
          name: 'ValidationError',
          details: { code: 'date_out_of_range', issues: [{ path: ['localDate'], message: `Must be between ${from} and ${to}`, code: 'custom' }] },
        });
      }
      // portion-questions.md §1: only the estimator sets amountGuess, so the client's items (a
      // preview the app sends back) carry none; this route's own estimate below may set them
      if (Array.isArray(data.items)) data.items = limitAmountGuesses(data.items as Array<{ calories: number; fixed?: string | null }>, { none: true });
      // food-memory.md §4: `corrected` is server-only, and the review's echoed `memory` is kept only
      // where the match reproduces it (PM on #857: never trusted as sent)
      if (Array.isArray(data.items)) {
        const items = (data.items as Array<Record<string, unknown>>).map(({ corrected: _c, ...rest }) => rest);
        data.items = await verifiedNotes(strapi, ownerId, items as unknown as MealItem[]);
      }
      // A receipt is never uploaded (photo.md "Receipt photos"): its meal is a plain JSON create
      if (data.photoKind != null) fail(400, 'invalid_data', 'A receipt meal is saved without its photo');

      // Already saved: 409 before any image work, model call or thumbnail
      const exists = await strapi.db.query(MEAL).findOne({ where: { clientId: data.clientId }, select: ['id'] });
      if (exists) fail(409, 'conflict', 'An entry with this clientId already exists');

      const image = await readImage(ctx);
      let keepThumbnail = false;

      if (mode.data === 'label') {
        if (data.label) {
          applyLabel(data, data.label as LabelValues, String(data.description));
        } else {
          const result = await estimateWithLedger(ownerId, String(data.clientId), { image, mode: 'label', note: String(data.description) });
          if (await alreadySaved(result, String(data.clientId))) fail(409, 'conflict', 'An entry with this clientId already exists');
          // A user's own monthly cap is stored as `budget` (1.2.x parses estimateError strictly, S1);
          // an unsaved in-flight retry is saved unestimated (`model`), never billed twice
          const r = (result === 'user_budget' ? 'budget' : result === 'in_flight' ? UNESTIMATED : result) as PhotoEstimateResult | 'daily_limit' | 'budget';
          if (r === 'daily_limit' || r === 'budget') {
            Object.assign(data, { source: 'label', estimateStatus: 'failed', estimateError: r, items: [], calories: null, proteinG: null });
          } else if (r.status === 'failed') {
            Object.assign(data, { source: 'label', estimateStatus: 'failed', estimateError: r.error, items: [], calories: null, proteinG: null });
          } else if (r.estimate.kind === 'label') {
            const { servingSize, kcalPerServing, proteinPerServing } = r.estimate;
            const servingsEaten = typeof data.servings === 'number' && data.servings > 0 ? Math.min(data.servings, 20) : 1;
            // Stored on the entry, so a later change of servings rescales it (meal-label.ts)
            data.label = { servingSize, kcalPerServing, proteinPerServing, servingsEaten };
            applyLabel(data, data.label as LabelValues, String(data.description));
            if (r.estimate.confidence === 'low') data.estimateStatus = 'low';
          } else {
            Object.assign(data, { source: 'label', estimateStatus: 'failed', estimateError: 'not_food', items: [], calories: null, proteinG: null });
          }
        }
      } else {
        data.source = 'photo';
        delete data.label;
        keepThumbnail = true;
        if (data.calories !== null && data.calories !== undefined) {
          data.estimateStatus = 'done';
          // The preview's numbers (camera contract S2): the app passes the preview's `adjustment` as
          // a form field beside `data`, so the saved meal can say it was adjusted. Kept only when
          // it's within the factor's bounds, the description doesn't state an amount (then no factor
          // applies), and the items add up to the sent calories. A bad hint can only mislabel a note
          // on the owner's own meal.
          const hint = Number(field(ctx, 'adjustment'));
          const items = Array.isArray(data.items) ? (data.items as Array<{ calories: number }>) : [];
          const consistent = items.length > 0 && items.reduce((t, i) => t + i.calories, 0) === data.calories;
          data.estimateAdjustment =
            Number.isFinite(hint) && hint > MIN_PHOTO_MEAL_FACTOR && hint <= MAX_PHOTO_MEAL_FACTOR && consistent && !noteStatesAmount(String(data.description)) ? hint : null;
        } else {
          const result = await estimateWithLedger(ownerId, String(data.clientId), { image, mode: 'meal', note: String(data.description) });
          if (await alreadySaved(result, String(data.clientId))) fail(409, 'conflict', 'An entry with this clientId already exists');
          // A user's own monthly cap is stored as `budget` (1.2.x parses estimateError strictly, S1);
          // an unsaved in-flight retry is saved unestimated (`model`), never billed twice
          const r = (result === 'user_budget' ? 'budget' : result === 'in_flight' ? UNESTIMATED : result) as PhotoEstimateResult | 'daily_limit' | 'budget';
          const items = Array.isArray(data.items) ? (data.items as Array<{ calories: number; proteinG: number }>) : [];
          const own = items.length > 0 ? totalsOf(items) : { calories: null, proteinG: null };
          if (r === 'daily_limit' || r === 'budget') {
            Object.assign(data, { estimateStatus: 'failed', estimateError: r, items, ...own, notes: null });
          } else if (r.status === 'failed') {
            Object.assign(data, { estimateStatus: 'failed', estimateError: r.error, items, ...own, notes: null });
          } else if (r.estimate.kind === 'meal') {
            // S2: calibrated (calories only); the factor is kept on the entry for the review's note
            // food-memory.md §5: an offline photo meal estimated here gets the memory too
            const meal = await remembered(ownerId, calibrated(r.estimate, String(data.description)), false);
            Object.assign(data, {
              items: meal.items,
              ...totalsOf(meal.items),
              estimateStatus: r.estimate.confidence === 'low' ? 'low' : 'done',
              estimateError: null,
              notes: r.estimate.notes,
              estimateAdjustment: meal.adjustment > 1 ? meal.adjustment : null,
            });
          } else {
            // Not food (or a label or a scale on a meal create): no thumbnail of it is kept
            Object.assign(data, { estimateStatus: 'failed', estimateError: 'not_food', items, ...own, notes: null });
            keepThumbnail = false;
          }
        }
      }

      // portion-questions.md §1: the estimator's flag under the code limits, also on the preview's
      // items the app sends back; none on a label-exact meal
      if (Array.isArray(data.items)) data.items = limitAmountGuesses(data.items as Array<{ calories: number; fixed?: string | null }>, { none: data.estimateExact === true });
      data.hasPhoto = keepThumbnail;
      // The owner is the caller (document/owner.ts); a clientId raced in meanwhile answers 409
      const created = (await strapi.documents(MEAL as never).create({ data } as never)) as unknown as { documentId: string };

      if (keepThumbnail) {
        try {
          const thumb = await thumbnail(image.buffer);
          await strapi.db.query(PHOTO).create({
            data: {
              owner: ownerId,
              mealEntry: created.documentId,
              mime: thumb.mime,
              width: thumb.width,
              height: thumb.height,
              bytes: thumb.bytes,
              data: thumb.buffer.toString('base64'),
            },
          });
        } catch (error) {
          strapi.log.warn(`[photo] thumbnail not saved: ${(error as Error).name}`);
          await strapi.documents(MEAL as never).update({ documentId: created.documentId, data: { hasPhoto: false } } as never);
          (created as Record<string, unknown>).hasPhoto = false;
        }
      }

      ctx.status = 201;
      ctx.body = { data: await sanitized(ctx, created), meta: {} };
    },

    /** GET /api/meal-entries/:documentId/photo: the owner's thumbnail; 404 for anyone else. */
    async thumbnail(ctx: Ctx) {
      const ownerId = await ownerOf(ctx);
      const documentId = ctx.params.documentId ?? '';
      // The owner first: someone else's entry is indistinguishable from none
      const entry = await strapi.db.query(MEAL).findOne({ where: { documentId, owner: { id: ownerId } }, select: ['id'] });
      const row = entry
        ? ((await strapi.db.query(PHOTO).findOne({
            where: { mealEntry: documentId, owner: { id: ownerId } },
            select: ['mime', 'data'],
          })) as { mime: string; data: string } | null)
        : null;
      if (!row) fail(404, 'not_found', 'Not Found');

      const bytes = Buffer.from(row!.data, 'base64');
      const etag = `"${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}"`;
      // A health photo: never kept in any cache past its use, so not after a sign-out on a shared
      // device either (the photo session's suggestion). The ETag and 304 stay for clients that ask
      ctx.set('Cache-Control', 'private, no-store');
      ctx.set('ETag', etag);
      ctx.set('Vary', 'Authorization');
      if (ctx.request.headers['if-none-match'] === etag) {
        ctx.status = 304;
        return;
      }
      ctx.set('Content-Type', row!.mime);
      ctx.body = bytes;
    },
  };
};
