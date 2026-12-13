/**
 * A stand-in lift catalogue for kept-lift tests: the shared catalogue ships empty until Research
 * fills it, so these tests mock `catalogEntry` / `isCatalogLift` with these synthetic entries.
 */
export const TEST_CATALOG: Record<string, { id: string; name: string; bodyArea: string }> = {
  'cat-hip-thrust': { id: 'cat-hip-thrust', name: 'Hip thrust', bodyArea: 'glutes-hips' },
  'cat-face-pull': { id: 'cat-face-pull', name: 'Face pull', bodyArea: 'shoulders' },
  'cat-calf-raise': { id: 'cat-calf-raise', name: 'Calf raise', bodyArea: 'legs' },
};
for (let i = 0; i < 25; i++) TEST_CATALOG[`cat-extra-${i}`] = { id: `cat-extra-${i}`, name: `Extra lift ${i}`, bodyArea: 'arms' };

export function mockCatalog() {
  const actual = jest.requireActual<typeof import('@nokaru/shared')>('@nokaru/shared');
  return {
    ...actual,
    catalogEntry: (id: string) => TEST_CATALOG[id] ?? null,
    isCatalogLift: (id: string) => id in TEST_CATALOG,
  };
}
