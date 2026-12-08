// Jest resolver for the Sentry downstream suite. Delegates to upstream's own
// tests/js/jestWorkspaceResolver.cjs for everything, except that bare imports made from this
// harness directory (or a --scratch directory) resolve from Sentry's tests/js workspace (the
// harness lives outside the checkout).
// Receipts, appended to $CTRL_DOM_SENTRY_OUT/resolutions.jsonl (deduplicated per worker), let the
// report prove one React, where @testing-library/* went, and that nothing came from this repository:
//   - every react / react-dom / @testing-library/* / @ctrl/dom request;
//   - every module resolved into the installed @ctrl/dom (node_modules/.ctrl-dom/) or a stock
//     Testing Library package, whatever the request (moduleNameMapper hands us mapped paths);
//   - every module resolved into this repository outside the checkout, marked `workspace`: a
//     guard failure (run.ts). harness/env-ctrl-dom.cjs checks the environment's own loads.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const checkout = process.env.CTRL_DOM_SENTRY_CHECKOUT;
const out = process.env.CTRL_DOM_SENTRY_OUT;
const repo = path.resolve(__dirname, "../../..");
const harness = __dirname + path.sep;
const scratch = process.env.CTRL_DOM_SENTRY_SCRATCH;
const upstream = require(path.join(checkout, "tests/js/jestWorkspaceResolver.cjs"));
const testsJs = path.join(checkout, "tests/js");
// Jest's default resolver returns real paths.
const realCheckout = fs.realpathSync(checkout);

const RECORD = /^(react|react-dom|@testing-library\/[a-z-]+|@ctrl\/dom)(\/|$)/;
const LIBRARY = /\/node_modules\/(\.ctrl-dom|@testing-library)\//;
const seen = new Set();
const inCheckout = (p) => p === realCheckout || p.startsWith(realCheckout + path.sep);
const fmt = (p) =>
  inCheckout(p)
    ? path.relative(realCheckout, p) || "."
    : p.startsWith(repo + path.sep)
      ? "<ctrl-dom>/" + path.relative(repo, p)
      : p;

module.exports = function resolve(request, options) {
  let opts = options;
  if (
    options.basedir === __dirname ||
    options.basedir.startsWith(harness) ||
    (scratch && options.basedir.startsWith(scratch))
  ) {
    if (!request.startsWith(".") && !path.isAbsolute(request)) opts = { ...options, basedir: testsJs };
  }
  const result = upstream(request, opts);
  if (out) {
    const workspace =
      result.startsWith(repo + path.sep) &&
      !inCheckout(result) &&
      !result.startsWith(harness) &&
      !(scratch && result.startsWith(scratch));
    if (workspace || RECORD.test(request) || LIBRARY.test(result)) {
      const line = JSON.stringify({
        request: fmt(request),
        importer: fmt(options.basedir),
        id: fmt(fs.realpathSync(result)),
        ...(workspace ? { workspace } : {}),
      });
      if (!seen.has(line)) {
        seen.add(line);
        fs.appendFileSync(path.join(out, "resolutions.jsonl"), line + "\n");
      }
    }
  }
  return result;
};
