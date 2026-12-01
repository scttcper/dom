// `pnpm build`: the publishable build of every workspace package into `packages/*/dist/`.
//
// Per package:
//   dist/<entry>.js        ESM bundle per `exports` entry (rolldown). A package with several
//                          entries (@ctrl/dom + @ctrl/dom/internal) gets shared chunks in
//                          dist/_chunks/ so its entries keep sharing module state.
//   dist/<entry>.cjs       CommonJS bundle, only for the packages a Jest test file loads
//                          through Jest's own module registry (CJS_PACKAGES, see below).
//   dist/types/**.d.ts     declarations emitted from the sources (tsc --emitDeclarationOnly),
//                          except for packages that ship hand-maintained, upstream-identical
//                          typings under types/ (their dev `exports` carry a `types` condition).
//
// Then release/: the published packages (@ctrl/dom, @ctrl/dom-jest-environment,
// @ctrl/sentry-tests) assembled from these builds by scripts/release.ts, which also writes their
// manifests, READMEs, NOTICE and LICENSE. Nothing is published from packages/ directly.
//
// Every bare specifier (other workspace packages, react, node builtins) stays external, so two
// bundles never carry two copies of the DOM. Packages' development `exports` keep pointing at
// src/*.ts; `publishConfig.exports` names the same entries in dist/, which the release assembly
// turns into the published exports. The bench's "*-dist" configurations read the same layout
// (scripts/packages.ts).
//
// Minified (constructor names kept): a cold import of the DOM is ~10% faster and the tarball 25%
// smaller; with Node's compile cache warm it makes no difference.
//
// Flags: --no-minify (readable bundles for debugging), --filter <substring>, --no-dts, --no-cjs.

import {
  rmSync,
  statSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  existsSync,
} from "node:fs";
import { join, isAbsolute, relative, dirname, normalize } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { build, type OutputOptions } from "rolldown";
import { workspacePackages, repoRoot, type WorkspacePackage } from "./packages.ts";

const { values: flags } = parseArgs({
  options: {
    "no-minify": { type: "boolean", default: false },
    filter: { type: "string" },
    "no-dts": { type: "boolean", default: false },
    "no-cjs": { type: "boolean", default: false },
  },
});

/**
 * Packages that also get CommonJS bundles. Jest (without `--experimental-vm-modules`) cannot
 * `require()` an ES module from a test file: its runtime implements `require(esm)` only on top
 * of `vm.SourceTextModule`, which Node 26 still hides behind that flag. So everything a Jest
 * test file `require`s needs a CJS build. @ctrl/dom does not: published, its CommonJS entry is a
 * bridge returning the environment's own (ESM) instance (scripts/release.ts, writeBridges), and
 * in the workspace @ctrl/dom-jest-environment's preset maps it to an equivalent shim. The environments
 * themselves are loaded by Node in the outer realm, where `require(esm)` works.
 */
const CJS_PACKAGES = new Set([
  "@ctrl/dom/aria",
  "@ctrl/dom/testing-library",
  "@ctrl/dom/react",
  "@ctrl/dom/user-event",
  "@ctrl/dom/jest-dom",
]);

const external = (id: string) => !id.startsWith(".") && !isAbsolute(id) && !id.startsWith("\0");

/**
 * rolldown's CommonJS interop helper (`__toESM`) builds a namespace with
 * `Object.create(Object.getPrototypeOf(module))`. Under Jest every `module.exports` is made in the
 * outer realm, and V8 caches the map `Object.create` builds on that prototype, with the calling
 * realm's `Object` as its constructor: the first test file to load a bundle owns the map, and
 * every later file's namespace objects keep that file's realm (window, document, module graph)
 * alive for the rest of the worker. An object literal with the same prototype gets a map of its
 * own realm.
 */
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

/**
 * A CommonJS entry with a default export (@ctrl/dom/user-event's `userEvent`) sets `module.exports`
 * to that value, carrying the named exports, `default` and `__esModule` as properties. Jest under
 * `--experimental-vm-modules` hands an ES module importing CommonJS the whole `module.exports` as
 * its default export and ignores `__esModule`, as Node does; `preset: "@ctrl/dom"` maps
 * `@testing-library/user-event` to this bundle, so `import user from` would otherwise get
 * `{ default, userEvent, PointerEventsCheckLevel }` (stock's `exports` give an import its ES module
 * instead, which the preset's absolute paths cannot select). `require()` keeps stock's CommonJS
 * shape (`.default`, `.userEvent`, `__esModule` for Babel and TypeScript interop), whatever mode
 * the consumer's Jest runs in.
 */
const defaultIsModuleExports = {
  name: "default-is-module-exports",
  renderChunk(code: string, chunk: { isEntry: boolean; exports: string[] }, options: { format: string }) {
    if (options.format !== "cjs" || !chunk.isEntry || !chunk.exports.includes("default")) return null;
    return `${code}\nmodule.exports = Object.defineProperty(Object.assign(exports.default, exports), "__esModule", { value: true });\n`;
  },
};

function dirSize(dir: string): number {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) total += statSync(join(e.parentPath, e.name)).size;
  }
  return total;
}

/** Hand-maintained typings: the dev `exports` already name a `types` file for every entry. */
function shipsOwnTypes(pkg: WorkspacePackage): boolean {
  const json = JSON.parse(readFileSync(join(pkg.dir, "package.json"), "utf8"));
  return Object.values(json.exports ?? {}).some((v) => typeof v === "object" && v !== null && "types" in v);
}

/**
 * One tsc program over the sources of every package that needs emitted declarations; returns
 * the output root (mirrors packages/, so <out>/<dir>/src/... belongs to packages/<dir>).
 */
function emitDeclarations(pkgs: WorkspacePackage[]): string {
  const out = mkdtempSync(join(tmpdir(), "ctrl-dom-dts-"));
  const tsconfig = join(out, "tsconfig.json");
  writeFileSync(
    tsconfig,
    JSON.stringify({
      extends: join(repoRoot, "tsconfig.base.json"),
      compilerOptions: {
        noEmit: false,
        declaration: true,
        emitDeclarationOnly: true,
        outDir: join(out, "emit"),
        rootDir: join(repoRoot, "packages"),
        typeRoots: [join(repoRoot, "node_modules/@types")],
      },
      include: pkgs.map((p) => join(p.dir, "src")),
      // Code generators that live next to the data they write; not part of any entry.
      exclude: [join(repoRoot, "packages/*/src/**/generate*.ts")],
    }),
  );
  const tsc = spawnSync(join(repoRoot, "node_modules/.bin/tsc"), ["-p", tsconfig], { encoding: "utf8" });
  if (tsc.status !== 0) throw new Error(`declaration emit failed\n${tsc.stdout}${tsc.stderr}`);
  return join(out, "emit");
}

/**
 * Declaration files whose structural DOM types are replaced by the lib.dom globals of the same
 * name in the published types. @ctrl/dom/user-event's src/dom-types.ts declares minimal DOM
 * interfaces so the monorepo compiles without lib.dom, but TypeScript cannot prove lib.dom's
 * `HTMLElement` assignable to them (deeply recursive structural check), so `user.click(
 * screen.getByRole(...))` failed to type-check for users. Upstream user-event is typed against
 * lib.dom; aliasing restores exactly that. (Found by `pnpm test:pack` check (e).)
 * TODO(user-event): make dom-types.ts assignable from lib.dom and drop this.
 */
const LIB_DOM_ALIASES: Record<string, string> = { "@ctrl/dom/user-event": "dom-types.d.ts" };

/** lib.dom's constraints on generic interfaces that the structural copies leave unconstrained. */
const LIB_DOM_PARAMS: Record<string, string> = {
  NodeListOf: "<T extends Node>",
  HTMLCollectionOf: "<T extends Element>",
};

function libDomAliases(declarations: string): string {
  const lines = ["// Published declarations: these are the lib.dom types (see scripts/build.ts)."];
  for (const m of declarations.matchAll(/^export (?:declare )?(?:interface|type|class) (\w+)(<[^{=]*?>)?[\s{=]/gm)) {
    const name = m[1];
    const params = LIB_DOM_PARAMS[name] ?? m[2] ?? "";
    const args = params
      ? `<${params
          .slice(1, -1)
          .split(",")
          .map((p) => p.trim().split(/\s/)[0])
          .join(", ")}>`
      : "";
    lines.push(`export type ${name}${params} = globalThis.${name}${args};`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Copy the `.d.ts` files reachable from `pkg`'s entry points (<emit>/<pkg>/src → dist/types),
 * rewriting relative `.ts` specifiers to `.js`. Internal modules not referenced by any public
 * declaration (e.g. HTML entity tables, parser internals) are left out of the published tarball.
 */
function copyDeclarations(emitRoot: string, pkg: WorkspacePackage): void {
  const from = join(emitRoot, relative(join(repoRoot, "packages"), pkg.dir), "src");
  const to = join(pkg.dir, "dist", "types");
  const seen = new Set<string>();
  const queue: string[] = [];
  const enqueue = (rel: string): void => {
    const norm = normalize(rel);
    if (norm.startsWith("..") || seen.has(norm)) return;
    if (!existsSync(join(from, norm))) return;
    seen.add(norm);
    queue.push(norm);
  };
  for (const entry of pkg.entries) enqueue(`${entry.entryName}.d.ts`);
  const relSpecRe =
    /(?:(?:from|import|declare module)\s*\(?\s*|\/\/\/\s*<reference\s+path=)["'](\.{1,2}\/[^"']+?)["']/g;
  while (queue.length > 0) {
    const rel = queue.pop()!;
    const src = join(from, rel);
    const dest = join(to, rel);
    mkdirSync(dirname(dest), { recursive: true });
    let text = readFileSync(src, "utf8");
    if (LIB_DOM_ALIASES[pkg.name] === rel) text = libDomAliases(text);
    text = text.replace(
      /((?:from|import|declare module)\s*\(?\s*["'])(\.{1,2}\/[^"']*?)\.ts(["'])/g,
      (_, head: string, path: string, tail: string) => `${head}${path}.js${tail}`,
    );
    writeFileSync(dest, text);
    const baseDir = dirname(rel);
    for (const m of text.matchAll(relSpecRe)) {
      const spec = m[1];
      const dts = spec.endsWith(".d.ts") ? spec : spec.replace(/\.(?:js|ts)$/, "") + ".d.ts";
      enqueue(join(baseDir, dts));
      enqueue(join(baseDir, spec, "index.d.ts"));
    }
  }
}

const selected = workspacePackages().filter(
  (p) => p.entries.length > 0 && (!flags.filter || p.name.includes(flags.filter)),
);
// A command (packages/cli) has nothing to import, so no declarations.
const dtsPackages = flags["no-dts"] ? [] : selected.filter((p) => p.exports.length > 0 && !shipsOwnTypes(p));

let failed = 0;
let emitRoot: string | undefined;
if (dtsPackages.length > 0) {
  const t0 = performance.now();
  try {
    emitRoot = emitDeclarations(dtsPackages);
    console.log(
      `declarations (${dtsPackages.map((p) => p.name).join(", ")}) ${(performance.now() - t0).toFixed(0)} ms`,
    );
  } catch (error) {
    failed++;
    console.error((error as Error).message);
  }
}

for (const pkg of selected) {
  const input: Record<string, string> = {};
  for (const e of pkg.entries) input[e.entryName] = e.source;
  const outDir = join(pkg.dir, "dist");
  rmSync(outDir, { recursive: true, force: true });
  const t0 = performance.now();
  const formats: OutputOptions[] = [
    { format: "esm", entryFileNames: "[name].js", chunkFileNames: "_chunks/[name]-[hash].js" },
  ];
  if (CJS_PACKAGES.has(pkg.name) && !flags["no-cjs"]) {
    formats.push({
      format: "cjs",
      exports: "named",
      entryFileNames: "[name].cjs",
      chunkFileNames: "_chunks/[name]-[hash].cjs",
    });
  }
  try {
    for (const format of formats) {
      await build({
        input,
        cwd: pkg.dir,
        platform: "node",
        logLevel: "warn",
        external,
        treeshake: true,
        plugins: [crossRealmInterop, defaultIsModuleExports],
        // keepNames: constructor names are observable (`[object HTMLBodyElement]`, prettyDOM).
        output: { dir: outDir, minify: !flags["no-minify"], keepNames: true, sourcemap: false, ...format },
      });
    }
    if (emitRoot && dtsPackages.includes(pkg)) copyDeclarations(emitRoot, pkg);
    const ms = performance.now() - t0;
    const kb = dirSize(outDir) / 1024;
    console.log(
      `${pkg.name.padEnd(24)} ${relative(repoRoot, outDir).padEnd(32)} ${kb.toFixed(1).padStart(8)} KB  ${formats
        .map((f) => f.format)
        .join("+")
        .padEnd(7)} ${ms.toFixed(0)} ms`,
    );
  } catch (error) {
    failed++;
    console.error(`${pkg.name}: build failed\n${(error as Error).message}`);
  }
}
if (emitRoot) rmSync(dirname(emitRoot), { recursive: true, force: true });
// The published packages under release/, assembled from the dist/ directories above
// (scripts/release.ts).
if (!failed && !flags.filter) {
  const { assembleRelease } = await import("./release.ts");
  for (const dir of await assembleRelease()) console.log(`${"release".padEnd(24)} ${relative(repoRoot, dir)}`);
}
if (failed) process.exitCode = 1;
