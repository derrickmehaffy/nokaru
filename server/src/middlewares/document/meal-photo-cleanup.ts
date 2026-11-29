import type { Core } from '@strapi/strapi';

const MEAL = 'api::meal-entry.meal-entry';
const PHOTO = 'api::meal-photo.meal-photo';

type Context = { uid: string; action: string; params: { documentId?: string; data?: Record<string, unknown> } };

/**
 * Document Service middleware: a meal's thumbnail goes with the meal.
 * - update that sets `deletedAt` (a tombstone): `hasPhoto` becomes false and the photo row is
 *   deleted;
 * - delete (the admin, or any other Document Service delete): the photo row is deleted.
 * Only after the write succeeded (an update of a row the caller can't see returns null).
 */
export const mealPhotoCleanupMiddleware =
  (strapi: Core.Strapi) =>
  async (context: Context, next: () => Promise<unknown>): Promise<unknown> => {
    if (context.uid !== MEAL) return next();
    const { documentId, data } = context.params;
    const tombstone = context.action === 'update' && data?.deletedAt !== undefined && data.deletedAt !== null;
    if (!documentId || !(tombstone || context.action === 'delete')) return next();

    if (tombstone && data) data.hasPhoto = false;
    const result = await next();
    if (result) await strapi.db.query(PHOTO).deleteMany({ where: { mealEntry: documentId } });
    return result;
  };
