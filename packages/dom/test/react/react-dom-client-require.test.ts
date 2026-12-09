// @vitest-environment node
/**
 * How the ES module build of @ctrl/dom/react loads react-dom/client: with require(), as stock
 * @testing-library/react (CommonJS) does. Not a spec; what it relies on:
 *
 * Node.js — CommonJS namespaces (an import of CommonJS runs cjs-module-lexer over the module and
 *   the modules it re-exports): https://nodejs.org/api/esm.html#commonjs-namespaces
 * Node.js — Synchronous customization hooks (resolve sees require() and import alike):
 *   https://nodejs.org/api/module.html#synchronous-customization-hooks
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const pkg = fileURLToPath(new URL("../..", import.meta.url));

/**
 * A fresh Node process importing `entry` (from the package, so its `exports` apply) records how
 * react-dom/client was asked for: "import" through Node's ESM loader, "require" through require().
 */
const PROBE = `
import { registerHooks } from "node:module";
const seen = [];
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "react-dom/client") seen.push(context.conditions.includes("import") ? "import" : "require");
    return nextResolve(specifier, context);
  },
});
await import(process.argv[1]);
process.stdout.write(JSON.stringify(seen));
`;

function loads(entry: string): string[] {
  // Without the runner's NODE_OPTIONS: an inspector or debugger bootloader there writes to stderr.
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, entry], {
    cwd: pkg,
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: undefined },
  });
  expect(run.stderr).toBe("");
  return JSON.parse(run.stdout) as string[];
}

describe("react-dom/client is required, never imported, from the ES module build", () => {
  // Imported, Node lexes react-dom-client.development.js (1.2 MB) again in every test file.
  test.each(["@ctrl/dom/react", "@ctrl/dom/react/pure"])("%s", (entry) => {
    expect(loads(entry)).toEqual(["require"]);
  });
});
