/**
 * The seed library's one-time writes (recipe-equipment.md §3, #959; QA 3 on #1050): the keeping
 * backfill fills only rows whose three fields are all null, and a second run changes nothing; a step
 * edit applies once and never touches a row an administrator reworded. Synthetic titles.
 */
import { applyRecipeStepEdits, backfillRecipeKeeping } from '../../src/bootstrap/seed-recipes';
import { q } from '../helpers/mcp';
import { getStrapi, setupStrapi, teardownStrapi } from '../helpers/strapi';

const LIBRARY = 'api::recipe.recipe';

beforeAll(async () => {
  await setupStrapi();
});
afterAll(async () => {
  await teardownStrapi();
});

const row = (title: string, over: Record<string, unknown> = {}) =>
  q(LIBRARY).create({
    data: { title, summary: '', ingredients: [{ qty: '1', name: 'beans' }], steps: ['Simmer, keeps 4 days.'], prepMinutes: 20, servings: 2, caloriesPerServing: 300, proteinPerServing: 20, tags: [], ...over },
  });
const stored = (title: string) => q(LIBRARY).findOne({ where: { title } });

describe('backfillRecipeKeeping', () => {
  it('fills an all-null row, skips a row with any field set, and fills 0 on a second run', async () => {
    await row('Test seed stew');
    await row('Test seed admin-set', { keepsDays: 2 });
    const data = [
      { title: 'Test seed stew', equipment: ['stovetop'], keepsDays: 4, freezes: true },
      { title: 'Test seed admin-set', equipment: ['oven'], keepsDays: 4, freezes: true },
      { title: 'Test seed not tagged', equipment: null, keepsDays: null, freezes: null },
    ];
    expect(await backfillRecipeKeeping(getStrapi(), data)).toBe(1);
    expect(await stored('Test seed stew')).toMatchObject({ equipment: ['stovetop'], keepsDays: 4, freezes: true });
    expect(await stored('Test seed admin-set')).toMatchObject({ equipment: null, keepsDays: 2, freezes: null });
    expect(await backfillRecipeKeeping(getStrapi(), data)).toBe(0);
  });
});

describe('applyRecipeStepEdits', () => {
  it('applies once and skips a row an administrator reworded', async () => {
    await row('Test seed salad', { steps: ['Toss.', 'Keeps 4 days chilled.'] });
    await row('Test seed reworded', { steps: ['Toss.', 'Keeps a few days, chilled.'] });
    const edits = [
      { title: 'Test seed salad', from: 'Keeps 4 days chilled.', to: 'Keeps 3 days chilled.' },
      { title: 'Test seed reworded', from: 'Keeps 4 days chilled.', to: 'Keeps 3 days chilled.' },
    ];
    expect(await applyRecipeStepEdits(getStrapi(), edits)).toBe(1);
    expect((await stored('Test seed salad')).steps).toEqual(['Toss.', 'Keeps 3 days chilled.']);
    expect((await stored('Test seed reworded')).steps).toEqual(['Toss.', 'Keeps a few days, chilled.']);
    expect(await applyRecipeStepEdits(getStrapi(), edits)).toBe(0);
  });
});
