import type { Core } from '@strapi/strapi';

/** LOG_LEVEL lets tests and CI quiet Strapi's startup chatter; the default keeps Strapi's own level. */
export default ({ env }: Core.Config.Shared.ConfigParams) => ({
  level: env('LOG_LEVEL', 'http'),
});
