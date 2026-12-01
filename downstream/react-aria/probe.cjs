// Identity probe for the react-aria downstream runner. Prepended to upstream's
// setupFilesAfterEnv, so it runs first in every test file and fails the file when the wrong DOM,
// a @ctrl/dom other than the installed release, a second @ctrl/dom instance, a second React, or a
// non-substituted Testing Library is loaded. Each test file appends one receipt line to
// $CTRL_DOM_RA_RECEIPTS, and after its tests one module-load record to $CTRL_DOM_RA_LOADS (the
// runner checks both).
"use strict";
const { appendFileSync } = require("node:fs");

const mode = process.env.CTRL_DOM_RA_MODE;
const repo = process.env.CTRL_DOM_RA_REPO;
const checkout = process.env.CTRL_DOM_RA_CHECKOUT;
/** The installed @ctrl/dom's real path (ctrl-dom modes). */
const installed = process.env.CTRL_DOM_RA_DOM;
const g = globalThis;
const modules = g[Symbol.for("ctrl-dom.dom.modules")];
// Node's own CommonJS cache: what the worker loaded outside Jest's registry (the environment, the
// DOM it loaded, Jest itself). Jest's `require('module')` is its own stand-in, hence getBuiltinModule.
const nodeModuleCache = process.getBuiltinModule("node:module")._cache;
const receipt = {
  mode,
  testPath: expect.getState().testPath,
  userAgent: navigator.userAgent,
  documentConstructor: document.constructor.name,
  react: require.resolve("react"),
  reactDom: require.resolve("react-dom"),
  testingLibrary: {},
};
const fail = (message) => {
  receipt.error = message;
  appendFileSync(process.env.CTRL_DOM_RA_RECEIPTS, JSON.stringify(receipt) + "\n");
  throw new Error(`[react-aria downstream probe] ${message}`);
};

if (mode === "jsdom") {
  if (modules !== undefined || !/jsdom/.test(navigator.userAgent)) fail("jsdom mode is not running on jsdom");
} else {
  if (modules === undefined) fail("ctrl-dom mode is not running under @ctrl/dom-jest-environment");
  // The installed release, in the test registry and in the environment (which loads it natively).
  receipt.domPackage = require.resolve("@ctrl/dom");
  if (!receipt.domPackage.startsWith(`${installed}/`))
    fail(`@ctrl/dom resolved to ${receipt.domPackage}, not the installed ${installed}`);
  if (!Object.keys(nodeModuleCache).some((file) => file.startsWith(`${installed}/dist/dom/`)))
    fail(`the environment did not load the DOM from the installed ${installed}`);
  // One @ctrl/dom per worker: the module the test registry sees is the instance whose window the
  // environment installed (the package's `@ctrl/dom` bridge hands it over; this proves it does).
  const dom = require("@ctrl/dom");
  receipt.singleDomInstance =
    dom === modules.dom &&
    dom.Node === g.Node &&
    document instanceof dom.Document &&
    require("@ctrl/dom/internal") === modules.internal;
  if (!receipt.singleDomInstance) fail("two @ctrl/dom instances (environment vs test registry)");
}

for (const spec of [
  "@testing-library/react",
  "@testing-library/react/pure",
  "@testing-library/dom",
  "@testing-library/user-event",
  "@testing-library/jest-dom",
]) {
  try {
    receipt.testingLibrary[spec] = require.resolve(spec);
  } catch (error) {
    receipt.testingLibrary[spec] = `unresolved: ${error.message.split("\n")[0]}`;
  }
}
if (mode !== "jsdom") {
  // ctrl-dom-full: the --shims packages are ours (the installed @ctrl/dom), the rest stock;
  // ctrl-dom: all stock.
  const shims = (process.env.CTRL_DOM_RA_SHIMS ?? "").split(",").filter(Boolean);
  for (const [spec, value] of Object.entries(receipt.testingLibrary)) {
    const pkg = /^@testing-library\/([a-z-]+)/.exec(spec)[1];
    const ours = value.startsWith(`${installed}/`);
    if (shims.includes(pkg) !== ours)
      fail(`${spec} resolved to ${value} (expected ${shims.includes(pkg) ? "ours" : "stock"})`);
  }
}

// One React: render a hook through @testing-library/react (ours in ctrl-dom-full) with the React the
// tests import. A second React/react-dom copy fails here with "Invalid hook call".
{
  const React = require("react");
  const { renderHook, cleanup } = require("@testing-library/react/pure");
  const previous = g.IS_REACT_ACT_ENVIRONMENT;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    const { result } = renderHook(() => React.useState(42));
    receipt.singleReact = result.current[0] === 42;
  } catch (error) {
    receipt.singleReact = false;
    receipt.reactError = String(error && error.message);
  } finally {
    cleanup();
    g.IS_REACT_ACT_ENVIRONMENT = previous;
  }
  if (!receipt.singleReact) fail(`React instance check failed: ${receipt.reactError}`);
}

appendFileSync(process.env.CTRL_DOM_RA_RECEIPTS, JSON.stringify(receipt) + "\n");

// After the file's tests: every module its registry loaded (Jest's `require.cache` lists them)
// plus everything the worker loaded natively. Nothing may come from this repository outside the
// checkout (our sources, per-package dists, release/); the runner also fails ctrl-dom-full on any
// stock Testing Library module.
const STOCK_TESTING_LIBRARY = /\/node_modules\/@testing-library\/(react|dom|user-event|jest-dom)\//;
afterAll(() => {
  const loaded = [...new Set([...Object.keys(require.cache), ...Object.keys(nodeModuleCache)])];
  const record = {
    testPath: receipt.testPath,
    modules: loaded.length,
    workspace: loaded.filter((file) => file.startsWith(`${repo}/`) && !file.startsWith(`${checkout}/`)),
    stockTestingLibrary: loaded.filter((file) => STOCK_TESTING_LIBRARY.test(file)),
  };
  appendFileSync(process.env.CTRL_DOM_RA_LOADS, JSON.stringify(record) + "\n");
});
