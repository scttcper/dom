// `pnpm build`: bundle every workspace package with tsdown into `packages/*/dist/`, then assemble
// `release/` via scripts/release.ts.
//
// Flags: --no-minify, --filter <substring>, --no-dts, --no-cjs.

import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { build, type InlineConfig } from "tsdown";
import { repoRoot, workspacePackages } from "./packages.ts";

const { values: flags } = parseArgs({
  options: {
    "no-minify": { type: "boolean", default: false },
    filter: { type: "string" },
    "no-dts": { type: "boolean", default: false },
    "no-cjs": { type: "boolean", default: false },
  },
});

const tsconfig = join(repoRoot, "tsconfig.json");

// Rolldown's CJS `__toESM` uses `Object.create(proto)`, which caches a V8 map owned by the first
// Jest vm realm to load the bundle and leaks that file's realm for the life of the worker.
const crossRealmInterop = {
  name: "cross-realm-interop",
  renderChunk(code: string, _chunk: unknown, options: { format: string }): string | null {
    if (options.format !== "cjs" || !code.includes("var __toESM =")) return null;
    const out = code.replace("__create(__getProtoOf(mod))", "{ __proto__: __getProtoOf(mod) }");
    if (out === code)
      throw new Error("rolldown's __toESM helper changed: update crossRealmInterop in scripts/build.ts");
    return out;
  },
};

// Under Jest `--experimental-vm-modules`, ESM importing a CJS bundle receives `module.exports` as
// its default export, while `require()` expects `.default` + named exports + `__esModule`.
const defaultIsModuleExports = {
  name: "default-is-module-exports",
  renderChunk(code: string, chunk: { isEntry: boolean; exports: string[] }, options: { format: string }) {
    if (options.format !== "cjs" || !chunk.isEntry || !chunk.exports.includes("default")) return null;
    return `${code}\nmodule.exports = Object.defineProperty(Object.assign(exports.default, exports), "__esModule", { value: true });\n`;
  },
};

const selected = workspacePackages().filter(
  (p) => p.exports.length > 0 && (!flags.filter || p.name.includes(flags.filter)),
);

let failed = 0;

for (const pkg of selected) {
  const entry = Object.fromEntries(pkg.exports.map((e) => [e.entryName, e.source]));
  const emitDts = !flags["no-dts"] && !existsSync(join(pkg.dir, "types"));
  const emitCjs = pkg.hasCjs && !flags["no-cjs"];
  const dts = emitDts ? { tsconfig } : false;

  const config: InlineConfig = {
    config: false,
    name: pkg.name,
    cwd: pkg.dir,
    entry,
    outDir: join(pkg.dir, "dist"),
    clean: true,
    platform: "node",
    fixedExtension: false,
    tsconfig,
    format: emitCjs ? { esm: { dts }, cjs: { dts: false } } : { esm: { dts } },
    deps: { neverBundle: [/^[^./]/] },
    minify: !flags["no-minify"],
    cjsDefault: false,
    plugins: [crossRealmInterop, defaultIsModuleExports],
    outputOptions(opts, format) {
      return {
        ...opts,
        keepNames: true,
        ...(format === "cjs" ? { exports: "named" } : {}),
      };
    },
    logLevel: "warn",
    report: false,
  };

  const t0 = performance.now();
  try {
    await build(config);
    const formats = emitCjs ? "esm+cjs" : "esm";
    console.log(`${pkg.name.padEnd(26)} ${formats.padEnd(8)} ${(performance.now() - t0).toFixed(0)} ms`);
  } catch (error) {
    failed++;
    console.error(`${pkg.name}: build failed\n${(error as Error).message}`);
  }
}

if (!failed && !flags.filter) {
  const { assembleRelease } = await import("./release.ts");
  for (const dir of await assembleRelease()) console.log(`${"release".padEnd(26)} ${relative(repoRoot, dir)}`);
}
if (failed) process.exitCode = 1;
