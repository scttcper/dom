// @vitest-environment node
/**
 * render() and getQueriesForElement() with custom queries (MUI's createRenderer passes
 * `{ ...queries, ...customQueries }` to every render) build objects V8 keeps in fast mode. Bound
 * into `{}` one computed key at a time, ~50 queries put the object in dictionary mode, and render()
 * copied its result out of it the slow way. Checked in a fresh Node process: whether keyed stores
 * normalize an object depends on the shapes the process built before. Not a spec; what it relies on:
 *
 * V8 — Fast properties: https://v8.dev/blog/fast-properties
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const pkg = fileURLToPath(new URL("../..", import.meta.url));

const PROBE = `
import "@ctrl/dom/register";
import { createElement } from "react";
import { cleanup, getQueriesForElement, queries, render } from "@ctrl/dom/react/pure";

const hasFastProperties = new Function("object", "return %HasFastProperties(object)");
const custom = {
  queryAllByFoo: (container) => Array.from(container.querySelectorAll("[data-foo]")),
  getByFoo: (container) => container.querySelector("[data-foo]"),
  whereAmI: (container) => container,
};
// A module namespace as Vitest's module runner and Babel's interop hand it over: enumerable getters.
const merged = { ...queries, ...custom };
const namespace = Object.create(null);
for (const key of Object.keys(merged)) Object.defineProperty(namespace, key, { enumerable: true, get: () => merged[key] });
const inputs = {
  "MUI's { ...queries, ...customQueries }": () => ({ ...queries, ...custom }),
  "a module namespace": () => namespace,
  "custom queries alone": () => ({ ...custom }),
};
const fast = {};
for (const [name, make] of Object.entries(inputs)) {
  fast[name] = {
    getQueriesForElement: hasFastProperties(getQueriesForElement(document.body, make())),
    render: hasFastProperties(render(createElement("i"), { queries: make() })),
  };
}
cleanup();
process.stdout.write(JSON.stringify(fast));
`;

describe("custom queries keep V8's fast properties — https://v8.dev/blog/fast-properties", () => {
  test("the bound queries and the render result, for each kind of queries object", () => {
    // Without the runner's NODE_OPTIONS: an inspector or debugger bootloader there writes to stderr.
    const run = spawnSync(process.execPath, ["--allow-natives-syntax", "--input-type=module", "-e", PROBE], {
      cwd: pkg,
      encoding: "utf8",
      env: { ...process.env, NODE_OPTIONS: undefined },
    });
    expect(run.stderr).toBe("");
    const both = { getQueriesForElement: true, render: true };
    expect(JSON.parse(run.stdout)).toEqual({
      "MUI's { ...queries, ...customQueries }": both,
      "a module namespace": both,
      "custom queries alone": both,
    });
  });
});
