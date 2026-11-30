const fs = require('fs');
const path = require('path');
const { applyReleaseSigning } = require('../withReleaseSigning');

const template = fs.readFileSync(path.join(__dirname, 'fixtures/app.build.gradle'), 'utf8');

describe('withReleaseSigning', () => {
  const out = applyReleaseSigning(template);
  const release = out.slice(out.indexOf('buildTypes'));

  it('adds a release signing config fed only by NOKARU_UPLOAD_* properties', () => {
    expect(out).toMatch(/release \{ \/\/ nokaru: release signing/);
    for (const p of ['NOKARU_UPLOAD_STORE_FILE', 'NOKARU_UPLOAD_STORE_PASSWORD', 'NOKARU_UPLOAD_KEY_ALIAS', 'NOKARU_UPLOAD_KEY_PASSWORD']) {
      expect(out).toContain(p);
    }
  });

  it('release build type never uses the debug key: the release key, or none when CI signs afterwards', () => {
    const releaseBlock = release.slice(release.indexOf('release {'));
    expect(releaseBlock).toContain("signingConfig ((project.findProperty('NOKARU_UNSIGNED_RELEASE') == 'true') ? null : signingConfigs.release)");
    expect(releaseBlock.split('debug {')[0]).not.toMatch(/signingConfigs\.debug/);
  });

  it('the missing-properties check is skipped only in the "CI signs afterwards" mode', () => {
    expect(out).toContain("if (releaseTask != null && !(project.findProperty('NOKARU_UNSIGNED_RELEASE') == 'true')) {");
  });

  it('keeps debug builds on the debug key', () => {
    expect(out).toMatch(/debug \{\s*\n\s*signingConfig signingConfigs\.debug/);
  });

  it('fails release builds with a clear message when properties are missing', () => {
    expect(out).toContain('Release signing is not configured');
    expect(out).toContain("n.endsWith('Release')");
  });

  it('contains no secret values', () => {
    expect(out).not.toMatch(/NOKARU_UPLOAD_\w+\s*=/);
  });

  it('is idempotent', () => {
    expect(applyReleaseSigning(out)).toBe(out);
  });
});
