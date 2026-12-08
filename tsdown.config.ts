import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type UserConfig } from "tsdown";
import { repoRoot, workspacePackages } from "./scripts/packages.ts";

const tsconfig = join(repoRoot, "tsconfig.json");

// Rolldown's CJS `__toESM` uses `Object.create(proto)`, which caches a V8 map owned by the first
// Jest vm realm to load the bundle and leaks that file's realm for the life of the worker.
const crossRealmInterop = {
  name: "cross-realm-interop",
  renderChunk(code: string, _chunk: unknown, options: { format: string }): string | null {
    if (options.format !== "cjs" || !code.includes("var __toESM =")) return null;
    const out = code.replace("__create(__getProtoOf(mod))", "{ __proto__: __getProtoOf(mod) }");
    if (out === code)
      throw new Error("rolldown's __toESM helper changed: update crossRealmInterop in tsdown.config.ts");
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

export default defineConfig(
  workspacePackages().map((pkg): UserConfig => {
    const entry = Object.fromEntries(pkg.exports.map((e) => [e.entryName, e.source]));
    const dts = existsSync(join(pkg.dir, "types")) ? false : { tsconfig };
    return {
      name: pkg.name,
      cwd: pkg.dir,
      entry,
      outDir: join(pkg.dir, "dist"),
      clean: true,
      platform: "node" as const,
      fixedExtension: false,
      tsconfig,
      format: pkg.hasCjs ? { esm: { dts }, cjs: { dts: false } } : { esm: { dts } },
      deps: { neverBundle: [/^[^./]/] },
      minify: true,
      cjsDefault: false,
      plugins: [crossRealmInterop, defaultIsModuleExports],
      outputOptions(opts, format) {
        return {
          ...opts,
          keepNames: true,
          ...(format === "cjs" ? { exports: "named" } : {}),
        };
      },
      suppressWarnings: [/recommend using the ESM format/i],
    };
  }),
);
