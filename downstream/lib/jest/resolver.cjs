// Jest resolver for the Jest suites: instrumentation only. It resolves every request as upstream
// does ($CTRL_DOM_DOWNSTREAM_RESOLVER, upstream's own resolver, or Jest's default) and appends to
// $CTRL_DOM_DOWNSTREAM_OUT/modules.jsonl, once per worker (lib/runner.ts checks them):
//   - react: where `react` and `react-dom` resolve;
//   - workspace: a module resolved into this repository outside the checkout (our sources or
//     dist/ instead of the installed package);
//   - stock: in ctrl-dom-full, an import of a package --shims substitutes (or a public subpath)
//     that resolved to the stock copy: it escaped the preset's mapping. Add-ons reaching into stock
//     internals load them whatever the mapping says, as in a user's suite (shadow-dom-testing-library
//     requires `@testing-library/dom/dist/role-helpers`), so `dist/` requests do not count.
"use strict";
const { appendFileSync } = require("node:fs");
const { join } = require("node:path");

const env = process.env;
const repo = `${env.CTRL_DOM_DOWNSTREAM_REPO}/`;
const checkout = `${env.CTRL_DOM_DOWNSTREAM_CHECKOUT}/`;
const shims = env.CTRL_DOM_DOWNSTREAM_SHIMS.split(",").filter(Boolean);
const upstream = env.CTRL_DOM_DOWNSTREAM_RESOLVER ? require(env.CTRL_DOM_DOWNSTREAM_RESOLVER) : null;
const seen = new Set();

function record(kind, request, id) {
  const line = JSON.stringify({ kind, request, id });
  if (seen.has(line)) return;
  seen.add(line);
  appendFileSync(join(env.CTRL_DOM_DOWNSTREAM_OUT, "modules.jsonl"), line + "\n");
}

module.exports = (request, options) => {
  const id = upstream ? upstream(request, options) : options.defaultResolver(request, options);
  if (request === "react" || request === "react-dom") record("react", request, id);
  if (id.startsWith(repo) && !id.startsWith(checkout)) record("workspace", request, id);
  const stock = /^@testing-library\/(react|dom|user-event|jest-dom)(?:$|\/(?!dist\/))/.exec(request);
  if (stock && shims.includes(stock[1]) && id.includes("/node_modules/@testing-library/")) record("stock", request, id);
  return id;
};
