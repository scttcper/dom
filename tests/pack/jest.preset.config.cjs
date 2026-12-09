// @ctrl/dom's and @ctrl/sentry-tests' README setups together (see vitest.plugin.config.ts for the
// Spotlight address).
"use strict";
module.exports = {
  preset: "@ctrl/dom",
  testMatch: ["<rootDir>/stock.jest.test.cjs", "<rootDir>/stock.esm.jest.test.mjs", "<rootDir>/mock.jest.test.cjs"],
  setupFilesAfterEnv: ["@ctrl/dom/jest-dom"],
  reporters: ["default", ["@ctrl/sentry-tests/jest", { spotlight: "http://127.0.0.1:9/stream" }]],
  testRunner: "@ctrl/sentry-tests/jest-runner",
};
