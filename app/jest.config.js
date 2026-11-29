module.exports = {
  preset: 'jest-expo',
  moduleNameMapper: {
    '^@nokaru/shared$': '<rootDir>/../server/src/shared/index.ts',
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  // Test helpers that live next to the tests but are not suites themselves.
  testPathIgnorePatterns: ['/node_modules/', '/__tests__/fakeServer\\.ts$'],
};
