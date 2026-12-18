/**
 * The share card's provider paths (plugins/withSharePaths.js): one entry, the cache's share/ folder,
 * overriding expo-sharing's paths (whole external storage, files and cache). It must match the
 * folder features/share/shareCard.ts writes to. expo-sharing's own config plugin (receiving shares)
 * stays out of app.config.ts.
 */
const fs = require('fs');
const path = require('path');
const { buildSharePaths, SHARE_SUBDIR, PATHS_NAME } = require('../withSharePaths');

describe('withSharePaths', () => {
  it('serves only the cache share/ folder', () => {
    const xml = buildSharePaths();
    expect(xml.match(/<[a-z-]+-path /g)).toEqual(['<cache-path ']);
    expect(xml).toContain(`path="${SHARE_SUBDIR}"`);
    expect(xml).not.toMatch(/path="\.?"/);
    expect(PATHS_NAME).toBe('sharing_provider_paths');
  });

  it("matches the share card's folder, and the expo-sharing receiving plugin isn't used", () => {
    const share = fs.readFileSync(path.join(__dirname, '../../src/features/share/shareCard.ts'), 'utf8');
    expect(share).toContain(`export const SHARE_DIR = '${SHARE_SUBDIR.replace(/\/$/, '')}';`);
    const config = fs.readFileSync(path.join(__dirname, '../../app.config.ts'), 'utf8');
    expect(config).toContain("'./plugins/withSharePaths'");
    expect(config).not.toMatch(/['"]expo-sharing['"]/);
  });
});
