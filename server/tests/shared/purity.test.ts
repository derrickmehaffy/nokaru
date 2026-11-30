import fs from 'node:fs';
import path from 'node:path';

const SHARED = path.join(__dirname, '..', '..', 'src', 'shared');

/**
 * The app imports src/shared in Hermes: only zod and other shared files may be imported, and no
 * Node or Strapi globals may be used.
 */
describe('src/shared stays pure', () => {
  // Every .ts file under src/shared, sub-folders (gym/) included
  const files = (fs.readdirSync(SHARED, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'));

  it('scans the sub-folders too', () => {
    expect(files).toEqual(expect.arrayContaining(['gym/rules.ts', 'gym/library.ts']));
  });

  it.each(files)('%s imports only zod and ./', (file) => {
    const source = fs.readFileSync(path.join(SHARED, file), 'utf8');
    const specifiers = [...source.matchAll(/(?:from|import|require\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    // zod, and other shared files: ./x, or ../x from a sub-folder (never out of src/shared)
    for (const s of specifiers) expect(s === 'zod' || s.startsWith('./') || (file.includes('/') && /^\.\.\/[a-z-]+$/.test(s))).toBe(true);
    expect(source).not.toMatch(/\b(process|Buffer|__dirname|require|strapi)\b/);
  });
});
