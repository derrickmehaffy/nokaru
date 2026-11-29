const preset = require('jest-expo/jest-preset');

// better-auth's client (and its deps) ship ESM-only `.mjs`: let babel-jest
// transform them, using the preset's own babel-jest entry for `.mjs` too.
const ESM_PACKAGES = ['better-auth', '@better-auth', '@better-fetch', 'better-call', 'nanostores', 'defu'];
const babelJest = preset.transform['\\.[jt]sx?$'];

module.exports = {
  preset: 'jest-expo',
  transform: {
    '\\.mjs$': babelJest,
  },
  transformIgnorePatterns: [
    preset.transformIgnorePatterns[0].replace('(?!(', `(?!(${ESM_PACKAGES.join('|')}|`),
    ...preset.transformIgnorePatterns.slice(1),
  ],
  moduleNameMapper: {
    '^@nokaru/shared$': '<rootDir>/../server/src/shared/index.ts',
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  // Test helpers that live next to the tests but are not suites themselves.
  testPathIgnorePatterns: ['/node_modules/', '/__tests__/fakeServer\\.ts$'],
};
