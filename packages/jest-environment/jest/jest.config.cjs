// Jest project for the integration tests (run by test/jest.test.ts, or directly with
// `pnpm exec jest --config jest/jest.config.cjs` from this package).
'use strict';

module.exports = {
  rootDir: __dirname,
  testEnvironment: '@ctrl/dom-jest-environment',
  testMatch: ['<rootDir>/**/*.test.cjs'],
  transform: {},
  // A handful of files: crawling them beats a watchman query (~0.4 s per run where watchman runs).
  watchman: false,
  testEnvironmentOptions: { url: 'http://localhost:3000/start', width: 1280 },
};
