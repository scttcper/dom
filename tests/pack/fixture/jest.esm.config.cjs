// (d4) the README's Jest setup (`preset: "@ctrl/dom"`) under native ESM: Jest run with
// `node --experimental-vm-modules`, an ES module test file.
"use strict";
module.exports = {
  preset: "@ctrl/dom",
  testMatch: ["<rootDir>/stock.esm.jest.test.mjs"],
  setupFilesAfterEnv: ["@ctrl/dom/jest-dom"],
  transform: { "\\.[cm]?js$": "<rootDir>/record-transform.cjs" },
  transformIgnorePatterns: [],
};
