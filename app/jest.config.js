module.exports = {
  preset: 'jest-expo',
  moduleNameMapper: {
    '^@nokaru/shared$': '<rootDir>/../server/src/shared/index.ts',
    '^@/(.*)$': '<rootDir>/src/$1',
  },
};
