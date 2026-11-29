import type { Core } from '@strapi/strapi';

import type { Estimator } from '../../../services/estimator';

/**
 * `strapi.service('api::estimator.estimator')`: holds the meal estimator the meal-entry middleware
 * calls. Bootstrap installs the real Claude client (or an unconfigured one without a key); tests
 * swap in a fake with `use()`.
 */
const unconfigured: Estimator = {
  async estimate() {
    return { status: 'failed', items: [], error: 'model' };
  },
};

export default ({ strapi: _strapi }: { strapi: Core.Strapi }) => {
  let current: Estimator = unconfigured;
  return {
    get: (): Estimator => current,
    use(estimator: Estimator) {
      current = estimator;
    },
  };
};
