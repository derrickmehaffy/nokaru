import type { Config } from 'jest';

const config: Config = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.(t|j)sx?$': ['@swc/jest', { jsc: { target: 'es2022' } }],
    // Better Auth and its peers ship ESM only. Node 24 can require() them, Jest's module
    // registry cannot, so they are compiled to CommonJS for the test run.
    '^.+\\.mjs$': ['@swc/jest', { jsc: { target: 'es2022' }, module: { type: 'commonjs' } }],
  },
  transformIgnorePatterns: [
    '/node_modules/(?!(better-auth|@better-auth|better-call|@better-fetch|jose|nanostores|kysely|rou3|defu|uncrypto|@noble|zod|@strapi-community|quick-lru|keyv|@keyv|cache-manager)/)',
  ],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'mjs', 'cjs', 'json'],
  globalSetup: '<rootDir>/tests/helpers/global-setup.ts',
  testTimeout: 60_000,
  // The rest-cache memory store keeps a timer that outlives strapi.destroy() (RC-001); without
  // this the run never exits after the last test
  forceExit: true,
  // Strapi boots are heavy; keep parallelism modest so SQLite files and CPU are not contended.
  maxWorkers: '50%',
};

export default config;
