/**
 * The inspector-only console members React's development build probes for (window/devtools-console.ts).
 * Not a spec algorithm: `console.createTask` and `console.timeStamp` are V8 inspector extensions
 * (https://console.spec.whatwg.org/ defines neither). A window installed as a realm's global hides
 * them while no debugger is attached, as a test runner's own console does, and restores them.
 */
import { execFileSync } from "node:child_process";
import { describe, test } from "vitest";

function withoutInspector(body: string): void {
  const domUrl = new URL("../../src/index.ts", import.meta.url).href;
  const script = `
    import assert from "node:assert/strict";
    const { createWindow, installGlobals } = await import(${JSON.stringify(domUrl)});
    const window = createWindow();
    try {
      ${body}
    } finally {
      window.close();
    }
  `;
  // A fresh process also excludes an inspector opened programmatically by the runner.
  execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, NODE_OPTIONS: undefined },
    timeout: 4_000,
  });
}

describe("installGlobals and the realm's console", () => {
  test("createTask and timeStamp are hidden while installed and put back on uninstall", () => {
    withoutInspector(`
      const console = { log() {}, createTask() {}, timeStamp() {} };
      const before = Object.getOwnPropertyDescriptors(console);
      const uninstall = installGlobals(window, { console });
      try {
        assert.deepEqual(Object.keys(console), ["log"]);
        assert.equal("createTask" in console || "timeStamp" in console, false);
      } finally {
        uninstall();
      }
      assert.deepEqual(Object.getOwnPropertyDescriptors(console), before);
    `);
  });

  test("a console without them (Vitest's, Jest's) is left as it is, and a member the test defined meanwhile is kept", () => {
    withoutInspector(`
      const console = { log() {} };
      const uninstall = installGlobals(window, { console });
      try {
        assert.deepEqual(Object.keys(console), ["log"]);
      } finally {
        uninstall();
      }
      assert.deepEqual(Object.keys(console), ["log"]);

      const own = () => null;
      const second = { createTask() {} };
      const uninstallSecond = installGlobals(window, { console: second });
      try {
        second.createTask = own;
      } finally {
        uninstallSecond();
      }
      assert.equal(second.createTask, own);
    `);
  });
});
