// Identity probe for the Vitest suites: first in the wrapped project's setupFiles. lib/vitest.ts
// copies it into the checkout, so its imports resolve like an upstream test's. It appends one
// receipt per test file to $CTRL_DOM_DOWNSTREAM_OUT/environments.jsonl, and fails the file
// (receipt `error`) when it runs on the wrong DOM, a @ctrl/dom other than the installed package,
// two @ctrl/dom instances (environment vs test realm), or Testing Library aliases that did not
// apply. receipts.ts records module resolutions; lib/runner.ts checks both.
import { appendFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const env = process.env;
const mode = env.CTRL_DOM_DOWNSTREAM_MODE!;
const g = globalThis as any;
const receipt: Record<string, unknown> = {
  mode,
  testPath: g.expect?.getState?.().testPath ?? null,
  userAgent: navigator.userAgent,
};
const write = () =>
  appendFileSync(join(env.CTRL_DOM_DOWNSTREAM_OUT!, "environments.jsonl"), JSON.stringify(receipt) + "\n");
const fail = (message: string): never => {
  receipt.error = message;
  write();
  throw new Error(`[downstream probe] ${message}`);
};

/** What each --shims package's imports must be in ctrl-dom-full (ctrlDom()'s aliases). */
const SHIMS: Record<string, Array<[string, string]>> = {
  react: [
    ["@testing-library/react", "@ctrl/dom/react"],
    ["@testing-library/react/pure", "@ctrl/dom/react/pure"],
    // @mui/internal-test-utils (Base UI) imports the file.
    ["@testing-library/react/pure.js", "@ctrl/dom/react/pure"],
  ],
  dom: [["@testing-library/dom", "@ctrl/dom/testing-library"]],
  "user-event": [["@testing-library/user-event", "@ctrl/dom/user-event"]],
  // Not the root: it calls a global `expect.extend`.
  "jest-dom": [
    ["@testing-library/jest-dom/matchers", "@ctrl/dom/jest-dom/matchers"],
    ["@testing-library/jest-dom/vitest", "@ctrl/dom/jest-dom/vitest"],
  ],
};

if (mode === "jsdom") {
  if (g[Symbol.for("ctrl-dom.dom.modules")] !== undefined || !navigator.userAgent.includes("jsdom"))
    fail("jsdom mode is not running on jsdom");
} else {
  const pkg = realpathSync(dirname(createRequire(import.meta.url).resolve("@ctrl/dom/package.json")));
  if (pkg !== env.CTRL_DOM_DOWNSTREAM_DOM) fail(`@ctrl/dom resolves to ${pkg}, not the installed package`);
  // The suite's environment options reached the window (Base UI branches on the userAgent).
  const userAgent = env.CTRL_DOM_DOWNSTREAM_USER_AGENT;
  if (userAgent && navigator.userAgent !== userAgent)
    fail(`environment options did not apply: userAgent ${navigator.userAgent}`);
  // @ctrl/dom resolves to a bridge that returns the modules the environment published.
  const dom = await import("@ctrl/dom");
  if (!(document instanceof dom.Document && g.Node === dom.Node && g.window === g))
    fail("not running on a single @ctrl/dom instance (environment vs test realm)");
  for (const shim of env.CTRL_DOM_DOWNSTREAM_SHIMS!.split(",").filter(Boolean))
    for (const [spec, ours] of SHIMS[shim])
      if ((await import(spec)) !== (await import(ours)))
        fail(`${spec} is not ${ours}: the Testing Library aliases did not apply`);
}
write();
