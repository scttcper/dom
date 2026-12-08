"use strict";
module.exports = {
  preset: "@ctrl/dom",
  testMatch: ["<rootDir>/stock.jest.test.cjs"],
  setupFilesAfterEnv: ["@ctrl/dom/jest-dom"],
};
