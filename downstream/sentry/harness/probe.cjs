// setupFilesAfterEnv (first, every mode): proves which DOM and which Testing Library this test
// file runs on, and fails the file otherwise. Receipts: $CTRL_DOM_SENTRY_OUT/environments.jsonl.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const mode = process.env.CTRL_DOM_SENTRY_MODE;
const out = process.env.CTRL_DOM_SENTRY_OUT;
const checkout = process.env.CTRL_DOM_SENTRY_CHECKOUT;
// The @ctrl/dom run.ts installed into the checkout (downstream/release.ts), as a real path.
const installed = process.env.CTRL_DOM_SENTRY_INSTALLED_DOM;
const g = globalThis;
const receipt = {
  mode,
  pid: process.pid,
  testPath: path.relative(checkout, expect.getState().testPath ?? ""),
  userAgent: navigator.userAgent,
  documentConstructor: document.constructor.name,
};
const modules = g[Symbol.for("ctrl-dom.dom.modules")];
if (mode === "jsdom") {
  if (modules || !navigator.userAgent.includes("jsdom")) throw new Error("jsdom mode is not running on jsdom");
} else {
  if (!modules) throw new Error(`${mode}: @ctrl/dom-jest-environment did not install @ctrl/dom`);
  // The checkout resolves @ctrl/dom to the installed package (its bridge, which hands every importer
  // the environment's DOM), and the environment, the test registry and the globals share one instance.
  const resolved = require.resolve("@ctrl/dom", { paths: [checkout] });
  receipt.domEntry = path.relative(checkout, resolved);
  if (!resolved.startsWith(installed + path.sep))
    throw new Error(`${mode}: @ctrl/dom resolves to ${resolved}, not the installed ${installed}`);
  const dom = require(resolved);
  receipt.singleDomInstance =
    dom === modules.dom &&
    document instanceof dom.Document &&
    g.Node === dom.Node &&
    g[Symbol.for("ctrl-dom.sentry.window")]?.document === document;
  if (!receipt.singleDomInstance)
    throw new Error(`${mode}: more than one @ctrl/dom instance (environment vs test registry)`);
}
if (mode === "ctrl-dom-full" || mode === "ctrl-dom-nohacks") {
  const dist = (file) => path.join(installed, "dist", file);
  const expected = {
    "@testing-library/react": dist("react/index.cjs"),
    "@testing-library/dom": dist("testing-library/index.cjs"),
    "@testing-library/user-event": dist("user-event/index.cjs"),
    "@testing-library/jest-dom": dist("jest-dom/index.cjs"),
  };
  const shims = (process.env.CTRL_DOM_SENTRY_SHIMS ?? "react,dom,user-event,jest-dom").split(",");
  receipt.shims = {};
  for (const [spec, file] of Object.entries(expected)) {
    if (!shims.includes(spec.slice("@testing-library/".length))) continue;
    receipt.shims[spec] = require.resolve(spec) === file;
  }
  if (Object.values(receipt.shims).some((ok) => !ok))
    throw new Error("Testing Library mappings did not apply: " + JSON.stringify(receipt.shims));
}
fs.appendFileSync(path.join(out, "environments.jsonl"), JSON.stringify(receipt) + "\n");
