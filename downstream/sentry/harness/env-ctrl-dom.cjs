// ctrl-dom modes: the installed @ctrl/dom-jest-environment (what `testEnvironment:
// "@ctrl/dom-jest-environment"` and `preset: "@ctrl/dom"` name) in place of jsdom. It is not named
// as testEnvironment directly because upstream does not name jsdom directly either: this composes it
// the way upstream composes jsdom in tests/js/sentry-test/jest-environment.cjs:
//   - same process-wide --retain-maps-for-n-gc=0 V8 flag (upstream's leak workaround for vm
//     contexts kept alive by optimized code; applies to any per-file vm context);
//   - @sentry/jest-environment's createEnvironment() factory (test tracing; inert locally since
//     dsn is false) with our environment as its base, wrapped with upstream's
//     wrapWithStructuredClone;
//   - the measurement-only subclass shared by every mode (instrument.cjs).
//
// run.ts copies this file into the checkout's tests/js/.ctrl-dom-harness/, so its bare imports
// resolve like Sentry's own: @ctrl/* to the installed release. No adapter bridge:
// @ctrl/dom-jest-environment exposes `environment.dom.reconfigure({url})`, which
// @sentry/jest-environment copies to `global.jsdom` exactly as it does for JSDOM.
"use strict";
const path = require("node:path");
const v8 = require("node:v8");
const { TestEnvironment } = require("@ctrl/dom-jest-environment");
const { instrument } = require("./instrument.cjs");

v8.setFlagsFromString("--retain-maps-for-n-gc=0");

const createEnvironment = require(
  path.join(path.dirname(require.resolve("@sentry/jest-environment/jsdom")), "createEnvironment.js"),
);
const wrapWithStructuredClone = require("../sentry-test/wrapWithStructuredClone.cjs");

module.exports = instrument(wrapWithStructuredClone(createEnvironment({ baseEnvironment: { TestEnvironment } })));
