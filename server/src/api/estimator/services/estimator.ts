import type { Core } from '@strapi/strapi';

import type { Estimator } from '../../../services/estimator';
import type { PhotoEstimator } from '../../../services/estimator/photo';
import type { PackagePhotoEstimator } from '../../../services/estimator/package-photo';
import type { RecipePhotoEstimator } from '../../../services/estimator/recipe-photo';

/**
 * `strapi.service('api::estimator.estimator')`: holds the meal estimator the meal-entry middleware
 * calls, and the photo estimator the photo endpoints call. Bootstrap installs the real Claude
 * clients (or unconfigured ones without a key); tests swap in fakes with `use()` and `usePhoto()`.
 */
const unconfigured: Estimator = {
  async estimate() {
    return { status: 'failed', items: [], error: 'model' };
  },
};

const unconfiguredPhoto: PhotoEstimator = {
  async estimate() {
    return { status: 'failed', error: 'model' };
  },
};

const unconfiguredRecipe: RecipePhotoEstimator = {
  async estimate() {
    return { status: 'failed', error: 'model' };
  },
  async readText() {
    return { status: 'failed', error: 'model' };
  },
};

const unconfiguredPackage: PackagePhotoEstimator = {
  async estimate() {
    return { status: 'failed', error: 'model' };
  },
};

export default ({ strapi: _strapi }: { strapi: Core.Strapi }) => {
  let current: Estimator = unconfigured;
  let photo: PhotoEstimator = unconfiguredPhoto;
  let recipe: RecipePhotoEstimator = unconfiguredRecipe;
  let pack: PackagePhotoEstimator = unconfiguredPackage;
  return {
    get: (): Estimator => current,
    use(estimator: Estimator) {
      current = estimator;
    },
    getPhoto: (): PhotoEstimator => photo,
    usePhoto(estimator: PhotoEstimator) {
      photo = estimator;
    },
    /** The recipe reader (recipe-import.md §2). */
    getRecipe: (): RecipePhotoEstimator => recipe,
    useRecipe(estimator: RecipePhotoEstimator) {
      recipe = estimator;
    },
    /** The package reader (package-photos.md §1). */
    getPackage: (): PackagePhotoEstimator => pack,
    usePackage(estimator: PackagePhotoEstimator) {
      pack = estimator;
    },
  };
};
