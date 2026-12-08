// The published packages, assembled from the workspace packages' builds (`pnpm build` runs this
// as its last step; `node scripts/release.ts` re-assembles from existing dist/ directories):
//
//   release/ctrl-dom                     @ctrl/dom: packages/dom at the root, the other runtime
//                                        packages under subpaths (@ctrl/dom/react, /user-event,
//                                        /jest-dom, /testing-library, /aria, /vitest-environment,
//                                        /register), the Vitest plugin (@ctrl/dom/vitest), and a
//                                        generated Jest preset
//   release/dom-jest-environment         @ctrl/dom-jest-environment: packages/jest-environment
//                                        (Jest's dependencies stay out of @ctrl/dom for Vitest users)
//   release/sentry-tests                 @ctrl/sentry-tests: packages/sentry-tests, standalone (it
//                                        works with any DOM, and needs nothing from @ctrl/dom)
//
// Every published package is under @ctrl. Vitest has no separate environment package: it can only
// look a custom environment up by name as an unscoped `vitest-environment-<name>` package, so the
// ctrlDom() plugin references the environment by path and answers for the name itself.
//
// The workspace uses the published names: the root package.json is @ctrl/dom, its exports send
// each subpath to a member's sources, and @ctrl/dom's members (packages/<dir> without a name of
// their own) import each other as `@ctrl/dom/aria` and so on. Every bundle and declaration keeps
// those imports as bare specifiers (tsdown.config.ts), which inside the published @ctrl/dom are
// self-references, so each member still exists exactly once; the ES bundles' are then rewritten
// to the relative paths they resolve to (relativizeSelfReferences). `@ctrl/dom` and
// `@ctrl/dom/internal` themselves resolve to generated bridges (writeBridges) that hand every
// importer the DOM instance the running environment loaded. What a manifest says about its
// package (name, description, keywords, ...) comes from the workspace package.json of the same
// name: the root's for @ctrl/dom, whose README on npm is docs/npm-readme.md (the root README is
// the repository's).

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { memberPackageDirs, repoRoot } from "./packages.ts";

export const releaseDir = join(repoRoot, "release");

/** @ctrl/dom's members: packages/<dir> → its subpath ("" is the package root). */
const MEMBERS: Record<string, string> = Object.fromEntries(
  memberPackageDirs().map((dir) => [dir, dir === "dom" ? "" : dir]),
);

/** Member exports published under another subpath. */
const RENAMED: Record<string, string> = { "./vitest-environment/plugin": "./vitest" };

/**
 * Members whose subpaths are also exported with `.js`: stock @testing-library/react has no
 * `exports`, so its files resolve with or without the extension, and @mui/internal-test-utils
 * (Base UI's tests) imports `@testing-library/react/pure.js`. In `exports` rather than in the
 * ctrlDom() plugin's alias, so the alias's `@ctrl/dom/react/pure.js` and the same import written
 * by hand both resolve, under Vite, Node and Jest alike. Not the member's root (stock's is
 * dist/index.js, so `@testing-library/react/index.js` does not resolve there), and not jest-dom,
 * whose stock `exports` list no `.js` subpaths.
 */
const JS_SUBPATHS = new Set(["react"]);

/** Peer ranges where members disagree (jest-dom alone allows older Vitest/Jest than the environments). */
const PEER_OVERRIDES: Record<string, string> = { vitest: ">=5.0.0", jest: ">=30.0.0", "@jest/globals": ">=30.0.0" };

type Json = Record<string, any>;
const readJson = (path: string): Json => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path: string, value: unknown) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

function copyTree(from: string, to: string): void {
  if (!existsSync(from)) throw new Error(`missing ${relative(repoRoot, from)} (run pnpm build first)`);
  cpSync(from, to, { recursive: true });
}

const RELATIVE_DTS_IMPORT_RE = /(?<=\b(?:from|import)\s*|\bimport\(\s*)(["'])(\.[^"']+)\.js\1/g;

/** Ensure a `.d.cts` declaration graph exists for CJS consumers of a dual-format export. */
function ensureCtsDeclaration(ctrlDom: string, dtsRel: string): string {
  const ctsRel = dtsRel.replace(/\.d\.ts$/, ".d.cts");
  const ctsPath = join(ctrlDom, ctsRel);
  if (existsSync(ctsPath)) return ctsRel;
  const dtsPath = join(ctrlDom, dtsRel);
  const src = readFileSync(dtsPath, "utf8");
  const deps: string[] = [];
  const rewritten = src.replace(RELATIVE_DTS_IMPORT_RE, (_m, quote: string, spec: string) => {
    const depDts = relative(ctrlDom, join(dirname(dtsPath), `${spec}.d.ts`)).replaceAll("\\", "/");
    if (existsSync(join(ctrlDom, depDts))) {
      deps.push(depDts);
      return `${quote}${spec}.cjs${quote}`;
    }
    return `${quote}${spec}.js${quote}`;
  });
  writeFileSync(ctsPath, rewritten);
  for (const dep of deps) ensureCtsDeclaration(ctrlDom, dep);
  return ctsRel;
}

/** A member's dist-based `exports` (publishConfig), moved under ./dist/<distDir>/ and ./<sub>. */
function memberExports(ctrlDom: string, pkg: Json, sub: string, distDir: string): Json {
  const out: Json = {};
  const move = (value: unknown): unknown => {
    if (typeof value === "string")
      return value.replace(/^\.\/(dist|types)\//, (_, d: string) =>
        d === "dist" ? `./dist/${distDir}/` : `./dist/${distDir}/types/`,
      );
    if (value && typeof value === "object") {
      const moved = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, move(v)]));
      if (typeof moved.require === "string" && typeof moved.default === "string" && typeof moved.types === "string") {
        return {
          import: { types: moved.types, default: moved.default },
          require: { types: ensureCtsDeclaration(ctrlDom, moved.types), default: moved.require },
        };
      }
      return moved;
    }
    return value;
  };
  for (const [key, value] of Object.entries(pkg.publishConfig?.exports ?? {})) {
    if (key === "./package.json") continue;
    const published = key === "." ? (sub ? `./${sub}` : ".") : sub ? `./${sub}/${key.slice(2)}` : key;
    out[RENAMED[published] ?? published] = move(value);
  }
  return out;
}

/** Union of members' external dependencies and peers (workspace links dropped). */
function mergeDependencies(pkgs: Json[]) {
  const dependencies: Record<string, string> = {};
  const peerDependencies: Record<string, string> = {};
  for (const pkg of pkgs) {
    for (const [name, range] of Object.entries<string>(pkg.dependencies ?? {})) {
      if (range.startsWith("workspace:")) continue;
      if (dependencies[name] !== undefined && dependencies[name] !== range)
        throw new Error(`conflicting ranges for ${name}: ${dependencies[name]} vs ${range}`);
      dependencies[name] = range;
    }
    for (const [name, range] of Object.entries<string>(pkg.peerDependencies ?? {})) {
      peerDependencies[name] = PEER_OVERRIDES[name] ?? peerDependencies[name] ?? range;
    }
  }
  return { dependencies, peerDependencies };
}

/** A published package's README (a path in the repository) and the repository's NOTICE and LICENSE. */
function copyPublishFiles(readme: string, to: string): void {
  cpSync(join(repoRoot, readme), join(to, "README.md"));
  for (const f of ["NOTICE", "LICENSE"]) {
    if (existsSync(join(repoRoot, f))) cpSync(join(repoRoot, f), join(to, f));
  }
}

const VERSION = "0.0.0";

/** What a workspace manifest says about its package, for the published one. */
const ABOUT = [
  "name",
  "description",
  "keywords",
  "license",
  "homepage",
  "bugs",
  "repository",
  "author",
  "type",
  "engines",
];

/**
 * The start of a published manifest. Each package is released on its own version line
 * (tools/release): the version here is a placeholder semantic-release replaces at publish time.
 */
function about(pkg: Json): Json {
  const missing = ABOUT.filter((key) => pkg[key] === undefined);
  if (missing.length > 0) throw new Error(`${pkg.name}: package.json lacks ${missing.join(", ")}`);
  const { name, ...rest } = Object.fromEntries(ABOUT.map((key) => [key, pkg[key]]));
  return { name, version: VERSION, ...rest, publishConfig: { access: "public" } };
}

/**
 * `@ctrl/dom` and `@ctrl/dom/internal` resolve to these bridges rather than to the DOM's entries.
 * The ctrl-dom environments publish the DOM modules they loaded on the test global
 * (Symbol.for("ctrl-dom.dom.modules")), and a bridge hands that instance to every importer: test code,
 * and @ctrl/dom's own Testing Library bundles through their self-references. Jest and Vitest's VM
 * pools evaluate a test file's modules inside a vm context, where a plain import would evaluate
 * a second DOM per file whose classes fail `instanceof` against the installed globals; in Vitest's
 * other pools the bridge returns what Node's module cache would. With no environment running
 * (an environment's own import, or plain Node) it loads the DOM itself: `require(esm)` keeps that
 * synchronous and shares Node's ES module instance. ES modules need their export names
 * statically, so they are read from the built entries. Each is copied once, so an exported `let`
 * would go stale behind the bridge: the entries export none.
 */
async function writeBridges(ctrlDom: string): Promise<void> {
  const out = join(ctrlDom, "dist", "bridge");
  mkdirSync(out, { recursive: true });
  for (const [entry, key] of [
    ["index", "dom"],
    ["internal", "internal"],
  ] as const) {
    const target = JSON.stringify(`../dom/${entry}.js`);
    const ns = await import(pathToFileURL(join(ctrlDom, "dist", "dom", `${entry}.js`)).href);
    const names = Object.keys(ns).sort();
    if (names.includes("default"))
      throw new Error(`dist/dom/${entry}.js has a default export, which the bridge cannot destructure`);
    const shared = `globalThis[Symbol.for("ctrl-dom.dom.modules")]?.${key}`;
    const header =
      "// Generated by scripts/release.ts (writeBridges): the running ctrl-dom environment's DOM, else a fresh load.";
    writeFileSync(
      join(out, `${entry}.js`),
      `${header}\nimport { createRequire } from "node:module";\nconst dom = ${shared} ?? createRequire(import.meta.url)(${target});\nexport const { ${names.join(", ")} } = dom;\n`,
    );
    writeFileSync(
      join(out, `${entry}.cjs`),
      `${header}\n"use strict";\nmodule.exports = ${shared} ?? require(${target});\n`,
    );
  }
}

/**
 * Members whose imports of `@ctrl/dom` and `@ctrl/dom/internal` go to the DOM's entries rather
 * than the bridges. The Vitest environment is what loads the DOM: with nothing published yet a
 * bridge falls back to `require(esm)`, which made every forked Vitest worker start ~15 ms slower
 * than a native import (60-file suite, `isolate`). `@ctrl/dom/register` (node:test, bun test) is
 * what loads the DOM there.
 */
const LOADS_THE_DOM = ["vitest-environment", "register"];

/**
 * Members import each other as `@ctrl/dom/aria` and so on, which inside the published package are
 * self-references. Node resolves each one through the package's `exports`, and parses that JSON
 * again for every bare specifier it resolves (`read()` in lib/internal/modules/package_json_reader.js
 * builds a new config from the text each call). A test file's imports of @ctrl/dom/react,
 * /user-event and /jest-dom/matchers cross 21 such edges: 8.31 → 7.56 ms with them rewritten to
 * the relative path of the file `exports` names (bench/README.md, "Worker startup"), or of the
 * DOM's own entry for the members that load it (LOADS_THE_DOM). The ES bundles only: Jest
 * resolves the CommonJS builds itself, and declarations keep the names.
 */
const SELF_IMPORT_RE = /(?<=\b(?:from|import)\s*|\bimport\(\s*)(["'`])@ctrl\/dom((?:\/[\w-]+)*)\1/g;

function relativizeSelfReferences(ctrlDom: string, exportsMap: Json): void {
  let rewritten = 0;
  const pinned = new Map(LOADS_THE_DOM.map((member) => [member, 0]));
  for (const e of readdirSync(join(ctrlDom, "dist"), { withFileTypes: true, recursive: true })) {
    if (!e.isFile() || !e.name.endsWith(".js")) continue;
    const path = join(e.parentPath, e.name);
    const code = readFileSync(path, "utf8");
    if (!code.includes("@ctrl/dom")) continue;
    const member = relative(join(ctrlDom, "dist"), path).split(sep)[0];
    const next = code.replace(SELF_IMPORT_RE, (_match, quote: string, sub: string) => {
      let file: string | undefined;
      if (pinned.has(member) && (sub === "" || sub === "/internal")) {
        file = `./dist/dom/${sub === "" ? "index" : "internal"}.js`;
        pinned.set(member, pinned.get(member)! + 1);
      } else {
        const entry = exportsMap[sub === "" ? "." : `.${sub}`];
        file = typeof entry === "string" ? entry : (entry?.import?.default ?? entry?.default);
      }
      if (file === undefined) {
        throw new Error(`${relative(ctrlDom, path)} imports @ctrl/dom${sub}, which exports does not name`);
      }
      const target = relative(e.parentPath, join(ctrlDom, file)).replaceAll("\\", "/");
      const specifier = target.startsWith(".") ? target : `./${target}`;
      rewritten++;
      return `${quote}${specifier}${quote}`;
    });
    if (next !== code) writeFileSync(path, next);
  }
  if (rewritten === 0) throw new Error("relativizeSelfReferences: no @ctrl/dom import found in dist");
  for (const [member, count] of pinned) {
    if (count === 0) throw new Error(`relativizeSelfReferences: no @ctrl/dom import found in dist/${member}`);
  }
}

/**
 * `preset: "@ctrl/dom"`: the ctrl-dom Jest environment (@ctrl/dom-jest-environment, installed next
 * to @ctrl/dom) with every stock Testing Library import routed to @ctrl/dom's CommonJS builds, so
 * existing tests run on the whole stack unchanged. CommonJS because Jest can only `require()` ES
 * modules under `--experimental-vm-modules`; absolute paths because a mapped name would be
 * resolved from each requiring file's directory. `@ctrl/dom` itself needs no mapping: its
 * CommonJS entry is the bridge to the environment's instance. Setup files are resolved without
 * moduleNameMapper, so they name "@ctrl/dom/jest-dom" (docs/npm-readme.md). Keys are regular
 * expressions (anchored when written): @testing-library/react's subpaths with or without `.js`,
 * as stock resolves them (JS_SUBPATHS).
 */
const JEST_PRESET_MAPPING: Record<string, string> = {
  "@testing-library/dom": "testing-library/index.cjs",
  "@testing-library/react": "react/index.cjs",
  "@testing-library/react/pure(?:\\.js)?": "react/pure.cjs",
  "@testing-library/react/dont-cleanup-after-each(?:\\.js)?": "react/dont-cleanup-after-each.cjs",
  "@testing-library/user-event": "user-event/index.cjs",
  "@testing-library/jest-dom": "jest-dom/index.cjs",
  "@testing-library/jest-dom/matchers": "jest-dom/matchers.cjs",
  "@testing-library/jest-dom/jest-globals": "jest-dom/jest-globals.cjs",
};

function writeJestPreset(ctrlDom: string): void {
  const lines = Object.entries(JEST_PRESET_MAPPING).map(([from, file]) => {
    if (!existsSync(join(ctrlDom, "dist", file))) throw new Error(`jest-preset.cjs: missing dist/${file}`);
    return `    ${JSON.stringify(`^${from}$`)}: dist(${JSON.stringify(file)}),`;
  });
  writeFileSync(
    join(ctrlDom, "jest-preset.cjs"),
    [
      '// Generated by scripts/release.ts (writeJestPreset): `preset: "@ctrl/dom"`.',
      '"use strict";',
      'const path = require("node:path");',
      'const dist = (file) => path.join(__dirname, "dist", file);',
      'exports.testEnvironment = "@ctrl/dom-jest-environment";',
      "exports.moduleNameMapper = {",
      ...lines,
      "};",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(ctrlDom, "jest-preset.d.cts"),
    "export declare const testEnvironment: string;\nexport declare const moduleNameMapper: Record<string, string>;\n",
  );
}

function sorted<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

export async function assembleRelease(): Promise<string[]> {
  rmSync(releaseDir, { recursive: true, force: true });

  // ── @ctrl/dom ──
  const ctrlDom = join(releaseDir, "ctrl-dom");
  const members: Json[] = [];
  let exportsMap: Json = {};
  for (const [dir, sub] of Object.entries(MEMBERS)) {
    const pkgDir = join(repoRoot, "packages", dir);
    const pkg = readJson(join(pkgDir, "package.json"));
    members.push(pkg);
    const distDir = sub || "dom";
    copyTree(join(pkgDir, "dist"), join(ctrlDom, "dist", distDir));
    // Hand-maintained, upstream-identical typings (their exports name ./types/...).
    if (existsSync(join(pkgDir, "types"))) copyTree(join(pkgDir, "types"), join(ctrlDom, "dist", distDir, "types"));
    const own = memberExports(ctrlDom, pkg, sub, distDir);
    if (JS_SUBPATHS.has(sub)) {
      for (const [key, value] of Object.entries(own)) if (key !== `./${sub}`) own[`${key}.js`] = value;
    }
    exportsMap = { ...exportsMap, ...own };
  }
  await writeBridges(ctrlDom);
  for (const key of [".", "./internal"]) {
    const entry = key === "." ? "index" : "internal";
    const dts = exportsMap[key].types as string;
    exportsMap[key] = {
      import: { types: dts, default: `./dist/bridge/${entry}.js` },
      require: { types: ensureCtsDeclaration(ctrlDom, dts), default: `./dist/bridge/${entry}.cjs` },
    };
  }
  exportsMap["./jest-preset"] = { types: "./jest-preset.d.cts", default: "./jest-preset.cjs" };
  exportsMap["./package.json"] = "./package.json";
  relativizeSelfReferences(ctrlDom, exportsMap);
  const { dependencies, peerDependencies } = mergeDependencies(members);
  writeJestPreset(ctrlDom);
  copyPublishFiles("docs/npm-readme.md", ctrlDom);
  writeJson(join(ctrlDom, "package.json"), {
    ...about(readJson(join(repoRoot, "package.json"))),
    main: "./dist/bridge/index.js",
    types: "./dist/dom/index.d.ts",
    exports: exportsMap,
    files: ["dist", "jest-preset.cjs", "jest-preset.d.cts", "README.md", "NOTICE", "LICENSE"],
    dependencies: sorted(dependencies),
    // Nothing is required to use the DOM alone: React for @ctrl/dom/react, Vitest or Jest for theirs.
    peerDependencies: sorted(peerDependencies),
    peerDependenciesMeta: sorted(
      Object.fromEntries(Object.keys(peerDependencies).map((name) => [name, { optional: true }])),
    ),
  });

  // ── @ctrl/dom-jest-environment ──
  const jestEnv = join(releaseDir, "dom-jest-environment");
  const jestPkg = readJson(join(repoRoot, "packages/jest-environment/package.json"));
  copyTree(join(repoRoot, "packages/jest-environment/dist"), join(jestEnv, "dist"));
  copyPublishFiles("packages/jest-environment/README.md", jestEnv);
  writeJson(join(jestEnv, "package.json"), {
    ...about(jestPkg),
    main: "./dist/index.js",
    types: "./dist/index.d.ts",
    exports: {
      ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
      "./package.json": "./package.json",
    },
    files: ["dist", "README.md", "NOTICE", "LICENSE"],
    dependencies: sorted(mergeDependencies([jestPkg]).dependencies),
    // A peer, so the environment and the test project share one @ctrl/dom. The release sets the
    // range to ^<latest @ctrl/dom> (tools/release/scoped-plugin.ts).
    peerDependencies: { "@ctrl/dom": `^${VERSION}`, jest: PEER_OVERRIDES.jest },
  });

  // ── @ctrl/sentry-tests ──
  // Its workspace name is its published name and it imports no workspace package, so its build
  // ships as is, with publishConfig's exports.
  const sentryTests = join(releaseDir, "sentry-tests");
  const sentryPkg = readJson(join(repoRoot, "packages/sentry-tests/package.json"));
  copyTree(join(repoRoot, "packages/sentry-tests/dist"), join(sentryTests, "dist"));
  copyPublishFiles("packages/sentry-tests/README.md", sentryTests);
  writeJson(join(sentryTests, "package.json"), {
    ...about(sentryPkg),
    main: sentryPkg.publishConfig.main,
    types: sentryPkg.publishConfig.types,
    exports: sentryPkg.publishConfig.exports,
    files: ["dist", "README.md", "NOTICE", "LICENSE"],
    dependencies: sentryPkg.dependencies,
    peerDependencies: sentryPkg.peerDependencies,
    peerDependenciesMeta: sentryPkg.peerDependenciesMeta,
  });

  return [ctrlDom, jestEnv, sentryTests];
}

if (import.meta.main) {
  for (const dir of await assembleRelease()) console.log(`assembled ${relative(repoRoot, dir)}`);
}
