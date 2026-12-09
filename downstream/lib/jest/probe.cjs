// Identity probe for the Jest suites: first in every test file's setupFilesAfterEnv. lib/jest.ts
// copies it into the checkout, so its bare imports resolve like an upstream test's. It appends one
// receipt per file to $CTRL_DOM_DOWNSTREAM_OUT/environments.jsonl, and fails the file (receipt
// `error`) when it runs on the wrong DOM, a @ctrl/dom or environment other than the installed
// packages, two @ctrl/dom instances, two Reacts, or the wrong Testing Library. Modules the worker
// loaded natively (the environment and its DOM) from this repository outside the checkout go to
// modules.jsonl; resolver.cjs records the test registry's. lib/runner.ts checks both.
"use strict";
const { appendFileSync } = require("node:fs");
const { join } = require("node:path");

const env = process.env;
const mode = env.CTRL_DOM_DOWNSTREAM_MODE;
const repo = `${env.CTRL_DOM_DOWNSTREAM_REPO}/`;
const checkout = `${env.CTRL_DOM_DOWNSTREAM_CHECKOUT}/`;
/** The installed packages' real paths (downstream/release.ts). */
const installedDom = `${env.CTRL_DOM_DOWNSTREAM_DOM}/`;
const installedEnvironment = `${env.CTRL_DOM_DOWNSTREAM_JEST_ENVIRONMENT}/`;
const shims = env.CTRL_DOM_DOWNSTREAM_SHIMS.split(",").filter(Boolean);
const g = globalThis;
const modules = g[Symbol.for("ctrl-dom.dom.modules")];
// Node's own module cache (Jest's `require('module')` is a stand-in): what the worker loaded
// outside the test registry, the environment and the DOM it imported included.
const nodeCache = Object.keys(process.getBuiltinModule("node:module")._cache);
const receipt = { mode, testPath: expect.getState().testPath };
const write = (file, record) => appendFileSync(join(env.CTRL_DOM_DOWNSTREAM_OUT, file), JSON.stringify(record) + "\n");
const fail = (message) => {
  receipt.error = message;
  write("environments.jsonl", receipt);
  throw new Error(`[downstream probe] ${message}`);
};

for (const id of nodeCache)
  if (id.startsWith(repo) && !id.startsWith(checkout))
    write("modules.jsonl", { kind: "workspace", request: "(worker)", id });

// `@jest-environment node` files (server code, SSR) have no DOM in any mode.
if (typeof document === "undefined") {
  if (modules !== undefined) fail("@ctrl/dom modules on a DOM-less global");
  write("environments.jsonl", { ...receipt, environment: "node" });
} else {
  probe();
  write("environments.jsonl", receipt);
}

function probe() {
  receipt.userAgent = navigator.userAgent;
  if (mode === "jsdom") {
    if (modules !== undefined || !navigator.userAgent.includes("jsdom")) fail("jsdom mode is not running on jsdom");
  } else {
    if (modules === undefined) fail(`${mode} is not running under @ctrl/dom-jest-environment`);
    if (!nodeCache.some((id) => id.startsWith(installedEnvironment)))
      fail(`Jest did not load the installed @ctrl/dom-jest-environment (${installedEnvironment})`);
    if (!nodeCache.some((id) => id.startsWith(`${installedDom}dist/`)))
      fail(`the environment did not load the installed @ctrl/dom (${installedDom})`);
    // The test registry resolves @ctrl/dom (from the checkout, where release.ts links it) to the
    // installed package, whose bridge hands out the instance whose window the environment
    // installed: one @ctrl/dom per worker.
    const fromCheckout = (spec) => require(require.resolve(spec, { paths: [env.CTRL_DOM_DOWNSTREAM_CHECKOUT] }));
    receipt.dom = require.resolve("@ctrl/dom", { paths: [env.CTRL_DOM_DOWNSTREAM_CHECKOUT] });
    if (!receipt.dom.startsWith(installedDom)) fail(`@ctrl/dom resolved to ${receipt.dom}, not the installed package`);
    const dom = fromCheckout("@ctrl/dom");
    const single =
      dom === modules.dom &&
      dom.Node === g.Node &&
      document instanceof dom.Document &&
      fromCheckout("@ctrl/dom/internal") === modules.internal;
    if (!single) fail("two @ctrl/dom instances (environment vs test registry)");

    // The --shims packages are ours in ctrl-dom-full ($CTRL_DOM_DOWNSTREAM_SHIMS), the rest stock.
    receipt.testingLibrary = {};
    for (const spec of [
      "@testing-library/react",
      "@testing-library/react/pure",
      "@testing-library/dom",
      "@testing-library/user-event",
      "@testing-library/jest-dom",
    ]) {
      let id;
      try {
        id = require.resolve(spec);
      } catch {
        continue; // not a dependency of this suite
      }
      receipt.testingLibrary[spec] = id;
      const shimmed = shims.includes(/^@testing-library\/([a-z-]+)/.exec(spec)[1]);
      if (shimmed !== id.startsWith(installedDom))
        fail(`${spec} resolved to ${id} (expected ${shimmed ? "the installed @ctrl/dom's" : "stock"})`);
    }
  }

  // One React: a hook rendered through @testing-library/react (ours in ctrl-dom-full) with the
  // React the tests import. A second React or react-dom fails with "Invalid hook call".
  const React = require("react");
  const { renderHook, cleanup } = require("@testing-library/react/pure");
  const act = g.IS_REACT_ACT_ENVIRONMENT;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  let error = null;
  try {
    if (renderHook(() => React.useState(42)).result.current[0] !== 42) error = "renderHook returned the wrong state";
  } catch (thrown) {
    error = thrown.message;
  } finally {
    cleanup();
    g.IS_REACT_ACT_ENVIRONMENT = act;
  }
  if (error !== null) fail(`React instance check failed: ${error}`);
}
