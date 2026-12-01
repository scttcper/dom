// ctrl-dom modes: the installed @ctrl/dom-jest-environment (what `testEnvironment:
// "@ctrl/dom-jest-environment"` and `preset: "@ctrl/dom"` name), resolved by name from the checkout
// the way Jest resolves a testEnvironment from rootDir, in place of jsdom. It is not named as
// testEnvironment directly because upstream does not name jsdom directly either: this composes it
// the way upstream composes jsdom in tests/js/sentry-test/jest-environment.cjs:
//   - same process-wide --retain-maps-for-n-gc=0 V8 flag (upstream's leak workaround for vm
//     contexts kept alive by optimized code; applies to any per-file vm context);
//   - @sentry/jest-environment's createEnvironment() factory (test tracing; inert locally since
//     dsn is false) with our environment as its base, wrapped with upstream's
//     wrapWithStructuredClone;
//   - the measurement-only subclass shared by every mode.
//
// No adapter bridge: @ctrl/dom-jest-environment exposes `environment.dom.reconfigure({url})`, which
// @sentry/jest-environment copies to `global.jsdom` exactly as it does for JSDOM.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { createRequire, registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const { instrument } = require("./instrument.cjs");

v8.setFlagsFromString("--retain-maps-for-n-gc=0");

const checkout = process.env.CTRL_DOM_SENTRY_CHECKOUT;
const repo = path.resolve(__dirname, "../../..");

// Workspace guard, host realm: the environment and everything it imports (@ctrl/dom, Jest's
// packages) must load from the checkout, never from this repository (harness/resolver.cjs records
// the same for the test realm). The hook only watches this one load.
const repoUrl = pathToFileURL(repo).href + "/";
const checkoutUrl = pathToFileURL(fs.realpathSync(checkout)).href + "/";
const workspaceLoads = [];
const guard = registerHooks({
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context);
    if (result.url.startsWith(repoUrl) && !result.url.startsWith(checkoutUrl)) workspaceLoads.push(result.url);
    return result;
  },
});
let ctrlDomModule;
try {
  ctrlDomModule = createRequire(path.join(checkout, "package.json"))("@ctrl/dom-jest-environment");
} finally {
  guard.deregister();
}
if (workspaceLoads.length)
  throw new Error(`@ctrl/dom-jest-environment loaded from this repository: ${workspaceLoads.join(", ")}`);
const CtrlDomEnvironment = ctrlDomModule.TestEnvironment ?? ctrlDomModule.default;

const testsRequire = createRequire(path.join(checkout, "tests/js/package.json"));
const sentryEnvDir = path.dirname(testsRequire.resolve("@sentry/jest-environment/jsdom"));
const createEnvironment = require(path.join(sentryEnvDir, "createEnvironment.js"));
const wrapWithStructuredClone = require(path.join(checkout, "tests/js/sentry-test/wrapWithStructuredClone.cjs"));

// --triage (run.ts) has no ctrl-dom workarounds left: every filed blocker is fixed in @ctrl/dom
// (TRIAGE.md). Kept so the flag still parses and reports stay labelled.
const TRIAGE = process.env.CTRL_DOM_SENTRY_TRIAGE === "1";
const triageApplied = [];

class CtrlDomSentryEnvironment extends CtrlDomEnvironment {
  constructor(config, context) {
    super(config, context);
    if (TRIAGE) this.global[Symbol.for("ctrl-dom.sentry.triage")] = triageApplied;
    // Lets the probe prove which window/@ctrl/dom instance the test realm sees.
    this.global[Symbol.for("ctrl-dom.sentry.window")] = this.ctrlDomWindow;
  }
}

const Sentry = wrapWithStructuredClone(
  createEnvironment({ baseEnvironment: { TestEnvironment: CtrlDomSentryEnvironment } }),
);

module.exports = instrument(Sentry);
