// jsdom mode: upstream's tests/js/sentry-test/jest-environment.cjs, unchanged (it sets
// --retain-maps-for-n-gc=0 and wraps @sentry/jest-environment/jsdom), plus the measurement-only
// subclass shared by every mode (instrument.cjs).
"use strict";
const { instrument } = require("./instrument.cjs");

module.exports = instrument(require("../sentry-test/jest-environment.cjs"));
