/**
 * Persistent V8 bytecode cache for large CJS bundles (`src/window/v8-cache.ts`).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { requireCached, warmCjsFile } from "../../src/window/v8-cache.ts";

const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.CTRL_DOM_V8_CACHE;
});

function fixture(): { dir: string; entry: string; big: string } {
  const dir = mkdtempSync(join(tmpdir(), "ctrl-dom-v8-cache-test-"));
  temps.push(dir);
  const big = join(dir, "big.cjs");
  const entry = join(dir, "entry.cjs");
  // > 64 KB so it takes the V8 bytecode cache path.
  const pad = Array.from({ length: 2000 }, (_, i) => `function f${i}(x){return x+${i};}`).join("\n");
  writeFileSync(big, `${pad}\nlet count = 0;\nmodule.exports = { inc: () => ++count, f10 };\n`);
  writeFileSync(entry, `const big = require("./big.cjs");\nmodule.exports = { big, tag: "ok" };\n`);
  return { dir, entry, big };
}

describe("v8-cache (requireCached / warmCjsFile)", () => {
  test("caches large relative CJS children and shares Node's require.cache singleton", () => {
    const { entry, big } = fixture();
    warmCjsFile(big);
    const mod = requireCached(import.meta.url, entry) as {
      big: { inc(): number; f10(x: number): number };
      tag: string;
    };
    expect(mod.tag).toBe("ok");
    expect(mod.big.f10(5)).toBe(15);
    expect(mod.big.inc()).toBe(1);
    // Plain Node require sees the exact same singleton instance in require.cache.
    const req = createRequire(import.meta.url);
    expect(req(entry)).toBe(mod);
    expect((req(big) as { inc(): number }).inc()).toBe(2);
  });

  test("CTRL_DOM_V8_CACHE=0 falls back cleanly to plain createRequire", () => {
    const { entry } = fixture();
    process.env.CTRL_DOM_V8_CACHE = "0";
    const mod = requireCached(import.meta.url, entry) as { big: { f10(x: number): number }; tag: string };
    expect(mod.tag).toBe("ok");
    expect(mod.big.f10(3)).toBe(13);
  });
});
