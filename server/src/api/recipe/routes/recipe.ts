import { factories } from '@strapi/strapi';

/** Stock routes. Members are granted find and findOne only; writes happen in the admin. */
export default factories.createCoreRouter('api::recipe.recipe');
