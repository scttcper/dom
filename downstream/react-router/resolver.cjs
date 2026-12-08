// Jest resolver for the react-router downstream runner's ctrl-dom modes. Instrumentation only: it
// delegates every request to Jest's default resolver and appends to $CTRL_DOM_RR_RESOLUTIONS every
// module that resolves into this repository outside the upstream checkout (our sources,
// per-package dists or release/ instead of the installed copy) and, in ctrl-dom-full, every stock
// @testing-library/{react,dom,user-event,jest-dom} module. The runner fails on either.
"use strict";
const { appendFileSync } = require("node:fs");

const repo = `${process.env.CTRL_DOM_RR_REPO}/`;
const checkout = `${process.env.CTRL_DOM_RR_CHECKOUT}/`;
const full = process.env.CTRL_DOM_RR_MODE === "ctrl-dom-full";
const STOCK_TESTING_LIBRARY = /\/node_modules\/@testing-library\/(react|dom|user-event|jest-dom)\//;
const seen = new Set();

function record(kind, request, id) {
  const line = JSON.stringify({ kind, request, id });
  if (seen.has(line)) return;
  seen.add(line);
  appendFileSync(process.env.CTRL_DOM_RR_RESOLUTIONS, line + "\n");
}

module.exports = (request, options) => {
  const id = options.defaultResolver(request, options);
  if (id.startsWith(repo) && !id.startsWith(checkout)) record("workspace", request, id);
  else if (full && STOCK_TESTING_LIBRARY.test(id)) record("stock", request, id);
  return id;
};
