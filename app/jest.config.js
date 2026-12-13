const preset = require('jest-expo/jest-preset');

// better-auth's client (and its deps) ship ESM-only `.mjs`: let babel-jest
// transform them, using the preset's own babel-jest entry for `.mjs` too.
const ESM_PACKAGES = ['better-auth', '@better-auth', '@better-fetch', 'better-call', 'nanostores', 'defu'];
const babelJest = preset.transform['\\.[jt]sx?$'];

module.exports = {
  preset: 'jest-expo',
  // Runs before each test file, after the preset's own setup
  setupFiles: [...(preset.setupFiles ?? []), '<rootDir>/jest.env.js'],
  // Runs before each test (beforeEach): the gym's one-page setting starts off in tests
  setupFilesAfterEnv: [...(preset.setupFilesAfterEnv ?? []), '<rootDir>/jest.after-env.js'],
  transform: {
    '\\.mjs$': babelJest,
  },
  transformIgnorePatterns: [
    preset.transformIgnorePatterns[0].replace('(?!(', `(?!(${ESM_PACKAGES.join('|')}|`),
    ...preset.transformIgnorePatterns.slice(1),
  ],
  moduleNameMapper: {
    '^@nokaru/shared$': '<rootDir>/../server/src/shared/index.ts',
    // server/src/shared imports 'zod': always the app's copy (one zod instance, even
    // when server/node_modules is installed next to it).
    '^zod$': '<rootDir>/node_modules/zod',
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  // server/src/shared is outside the app: babel's injected helpers (@babel/runtime)
  // must resolve from the app's node_modules too (server/node_modules may not exist).
  modulePaths: ['<rootDir>/node_modules'],
  // One machine runs every session's suites: at most 4 workers, whatever the core count. Override
  // per run with `npm test -- --maxWorkers=N` (scripts/jest-workers.test.mjs keeps this default).
  maxWorkers: 4,
  // Test helpers that live next to the tests but are not suites themselves.
  testPathIgnorePatterns: ['/node_modules/', '/__tests__/fakeServer\\.ts$', '/__tests__/migrationHarness\\.ts$', '/__tests__/fakeAuthServer\\.ts$', '/__tests__/keptLiftsTestCatalog\\.ts$'],
};
