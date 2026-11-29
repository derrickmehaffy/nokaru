import type { Config } from 'jest';

const config: Config = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.(t|j)sx?$': ['@swc/jest', { jsc: { target: 'es2022' } }],
  },
  globalSetup: '<rootDir>/tests/helpers/global-setup.ts',
  testTimeout: 60_000,
  // Strapi boots are heavy; keep parallelism modest so SQLite files and CPU are not contended.
  maxWorkers: '50%',
};

export default config;
