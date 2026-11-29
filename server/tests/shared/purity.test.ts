import fs from 'node:fs';
import path from 'node:path';

const SHARED = path.join(__dirname, '..', '..', 'src', 'shared');

/**
 * The app imports src/shared in Hermes: only zod and other shared files may be imported, and no
 * Node or Strapi globals may be used.
 */
describe('src/shared stays pure', () => {
  const files = fs.readdirSync(SHARED).filter((f) => f.endsWith('.ts'));

  it.each(files)('%s imports only zod and ./', (file) => {
    const source = fs.readFileSync(path.join(SHARED, file), 'utf8');
    const specifiers = [...source.matchAll(/(?:from|import|require\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    for (const s of specifiers) expect(s === 'zod' || s.startsWith('./')).toBe(true);
    expect(source).not.toMatch(/\b(process|Buffer|__dirname|require|strapi)\b/);
  });
});
