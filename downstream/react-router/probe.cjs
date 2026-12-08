// Identity probe for the react-router downstream runner. Prepended to upstream's
// setupFilesAfterEnv, so it runs first in every test file and fails the file when the wrong DOM,
// a @ctrl/dom other than the installed release, a second @ctrl/dom instance, a second React, or a
// non-substituted Testing Library is loaded. Each test file appends one receipt line to
// $CTRL_DOM_RR_RECEIPTS (the runner checks them).
"use strict";
const { appendFileSync } = require("node:fs");
const { join } = require("node:path");

const mode = process.env.CTRL_DOM_RR_MODE;
// The installed @ctrl/dom (its real path, inside the checkout's node_modules).
const installed = process.env.CTRL_DOM_RR_INSTALLED;
const g = globalThis;
const modules = g[Symbol.for("ctrl-dom.dom.modules")];

// Files with a `@jest-environment node` docblock (server runtime, SSR) run without a DOM in every
// mode: nothing to prove beyond that.
if (typeof document === "undefined") {
  if (modules !== undefined) throw new Error("[react-router downstream probe] @ctrl/dom modules on a DOM-less global");
  appendFileSync(
    process.env.CTRL_DOM_RR_RECEIPTS,
    JSON.stringify({ mode, testPath: expect.getState().testPath, environment: "node" }) + "\n",
  );
  return;
}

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
  appendFileSync(process.env.CTRL_DOM_RR_RECEIPTS, JSON.stringify(receipt) + "\n");
  throw new Error(`[react-router downstream probe] ${message}`);
};

if (mode === "jsdom") {
  if (modules !== undefined || !/jsdom/.test(navigator.userAgent)) fail("jsdom mode is not running on jsdom");
} else {
  if (modules === undefined) fail("ctrl-dom mode is not running under @ctrl/dom-jest-environment");
  // The test registry resolves @ctrl/dom to the installed copy (its bridge).
  receipt.domPackage = require.resolve("@ctrl/dom");
  if (!receipt.domPackage.startsWith(`${installed}/`))
    fail(`@ctrl/dom resolved to ${receipt.domPackage}, not the installed ${installed}`);
  // The environment, which Node loads outside the test registry, imported that same copy: Node's
  // own require (not the test registry's) of the installed bridge returns the module the
  // environment published, not a second load.
  receipt.environmentDom =
    process.getBuiltinModule("node:module").createRequire(__filename)(join(installed, "dist/bridge/index.js")) ===
    modules.dom;
  if (!receipt.environmentDom) fail(`@ctrl/dom-jest-environment did not load the installed @ctrl/dom (${installed})`);
  // One @ctrl/dom per worker: the module the test registry sees is the instance whose window the
  // environment installed (the published bridges return it; this proves they apply).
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
if (mode === "ctrl-dom-full") {
  const shims = (process.env.CTRL_DOM_RR_SHIMS ?? "").split(",").filter(Boolean);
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

appendFileSync(process.env.CTRL_DOM_RR_RECEIPTS, JSON.stringify(receipt) + "\n");
